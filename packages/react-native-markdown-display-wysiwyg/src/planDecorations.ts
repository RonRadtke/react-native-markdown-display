import {SPAN_FLAG_ORDERED, SPAN_STRIDE, SPAN_TYPE_CODES} from './wire';

import type {MarkdownSelection} from '@ronradtke/react-native-markdown-display';

/** Hidden characters `[start, end)`; `collapseLine` 1 asks native to give lines left without visible characters zero height. */
export type HiddenRange = [start: number, end: number, collapseLine: 0 | 1];

/** Marker characters `[start, end)` that are shown, dimmed, because the selection touches their element. */
export type RevealedRange = [start: number, end: number];

/** Offset of a `-`, `*` or `+` bullet list marker that native draws as U+2022. */
export type BulletMarker = [offset: number];

export interface DecorationPlan {
    bullets: BulletMarker[];
    hidden: HiddenRange[];
    revealed: RevealedRange[];
}

type Range = [start: number, end: number];

const INLINE_CODES: ReadonlySet<number> = new Set([SPAN_TYPE_CODES.bold, SPAN_TYPE_CODES.italic, SPAN_TYPE_CODES.underline, SPAN_TYPE_CODES.strikethrough, SPAN_TYPE_CODES['inline-code'], SPAN_TYPE_CODES.link, SPAN_TYPE_CODES.image, SPAN_TYPE_CODES.autolink]);
const LINE_CODES: ReadonlySet<number> = new Set([SPAN_TYPE_CODES.heading, SPAN_TYPE_CODES['quote-marker'], SPAN_TYPE_CODES['thematic-break']]);
const BULLET_CHARS: ReadonlySet<number> = new Set([0x2a, 0x2b, 0x2d]);
const FENCE_CHARS: ReadonlySet<number> = new Set([0x60, 0x7e]);

/** Start of the line containing `offset`: the index after the previous `\n`. */
const lineStart = (text: string, offset: number): number => (offset === 0 ? 0 : text.lastIndexOf('\n', offset - 1) + 1);

/** End of the line containing `offset`: the index of the next `\n`, or the text length. */
const lineEnd = (text: string, offset: number): number => {
    const newline = text.indexOf('\n', offset);

    return newline === -1 ? text.length : newline;
};

/** Sort ranges and merge the ones that overlap or touch. */
const mergeRanges = (ranges: readonly Range[]): Range[] => {
    const merged: Range[] = [];

    for (const [start, end] of [...ranges].sort((left, right) => left[0] - right[0] || left[1] - right[1])) {
        const last = merged[merged.length - 1];

        if (last && start <= last[1]) {
            last[1] = Math.max(last[1], end);
        } else {
            merged.push([start, end]);
        }
    }

    return merged;
};

/** The parts of sorted disjoint `ranges` that sorted disjoint `cuts` do not cover. */
const subtractRanges = (ranges: readonly Range[], cuts: readonly Range[]): Range[] => {
    const result: Range[] = [];
    let first = 0;

    for (const [start, end] of ranges) {
        let from = start;

        while (first < cuts.length && cuts[first]![1] <= from) {
            first += 1;
        }

        for (let index = first; index < cuts.length && cuts[index]![0] < end; index += 1) {
            const [cutStart, cutEnd] = cuts[index]!;

            if (cutStart > from) {
                result.push([from, cutStart]);
            }

            from = Math.max(from, cutEnd);
        }

        if (from < end) {
            result.push([from, end]);
        }
    }

    return result;
};

/**
 * Reference reveal planner for the native prose views: which marker characters
 * are hidden, which are shown dimmed and which bullets are re-drawn, for the
 * wire-encoded `spans` of `text` and the current selection. Both native views
 * port this function and test against `test-fixtures/planner-fixtures.json`.
 *
 * Rules, with `touches(a, b)` = `selection.start <= b && selection.end >= a`
 * on the normalised selection (start <= end):
 *
 * - bold, italic, underline, strikethrough, inline-code, link, image,
 *   autolink: `[start, contentStart)` and `[contentEnd, end)` are hidden unless
 *   `touches(start, end)`.
 * - escape: `[start, contentStart)` (the backslash) is hidden unless
 *   `touches(start, end)`. entity: never hidden.
 * - Inline spans and escapes that start inside a `table` span are never
 *   hidden: a table in a prose view stays styled source.
 * - heading, quote-marker, thematic-break: `[start, contentStart)` and
 *   `[contentEnd, end)` are hidden unless the selection touches their lines,
 *   from the line start of `start` to the line end of `end` (lines end at
 *   `\n`). For every type but a setext heading this is the one line containing
 *   `start`. A heading's closing range that contains a `\n` (the setext
 *   underline) has collapseLine 1.
 * - list-item: never hidden; an unordered marker `-`, `*` or `+` at `start` is
 *   reported in `bullets`.
 * - code-block starting with `` ` `` or `~` (fenced): the opener
 *   `[start, contentStart)` and the closer `[contentEnd, end)` are hidden with
 *   collapseLine 1 unless `touches(start, end)`. Indented code hides nothing.
 * - blockquote, table, table cells, pipes and delimiter rows,
 *   reference-definition: never hidden.
 *
 * Output: `hidden` lists the hidden characters as sorted, disjoint, maximal
 * runs of equal collapseLine (a character's collapseLine is 1 if any rule
 * hiding it says 1). `revealed` lists the marker characters that a rule would
 * hide but the selection reveals, minus hidden characters, merged into sorted
 * disjoint ranges. `bullets` is sorted. Empty ranges are dropped.
 *
 * Invariant: no hidden range contains `caret - 1` or `caret` of a collapsed
 * selection, and none intersects `[start, end]` of a range selection, so an
 * edit at the selection only ever changes visible characters.
 */
export const planDecorations = (spans: ArrayLike<number>, text: string, selection: MarkdownSelection): DecorationPlan => {
    const from = Math.min(selection.start, selection.end);
    const to = Math.max(selection.start, selection.end);
    const touches = (start: number, end: number): boolean => from <= end && to >= start;
    const tables: Range[] = [];
    const hidden: Range[] = [];
    const collapsing: Range[] = [];
    const revealed: Range[] = [];
    const bullets: BulletMarker[] = [];

    const add = (start: number, end: number, collapseLine: boolean, shown: boolean): void => {
        if (start >= end) {
            return;
        }

        if (shown) {
            revealed.push([start, end]);
        } else {
            hidden.push([start, end]);

            if (collapseLine) {
                collapsing.push([start, end]);
            }
        }
    };

    for (let index = 0; index + SPAN_STRIDE <= spans.length; index += SPAN_STRIDE) {
        if (spans[index] === SPAN_TYPE_CODES.table) {
            tables.push([spans[index + 1]!, spans[index + 4]!]);
        }
    }

    for (let index = 0; index + SPAN_STRIDE <= spans.length; index += SPAN_STRIDE) {
        const type = spans[index]!;
        const start = spans[index + 1]!;
        const contentStart = spans[index + 2]!;
        const contentEnd = spans[index + 3]!;
        const end = spans[index + 4]!;
        const inTable = tables.some(([tableStart, tableEnd]) => tableStart <= start && start < tableEnd);

        if (INLINE_CODES.has(type) && !inTable) {
            const shown = touches(start, end);

            add(start, contentStart, false, shown);
            add(contentEnd, end, false, shown);
        } else if (type === SPAN_TYPE_CODES.escape && !inTable) {
            add(start, contentStart, false, touches(start, end));
        } else if (LINE_CODES.has(type)) {
            const shown = touches(lineStart(text, start), lineEnd(text, end));
            const closerBreak = text.indexOf('\n', contentEnd);

            add(start, contentStart, false, shown);
            add(contentEnd, end, type === SPAN_TYPE_CODES.heading && closerBreak !== -1 && closerBreak < end, shown);
        } else if (type === SPAN_TYPE_CODES['list-item']) {
            // eslint-disable-next-line no-bitwise -- the wire format's flags field is a bit set
            if ((spans[index + 6]! & SPAN_FLAG_ORDERED) === 0 && BULLET_CHARS.has(text.charCodeAt(start))) {
                bullets.push([start]);
            }
        } else if (type === SPAN_TYPE_CODES['code-block'] && FENCE_CHARS.has(text.charCodeAt(start))) {
            const shown = touches(start, end);

            add(start, contentStart, true, shown);
            add(contentEnd, end, true, shown);
        }
    }

    const hiddenRuns = mergeRanges(hidden);
    const collapsingRuns = mergeRanges(collapsing);
    const runs: HiddenRange[] = [...collapsingRuns.map(([start, end]): HiddenRange => [start, end, 1]), ...subtractRanges(hiddenRuns, collapsingRuns).map(([start, end]): HiddenRange => [start, end, 0])];

    return {bullets: bullets.sort((left, right) => left[0] - right[0]), hidden: runs.sort((left, right) => left[0] - right[0]), revealed: subtractRanges(mergeRanges(revealed), hiddenRuns)};
};
