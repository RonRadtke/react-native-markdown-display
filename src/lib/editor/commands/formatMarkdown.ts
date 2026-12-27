import type {MarkdownBlockFormat, MarkdownCommandResult, MarkdownInlineFormat, MarkdownLinkPayload, MarkdownSelection, MarkdownTablePayload, MarkdownToolbarAction, MarkdownToolbarInsertAction, MarkdownToolbarWrapAction} from '../types';
import {findFenceAt, findJoinedLinesAt, type MarkdownFence} from '../utils/blocks';
import {getLineEnd, getLineStart, isBlank} from '../utils/lines';
import {normalizeSelection} from '../utils/selection';
import {applyLineMarker, editLines, type LineMarker} from './lineMarkers';

const INLINE_MARKERS: Record<MarkdownInlineFormat, string> = {bold: '**', italic: '_', underline: '++', strikethrough: '~~', 'inline-code': '`'};

const LINE_FORMATS: Record<Exclude<MarkdownBlockFormat, 'blockquote' | 'code-block'>, LineMarker> = {'heading-one': {kind: 'heading', marker: '# '}, 'heading-two': {kind: 'heading', marker: '## '}, 'heading-three': {kind: 'heading', marker: '### '}, 'bullet-list': {kind: 'bullet', marker: '- '}, 'ordered-list': {kind: 'ordered', marker: '1. '}};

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

/** Quotes the selected lines, or takes the quote off when all of them have it; a table or code block only as a whole. */
const applyQuote = (value: string, selection: MarkdownSelection): MarkdownCommandResult => {
    const start = findJoinedLinesAt(value, selection.start)?.start ?? getLineStart(value, selection.start);
    const end = findJoinedLinesAt(value, selection.end)?.end ?? getLineEnd(value, selection.end);
    const markers = value
        .slice(start, end)
        .split('\n')
        .map(line => /^ {0,3}>[ \t]?/.exec(line)?.[0].length ?? 0);
    const remove = markers.every(length => length > 0);

    return editLines(
        value,
        selection,
        start,
        markers.map(length => (remove ? {column: 0, inserted: '', removed: length} : {column: 0, inserted: '> ', removed: 0})),
    );
};

const countLineBreaks = (value: string, from: number, step: -1 | 1): number => {
    let count = 0;

    for (let index = from; value[index] === '\n' || value[index] === '\r'; index += step) {
        count += value[index] === '\n' ? 1 : 0;
    }

    return count;
};

/** Inserts lines of their own at the caret's line, or table: in place of a blank line, above a line the caret starts, otherwise below it. */
const insertLines = (value: string, offset: number, text: string, distance: number, selected: MarkdownSelection): MarkdownCommandResult => {
    const {end: lineEnd, start: lineStart} = findJoinedLinesAt(value, offset) ?? {end: getLineEnd(value, offset), start: getLineStart(value, offset)};
    const blank = isBlank(value.slice(lineStart, lineEnd));
    const from = blank || offset === lineStart ? lineStart : lineEnd;
    const to = blank ? lineEnd : from;
    const before = from === 0 ? '' : '\n'.repeat(Math.max(distance - countLineBreaks(value, from - 1, -1), 0));
    const after = to === value.length ? '' : '\n'.repeat(Math.max(distance - countLineBreaks(value, to, 1), 0));
    const start = from + before.length;

    return createResult(value.slice(0, from) + before + text + after + value.slice(to), {start: start + selected.start, end: start + selected.end});
};

/** Takes the fence lines away. A list marker in front of the fence stays, with the first code line behind it. */
const removeFence = (value: string, selection: MarkdownSelection, {content, end, prefix, start}: MarkdownFence): MarkdownCommandResult => {
    const keptPrefix = /[^ \t>]/.test(prefix) ? prefix : '';
    const firstLine = value.slice(content.start, Math.min(getLineEnd(value, content.start), content.end));
    const from = content.start + Math.min(/^[ \t>]*/.exec(firstLine)?.[0].length ?? 0, keptPrefix.length);
    const code = keptPrefix + value.slice(from, content.end);
    const moveIntoCode = (offset: number): number => start + Math.min(Math.max(offset - from, 0) + keptPrefix.length, code.length);

    return createResult(value.slice(0, start) + code + value.slice(end), {start: moveIntoCode(selection.start), end: moveIntoCode(selection.end)});
};

const applyCodeBlock = (value: string, selection: MarkdownSelection): MarkdownCommandResult => {
    const fence = findFenceAt(value, selection.start);

    if (fence && selection.end <= fence.end) {
        return removeFence(value, selection, fence);
    }

    if (selection.start === selection.end) {
        return insertLines(value, selection.start, '```\n\n\n```', 1, {start: 4, end: 5});
    }

    // A part of a table cannot become code, the table can.
    const start = findJoinedLinesAt(value, selection.start)?.start ?? selection.start;
    const endLines = findJoinedLinesAt(value, selection.end);
    const end = endLines && selection.end > endLines.start ? endLines.end : selection.end;
    const selectedText = value.slice(start, end);
    const marker = '`'.repeat(Math.max(3, ...(selectedText.match(/`{3,}/g) ?? []).map(run => run.length + 1)));
    const endsWithLineBreak = selectedText.endsWith('\n');
    const before = isBlank(value.slice(getLineStart(value, start), start)) ? '' : '\n';
    const after = !endsWithLineBreak && isBlank(value.slice(end, getLineEnd(value, end))) ? '' : '\n';
    const codeStart = before.length + marker.length + 1;

    return replaceSelection(value, {start, end}, `${before}${marker}\n${selectedText}${endsWithLineBreak ? '' : '\n'}${marker}${after}`, codeStart, codeStart + selectedText.length);
};

export const applyBlockFormat = (value: string, selection: MarkdownSelection | undefined, format: MarkdownBlockFormat): MarkdownCommandResult => {
    const normalizedSelection = normalizeSelection(value, selection);

    if (format === 'code-block') {
        return applyCodeBlock(value, normalizedSelection);
    }

    return format === 'blockquote' ? applyQuote(value, normalizedSelection) : applyLineMarker(value, normalizedSelection, LINE_FORMATS[format]);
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
