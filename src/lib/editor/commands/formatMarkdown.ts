import type {MarkdownBlockFormat, MarkdownCommandResult, MarkdownInlineFormat, MarkdownLinkPayload, MarkdownSelection, MarkdownTablePayload, MarkdownToolbarAction, MarkdownToolbarInsertAction, MarkdownToolbarWrapAction} from '../types';
import {findFenceAt, getLineEnd, getLineStart, isBlank, type LineMarkerKind, parseLinePrefix} from '../utils/lines';
import {normalizeSelection} from '../utils/selection';

import type {MarkdownSpan} from '../utils/markdownSpans';

const INLINE_MARKERS: Record<MarkdownInlineFormat, string> = {bold: '**', italic: '_', underline: '++', strikethrough: '~~', 'inline-code': '`'};

const LINE_FORMATS: Record<Exclude<MarkdownBlockFormat, 'blockquote' | 'code-block'>, {kind: LineMarkerKind; marker: string}> = {'heading-one': {kind: 'heading', marker: '# '}, 'heading-two': {kind: 'heading', marker: '## '}, 'heading-three': {kind: 'heading', marker: '### '}, 'bullet-list': {kind: 'bullet', marker: '- '}, 'ordered-list': {kind: 'ordered', marker: '1. '}};

const createResult = (value: string, selection: MarkdownSelection): MarkdownCommandResult => ({selection, value});

const replaceSelection = (value: string, selection: MarkdownSelection | undefined, replacement: string, selectionStartOffset = 0, selectionEndOffset = replacement.length): MarkdownCommandResult => {
    const normalizedSelection = normalizeSelection(value, selection);
    const nextValue = value.slice(0, normalizedSelection.start) + replacement + value.slice(normalizedSelection.end);

    return createResult(nextValue, {start: normalizedSelection.start + selectionStartOffset, end: normalizedSelection.start + selectionEndOffset});
};

const normalizeOffset = (value: number | undefined, fallbackValue: number, maxValue: number): number => {
    const nextValue = value ?? fallbackValue;

    return Math.min(Math.max(nextValue, 0), maxValue);
};

/** Characters next to which `_` does not open or close emphasis: anything but whitespace and ASCII punctuation, and `_` itself. */
const isWordCharacter = (character: string | undefined): boolean => character !== undefined && !/[\s!-/:-@[-^`{-~]/.test(character);

const countRun = (value: string, from: number, step: -1 | 1): number => {
    let length = 0;

    while (value[from] !== undefined && value[from + length * step] === value[from]) {
        length += 1;
    }

    return length;
};

/** Length of the format's markers when `before` ends and `after` starts with them, otherwise 0. */
const getMarkerLength = (before: string, after: string, format: MarkdownInlineFormat): number => {
    const marker = INLINE_MARKERS[format];
    const character = after[0];

    if (character === undefined || character !== before[before.length - 1] || !(format === 'bold' || format === 'italic' ? '*_' : marker).includes(character)) {
        return 0;
    }

    const run = Math.min(countRun(before, before.length - 1, -1), countRun(after, 0, 1));

    // One marker is italic, two are bold, three are both.
    return run >= marker.length && !(format === 'italic' && run === 2) ? marker.length : 0;
};

export const applyInlineFormat = (value: string, selection: MarkdownSelection | undefined, format: MarkdownInlineFormat): MarkdownCommandResult => {
    let {start, end} = normalizeSelection(value, selection);
    const selectedText = value.slice(start, end);

    // Markers next to a space do not format, so spaces at the edges stay outside.
    if (format !== 'inline-code' && !isBlank(selectedText)) {
        start += selectedText.length - selectedText.trimStart().length;
        end -= selectedText.length - selectedText.trimEnd().length;
    }

    const text = value.slice(start, end);
    const outerLength = getMarkerLength(value.slice(0, start), value.slice(end), format);

    if (outerLength > 0 && !(value[end] === '_' && (isWordCharacter(value[start - outerLength - 1]) || isWordCharacter(value[end + outerLength])))) {
        return createResult(value.slice(0, start - outerLength) + text + value.slice(end + outerLength), {start: start - outerLength, end: end - outerLength});
    }

    const innerLength = getMarkerLength(text.slice(0, countRun(text, 0, 1)), text.slice(text.length - countRun(text, text.length - 1, -1)), format);
    const innerText = text.slice(innerLength, text.length - innerLength);

    if (innerLength > 0 && text.length > innerLength * 2 && !innerText.includes(text.slice(0, innerLength))) {
        return createResult(value.slice(0, start) + innerText + value.slice(end), {start, end: start + innerText.length});
    }

    const marker = format === 'italic' && (isWordCharacter(value[start - 1]) || isWordCharacter(value[end])) ? '*' : INLINE_MARKERS[format];
    const content = text.length > 0 ? text : 'text';

    return createResult(value.slice(0, start) + marker + content + marker + value.slice(end), {start: start + marker.length, end: start + marker.length + content.length});
};

/** Takes a format off the selection: off its whole span for a caret, otherwise only off the selected part. */
export const removeInlineFormat = (value: string, selection: MarkdownSelection, span: Pick<MarkdownSpan, 'contentEnd' | 'contentStart' | 'end' | 'start'>): MarkdownCommandResult => {
    const isCaret = selection.start === selection.end;
    const from = isCaret ? span.contentStart : selection.start;
    const to = isCaret ? span.contentEnd : selection.end;
    const wrap = (text: string): string => (isBlank(text) ? text : text.replace(/^(\s*)([\s\S]*?)(\s*)$/, (_match, leading: string, content: string, trailing: string) => leading + value.slice(span.start, span.contentStart) + content + value.slice(span.contentEnd, span.end) + trailing));
    const before = value.slice(0, span.start) + wrap(value.slice(span.contentStart, from));
    const shift = before.length - from;

    return createResult(before + value.slice(from, to) + wrap(value.slice(to, span.contentEnd)) + value.slice(span.end), {start: selection.start + shift, end: selection.end + shift});
};

interface LineEdit {
    column: number;
    inserted: string;
    removed: number;
}

/** Edits the start of every selected line and keeps the selection on the same text. */
const editSelectedLines = (value: string, selection: MarkdownSelection, getEdits: (lines: string[]) => LineEdit[]): MarkdownCommandResult => {
    const start = getLineStart(value, selection.start);
    const end = getLineEnd(value, selection.end);
    const lines = value.slice(start, end).split('\n');
    const nextSelection = {...selection};
    const nextLines: string[] = [];
    let offset = start;
    let nextOffset = start;

    getEdits(lines).forEach(({column, inserted, removed}, index) => {
        const line = lines[index] ?? '';
        const nextLine = line.slice(0, column) + inserted + line.slice(column + removed);

        for (const edge of ['start', 'end'] as const) {
            const edgeColumn = selection[edge] - offset;

            if (edgeColumn >= 0 && edgeColumn <= line.length) {
                nextSelection[edge] = nextOffset + (edgeColumn < column ? edgeColumn : Math.max(edgeColumn - removed, column) + inserted.length);
            }
        }

        nextLines.push(nextLine);
        offset += line.length + 1;
        nextOffset += nextLine.length + 1;
    });

    return createResult(value.slice(0, start) + nextLines.join('\n') + value.slice(end), nextSelection);
};

const getQuoteEdits = (lines: string[]): LineEdit[] => {
    const markers = lines.map(line => /^ {0,3}>[ \t]?/.exec(line)?.[0].length ?? 0);
    const remove = markers.every(length => length > 0);

    return markers.map(length => (remove ? {column: 0, inserted: '', removed: length} : {column: 0, inserted: '> ', removed: 0}));
};

/** One block marker per line, behind quote markers and indentation: replaced by another kind, removed when all lines have it. */
const getMarkerEdits = (lines: string[], {kind, marker}: {kind: LineMarkerKind; marker: string}): LineEdit[] => {
    const prefixes = lines.map(parseLinePrefix);
    const isEmpty = (prefix: {marker: string; text: string}): boolean => prefix.marker === '' && isBlank(prefix.text);
    const onlyEmptyLines = prefixes.every(isEmpty);
    const hasFormat = (prefix: {kind: LineMarkerKind | null; marker: string}): boolean => prefix.kind === kind && (kind !== 'heading' || prefix.marker.trimEnd() === marker.trimEnd());
    const remove = !onlyEmptyLines && prefixes.every(prefix => isEmpty(prefix) || hasFormat(prefix));
    let number = 0;

    return prefixes.map(prefix => {
        const column = prefix.quote.length + prefix.indent.length;

        if (isEmpty(prefix) && !onlyEmptyLines) {
            return {column, inserted: '', removed: 0};
        }

        number += 1;

        return {column, inserted: remove ? '' : kind === 'ordered' ? `${number}. ` : marker, removed: prefix.marker.length};
    });
};

const countLineBreaks = (value: string, from: number, step: -1 | 1): number => {
    let count = 0;

    for (let index = from; value[index] === '\n' || value[index] === '\r'; index += step) {
        count += value[index] === '\n' ? 1 : 0;
    }

    return count;
};

/** Inserts lines of their own at the caret's line: in place of a blank line, above a line the caret starts, otherwise below it. */
const insertLines = (value: string, offset: number, text: string, distance: number, selected: MarkdownSelection): MarkdownCommandResult => {
    const lineStart = getLineStart(value, offset);
    const lineEnd = getLineEnd(value, offset);
    const blank = isBlank(value.slice(lineStart, lineEnd));
    const from = blank || offset === lineStart ? lineStart : lineEnd;
    const to = blank ? lineEnd : from;
    const before = from === 0 ? '' : '\n'.repeat(Math.max(distance - countLineBreaks(value, from - 1, -1), 0));
    const after = to === value.length ? '' : '\n'.repeat(Math.max(distance - countLineBreaks(value, to, 1), 0));
    const start = from + before.length;

    return createResult(value.slice(0, from) + before + text + after + value.slice(to), {start: start + selected.start, end: start + selected.end});
};

const applyCodeBlock = (value: string, selection: MarkdownSelection): MarkdownCommandResult => {
    const fence = findFenceAt(value, selection.start);

    if (fence && selection.end <= fence.end) {
        const moveIntoContent = (offset: number): number => Math.min(Math.max(offset - (fence.contentStart - fence.start), fence.start), fence.start + fence.content.length);

        return createResult(value.slice(0, fence.start) + fence.content + value.slice(fence.end), {start: moveIntoContent(selection.start), end: moveIntoContent(selection.end)});
    }

    if (selection.start === selection.end) {
        return insertLines(value, selection.start, '```\n\n\n```', 1, {start: 4, end: 5});
    }

    const selectedText = value.slice(selection.start, selection.end);
    const marker = '`'.repeat(Math.max(3, ...(selectedText.match(/`{3,}/g) ?? []).map(run => run.length + 1)));
    const before = isBlank(value.slice(getLineStart(value, selection.start), selection.start)) ? '' : '\n';
    const after = isBlank(value.slice(selection.end, getLineEnd(value, selection.end))) ? '' : '\n';
    const start = before.length + marker.length + 1;

    return replaceSelection(value, selection, `${before}${marker}\n${selectedText}\n${marker}${after}`, start, start + selectedText.length);
};

export const applyBlockFormat = (value: string, selection: MarkdownSelection | undefined, format: MarkdownBlockFormat): MarkdownCommandResult => {
    const normalizedSelection = normalizeSelection(value, selection);

    if (format === 'code-block') {
        return applyCodeBlock(value, normalizedSelection);
    }

    return editSelectedLines(value, normalizedSelection, lines => (format === 'blockquote' ? getQuoteEdits(lines) : getMarkerEdits(lines, LINE_FORMATS[format])));
};

export const applyLinkFormat = (value: string, selection: MarkdownSelection | undefined, payload: MarkdownLinkPayload = {}): MarkdownCommandResult => {
    const normalizedSelection = normalizeSelection(value, selection);
    const selectedText = value.slice(normalizedSelection.start, normalizedSelection.end);
    const title = payload.title ?? (selectedText.length > 0 ? selectedText : 'link');
    const url = payload.url ?? 'https://';
    const replacement = `[${title}](${url})`;
    const urlStart = title.length + 3;

    return replaceSelection(value, normalizedSelection, replacement, urlStart, urlStart + url.length);
};

export const createMarkdownTable = (payload: MarkdownTablePayload = {}): string => {
    const columns = Math.max(payload.columns ?? 3, 1);
    const rows = Math.max(payload.rows ?? 2, 1);

    const header = `| ${Array.from({length: columns}, (_, index) => `Column ${index + 1}`).join(' | ')} |`;
    const divider = `| ${Array.from({length: columns}, () => '---').join(' | ')} |`;
    const body = Array.from({length: rows}, () => `| ${Array.from({length: columns}, () => 'Value').join(' | ')} |`).join('\n');

    return `${header}\n${divider}\n${body}`;
};

export const applyTableFormat = (value: string, selection: MarkdownSelection | undefined, payload: MarkdownTablePayload = {}): MarkdownCommandResult => {
    const table = createMarkdownTable(payload);

    // Blank lines around it: a line directly below a table would become one of its rows.
    return insertLines(value, normalizeSelection(value, selection).end, table, 2, {start: 2, end: 2 + 'Column 1'.length});
};

export const applyToolbarInsertAction = (value: string, selection: MarkdownSelection | undefined, action: MarkdownToolbarInsertAction): MarkdownCommandResult => {
    const selectionStartOffset = normalizeOffset(action.selectionStartOffset, action.markdown.length, action.markdown.length);
    const selectionEndOffset = normalizeOffset(action.selectionEndOffset, selectionStartOffset, action.markdown.length);

    return replaceSelection(value, selection, action.markdown, selectionStartOffset, selectionEndOffset);
};

export const applyToolbarWrapAction = (value: string, selection: MarkdownSelection | undefined, action: MarkdownToolbarWrapAction): MarkdownCommandResult => {
    const normalizedSelection = normalizeSelection(value, selection);
    const selectedText = value.slice(normalizedSelection.start, normalizedSelection.end);
    const replacementText = selectedText.length > 0 ? selectedText : (action.placeholder ?? 'text');
    const suffix = action.suffix ?? action.prefix;
    const replacement = `${action.prefix}${replacementText}${suffix}`;

    return replaceSelection(value, normalizedSelection, replacement, action.prefix.length, action.prefix.length + replacementText.length);
};

export const applyToolbarAction = (value: string, selection: MarkdownSelection | undefined, action: MarkdownToolbarAction): MarkdownCommandResult => {
    switch (action.type) {
        case 'insert':
            return applyToolbarInsertAction(value, selection, action);
        case 'wrap':
            return applyToolbarWrapAction(value, selection, action);
        default: {
            const exhaustiveCheck: never = action;
            throw new Error(`Unsupported toolbar action: ${String(exhaustiveCheck)}`);
        }
    }
};
