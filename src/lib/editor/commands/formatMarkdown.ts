import type {MarkdownBlockFormat, MarkdownCommandResult, MarkdownInlineFormat, MarkdownLinkPayload, MarkdownSelection, MarkdownTablePayload, MarkdownToolbarAction, MarkdownToolbarInsertAction, MarkdownToolbarWrapAction} from '../types';
import {findFenceAt, findItemEnd, findJoinedLinesAt, findTextAboveTable, getBlockRange, getBlocksBelow, getLineIndex, getMarkerColumn, type Block, type MarkdownFence, parseBlocks} from '../utils/blocks';
import {getColumnIndex, getColumns, getContentColumn, getLineEnd, getLineStart, isBlank, isInItem, parseLinePrefix} from '../utils/lines';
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

const countLineBreaks = (value: string, from: number, step: -1 | 1): number => {
    let count = 0;

    for (let index = from; value[index] === '\n' || value[index] === '\r'; index += step) {
        count += value[index] === '\n' ? 1 : 0;
    }

    return count;
};

/**
 * Inserts lines of their own at the caret's line, or table: in place of a blank line, above a line the caret starts,
 * otherwise below it. They end a list, so they go behind an item that would lose lines to them, unless they are indented
 * to stay in it.
 */
const insertLines = (value: string, offset: number, text: string, distance: number, selected: MarkdownSelection, isIndented = false): MarkdownCommandResult => {
    const blocks = parseBlocks(value);
    const {end: lineEnd, start: lineStart} = findJoinedLinesAt(value, offset, blocks) ?? {end: getLineEnd(value, offset), start: getLineStart(value, offset)};
    const blank = isBlank(value.slice(lineStart, lineEnd));
    const itemEnd = isIndented ? null : findItemEnd(value, !blank && offset === lineStart ? lineStart : lineEnd, blocks);
    const from = itemEnd ?? (blank || offset === lineStart ? lineStart : lineEnd);
    const to = blank && itemEnd === null ? lineEnd : from;
    const before = from === 0 ? '' : '\n'.repeat(Math.max(distance - countLineBreaks(value, from - 1, -1), 0));
    const after = to === value.length ? '' : '\n'.repeat(Math.max(distance - countLineBreaks(value, to, 1), 0));
    const start = from + before.length;

    return createResult(value.slice(0, from) + before + text + after + value.slice(to), {start: start + selected.start, end: start + selected.end});
};

/** Whether text at the caret would become a part of a table: in front of its first pipe, behind the last one of its last row, or on the blank line directly below it. */
const isBesideTable = (value: string, offset: number, blocks: readonly Block[]): boolean => {
    const line = getLineIndex(value, offset);
    const before = value.slice(getLineStart(value, offset), offset);
    const after = value.slice(offset, getLineEnd(value, offset));

    return blocks.some(({endLine, startLine, token}) => {
        if (token.type !== 'table_open' || line < startLine || line > endLine) {
            return false;
        }

        if (isBlank(before)) {
            return line === endLine ? isBlank(after) : line === startLine && after.trimStart().startsWith('|');
        }

        if (line !== endLine - 1 || !isBlank(after)) {
            return false;
        }

        // In a row that still has fewer cells than the header, the last pipe opens the next one.
        const row = parseLinePrefix(before).text.trim().replace(/\\\|/g, 'x');
        const closedCells = row.split('|').length - (row.startsWith('|') ? 2 : 1);
        const columns = value.split('\n')[startLine + 1]!.match(/-+/g)!.length;

        return row.endsWith('|') && closedCells >= columns;
    });
};

/** Inserts inline markdown at the caret or in place of the selection; beside a table it goes onto a line of its own. */
const insertInline = (value: string, {end, start}: MarkdownSelection, text: string, selected: MarkdownSelection): MarkdownCommandResult => {
    const blocks = start === end && value.includes('|') ? parseBlocks(value) : [];

    if (!isBesideTable(value, start, blocks)) {
        return createResult(value.slice(0, start) + text + value.slice(end), {start: start + selected.start, end: start + selected.end});
    }

    const lineStart = getLineStart(value, start);
    const isAtStart = isBlank(value.slice(lineStart, start));
    // The indentation of the table keeps the text in the list item of the table, all lines of a wrap action included.
    const row = isAtStart && isBlank(value.slice(start, getLineEnd(value, start))) ? lineStart - 1 : start;
    const column = getMarkerColumn(value, {end: getLineEnd(value, row), start: getLineStart(value, row)}, blocks);

    const indent = ' '.repeat(column);
    const indentLines = (part: string): string => indent + part.replace(/\n(?=[^\r\n])/g, `\n${indent}`);
    const toIndented = (offset: number): number => indentLines(text.slice(0, offset + 1)).length - (offset < text.length ? 1 : 0);

    return insertLines(value, isAtStart ? lineStart : start, indentLines(text), 2, {start: toIndented(selected.start), end: toIndented(selected.end)}, column > 0);
};

/** Stands where the user types the text of a new format. */
export const PLACEHOLDER = 'text';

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
    const content = text.length > 0 ? text : PLACEHOLDER;

    return insertInline(value, {start, end}, marker + content + marker, {start: marker.length, end: marker.length + content.length});
};

/**
 * Quotes the selected lines, or takes the quote off when all of them have it. The marker stands behind the indentation
 * of the lines, which keeps them in their list item. A table or code block is only quoted as a whole, and a table keeps
 * the quote of the text directly above it, which would swallow it otherwise.
 */
const applyQuote = (value: string, selection: MarkdownSelection): MarkdownCommandResult => {
    const blocks = parseBlocks(value);
    const start = findJoinedLinesAt(value, selection.start, blocks)?.start ?? getLineStart(value, selection.start);
    const below = getBlocksBelow(blocks).get(getLineIndex(value, selection.end));
    const end = (below?.token.type === 'table_open' ? getBlockRange(value, below) : findJoinedLinesAt(value, selection.end, blocks))?.end ?? getLineEnd(value, selection.end);
    const column = getMarkerColumn(value, {start, end}, blocks);
    const lines = value.slice(start, end).split('\n');
    const isQuoted = (line: string): boolean => /^[ \t]*>/.test(line) && getColumns(line.slice(0, line.indexOf('>'))) < column + 4;

    if (lines.every(isQuoted)) {
        const textStart = findTextAboveTable(value, start, blocks) ?? start;
        const textLines = value.slice(textStart, start).split('\n').slice(0, -1);
        const from = textLines.every(isQuoted) ? textStart : start;

        return editLines(
            value,
            selection,
            from,
            (from === start ? lines : [...textLines, ...lines]).map(line => {
                // A marker alone on its line takes its indentation along, as it was a blank line before.
                const index = /^[ \t]*>\r?$/.test(line) ? 0 : line.indexOf('>');

                return {column: index, inserted: '', removed: (/^[ \t]*>[ \t]?/.exec(line)?.[0].length ?? 0) - index};
            }),
        );
    }

    return editLines(
        value,
        selection,
        start,
        lines.map(line => {
            const index = getColumnIndex(line, column);
            const missing = column - getColumns(line.slice(0, index));

            return {column: index, inserted: missing > 0 ? `${' '.repeat(missing)}>` : '> ', removed: 0};
        }),
    );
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

/**
 * Puts a fence around the selected text, or takes it away. Quote and list markers in front of the text stay in front of
 * the fence, and the lines it adds are indented like the text. Lines that do not go on inside such a marker become code
 * as whole lines.
 */
const applyCodeBlock = (value: string, selection: MarkdownSelection): MarkdownCommandResult => {
    const fence = findFenceAt(value, selection.start);

    if (fence && selection.end <= fence.end) {
        return removeFence(value, selection, fence);
    }

    if (selection.start === selection.end) {
        return insertLines(value, selection.start, '```\n\n\n```', 1, {start: 4, end: 5});
    }

    // A part of a table cannot become code, the table can.
    const blocks = parseBlocks(value);
    const endLines = findJoinedLinesAt(value, selection.end, blocks);
    const end = endLines && selection.end > endLines.start ? endLines.end : selection.end;
    let start = findJoinedLinesAt(value, selection.start, blocks)?.start ?? selection.start;
    const lineStart = getLineStart(value, start);
    const front = parseLinePrefix(value.slice(lineStart, start));
    const column = getMarkerColumn(value, {start: lineStart, end}, blocks);
    const isMidLine = front.text !== '';
    const isHeading = front.kind === 'heading';

    // What stands in front of the text, as the lines below have to start to belong to it.
    const continuation = (front.quote + front.indent + (isHeading ? '' : front.marker)).replace(/[^ \t>]/g, ' ');
    const item = {contentColumn: isHeading ? getColumns(front.indent) : getContentColumn(front), quoteDepth: front.columns.length - 1};
    const linesBelow = value.slice(lineStart, end).split('\n').slice(1);
    const goesOn = !/\S$/.test(front.marker) && front.columns.every((columns, index) => columns < (index === 0 ? column : 0) + 4) && linesBelow.every(line => (item.quoteDepth === 0 && isBlank(line)) || isInItem(parseLinePrefix(line), item));
    let indentation = goesOn ? continuation : '';

    if (!isMidLine && (!goesOn || isHeading || front.quote + front.marker === '')) {
        start = lineStart + getColumnIndex(value.slice(lineStart, end), column);
        indentation = value.slice(lineStart, start);
    }

    const selectedText = value.slice(start, end);
    const marker = '`'.repeat(Math.max(3, ...(selectedText.match(/`{3,}/g) ?? []).map(run => run.length + 1)));
    const endsWithLineBreak = selectedText.endsWith('\n');
    const before = isMidLine ? `\n${indentation}` : '';
    const isLineEnd = isBlank(value.slice(end, getLineEnd(value, end)));
    let after = isLineEnd ? '' : `\n${indentation}`;

    if (endsWithLineBreak) {
        after = '\n';
    }

    const codeStart = before.length + marker.length + 1 + indentation.length;

    return replaceSelection(value, {start, end}, `${before}${marker}\n${indentation}${selectedText}${endsWithLineBreak ? '' : '\n'}${indentation}${marker}${after}`, codeStart, codeStart + selectedText.length);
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

    return insertInline(value, normalizedSelection, replacement, {start: urlStart, end: urlStart + url.length});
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

    return insertInline(value, normalizedSelection, replacement, {start: action.prefix.length, end: action.prefix.length + replacementText.length});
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
