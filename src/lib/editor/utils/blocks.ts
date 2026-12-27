import MarkdownIt from 'markdown-it';

import {getLineEnd, getLineStart} from './lines';

type Token = ReturnType<MarkdownIt['parse']>[number];

interface Block {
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

const getBlocksAt = (value: string, offset: number): Block[] => {
    const line = getLineIndex(value, offset);

    return parseBlocks(value).filter(({endLine, startLine}) => startLine <= line && line < endLine);
};

const getBlockRange = (value: string, {endLine, startLine}: Block): TextRange => ({start: getLineOffset(value, startLine), end: getLineEnd(value, getLineOffset(value, endLine - 1))});

/** The fenced code block around an offset, its fence lines included. */
export const findFenceAt = (value: string, offset: number): MarkdownFence | null => {
    if (!/`{3}|~{3}/.test(value)) {
        return null;
    }

    const blocks = getBlocksAt(value, offset);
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
export const findJoinedLinesAt = (value: string, offset: number): TextRange | null => {
    const block = getBlocksAt(value, offset).find(({endLine, startLine, token}) => token.type === 'table_open' || token.type === 'fence' || (token.type === 'heading_open' && endLine - startLine > 1));

    return block ? getBlockRange(value, block) : null;
};
