import MarkdownIt from 'markdown-it';

import {getColumns, getContentColumn, getLineEnd, getLineStart, isBlank, parseLinePrefix} from './lines';

type Token = ReturnType<MarkdownIt['parse']>[number];

export interface Block {
    /** First line behind the block. */
    endLine: number;
    startLine: number;
    token: Token;
}

export interface TextRange {
    end: number;
    start: number;
}

export interface MarkdownFence extends TextRange {
    /** The code lines; the closing line, if any, starts one character behind. */
    content: TextRange;
    /** What the opening line holds before the fence: quote and list markers and indentation. */
    prefix: string;
    /** Number of quotes the fence stands in. */
    quoteDepth: number;
}

let blockParser: MarkdownIt | null = null;

/** The block structure as the renderer sees it, outer blocks before the blocks inside them. */
export const parseBlocks = (value: string): Block[] => {
    const tokens: Token[] = [];

    blockParser ??= new MarkdownIt();
    // The parser counts a lone \r as a line and drops an empty last line; neither may shift the line numbers.
    blockParser.block.parse(`${value.replace(/\r/g, ' ')}\n`, blockParser, {}, tokens);

    return tokens.flatMap(token => (token.map ? [{endLine: token.map[1], startLine: token.map[0], token}] : []));
};

export const getLineIndex = (value: string, offset: number): number => {
    let line = 0;

    for (let lineBreak = value.indexOf('\n'); lineBreak !== -1 && lineBreak < offset; lineBreak = value.indexOf('\n', lineBreak + 1)) {
        line += 1;
    }

    return line;
};

const getLineOffset = (value: string, line: number): number => {
    let offset = 0;

    for (let index = 0; index < line; index += 1) {
        offset = getLineEnd(value, offset) + 1;
    }

    return offset;
};

const getBlocksAt = (blocks: readonly Block[], line: number): Block[] => blocks.filter(({endLine, startLine}) => startLine <= line && line < endLine);

export const getBlockRange = (value: string, {endLine, startLine}: Block): TextRange => ({start: getLineOffset(value, startLine), end: getLineEnd(value, getLineOffset(value, endLine - 1))});

/** The fenced code block around an offset, its fence lines included. */
export const findFenceAt = (value: string, offset: number): MarkdownFence | null => {
    if (!/`{3}|~{3}/.test(value)) {
        return null;
    }

    const blocks = getBlocksAt(parseBlocks(value), getLineIndex(value, offset));
    const fence = blocks.find(({token}) => token.type === 'fence');

    if (!fence) {
        return null;
    }

    const {end, start} = getBlockRange(value, fence);
    const contentStart = getLineEnd(value, start) + 1;
    const isClosed = fence.endLine - fence.startLine - 1 > fence.token.content.split('\n').length - 1;

    return {content: {start: contentStart, end: Math.max(contentStart, isClosed ? getLineStart(value, end) - 1 : end)}, end, prefix: /^.*?(?=`{3}|~{3})/.exec(value.slice(start, end))?.[0] ?? '', quoteDepth: blocks.filter(({token}) => token.type === 'blockquote_open').length, start};
};

/** The table, code block or underlined heading around an offset: lines that only work together. */
export const findJoinedLinesAt = (value: string, offset: number, blocks: readonly Block[]): TextRange | null => {
    const block = getBlocksAt(blocks, getLineIndex(value, offset)).find(({endLine, startLine, token}) => token.type === 'table_open' || token.type === 'fence' || (token.type === 'heading_open' && endLine - startLine > 1));

    return block ? getBlockRange(value, block) : null;
};

/** The table directly below a text, or the indented code behind it, by each line of that text: at another indentation they would become a part of it. */
export const getBlocksBelow = (blocks: readonly Block[]): Map<number, Block> => {
    const below = new Map<number, Block>();

    for (const [index, block] of blocks.entries()) {
        const text = blocks[index - 1];

        if (text?.token.type === 'inline' && (block.token.type === 'code_block' || (block.token.type === 'table_open' && text.endLine === block.startLine))) {
            for (let line = text.startLine; line < text.endLine; line += 1) {
                below.set(line, block);
            }
        }
    }

    return below;
};

/** Start of the text directly above a table that starts at an offset. */
export const findTextAboveTable = (value: string, offset: number, blocks: readonly Block[]): number | null => {
    const table = blocks.find(block => block.token.type === 'table_open' && block.startLine === getLineIndex(value, offset));
    const text = blocks.find(block => block.token.type === 'inline' && block.endLine === table?.startLine);

    return text ? getBlockRange(value, text).start : null;
};

/** End of the outermost list item that holds text in front of an offset and behind it. */
export const findItemEnd = (value: string, offset: number, blocks: readonly Block[]): number | null => {
    const line = getLineIndex(value, offset);
    const item = getBlocksAt(blocks, line).find(({startLine, token}) => token.type === 'list_item_open' && (startLine < line || offset > getLineStart(value, offset)));

    if (!item) {
        return null;
    }

    // An item counts the blank lines below it as its own.
    const rest = value.slice(offset, getBlockRange(value, item).end).trimEnd();

    return rest === '' ? null : getLineEnd(value, offset + rest.length);
};

/**
 * Column at which a quote marker or fence for whole lines keeps them in their list item: that of their own indentation,
 * but not so far in that it would be code. 0 outside of lists.
 */
export const getMarkerColumn = (value: string, {end, start}: TextRange, blocks: readonly Block[]): number => {
    const firstLine = getLineIndex(value, start);
    const lastLine = getLineIndex(value, end);
    const item = blocks.filter(({endLine, startLine, token}) => token.type === 'list_item_open' && startLine < firstLine && lastLine < endLine).pop();
    const itemStart = item ? getLineOffset(value, item.startLine) : 0;
    const itemPrefix = item ? parseLinePrefix(value.slice(itemStart, getLineEnd(value, itemStart))) : null;
    const itemColumn = itemPrefix?.quote === '' ? getContentColumn(itemPrefix) : 0;
    let column = Infinity;

    for (const line of value.slice(start, end).split('\n')) {
        if (!isBlank(line)) {
            column = Math.min(column, getColumns(/^[ \t]*/.exec(line)?.[0] ?? ''));
        }
    }

    if (itemColumn === 0 || column < itemColumn || column === Infinity) {
        return 0;
    }

    return column < itemColumn + 4 ? column : itemColumn;
};
