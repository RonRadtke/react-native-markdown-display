import {isPunctuation} from '../utils/markdownSpans';

import type {MarkdownCommandResult, MarkdownInlineFormat, MarkdownSelection} from '../types';
import type {MarkdownSpan, MarkdownSpanType} from '../utils/markdownSpans';

/** Spans whose content is markdown again, so a format can start or end inside them. */
const CONTAINERS: ReadonlySet<MarkdownSpanType> = new Set(['bold', 'italic', 'underline', 'strikethrough', 'link']);

/** Spans no marker may be written into. */
const ATOMS: ReadonlySet<MarkdownSpanType> = new Set(['inline-code', 'image', 'autolink', 'escape', 'entity']);

const isInline = ({type}: MarkdownSpan): boolean => CONTAINERS.has(type) || ATOMS.has(type);

/** Characters a marker beside them would merge with. */
const isMarkerCharacter = (character: string): boolean => /[*_~+]/.test(character);

/** Replaces `removed` characters at `at` by `inserted`. */
interface Edit {
    at: number;
    inserted: string;
    removed: number;
}

/** The selection without white space and markers at its edges, so that `[**bold** ]` counts as its text. */
const readTarget = (value: string, selection: MarkdownSelection, spans: readonly MarkdownSpan[]): MarkdownSelection => {
    const text = value.slice(selection.start, selection.end);
    let start = selection.start + text.length - text.trimStart().length;
    let end = selection.end - (text.length - text.trimEnd().length);

    // Outer spans come first, so nested markers are skipped one after the other.
    for (const span of spans) {
        if (CONTAINERS.has(span.type) || span.type === 'inline-code') {
            start = start >= span.start && start < span.contentStart ? span.contentStart : start;
            end = end > span.contentEnd && end <= span.end ? span.contentEnd : end;
        }
    }

    return start < end ? {end, start} : selection;
};

/** The innermost span of a format that contains the whole selection. */
const findFormat = (spans: readonly MarkdownSpan[], {end, start}: MarkdownSelection, format: MarkdownInlineFormat): MarkdownSpan | undefined => spans.filter(span => span.type === format && span.contentStart <= start && end <= span.contentEnd).pop();

/** The selection extended over code, images and the like that it only touches. */
const coverAtoms = (spans: readonly MarkdownSpan[], {end, start}: MarkdownSelection): MarkdownSelection => {
    const touched = spans.filter(span => ATOMS.has(span.type) && span.end > start && span.start < end);

    return {end: Math.max(end, ...touched.map(span => span.end)), start: Math.min(start, ...touched.map(span => span.start))};
};

/** Whether the whole selection has a format, so that the format's button takes it off. */
export const hasInlineFormat = (value: string, spans: readonly MarkdownSpan[], selection: MarkdownSelection, format: MarkdownInlineFormat): boolean => findFormat(spans, readTarget(value, selection, spans), format) !== undefined;

const removeMarkers = (span: MarkdownSpan): Edit[] => [
    {at: span.start, inserted: '', removed: span.contentStart - span.start},
    {at: span.contentEnd, inserted: '', removed: span.end - span.contentEnd},
];

type EdgeKind = 'punctuation' | 'space' | 'word';

/** Reads the characters beside an offset as the text will be without the removed markers. */
const createEdgeReader = (value: string, spans: readonly MarkdownSpan[], removals: readonly Edit[]): {after: (offset: number) => EdgeKind; before: (offset: number) => EdgeKind} => {
    const quoteMarkers = spans.filter(({type}) => type === 'quote-marker');
    const kindAt = (offset: number): EdgeKind => {
        const code = value.codePointAt(offset);

        // No marker may stand beside the `>` of a quoted line or after the backslash of a hard line break either.
        if (code === undefined || /\s/.test(String.fromCodePoint(code)) || (value[offset] === '\\' && /[\r\n]/.test(value[offset + 1] ?? '')) || quoteMarkers.some(({end, start}) => start <= offset && offset < end)) {
            return 'space';
        }

        return isPunctuation(code) ? 'punctuation' : 'word';
    };
    const after = (offset: number): EdgeKind => {
        const removal = removals.find(({at, removed}) => at === offset && removed > 0);

        return removal ? after(offset + removal.removed) : kindAt(offset);
    };
    const before = (offset: number): EdgeKind => {
        const removal = removals.find(({at, removed}) => at + removed === offset && removed > 0);

        if (removal) {
            return before(removal.at);
        }

        return offset === 0 ? 'space' : kindAt(/[\uDC00-\uDFFF]/.test(value[offset - 1]!) ? offset - 2 : offset - 1);
    };

    return {after, before};
};

/**
 * Puts markers around the text from `from` to `to`. A link or another format that lies only partly in it gets a pair
 * of its own inside, so markers never overlap.
 */
const wrapRange = (value: string, spans: readonly MarkdownSpan[], removals: readonly Edit[], from: number, to: number, [open, close]: readonly [string, string]): Edit[] => {
    const edits: Edit[] = [];
    const {after, before} = createEdgeReader(value, spans, removals);

    /** Wraps a piece that holds only whole spans, without the characters at its edges a marker cannot stand beside. */
    const wrapPiece = (pieceStart: number, pieceEnd: number): void => {
        let start = pieceStart;
        let end = pieceEnd;
        const whole = spans.filter(span => isInline(span) && span.start >= pieceStart && span.end <= pieceEnd);

        for (; start < end; ) {
            const nested = whole.find(span => span.start === start);

            if (after(start) !== 'space' && !(after(start) === 'punctuation' && before(start) === 'word') && (nested || !isMarkerCharacter(value[start]!))) {
                break;
            }

            start = nested?.end ?? start + (value.codePointAt(start)! > 0xffff ? 2 : 1);
        }

        for (; start < end; ) {
            const nested = whole.find(span => span.end === end);

            if (before(end) !== 'space' && !(before(end) === 'punctuation' && after(end) === 'word') && (nested || !isMarkerCharacter(value[end - 1]!))) {
                break;
            }

            end = nested?.start ?? end - (/[\uDC00-\uDFFF]/.test(value[end - 1]!) ? 2 : 1);
        }

        if (start < end) {
            // `_` is no marker beside a word character.
            const inWord = open.startsWith('_') && (before(start) === 'word' || after(end) === 'word');

            edits.push({at: start, inserted: inWord ? open.replace(/_/g, '*') : open, removed: 0}, {at: end, inserted: inWord ? close.replace(/_/g, '*') : close, removed: 0});
        }
    };

    let start = from;

    for (const span of spans) {
        const isPartial = isInline(span) && span.end > start && span.start < to && (span.start < start || span.end > to) && !(span.contentStart <= start && to <= span.contentEnd);

        if (isPartial) {
            wrapPiece(start, Math.max(start, span.start));
            edits.push(
                ...wrapRange(
                    value,
                    spans.filter(inner => inner.start >= span.contentStart && inner.end <= span.contentEnd),
                    removals,
                    Math.max(start, span.contentStart),
                    Math.min(to, span.contentEnd),
                    [open, close],
                ),
            );
            start = Math.max(start, span.end);
        }
    }

    wrapPiece(start, to);

    return edits;
};

const applyEdits = (value: string, selection: MarkdownSelection, edits: readonly Edit[]): MarkdownCommandResult => {
    const sorted = [...edits].sort((left, right) => left.at - right.at);
    // Markers written at an edge of the selection stay outside it.
    const move = (offset: number, isStart: boolean): number => sorted.reduce((moved, {at, inserted, removed}) => (at < offset || (at === offset && isStart) ? moved + inserted.length - Math.min(removed, offset - at) : moved), offset);
    let text = '';
    let position = 0;

    for (const {at, inserted, removed} of sorted) {
        text += value.slice(position, at) + inserted;
        position = Math.max(position, at + removed);
    }

    const start = move(selection.start, true);

    return {selection: {end: Math.max(start, move(selection.end, false)), start}, value: text + value.slice(position)};
};

/** The text without the markers of its inline formats. */
const readVisibleText = (value: string, spans: readonly MarkdownSpan[]): string => applyEdits(value, {end: 0, start: 0}, spans.filter(isInline).flatMap(removeMarkers)).value;

/** Takes a format off the target, or off its whole span for a caret. */
const removeFormat = (value: string, spans: readonly MarkdownSpan[], span: MarkdownSpan, target: MarkdownSelection, selection = target): MarkdownCommandResult => {
    const removals = removeMarkers(span);
    const inner = spans.filter(other => other !== span && other.start >= span.contentStart && other.end <= span.contentEnd);
    const {end, start} = coverAtoms(inner, target);
    const markers = [value.slice(span.start, span.contentStart), value.slice(span.contentEnd, span.end)] as const;

    return applyEdits(value, selection, [...removals, ...wrapRange(value, inner, removals, span.contentStart, start, markers), ...wrapRange(value, inner, removals, end, span.contentEnd, markers)]);
};

/** Extends a format to a target that has it in part; null when the target reaches into another block. */
const extendFormat = (value: string, spans: readonly MarkdownSpan[], touched: readonly [MarkdownSpan, ...MarkdownSpan[]], target: MarkdownSelection): MarkdownCommandResult | null => {
    const [first] = touched;
    const inner = spans.filter(span => !touched.includes(span));
    const covered = coverAtoms(inner, target);
    const from = Math.min(covered.start, first.contentStart);
    const to = Math.max(covered.end, ...touched.map(({contentEnd}) => contentEnd));

    if (/[\r\n][\s>]*[\r\n]/.test(value.slice(from, to)) || spans.some(span => !isInline(span) && span.type !== 'quote-marker' && ((span.start > from && span.start < to) || (span.end > from && span.end < to)))) {
        return null;
    }

    const removals = touched.flatMap(removeMarkers);

    return applyEdits(value, target, [...removals, ...wrapRange(value, inner, removals, from, to, [value.slice(first.start, first.contentStart), value.slice(first.contentEnd, first.end)])]);
};

/**
 * Switches a format the text already has: takes it off a selection that has it as a whole (off the whole span for a
 * caret), or extends it to a selection that has it in part. Null when the format does not touch the selection, so
 * that markers are simply added.
 */
export const toggleInlineFormat = (value: string, selection: MarkdownSelection, format: MarkdownInlineFormat, parse: (value: string) => readonly MarkdownSpan[]): MarkdownCommandResult | null => {
    const spans = parse(value);
    const target = readTarget(value, selection, spans);
    const formatted = findFormat(spans, target, format);
    const text = readVisibleText(value, spans);

    // Markers in the middle of a word or beside others can pair up differently than meant, so every result is read again.
    const isAsMeant = (result: MarkdownCommandResult): boolean => {
        const parsed = parse(result.value);

        return readVisibleText(result.value, parsed) === text && !(formatted && hasInlineFormat(result.value, parsed, result.selection, format));
    };

    if (formatted) {
        const whole = removeFormat(value, spans, formatted, {end: formatted.contentEnd, start: formatted.contentStart}, target);
        const part = target.start === target.end ? whole : removeFormat(value, spans, formatted, target);

        return isAsMeant(part) ? part : whole;
    }

    const [first, ...others] = spans.filter(span => span.type === format && span.start < target.end && span.end > target.start);
    const extended = first ? extendFormat(value, spans, [first, ...others], target) : null;

    return extended && !isAsMeant(extended) ? {selection, value} : extended;
};
