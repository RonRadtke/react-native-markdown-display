import {type Block, getBlocksBelow, getLineIndex, parseBlocks} from '../utils/blocks';
import {getContentColumn, getLineEnd, getLineStart, isBlank, isInItem, isRule, type ItemColumn, type LineMarkerKind, type LinePrefix, moveIndent, moveQuote, parseLinePrefix} from '../utils/lines';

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
    isBlank: boolean;
    /** Rules, tables and code blocks, which cannot take a marker. */
    isFixed: boolean;
    isSelected: boolean;
}

/** An item the edit gives a marker or takes it from, with the column its text started at before: lines indented that far belong to it. */
interface ListItem extends ItemColumn {
    number: number;
    /** Columns the lines inside the item move to the right, or to the left when negative. */
    shift: number;
}

/** Lines that move together with the marker of a line above them. */
interface Follower {
    endIndex: number;
    shifts: number[];
    startIndex: number;
}

const isListKind = (kind: LineMarkerKind | null): boolean => kind === 'bullet' || kind === 'ordered';

const getTextColumn = ({columns}: LinePrefix): number => columns[columns.length - 1] ?? 0;

/** The selected lines and all lines below them. */
const getLines = (value: string, {end, start}: MarkdownSelection, joinedLines: ReadonlyMap<number, Block>, kind: LineMarkerKind): Line[] => {
    const firstLine = getLineIndex(value, start);
    const selectedCount = getLineIndex(value, end) - firstLine + 1;
    const texts = value.slice(getLineStart(value, start)).split('\n');
    const prefixes = texts.map(parseLinePrefix);

    return prefixes.map((prefix, index) => {
        const block = joinedLines.get(firstLine + index);
        const nextPrefix = prefixes[index + 1];
        let isFixed = isRule((texts[index] ?? '').slice(prefix.quote.length));

        // The first line of a block can take a marker when it has one, when a code block is selected on its own, and when the rows of a table still hang below it.
        if (block) {
            const isCodeOnly = block.token.type === 'fence' && index === 0 && texts.slice(block.endLine - firstLine, selectedCount).every(isBlank);
            const isHanging = block.token.type === 'table_open' && nextPrefix !== undefined && getTextColumn(nextPrefix) > getTextColumn(prefix);

            isFixed = kind === 'heading' || block.startLine !== firstLine + index || !(isListKind(prefix.kind) || isCodeOnly || isHanging);
        }

        return {...prefix, isBlank: prefix.marker === '' && isBlank(prefix.text), isFixed, isSelected: index < selectedCount};
    });
};

/** Smallest indentation of the lines from `index` on that belong to a list item; infinite when there are none. */
const getInnerColumns = (lines: readonly Line[], index: number, item: ItemColumn): number => {
    let smallest = Infinity;

    for (let next = index; next < lines.length; next += 1) {
        const line = lines[next];

        if (line && !line.isBlank) {
            if (!isInItem(line, item)) {
                break;
            }

            smallest = Math.min(smallest, line.columns[item.quoteDepth] ?? Infinity);
        }
    }

    return smallest;
};

/** Puts `front` in place of the quote markers and indentation of a line, and `inserted` in place of the `removed` characters behind them. */
const editFront = ({indent, quote}: LinePrefix, front: string, inserted = '', removed = 0): LineEdit => {
    const column = front === quote + indent ? front.length : 0;

    return {column, inserted: front.slice(column) + inserted, removed: quote.length + indent.length - column + removed};
};

/** Moves a line with the items around it. */
const moveLine = (line: Line, shifts: readonly number[]): LineEdit => editFront(line, moveQuote(line.quote, shifts) + (line.isBlank ? line.indent : moveIndent(line.indent, shifts[line.columns.length - 1] ?? 0)));

/** One shift for every entry of a line's `columns`, from the items the line stands in. */
const getShifts = (items: readonly Pick<ListItem, 'quoteDepth' | 'shift'>[]): number[] => {
    const shifts: number[] = [];

    for (const {quoteDepth, shift} of items) {
        shifts[quoteDepth] = shift;
    }

    return shifts;
};

/** Whether the tables are still there without the markers above them, and the code blocks, quotes and list items that stand four or more columns in, and no text turned into code. */
const keepsBlocks = (blocks: readonly Block[], nextBlocks: readonly Block[], lines: readonly Line[], firstLine: number): boolean => {
    const getKey = ({startLine, token}: Block): string => `${token.type} ${startLine}`;
    const keys = new Set(blocks.map(getKey));
    const nextKeys = new Set(nextBlocks.map(getKey));

    const isKept = (block: Block): boolean => {
        const line = lines[block.startLine - firstLine];
        const {type} = block.token;

        if (line === undefined || nextKeys.has(getKey(block))) {
            return true;
        }

        // Closer to the margin only a table can end, when the text above it joins another item.
        return type !== 'table_open' && (Math.max(...line.columns) < 4 || !(type === 'fence' || type === 'blockquote_open' || (type === 'list_item_open' && !line.isSelected)));
    };

    return blocks.every(isKept) && nextBlocks.every(block => block.token.type !== 'code_block' || keys.has(getKey(block)));
};

/**
 * One block marker per selected line, behind quote markers and indentation: replaced by another kind, removed when all
 * lines have it. Nested lists are numbered on their own. The lines inside an item stay inside when its marker gets
 * wider. When it goes they stay where they are, which lets the same command put it back, unless they would turn into
 * code or text there. Tables and code blocks take no marker of their own; one that only works at the indentation of the
 * text above it moves with that text.
 */
export const applyLineMarker = (value: string, selection: MarkdownSelection, {kind, marker}: LineMarker, movesOut = false): MarkdownCommandResult => {
    const start = getLineStart(value, selection.start);
    const firstLine = getLineIndex(value, start);
    const blocks = parseBlocks(value);
    const blocksBelow = getBlocksBelow(blocks);
    const joinedLines = new Map<number, Block>();

    for (const block of blocks) {
        for (let line = block.startLine; (block.token.type === 'table_open' || block.token.type === 'fence') && line < block.endLine; line += 1) {
            joinedLines.set(line, block);
        }
    }

    const lines = getLines(value, selection, joinedLines, kind);
    const selected = lines.filter(line => line.isSelected);
    const onlyBlankLines = selected.every(line => line.isBlank);
    const remove = !onlyBlankLines && selected.every(line => line.isBlank || line.isFixed || (line.kind === kind && (kind !== 'heading' || line.marker.trimEnd() === marker.trimEnd())));
    const isList = kind !== 'heading' && !remove;

    // List items that start above the selection and hold its first line.
    const outerItems = blocks
        .filter(({endLine, startLine, token}) => token.type === 'list_item_open' && startLine < firstLine && firstLine < endLine)
        .map(({endLine, startLine}) => {
            const prefix = parseLinePrefix(value.split('\n')[startLine] ?? '');

            return {contentColumn: getContentColumn(prefix), endLine, quoteDepth: prefix.columns.length - 1};
        });
    const items: ListItem[] = [];
    const edits: LineEdit[] = [];
    let follower: Follower | null = null;

    for (const [index, line] of lines.entries()) {
        const isEmpty = line.isBlank && !(line.isSelected && onlyBlankLines);
        const quoteDepth = line.columns.length - 1;
        // The items around the line; a blank line does not end one.
        const outside = items.findIndex(item => !(isEmpty && quoteDepth <= item.quoteDepth) && !isInItem(line, item));
        const around = outside === -1 ? items : items.slice(0, outside);

        if (follower && index >= follower.startIndex && index < follower.endIndex && (!line.isSelected || line.isFixed || line.isBlank)) {
            edits.push(moveLine(line, follower.shifts));
            continue;
        }

        if (!line.isSelected && around.length === 0 && !(follower && index < follower.endIndex)) {
            break;
        }

        if (!line.isSelected || line.isFixed || isEmpty) {
            // The items that end here only keep their number for the next one.
            for (const item of items.slice(around.length)) {
                item.contentColumn = Infinity;
            }

            edits.push(moveLine(line, getShifts(around)));
            continue;
        }

        const columns = getTextColumn(line);
        const number = (items[around.length]?.number ?? 0) + 1;
        const parent = around.filter(item => item.quoteDepth === quoteDepth).pop();
        const shift = parent?.shift ?? 0;
        const movedColumns = columns + shift;
        const outerColumn = isList && parent ? parent.contentColumn + shift : Math.max(0, ...outerItems.filter(item => firstLine + index < item.endLine && item.quoteDepth === quoteDepth && item.contentColumn <= columns).map(item => item.contentColumn));
        // Four columns further in than its surroundings a marker would only be text.
        const nextColumns = remove || movedColumns - outerColumn < 4 ? movedColumns : outerColumn;
        const inserted = kind === 'ordered' ? `${number}. ` : marker;
        // `- # Title` becomes `## Title`, not `## # Title`.
        const innerHeading = kind === 'heading' && line.kind !== 'heading' ? parseLinePrefix(line.text) : null;
        const replaced = line.marker.length + (innerHeading?.kind === 'heading' ? innerHeading.marker.length : 0);

        edits.push(editFront(line, moveQuote(line.quote, getShifts(around)) + (nextColumns === columns ? line.indent : ' '.repeat(nextColumns)), remove ? '' : inserted, replaced));
        items.length = around.length;

        const isItem = isListKind(line.kind);
        const ownBlock = joinedLines.get(firstLine + index);
        const nextLine = lines[index + 1];
        // The rows below the first one of a table, and a list, quote or code block further in than an indented text, belong inside of the new item.
        const isHanging = isList && !isItem && nextLine !== undefined && (nextLine.columns[quoteDepth] ?? 0) > columns && (ownBlock?.token.type === 'table_open' || (columns > 0 && (nextLine.isFixed || isListKind(nextLine.kind) || nextLine.columns.length > line.columns.length)));
        const nextContentColumn = nextColumns + inserted.length;
        const textColumn = isItem ? getContentColumn(line) : columns;
        const item = {contentColumn: textColumn + (isItem ? 0 : isHanging ? 1 : inserted.length), quoteDepth};
        const innerColumns = isItem || isHanging ? getInnerColumns(lines, index + 1, item) : Infinity;

        if (isList) {
            items.push({...item, number, shift: Math.max(shift, nextContentColumn - innerColumns)});
        } else if (isItem) {
            items.push({...item, number: 0, shift: movesOut && innerColumns >= outerColumn + 4 && innerColumns < textColumn + 4 ? outerColumn + 3 - innerColumns : 0});
        }

        const block = ownBlock?.token.type === 'fence' ? ownBlock : blocksBelow.get(firstLine + index);
        const isTable = block?.token.type === 'table_open';

        follower = null;

        // A line in between that looks like an item becomes one and takes the block over. In the second pass a table stays, inside of the item above that its text now continues.
        if (block && !lines.slice(index + 1, block.startLine - firstLine).some(({kind: nextKind}) => isListKind(nextKind)) && !(movesOut && isTable)) {
            const startIndex = Math.max(block.startLine - firstLine, index + 1);
            const endIndex = block.endLine - firstLine;
            const blockColumns = getInnerColumns(lines.slice(startIndex, endIndex), 0, {contentColumn: 0, quoteDepth});
            let blockShift = nextColumns - textColumn;

            if (isList) {
                blockShift = isTable ? Math.max(nextContentColumn - blockColumns, 0) : nextContentColumn - Math.min(textColumn, blockColumns);
            }

            follower = {endIndex, shifts: getShifts([...around, {quoteDepth, shift: blockShift}]), startIndex};
        }
    }

    const result = editLines(value, selection, start, edits);

    return isList || movesOut || keepsBlocks(blocks, parseBlocks(result.value), lines, firstLine) ? result : applyLineMarker(value, selection, {kind, marker}, true);
};
