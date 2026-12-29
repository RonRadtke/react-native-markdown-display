import {PLACEHOLDER} from './formatMarkdown';
import {buildInlineRanges, buildMarkdownSpans, codePointBefore, isPunctuation} from '../utils/markdownSpans';

import type {MarkdownCommandResult, MarkdownInlineFormat, MarkdownSelection} from '../types';
import type {Interval, MarkdownSpan, MarkdownSpanOptions, MarkdownSpanType} from '../utils/markdownSpans';

const MARKERS: Record<MarkdownInlineFormat, string> = {bold: '**', 'inline-code': '`', italic: '_', strikethrough: '~~', underline: '++'};

const FORMATS: readonly MarkdownInlineFormat[] = ['bold', 'italic', 'underline', 'strikethrough', 'inline-code'];

/** Spans whose content is markdown again, so a format can start or end inside them. */
const CONTAINERS: ReadonlySet<MarkdownSpanType> = new Set(['bold', 'italic', 'underline', 'strikethrough', 'link']);

/** Spans no marker may be written into, so they get a format as a whole. */
const ATOMS: ReadonlySet<MarkdownSpanType> = new Set(['inline-code', 'image', 'autolink', 'escape', 'entity']);

/** How often a change that reads differently than meant is planned anew. */
const MAX_ROUNDS = 8;

/** Text read as one piece of inline markdown: a paragraph, a heading or a table cell, without its block markers. */
interface Passage extends Interval {
    quoteMarkers: MarkdownSpan[];
    spans: MarkdownSpan[];
}

interface Reading {
    /** The block structure in short, to notice an edit that changes it. */
    blocks: string;
    passages: Passage[];
}

/** The selected part of a passage. Its edges are never inside a marker, a code span or the like. */
interface Target extends Interval {
    index: number;
    passage: Passage;
}

/** Replaces `removed` characters at `at` by `inserted`. */
interface Edit {
    at: number;
    inserted: string;
    removed: number;
}

interface Change {
    edits: Edit[];
    /** The ranges of code that become markdown again. */
    opened: Interval[];
    /** Where backslashes keep the text from becoming a block marker. */
    escaped: number[];
    /** The ranges that get markers. */
    pieces: Interval[];
    /** The spans that lose their markers. */
    removed: readonly MarkdownSpan[];
}

/** How a change is made; the plain way first, the others where its result would not read as meant. */
interface Plan {
    /** No marker stands between two characters of punctuation, which other markers are, too. */
    isNarrow?: boolean;
    /** `*` instead of `_` and the other way round; text such as `exports.*` would pair up with the usual marker. */
    isSwapped?: boolean;
    /** The format is taken off the whole span. */
    isWhole?: boolean;
}

const PLANS_TO_ADD: readonly Plan[] = [{}, {isSwapped: true}, {isNarrow: true}, {isNarrow: true, isSwapped: true}];
const PLANS_TO_REMOVE: readonly Plan[] = [...PLANS_TO_ADD, {isWhole: true}];

const NO_CHANGE: Change = {edits: [], escaped: [], opened: [], pieces: [], removed: []};

const read = (value: string, options: MarkdownSpanOptions): Reading => {
    const passages: Passage[] = buildInlineRanges(value, options).map(range => ({...range, quoteMarkers: [], spans: []}));
    let blocks = '';
    let imageEnd = 0;
    let index = 0;

    for (const span of buildMarkdownSpans(value, options)) {
        while (index < passages.length && passages[index]!.end <= span.start) {
            index += 1;
        }

        const passage = passages[index];
        const isInside = passage !== undefined && passage.start <= span.start;

        if (!CONTAINERS.has(span.type) && !ATOMS.has(span.type)) {
            blocks += `${span.type}${span.level ?? ''} `;

            if (isInside && span.type === 'quote-marker') {
                passage.quoteMarkers.push(span);
            } else if (passage && span.type === 'list-item' && passage.start === span.contentStart) {
                // The box of a task item stays in front of the text like the list marker.
                passage.start += /^\[[ xX]\](?:[ \t]+|$)/.exec(value.slice(passage.start, passage.end))?.[0].length ?? 0;
            }
        } else if (isInside && span.start >= imageEnd) {
            // The formats in the description of an image are never shown.
            imageEnd = span.type === 'image' ? span.end : imageEnd;
            // A reference link such as `[docs]` is found by its text, so it takes no markers inside, like an autolink.
            passage.spans.push(span.type === 'link' && /^\](?:\[\])?$/.test(value.slice(span.contentEnd, span.end)) ? {...span, type: 'autolink'} : span);
        }
    }

    return {blocks, passages};
};

const markersOf = (span: MarkdownSpan): Interval[] => [
    {end: span.contentStart, start: span.start},
    {end: span.end, start: span.contentEnd},
];

const removeMarkers = (span: MarkdownSpan): Edit[] => markersOf(span).map(({end, start}) => ({at: start, inserted: '', removed: end - start}));

/** The text of a range without the hidden parts of it. */
const cut = (value: string, {end, start}: Interval, hidden: readonly Interval[]): string => {
    let position = start;
    let text = '';

    for (const range of [...hidden].sort((left, right) => left.start - right.start)) {
        text += value.slice(position, Math.max(position, Math.min(range.start, end)));
        position = Math.max(position, range.end);
    }

    return text + value.slice(position, Math.max(position, end));
};

const isContainer = ({type}: MarkdownSpan): boolean => CONTAINERS.has(type);

/** The parts of a range its reader does not see. */
const hiddenIn = (passage: Passage, {end, start}: Interval): Interval[] => [...passage.quoteMarkers, ...passage.spans.filter(span => span.end > start && span.start < end && (isContainer(span) || span.type === 'escape')).flatMap(markersOf)];

/** The part of a selection in a passage, with its edges moved off spaces and out of markers and code; null when it holds no text. */
const fit = (value: string, passage: Passage, index: number, selection: MarkdownSelection, format: MarkdownInlineFormat): Target | null => {
    const {quoteMarkers, spans} = passage;
    // Code is entered only to take the code format off a part of it.
    const isOpen = (span: MarkdownSpan): boolean => isContainer(span) || span.type === format;
    let end = Math.min(selection.end, passage.end);
    let start = Math.max(selection.start, passage.start);
    // An edge takes up to four steps past a span: into it, over the spaces in it, out of it and over the spaces behind it. The limit keeps marks that overlap from moving it back and forth forever.
    const limit = 4 * (spans.length + quoteMarkers.length + 1);

    for (let last = -1, moves = 0; last !== start && start < end && moves < limit; moves += 1) {
        last = start;
        const span = spans.find(other => (other.start < start || (other.start === start && other.type === format)) && start < other.end && (start < other.contentStart || start >= other.contentEnd || !isOpen(other)));
        const quoteMarker = quoteMarkers.find(other => other.start <= start && start < other.end);

        if (span) {
            start = start >= span.contentEnd ? span.end : isOpen(span) ? span.contentStart : span.start;
        } else {
            start = quoteMarker?.end ?? start + /^\s*/.exec(value.slice(start, end))![0].length;
        }
    }

    for (let last = -1, moves = 0; last !== end && start < end && moves < limit; moves += 1) {
        last = end;
        const span = spans.find(other => other.start < end && (end < other.end || (end === other.end && other.type === format)) && (end <= other.contentStart || end > other.contentEnd || !isOpen(other)));
        const quoteMarker = quoteMarkers.find(other => other.start < end && end <= other.end);

        if (span) {
            end = end <= span.contentStart ? span.start : isOpen(span) ? span.contentEnd : span.end;
        } else {
            end = quoteMarker?.start ?? start + value.slice(start, end).trimEnd().length;
        }
    }

    const target = {end, index, passage, start};

    return start < end && /\S/.test(cut(value, target, hiddenIn(passage, target))) ? target : null;
};

const readTargets = (value: string, {passages}: Reading, selection: MarkdownSelection, format: MarkdownInlineFormat): Target[] => passages.flatMap((passage, index) => (passage.start < selection.end && passage.end > selection.start ? (fit(value, passage, index, selection, format) ?? []) : []));

const spansOfFormat = ({end, passage, start}: Target, format: MarkdownInlineFormat): MarkdownSpan[] => passage.spans.filter(span => span.type === format && span.contentStart < end && span.contentEnd > start);

type EdgeKind = 'punctuation' | 'space' | 'word';

/** Reads the characters beside an offset as the text will be without the removed markers. */
const createEdgeReader = (value: string, {end: passageEnd, quoteMarkers, start: passageStart}: Passage, removals: readonly Edit[]): {after: (offset: number) => EdgeKind; before: (offset: number) => EdgeKind} => {
    const kindAt = (offset: number): EdgeKind => {
        const code = value.codePointAt(offset)!;

        // No marker may stand beside the `>` of a quoted line or after the backslash of a hard line break either.
        if (/\s/.test(String.fromCodePoint(code)) || (value[offset] === '\\' && /[\r\n]/.test(value[offset + 1] ?? '')) || quoteMarkers.some(({end, start}) => start <= offset && offset < end)) {
            return 'space';
        }

        return isPunctuation(code) ? 'punctuation' : 'word';
    };
    const after = (offset: number): EdgeKind => {
        const removal = removals.find(({at, removed}) => at === offset && removed > 0);

        if (removal) {
            return after(offset + removal.removed);
        }

        return offset >= passageEnd ? 'space' : kindAt(offset);
    };
    const before = (offset: number): EdgeKind => {
        const removal = removals.find(({at, removed}) => at + removed === offset && removed > 0);

        if (removal) {
            return before(removal.at);
        }

        return offset <= passageStart ? 'space' : kindAt(/[\uDC00-\uDFFF]/.test(value[offset - 1]!) ? offset - 2 : offset - 1);
    };

    return {after, before};
};

/** Markers for a code span: more backticks than the code has in a row, with spaces between them and a backtick of the code. */
const createCodeMarkers = (code: string): [string, string] => {
    const fence = '`'.repeat(Math.max(0, ...(code.match(/`+/g) ?? []).map(run => run.length)) + 1);
    const space = /^`|`$/.test(code) ? ' ' : '';

    return [fence + space, space + fence];
};

/** The markers of a format, written as those of the span they replace. */
const markersOfFormat = (value: string, format: MarkdownInlineFormat, like: MarkdownSpan | undefined, {isSwapped}: Plan): [string, string] => {
    const [open, close] = like ? [value.slice(like.start, like.contentStart), value.slice(like.contentEnd, like.end)] : [MARKERS[format], MARKERS[format]];
    const swap = (marker: string): string => marker.replace(/[*_]/g, character => (character === '*' ? '_' : '*'));

    return isSwapped ? [swap(open), swap(close)] : [open, close];
};

/**
 * Puts markers around the text from `from` to `to`. A link or another format that lies only partly in it gets a pair
 * of its own inside, so markers never overlap.
 */
const wrap = (value: string, passage: Passage, removed: readonly MarkdownSpan[], {end: to, start: from}: Interval, format: MarkdownInlineFormat, plan: Plan, like?: MarkdownSpan): Pick<Change, 'edits' | 'pieces'> => {
    const edits: Edit[] = [];
    const pieces: Interval[] = [];
    const [open, close] = markersOfFormat(value, format, like, plan);
    const {after, before} = createEdgeReader(value, passage, removed.flatMap(removeMarkers));
    /** Whether a marker can have punctuation on its inner side with this on its outer side. */
    const isFree = (outer: EdgeKind): boolean => outer === 'space' || (outer === 'punctuation' && !plan.isNarrow);
    const canOpen = (offset: number): boolean => after(offset) === 'word' || (after(offset) === 'punctuation' && isFree(before(offset)));
    const canClose = (offset: number): boolean => before(offset) === 'word' || (before(offset) === 'punctuation' && isFree(after(offset)));
    /** A literal character that would merge with the marker beside it; `_` gives way to `*` instead. */
    const isMarkerCharacter = (offset: number): boolean => value[offset] === open[0] && open[0] !== '_';

    const wrapInside = (spans: readonly MarkdownSpan[], span: MarkdownSpan, start: number, end: number): void =>
        wrapRange(
            spans.filter(inner => inner.start >= span.contentStart && inner.end <= span.contentEnd),
            Math.max(start, span.contentStart),
            Math.min(end, span.contentEnd),
        );

    /** Wraps a range that holds only whole spans, without the characters at its edges a marker cannot stand beside. */
    const wrapPiece = (spans: readonly MarkdownSpan[], pieceStart: number, pieceEnd: number): void => {
        const whole = spans.filter(span => span.start >= pieceStart && span.end <= pieceEnd);
        let end = pieceEnd;
        let start = pieceStart;

        while (start < end) {
            const nested = whole.find(span => span.start === start);

            if (format === 'inline-code' ? after(start) !== 'space' : canOpen(start) && (nested || !isMarkerCharacter(start))) {
                break;
            }

            if (nested && isContainer(nested)) {
                wrapInside(whole, nested, start, end);
            }

            start = nested?.end ?? start + (value.codePointAt(start)! > 0xffff ? 2 : 1);
        }

        while (start < end) {
            const nested = whole.find(span => span.end === end);

            if (format === 'inline-code' ? before(end) !== 'space' : canClose(end) && (nested || !isMarkerCharacter(end - 1))) {
                break;
            }

            if (nested && isContainer(nested)) {
                wrapInside(whole, nested, start, end);
            }

            end = nested?.start ?? end - (/[\uDC00-\uDFFF]/.test(value[end - 1]!) ? 2 : 1);
        }

        if (start < end) {
            // `_` is no marker beside a word character or another `_`.
            const isStar = open.startsWith('_') && (before(start) === 'word' || after(end) === 'word' || value[start] === '_' || value[end - 1] === '_');
            const [opener, closer] = format === 'inline-code' ? createCodeMarkers(cut(value, {end, start}, removed.flatMap(markersOf))) : [isStar ? open.replace(/_/g, '*') : open, isStar ? close.replace(/_/g, '*') : close];

            edits.push({at: start, inserted: opener, removed: 0}, {at: end, inserted: closer, removed: 0});
            pieces.push({end, start});
        }
    };

    const wrapRange = (spans: readonly MarkdownSpan[], rangeStart: number, rangeEnd: number): void => {
        let start = rangeStart;

        for (const span of spans) {
            const isPartial = isContainer(span) && span.end > start && span.start < rangeEnd && (span.start < start || span.end > rangeEnd) && !(span.contentStart <= start && rangeEnd <= span.contentEnd);

            if (isPartial) {
                wrapPiece(spans, start, Math.max(start, span.start));
                wrapInside(spans, span, start, rangeEnd);
                start = Math.max(start, span.end);
            }
        }

        wrapPiece(spans, start, rangeEnd);
    };

    const isRemoved = new Set(removed);

    wrapRange(
        passage.spans.filter(span => !isRemoved.has(span)),
        from,
        to,
    );

    return {edits, pieces: pieces.sort((left, right) => left.start - right.start)};
};

/** The text of a range outside the formatted parts of it. Spaces do not count. */
const textOutside = (value: string, passage: Passage, {end, start}: Interval, formatted: readonly Interval[]): string => cut(value, {end, start}, [...formatted, ...hiddenIn(passage, {end, start})]).replace(/\s+/g, '');

/** Gives a target the format, in one run with the formatted text it overlaps or touches. */
const addFormat = (value: string, target: Target, format: MarkdownInlineFormat, plan: Plan): Change => {
    const {passage} = target;
    const missing = textOutside(value, passage, target, spansOfFormat(target, format));

    if (missing === '') {
        return NO_CHANGE;
    }

    const {after, before} = createEdgeReader(value, passage, []);
    let {end, start} = target;

    // Words of one format are joined with the spaces between them, except code, where the space would show.
    while (format !== 'inline-code' && start > passage.start && before(start) === 'space') {
        start -= 1;
    }

    while (format !== 'inline-code' && end < passage.end && after(end) === 'space') {
        end += 1;
    }

    const removed = passage.spans.filter(span => span.type === format && span.end >= start && span.start <= end);
    const range = {end: Math.max(target.end, ...removed.map(span => span.contentEnd)), start: Math.min(target.start, ...removed.map(span => span.contentStart))};
    const {edits, pieces} = wrap(value, passage, removed, range, format, plan, removed[0]);

    // Punctuation no marker can stand beside is left out, which may leave nothing to change.
    const isGain = textOutside(value, passage, target, pieces) !== missing && removed.every(({contentEnd, contentStart}) => textOutside(value, passage, {end: contentEnd, start: contentStart}, pieces) === '');

    return isGain ? {...NO_CHANGE, edits: [...removed.flatMap(removeMarkers), ...edits], pieces, removed} : NO_CHANGE;
};

/** Whether the button of a format takes it off: nothing in the targets is left to get it. */
const isFormatted = (value: string, targets: readonly Target[], format: MarkdownInlineFormat, plan: Plan = {}): boolean => targets.some(target => spansOfFormat(target, format).length > 0) && targets.every(target => addFormat(value, target, format, plan) === NO_CHANGE);

/** Where a backslash keeps the text of a span from starting a block without the markers of the span, as in `**1. Title**`; -1 when it needs none. */
const findBlockMarker = (value: string, {contentEnd, contentStart, end, start}: MarkdownSpan): number => {
    const isBlockStart = /^(?:[ \t>]|(?:[-+*]|\d{1,9}[.)])[ \t])*$/.test(value.slice(value.lastIndexOf('\n', start - 1) + 1, start));
    const marker = isBlockStart ? /^(?:>|(?:[-+*]|#{1,6}|(\d{1,9})[.)])(?:\s|$))/.exec(value.slice(contentStart, contentEnd) + value.slice(end, end + 1)) : null;

    return marker ? contentStart + (marker[1]?.length ?? 0) : -1;
};

/** Takes the format off a target; the text beside the target keeps it unless the plan takes the whole span. */
const removeFormat = (value: string, target: Target, format: MarkdownInlineFormat, plan: Plan): Change => {
    const removed = spansOfFormat(target, format);
    const change: Change = {edits: removed.flatMap(removeMarkers), escaped: [], opened: [], pieces: [], removed};
    let outerEnd = -1;

    for (const span of removed) {
        if (span.start < outerEnd) {
            continue;
        }

        const start = plan.isWhole ? span.contentStart : Math.max(span.contentStart, target.start);
        const end = plan.isWhole ? span.contentEnd : Math.min(span.contentEnd, target.end);

        outerEnd = span.end;

        for (const rest of [
            {end: start, start: span.contentStart},
            {end: span.contentEnd, start: end},
        ]) {
            if (rest.start < rest.end) {
                const {edits, pieces} = wrap(value, target.passage, removed, rest, format, plan, span);

                change.edits.push(...edits);
                change.pieces.push(...pieces);
            }
        }

        const marker = start === span.contentStart ? findBlockMarker(value, span) : -1;

        if (marker !== -1) {
            change.escaped.push(marker);
        }

        if (format === 'inline-code') {
            change.opened.push({end, start: Math.max(start, marker + 1)});
        }
    }

    change.edits.push(...change.escaped.map(at => ({at, inserted: '\\', removed: 0})));

    return change;
};

const applyEdits = (value: string, edits: readonly Edit[]): string => {
    let position = 0;
    let text = '';

    for (const {at, inserted, removed} of edits) {
        text += value.slice(position, at) + inserted;
        position = Math.max(position, at + removed);
    }

    return text + value.slice(position);
};

/** Where an offset is after the edits. A marker written at an edge of a range stays outside it. */
const move = (edits: readonly Edit[], offset: number, isStart: boolean): number => edits.reduce((moved, {at, inserted, removed}) => (at < offset || (at === offset && isStart) ? moved + inserted.length - Math.min(removed, offset - at) : moved), offset);

const isWithin = (ranges: readonly Interval[], {end, start}: Interval): boolean => ranges.some(range => range.start <= start && end <= range.end);

/** What the reader of a passage sees: its text and the extent of every format in it. */
const describe = (value: string, {end, start}: Interval, spans: readonly Pick<MarkdownSpan, 'contentEnd' | 'contentStart' | 'type'>[], hidden: readonly Interval[]): string => {
    // First marks the hidden characters, then counts the shown ones before each offset.
    const shownBefore = new Int32Array(end - start + 1);
    let shown = 0;

    hidden.forEach(range => shownBefore.fill(1, range.start - start, range.end - start));
    shownBefore.forEach((isHidden, index) => {
        shownBefore[index] = shown;
        shown += 1 - isHidden;
    });

    return [cut(value, {end, start}, hidden), ...spans.map(({contentEnd, contentStart, type}) => `${type} ${shownBefore[contentStart - start]} ${shownBefore[contentEnd - start]}`).sort()].join('\n');
};

/** The targets whose passages do not read as their changes mean them. */
const findWrong = (value: string, result: string, before: Reading, after: Reading, targets: readonly Target[], changes: readonly Change[], edits: readonly Edit[], format: MarkdownInlineFormat): number[] => {
    const all = targets.map((_target, index) => index);
    const wrong: number[] = [];
    let current = -1;
    let shift = 0;

    for (let index = 0; index < before.passages.length; index += 1) {
        const passage = before.passages[index]!;
        const parsed = after.passages[index];
        const isTarget = targets[current + 1]?.index === index;

        current += isTarget ? 1 : 0;

        const change = isTarget ? changes[current]! : NO_CHANGE;
        const growth = change.edits.reduce((sum, {inserted, removed}) => sum + inserted.length - removed, 0);

        if (parsed?.start !== passage.start + shift || parsed.end !== passage.end + shift + growth) {
            return current === -1 ? all : [...wrong.filter(other => other !== current), current];
        }

        if (change.edits.length > 0) {
            const opened = change.opened.map(({end, start}) => ({end: move(edits, end, false), start: move(edits, start, true)}));
            const isRemoved = new Set(change.removed);
            const kept = passage.spans.filter(span => !isRemoved.has(span) && !(format === 'inline-code' && isWithin(change.pieces, span)));
            const meant = [...kept, ...change.pieces.map(({end, start}) => ({contentEnd: end, contentStart: start, type: format})), ...change.escaped.map(at => ({contentEnd: at + 1, contentStart: at, type: 'escape' as const}))];
            const found = parsed.spans.filter(span => !isWithin(opened, span));

            if (describe(value, passage, meant, [...kept, ...change.removed].flatMap(markersOf)) !== describe(result, parsed, found, found.flatMap(markersOf))) {
                wrong.push(current);
            }
        }

        shift += growth;
    }

    return wrong.length === 0 && (after.passages.length !== before.passages.length || after.blocks !== before.blocks) ? all : wrong;
};

/** Changes all targets. A change that would not read as meant is replaced by the next of the plans, in the end by none; null when no change is left. */
const changeTargets = (value: string, reading: Reading, targets: readonly Target[], format: MarkdownInlineFormat, options: MarkdownSpanOptions, plans: readonly ((target: Target) => Change)[]): {changes: Change[]; edits: Edit[]; value: string} | null => {
    const attempts = targets.map(() => 0);

    for (let round = 0; round < MAX_ROUNDS; round += 1) {
        const changes = targets.map((target, index) => plans[attempts[index]!]?.(target) ?? NO_CHANGE);
        const edits = changes.flatMap(change => change.edits).sort((left, right) => left.at - right.at);
        const result = applyEdits(value, edits);

        if (edits.length === 0) {
            return null;
        }

        const openFormat = options.openFormat === undefined ? undefined : move(edits, options.openFormat, false);
        const wrong = findWrong(value, result, reading, read(result, {...options, openFormat}), targets, changes, edits, format);

        if (wrong.length === 0) {
            return {changes, edits, value: result};
        }

        wrong.forEach(index => {
            attempts[index]! += 1;
        });
    }

    return null;
};

/** The formats that all text of a selection has, so that their buttons take them off. */
export const getInlineFormats = (value: string, selection: MarkdownSelection, options: MarkdownSpanOptions = {}): MarkdownInlineFormat[] => {
    const reading = read(value, options);

    return FORMATS.filter(format => isFormatted(value, readTargets(value, reading, selection, format), format));
};

/** The innermost span of a format around a caret. */
const findSpanAt = ({passages}: Reading, caret: number, format: MarkdownInlineFormat): MarkdownSpan | undefined => passages.flatMap(({spans}) => spans.filter(({end, start, type}) => type === format && start < caret && caret < end)).pop();

/**
 * Where new text joins the format that ends or starts at a caret, null without one. Markers of its own would touch those
 * of that format, and `**a****b**` does not read as two bold words.
 */
const findJoint = (value: string, {passages}: Reading, caret: number, format: MarkdownInlineFormat): number | null => {
    const spans = passages.flatMap(passage => passage.spans);
    const enter = (edge: 'end' | 'start', inner: 'contentEnd' | 'contentStart', offset: -1 | 0): number | null => {
        let isFound = false;
        let joint = caret;

        // Outer spans come first, so `***a***` leads through the italic text to the bold one. In `**_a_**` and `**~~a.~~**` the text goes into the inner format, too, whose marker would not count between it and a letter or full stop.
        for (const span of spans) {
            const marker = value[joint + offset];
            const isFragile = isContainer(span) && span.type !== 'link' && (marker === '_' || isPunctuation(offset < 0 ? codePointBefore(value, span[inner]) : value.codePointAt(span[inner])!));

            if (span[edge] === joint && (isFound ? isFragile : marker === value[caret + offset])) {
                isFound ||= span.type === format;
                joint = span[inner];
            }
        }

        return isFound ? joint : null;
    };

    return enter('end', 'contentEnd', -1) ?? enter('start', 'contentStart', 0);
};

/**
 * Presses a format button: takes the format off the selected text when all of it has it, off the whole span for a
 * caret, and otherwise gives it to all of it, block by block. Every result is read again and has to show the same text
 * and the same other formats; a selection for which there is no such result stays as it is. A caret beside the format
 * gets the placeholder in it. Null for any other caret and a selection without text, which get the plain command.
 */
export const toggleInlineFormat = (value: string, selection: MarkdownSelection, format: MarkdownInlineFormat, options: MarkdownSpanOptions = {}): MarkdownCommandResult | null => {
    // Who has an underline button uses the syntax, also where the parser of the input was not told.
    const spanOptions = format === 'underline' ? {...options, underline: true} : options;
    const isCaret = selection.start === selection.end;

    if (!isCaret && !/\S/.test(value.slice(selection.start, selection.end))) {
        return null;
    }

    const reading = read(value, spanOptions);
    const span = isCaret ? findSpanAt(reading, selection.start, format) : undefined;

    if (isCaret && !span) {
        const joint = findJoint(value, reading, selection.start, format);

        return joint === null ? null : {selection: {end: joint + PLACEHOLDER.length, start: joint}, value: value.slice(0, joint) + PLACEHOLDER + value.slice(joint)};
    }

    if (span && (selection.start < span.contentStart || selection.start > span.contentEnd)) {
        // A caret between the characters of a marker leaves it, so that nothing is written there.
        const caret = selection.start < span.contentStart ? span.start : span.end;

        return {selection: {end: caret, start: caret}, value};
    }

    const targets = readTargets(value, reading, span ? {end: span.contentEnd, start: span.contentStart} : selection, format);
    const change = (create: typeof removeFormat, plans: readonly Plan[]) =>
        changeTargets(
            value,
            reading,
            targets,
            format,
            spanOptions,
            plans.map(plan => (target: Target) => create(value, target, format, plan)),
        );
    const isOn = isFormatted(value, targets, format);
    const added = isOn ? null : change(addFormat, PLANS_TO_ADD);
    // Text that has as much of the format as it can take loses it, too.
    const isRemoval = isOn || (added === null && isFormatted(value, targets, format, {isNarrow: true}));
    const result = isRemoval ? change(removeFormat, PLANS_TO_REMOVE) : added;

    if (!result) {
        return {selection, value};
    }

    const {changes, edits} = result;
    let {end, start} = isCaret ? selection : {end: targets[targets.length - 1]!.end, start: targets[0]!.start};

    if (!isRemoval) {
        // Punctuation that could not take the format is left out, so that the button finds the format again.
        start = Math.max(start, changes[0]!.pieces[0]?.start ?? start);
        end = Math.min(end, changes[changes.length - 1]!.pieces.slice(-1)[0]?.end ?? end);
    }

    if (isRemoval || format !== 'inline-code') {
        // Code and images change as a whole, but what was selected in them stays selected.
        start = Math.max(start, selection.start);
        end = Math.min(end, selection.end);
    }

    return {selection: {end: move(edits, end, isCaret), start: move(edits, start, true)}, value: result.value};
};
