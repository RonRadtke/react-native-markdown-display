import {buildInlineRanges, buildLineSpans, buildMarkdownSpans, type MarkdownSpan, type MarkdownSpanOptions, type MarkdownSpanType} from './markdownSpans';
import {textChange} from './textChange';

import type {MarkdownCommandResult, MarkdownSelection} from '../types';

/** Spans with markers on both sides of a text. */
const MARKED: ReadonlySet<MarkdownSpanType> = new Set(['bold', 'inline-code', 'italic', 'link', 'strikethrough', 'underline']);

/** The edge of a marked text, with the markers of all the marked texts that end or start there together. */
interface Edge {
    innermost: MarkdownSpan;
    outermost: MarkdownSpan;
    /** Offset behind the closing markers, or in front of the opening ones. */
    outside: number;
}

const isSpace = (character: string): boolean => /^[^\S\r\n]$/.test(character);
const isFormatMarker = (character: string): boolean => /^[*_~+]$/.test(character);

const skipSpaces = (value: string, from: number, step: -1 | 1): number => {
    let offset = from;

    while (isSpace(value.charAt(step < 0 ? offset - 1 : offset))) {
        offset += step;
    }

    return offset;
};

const findEdge = (value: string, offset: number, side: 'end' | 'start', options: MarkdownSpanOptions): Edge | null =>
    // Outer spans come first in the list.
    buildLineSpans(value, offset, options).reduceRight<Edge | null>((edge, span) => {
        const from = edge?.outside ?? offset;
        const isEdge = side === 'end' ? span.contentEnd === from && span.end > from : span.contentStart === from && span.start < from;

        return isEdge && MARKED.has(span.type) ? {innermost: edge?.innermost ?? span, outermost: span, outside: side === 'end' ? span.end : span.start} : edge;
    }, null);

// A digit is no letter here: markers beside one are a calculation (`2**10`).
const LETTER = /^[A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u1FFF\u2C00-\uD7FF\uE000-\uFDFF\uFE10-\uFFFF]$/;
/** What stands in front of a format: nothing, a space, an opening bracket, a quote, a dash, a colon, an emoji or other markers. */
const BEFORE_FORMAT = /^[\uFE0F\s([{<>|"'\u00AB\u00BB\u2018-\u201E\u2039\u203A\u00A1\u00BF:\-\u2013\u2014\u2026\u2190-\u2BFF\uD800-\uDFFF*_~+]?$/;
/** What stands behind a format that starts within a word: the end of the word, or an emoji. */
const AFTER_WORD = /^[\s)\]}|"'\u00AB\u00BB\u2018-\u201E\u2039\u203A.,;:!?\u2026\u2190-\u2BFF\uD800-\uDFFF*_~+]?$/;
/** What else stands behind a format, besides a letter. */
const AFTER_FORMAT = /^[<>\-\u2013\u2014/%]$/;
/** What stands behind the opening markers of a footnote or a glob, but of no format. */
const NO_FORMAT_START = /^[,;.:!?)\]}/%]$/;
const LONG_RUN = /([*_~+])\1{3}/;
/** What stands in front of opening markers. */
const BEFORE_OPENING = /^[\s([{<"'\u00AB\u00BB\u2018-\u201E]?$/;
/** Markers with a word behind them. */
const OPENING = /^[*_~+]+[^\s*_~+]/;

/** Whether markers were meant as a format. Markdown also reads those of a footnote (`5 %**, 7 %**`), a power (`(a+b)**2 = a**2`), a glob (`src/**, lib/**`) or a form line (`____`) as one, and moving them would tear the text apart. */
const isMeantAsFormat = (value: string, {contentStart, end, start}: MarkdownSpan, closing: string): boolean => {
    const before = value.charAt(start - 1);
    const after = value.charAt(end);
    const first = value.charAt(contentStart);

    if (before === value.charAt(start) || after === value.charAt(end - 1) || LONG_RUN.test(closing) || NO_FORMAT_START.test(first)) {
        return false;
    }

    if (LETTER.test(before)) {
        return AFTER_WORD.test(after) && !/^\d$/.test(first);
    }

    return BEFORE_FORMAT.test(before) && (AFTER_WORD.test(after) || AFTER_FORMAT.test(after) || LETTER.test(after));
};

/** An edge whose markers can be moved. A single star is as often a footnote or a multiplication (`10*20*30`) and stays where it is. */
const findSafeEdge = (value: string, offset: number, side: 'end' | 'start', options: MarkdownSpanOptions): Edge | null => {
    const edge = findEdge(value, offset, side, options);

    if (!edge) {
        return null;
    }

    // The span of a line is cut off where the format goes on in another one.
    const toWhole = (span: MarkdownSpan): MarkdownSpan => {
        if (span.start < span.contentStart && span.contentEnd < span.end) {
            return span;
        }

        return buildMarkdownSpans(value, options).find(({end, start, type}) => type === span.type && (side === 'end' ? end === span.end : start === span.start)) ?? span;
    };
    const innermost = toWhole(edge.innermost);
    const outermost = toWhole(edge.outermost);
    const isSingleStar = innermost.contentStart - innermost.start === 1 && value.charAt(innermost.start) === '*';

    return isSingleStar || (isFormatMarker(value.charAt(outermost.start)) && !isMeantAsFormat(value, outermost, value.slice(innermost.contentEnd, outermost.end))) ? null : edge;
};

const withoutMarkers = (text: string): string => text.replace(/[*_~+`]+/g, '');

/** Where an offset behind a text character is after a button has changed only markers, on both sides of it. Null after any other change. */
const findBetweenMarkers = (previous: string, next: string, offset: number): number | null => {
    if (withoutMarkers(previous) !== withoutMarkers(next)) {
        return null;
    }

    let left = withoutMarkers(previous.slice(0, offset)).length;
    let found = 0;

    while (left > 0) {
        left -= withoutMarkers(next.charAt(found)).length;
        found += 1;
    }

    return found;
};

/**
 * Finds markers that a user types in front of although they end no format: opening ones (`char **argv, |**envp`) or the
 * middle of a form line (`__|__`). Markdown takes them for closing ones as soon as a word stands in front of them. They
 * stay `plainMarkers` while the text around them changes.
 */
export const findPlainMarkers = (previous: string, next: string, {openFormat, plainMarkers}: {openFormat?: number | undefined; plainMarkers?: number | undefined} = {}): number | undefined => {
    const {inserted, removed, start} = textChange(previous, next);
    const end = start + removed;
    const shift = inserted.length - removed;
    const isOpening = BEFORE_OPENING.test(previous.charAt(end - 1)) && OPENING.test(previous.slice(end, end + 5));

    if (end !== openFormat && (isOpening || previous.slice(Math.max(0, end - 2), end + 2) === '____')) {
        return end + shift;
    }

    if (plainMarkers === undefined || (start < plainMarkers && plainMarkers < end)) {
        return undefined;
    }

    return end <= plainMarkers ? plainMarkers + shift : plainMarkers;
};

/**
 * Finds the format that a change of the text leaves with a space at its end, where markdown does not count its markers:
 * typing a space turns `**bold**` into `**bold **`. Only what was a format before the change is one, so no other text
 * with markers in it is taken for one. Returns the offset of its closing markers for `MarkdownSpanOptions.openFormat`;
 * `options` name the one that was open before, `plainMarkers` markers of the new text that end none.
 */
export const findOpenFormat = (previous: string, next: string, options: MarkdownSpanOptions = {}, plainMarkers?: number): number | undefined => {
    const {openFormat, ...plainOptions} = options;
    const {inserted, removed, start} = textChange(previous, next);
    const shift = inserted.length - removed;
    const isOpen = (end: number): boolean => isSpace(next.charAt(end - 1)) && isFormatMarker(next.charAt(end)) && findSafeEdge(next, end, 'end', {...plainOptions, openFormat: end}) !== null;
    const changed = skipSpaces(next, start + inserted.length, 1);
    const before = changed - shift;
    // With a space at its end already, only the open format was one. This spares reading the text for most keys.
    const wasFormat = isFormatMarker(next.charAt(changed)) && changed !== plainMarkers && (before === openFormat || !isSpace(previous.charAt(before - 1)));

    if (wasFormat && isOpen(changed) && findSafeEdge(previous, before, 'end', options)) {
        return changed;
    }

    if (openFormat === undefined) {
        return undefined;
    }

    // The change is somewhere else: in front of the markers, behind them, or on both sides.
    const isBehind = openFormat <= start;
    const carried = isBehind || openFormat >= start + removed ? openFormat + (isBehind ? 0 : shift) : findBetweenMarkers(previous, next, openFormat);

    return carried !== null && isOpen(carried) ? carried : undefined;
};

/** Whether a caret is in the format of `openFormat`, or between its closing markers. */
export const isInOpenFormat = (value: string, caret: number, openFormat: number, options: MarkdownSpanOptions = {}): boolean => {
    const edge = findEdge(value, openFormat, 'end', {...options, openFormat});

    return edge !== null && edge.innermost.start < caret && caret < edge.outside;
};

/** Moves the space at the end of the format of `openFormat` behind its markers, so that they count: `**bold **` becomes `**bold** `. Null when they would not count there either. */
export const closeFormat = (value: string, selection: MarkdownSelection, openFormat: number, options: MarkdownSpanOptions = {}): MarkdownCommandResult | null => {
    const edge = findEdge(value, openFormat, 'end', {...options, openFormat});

    if (!edge) {
        return null;
    }

    const {outermost, outside} = edge;
    const text = skipSpaces(value, openFormat, -1);
    const spaces = openFormat - text;
    const closed = value.slice(0, text) + value.slice(openFormat, outside) + value.slice(text, openFormat) + value.slice(outside);

    if (findEdge(closed, text, 'end', {...options, openFormat: undefined})?.outside !== outside - spaces) {
        return null;
    }

    const move = (offset: number): number => {
        if (offset <= text || offset >= outside) {
            return offset;
        }

        return offset > openFormat ? offset - spaces : offset + (outside - openFormat);
    };
    const {end, start} = selection;

    if (start === end) {
        return {selection: {end: move(end), start: move(end)}, value: closed};
    }

    // Selected text of the format is selected without the space and the markers, which the next button would cut through.
    if (start > outermost.start && start < text) {
        return {selection: {end: end < outside ? Math.min(end, text) : end, start}, value: closed};
    }

    return {selection: {end: end < openFormat ? move(end) : Math.max(end, outside), start: start === text ? outside - spaces : move(start)}, value: closed};
};

/** Takes a caret at an edge of a marked text out of its markers, at the end of an open format together with the space. Null for any other caret, and behind opening markers when `isTyped`: then they were typed, or the text between them and others was deleted, a moment ago. */
export const leaveFormat = (value: string, caret: number, isTyped: boolean, options: MarkdownSpanOptions = {}): MarkdownCommandResult | null => {
    const {openFormat} = options;

    if (openFormat !== undefined && caret <= openFormat && caret >= skipSpaces(value, openFormat, -1)) {
        return closeFormat(value, {end: openFormat, start: openFormat}, openFormat, options);
    }

    // Most carets are not beside a marker: they need no look at the spans.
    const end = /^[*_~+`\]]$/.test(value.charAt(caret)) ? findSafeEdge(value, caret, 'end', options) : null;
    const edge = end ?? (!isTyped && /^[*_~+`[]$/.test(value.charAt(caret - 1)) ? findSafeEdge(value, caret, 'start', options) : null);

    return edge && {selection: {end: edge.outside, start: edge.outside}, value};
};

/** Takes the empty format a button has just inserted away, with the caret in its place. */
export const removePlaceholder = (value: string, {end, start}: MarkdownSelection, options: MarkdownSpanOptions = {}): MarkdownCommandResult | null => {
    const opening = findEdge(value, start, 'start', options)?.outermost;
    const closing = findEdge(value, end, 'end', options)?.outermost;

    if (!opening || !closing) {
        return null;
    }

    // One of them can go on around other text.
    const from = Math.max(opening.start, closing.start);

    return {selection: {end: from, start: from}, value: value.slice(0, from) + value.slice(Math.min(opening.end, closing.end))};
};

/** Where the space goes that is typed over the placeholder of a format button: in front of the markers, as `Hello** world**` is not bold. Null at the start of a paragraph or table cell, where no space belongs. */
export const findLeadingSpace = (value: string, placeholder: number, options: MarkdownSpanOptions = {}): number | null => {
    const outside = isFormatMarker(value.charAt(placeholder - 1)) ? findEdge(value, placeholder, 'start', options)?.outside : undefined;

    if (outside === undefined || value.charAt(outside - 1) === value.charAt(outside)) {
        return null;
    }

    return buildInlineRanges(value, options).some(range => range.start < outside && outside < range.end) ? outside : null;
};
