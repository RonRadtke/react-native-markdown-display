import {getLineIndex, parseBlocks} from '../utils/blocks';
import {getColumns, getLineEnd, getLineStart, isBlank, isRule, type LineMarkerKind, type LinePrefix, parseLinePrefix} from '../utils/lines';

import type {MarkdownCommandResult, MarkdownSelection} from '../types';

export interface LineMarker {
    kind: LineMarkerKind;
    marker: string;
}

interface LineEdit {
    column: number;
    inserted: string;
    removed: number;
}

/** Edits the start of the lines from `start` on, one edit per line, and keeps the selection on the same text. */
export const editLines = (value: string, selection: MarkdownSelection, start: number, edits: LineEdit[]): MarkdownCommandResult => {
    const nextSelection = {...selection};
    const nextLines: string[] = [];
    let offset = start;
    let nextOffset = start;

    for (const {column, inserted, removed} of edits) {
        const line = value.slice(offset, getLineEnd(value, offset));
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
    }

    return {selection: nextSelection, value: value.slice(0, start) + nextLines.join('\n') + value.slice(offset - 1)};
};

interface Line extends LinePrefix {
    /** Columns of the indentation. */
    columns: number;
    isBlank: boolean;
    /** Rules and table rows, which cannot take a marker. */
    isFixed: boolean;
    quoteDepth: number;
}

interface ListItem {
    /** Column its text started at before the edit: lines indented that far belong to the item. */
    contentColumn: number;
    number: number;
    quoteDepth: number;
    /** Columns the lines inside the item move to the right. */
    shift: number;
}

const getContentColumn = ({indent, marker}: LinePrefix): number => getColumns(indent + marker) + (/[ \t]$/.test(marker) ? 0 : 1);

const isInItem = (line: Line, item: Pick<ListItem, 'contentColumn' | 'quoteDepth'>): boolean => line.columns >= item.contentColumn && line.quoteDepth === item.quoteDepth;

/** Smallest indentation of the lines from `index` on that belong to a list item; infinite when there are none. */
const getInnerColumns = (lines: readonly Line[], index: number, item: Pick<ListItem, 'contentColumn' | 'quoteDepth'>): number => {
    let smallest = Infinity;

    for (let next = index; next < lines.length; next += 1) {
        const line = lines[next];

        if (line && !line.isBlank) {
            if (!isInItem(line, item)) {
                break;
            }

            smallest = Math.min(smallest, line.columns);
        }
    }

    return smallest;
};

/**
 * One block marker per selected line, behind quote markers and indentation: replaced by another kind, removed when all
 * lines have it. Nested lists are numbered on their own, and the lines inside an item move along when its marker gets
 * wider.
 */
export const applyLineMarker = (value: string, selection: MarkdownSelection, {kind, marker}: LineMarker): MarkdownCommandResult => {
    const start = getLineStart(value, selection.start);
    const firstLine = getLineIndex(value, start);
    const lastLine = getLineIndex(value, selection.end);
    const texts = value.slice(start).split('\n');
    // Only tables and deep indentation need the structure of the whole text.
    const blocks = texts.slice(0, lastLine - firstLine + 1).some(text => /\||\t| {4}/.test(text)) ? parseBlocks(value) : [];
    const tableLines = new Set<number>();

    for (const {endLine, startLine, token} of blocks) {
        for (let line = startLine; token.type === 'table_open' && line < endLine; line += 1) {
            tableLines.add(line);
        }
    }

    const lines = texts.map((text, index): Line => {
        const prefix = parseLinePrefix(text);

        return {...prefix, columns: getColumns(prefix.indent), isBlank: prefix.marker === '' && isBlank(prefix.text), isFixed: tableLines.has(firstLine + index) || isRule(text.slice(prefix.quote.length)), quoteDepth: prefix.quote.split('>').length - 1};
    });
    const selected = lines.slice(0, lastLine - firstLine + 1);
    const onlyBlankLines = selected.every(line => line.isBlank);
    const remove = !onlyBlankLines && selected.every(line => line.isBlank || line.isFixed || (line.kind === kind && (kind !== 'heading' || line.marker.trimEnd() === marker.trimEnd())));

    // List items that start above the selection and hold its first line.
    const outerItems = blocks.filter(({endLine, startLine, token}) => token.type === 'list_item_open' && startLine < firstLine && firstLine < endLine).map(({endLine, startLine}) => ({contentColumn: getContentColumn(parseLinePrefix(value.split('\n')[startLine] ?? '')), endLine}));
    const items: ListItem[] = [];
    const edits: LineEdit[] = [];

    for (const [index, line] of lines.entries()) {
        const isSelected = index < selected.length;

        if (!isSelected && items.length === 0) {
            break;
        }

        if (line.isBlank && !(isSelected && onlyBlankLines)) {
            edits.push({column: 0, inserted: '', removed: 0});
            continue;
        }

        let number = 0;
        let parent = items[items.length - 1];

        while (parent && !isInItem(line, parent)) {
            number = parent.number;
            items.pop();
            parent = items[items.length - 1];
        }

        const shift = parent?.shift ?? 0;
        const indentStart = line.quote.length;

        if (!isSelected || line.isFixed || remove) {
            edits.push(isSelected && !line.isFixed ? {column: indentStart + line.indent.length, inserted: '', removed: line.marker.length} : {column: indentStart, inserted: ' '.repeat(shift), removed: 0});
            continue;
        }

        // Four columns further in than its surroundings a marker would only be text.
        const outerColumn = parent?.contentColumn ?? Math.max(0, ...outerItems.filter(item => firstLine + index < item.endLine && item.contentColumn <= line.columns).map(item => item.contentColumn));
        const columns = (line.columns - outerColumn < 4 ? line.columns : outerColumn) + shift;
        const inserted = kind === 'ordered' ? `${number + 1}. ` : marker;
        // `- # Title` becomes `## Title`, not `## # Title`.
        const innerHeading = kind === 'heading' && line.kind !== 'heading' ? parseLinePrefix(line.text) : null;
        const replaced = line.marker.length + (innerHeading?.kind === 'heading' ? innerHeading.marker.length : 0);

        edits.push(columns === line.columns ? {column: indentStart + line.indent.length, inserted, removed: replaced} : {column: indentStart, inserted: ' '.repeat(columns) + inserted, removed: line.indent.length + replaced});

        if (kind !== 'heading') {
            const wasItem = line.kind === 'bullet' || line.kind === 'ordered';
            const item = {contentColumn: wasItem ? getContentColumn(line) : line.columns + inserted.length, quoteDepth: line.quoteDepth};
            const innerColumns = wasItem ? getInnerColumns(lines, index + 1, item) : Infinity;

            items.push({...item, number: number + 1, shift: Math.max(shift, columns + inserted.length - innerColumns)});
        }
    }

    return editLines(value, selection, start, edits);
};
