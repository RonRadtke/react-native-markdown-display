import MarkdownIt from 'markdown-it';

import type {MarkdownCommand} from '../types';

/**
 * Kinds of markdown structure the editor recognises in a source string.
 *
 * Inline spans: `bold`, `italic`, `underline`, `strikethrough`, `inline-code`,
 * `escape`, `link`, `image`, `autolink`. Block spans: `heading`, `list-item`,
 * `blockquote`, `code-block`, `thematic-break`, `table`, `table-header-cell`,
 * `table-cell`, `table-pipe`, `table-delimiter`.
 */
export type MarkdownSpanType = 'bold' | 'italic' | 'underline' | 'strikethrough' | 'inline-code' | 'escape' | 'link' | 'image' | 'autolink' | 'heading' | 'list-item' | 'blockquote' | 'code-block' | 'thematic-break' | 'table' | 'table-header-cell' | 'table-cell' | 'table-pipe' | 'table-delimiter';

/**
 * A recognised piece of markdown structure, in UTF-16 offsets of the source.
 *
 * `[start, contentStart)` and `[contentEnd, end)` are syntax (markers such as
 * `**`, `# `, `](url)` or a fence line); `[contentStart, contentEnd)` is the
 * content they format. Marker-only spans (pipes, thematic breaks) have
 * `contentStart === contentEnd === end`.
 *
 * This is the contract between the parser and any surface that styles
 * markdown source, including native add-ons: the text never changes, only how
 * these ranges are drawn.
 */
export interface MarkdownSpan {
    contentEnd: number;
    contentStart: number;
    end: number;
    /** Heading level, blockquote depth, or list indentation in columns. */
    level?: number;
    /** For `list-item`: whether the marker is a number. */
    ordered?: boolean;
    start: number;
    type: MarkdownSpanType;
}

export interface MarkdownSpanOptions {
    /** Recognise `++underline++` like the opt-in underline plugin. Defaults to false, like `createMarkdownIt()`. */
    underline?: boolean | undefined;
}

/** Style keys a styled surface applies to runs of source text. */
export type MarkdownStyleKey = 'heading1' | 'heading2' | 'heading3' | 'heading4' | 'heading5' | 'heading6' | 'blockquote' | 'code-block' | 'table' | 'table-header' | 'bold' | 'italic' | 'underline' | 'strikethrough' | 'link' | 'image' | 'inline-code' | 'list-marker' | 'syntax';

/** Application order of style keys: later keys override earlier ones. */
export const MARKDOWN_STYLE_KEY_ORDER: readonly MarkdownStyleKey[] = ['heading1', 'heading2', 'heading3', 'heading4', 'heading5', 'heading6', 'blockquote', 'code-block', 'table', 'table-header', 'bold', 'italic', 'underline', 'strikethrough', 'link', 'image', 'inline-code', 'list-marker', 'syntax'];

/** A run of source text that shares one set of style keys. */
export interface MarkdownStyledRun {
    /** Style keys in `MARKDOWN_STYLE_KEY_ORDER`, joined with `|`; empty for plain text. */
    styleKey: string;
    text: string;
}

export type MarkdownLineKind = 'blank' | 'paragraph' | 'heading' | 'setext-text' | 'setext-underline' | 'thematic-break' | 'fence-open' | 'fence-body' | 'fence-close' | 'indented-code' | 'table-header' | 'table-delimiter' | 'table-row' | 'list-item';

interface LineContext {
    kind: MarkdownLineKind;
    /** Heading level for `heading`, `setext-text` and `setext-underline`. */
    level: number;
    quoteDepth: number;
    /** Offset after the blockquote prefix (`> > `). */
    quoteEnd: number;
}

/** Parse result of one line; cached by line text and context and shared between documents. */
export interface MarkdownParsedLine {
    readonly runs: readonly MarkdownStyledRun[];
    /** Spans that start and end on this line, in line-relative offsets. */
    readonly spans: readonly MarkdownSpan[];
}

export interface MarkdownEditorLine {
    readonly kind: MarkdownLineKind;
    /** Stable React key: the parse key plus an occurrence counter for duplicate lines. */
    readonly key: string;
    readonly level: number;
    readonly parsed: MarkdownParsedLine;
    readonly quoteDepth: number;
    readonly quoteEnd: number;
    readonly start: number;
    /** `'\n'`, `'\r\n'` or `''` for the last line. */
    readonly terminator: string;
    readonly text: string;
}

export interface MarkdownEditorModel {
    readonly lines: readonly MarkdownEditorLine[];
    readonly source: string;
}

const md = new MarkdownIt();
const {helpers, utils} = md;

type InlineFormat = 'bold' | 'italic' | 'underline' | 'strikethrough';

const ESCAPABLE = '\\!"#$%&\'()*+,./:;<=>?@[]^_`{|}~-';
const DIGITAL_ENTITY_RE = /^&#((?:x[a-f0-9]{1,6}|[0-9]{1,7}));/i;
const NAMED_ENTITY_RE = /^&([a-z][a-z0-9]{1,31});/i;
// markdown-it rules_inline/autolink.mjs
const EMAIL_RE = /^([a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*)$/;
// eslint-disable-next-line no-control-regex -- copied verbatim from markdown-it
const AUTOLINK_RE = /^([a-zA-Z][a-zA-Z0-9+.-]{1,31}):([^<>\x00-\x20]*)$/;

const FENCE_RE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const ATX_RE = /^( {0,3})(#{1,6})(?=[ \t]|$)/;
const SETEXT_RE = /^ {0,3}(=+|-+)[ \t]*$/;
const HR_RE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const LIST_RE = /^([ \t]*)([-*+]|\d{1,9}[.)])(?=[ \t]|$)([ \t]*)/;
const QUOTE_RE = /^ {0,3}>[ \t]?/;
const INDENTED_RE = /^(?: {4}|\t)/;
const BLANK_RE = /^[ \t]*$/;
const DELIMITER_CELL_RE = /^:?-+:?$/;

const CODE_MARKER = 0x60;
const STAR = 0x2a;
const UNDERSCORE = 0x5f;
const TILDE = 0x7e;
const PLUS = 0x2b;

const DELIMITER_FORMATS: Record<number, InlineFormat> = {[PLUS]: 'underline', [STAR]: 'italic', [TILDE]: 'strikethrough', [UNDERSCORE]: 'italic'};

interface Delimiter {
    close: boolean;
    end: number;
    length: number;
    marker: number;
    open: boolean;
    token: number;
}

interface DelimiterToken {
    end: number;
    format: InlineFormat;
    start: number;
}

/** Inline token stream: delimiter runs, or `null` for any other token (text, code, link parts). */
type TokenStream = (DelimiterToken | null)[];

interface ScopeBounds {
    /** Characters before this offset count as whitespace for delimiter flanking. */
    lower: number;
    /** Characters at or after this offset count as whitespace for delimiter flanking. */
    upper: number;
}

/** Port of markdown-it's `StateInline.scanDelims`. */
const scanDelims = (line: string, start: number, bounds: ScopeBounds, canSplitWord: boolean): {canClose: boolean; canOpen: boolean; length: number} => {
    const marker = line.charCodeAt(start);
    const lastChar = start > bounds.lower ? line.charCodeAt(start - 1) : 0x20;
    let pos = start;

    while (pos < bounds.upper && line.charCodeAt(pos) === marker) {
        pos += 1;
    }

    const nextChar = pos < bounds.upper ? line.charCodeAt(pos) : 0x20;
    const isLastPunct = utils.isMdAsciiPunct(lastChar) || utils.isPunctChar(String.fromCharCode(lastChar));
    const isNextPunct = utils.isMdAsciiPunct(nextChar) || utils.isPunctChar(String.fromCharCode(nextChar));
    const isLastWhiteSpace = utils.isWhiteSpace(lastChar);
    const isNextWhiteSpace = utils.isWhiteSpace(nextChar);
    const leftFlanking = !isNextWhiteSpace && (!isNextPunct || isLastWhiteSpace || isLastPunct);
    const rightFlanking = !isLastWhiteSpace && (!isLastPunct || isNextWhiteSpace || isNextPunct);

    return {canClose: rightFlanking && (canSplitWord || !leftFlanking || isNextPunct), canOpen: leftFlanking && (canSplitWord || !rightFlanking || isLastPunct), length: pos - start};
};

/** Port of markdown-it's `balance_pairs` rule. */
const balancePairs = (delimiters: Delimiter[]): void => {
    const max = delimiters.length;

    if (max === 0) {
        return;
    }

    const openersBottom = new Map<number, number[]>();
    const jumps: number[] = [];
    let headerIdx = 0;
    let lastTokenIdx = -2;

    for (let closerIdx = 0; closerIdx < max; closerIdx += 1) {
        const closer = delimiters[closerIdx]!;

        jumps.push(0);

        if (delimiters[headerIdx]!.marker !== closer.marker || lastTokenIdx !== closer.token - 1) {
            headerIdx = closerIdx;
        }

        lastTokenIdx = closer.token;

        if (!closer.close) {
            continue;
        }

        let bottoms = openersBottom.get(closer.marker);

        if (!bottoms) {
            bottoms = [-1, -1, -1, -1, -1, -1];
            openersBottom.set(closer.marker, bottoms);
        }

        const minOpenerIdx = bottoms[(closer.open ? 3 : 0) + (closer.length % 3)]!;
        let openerIdx = headerIdx - jumps[headerIdx]! - 1;
        let newMinOpenerIdx = openerIdx;

        for (; openerIdx > minOpenerIdx; openerIdx -= jumps[openerIdx]! + 1) {
            const opener = delimiters[openerIdx]!;

            if (opener.marker !== closer.marker) {
                continue;
            }

            if (opener.open && opener.end < 0) {
                const isOddMatch = (opener.close || closer.open) && (opener.length + closer.length) % 3 === 0 && (opener.length % 3 !== 0 || closer.length % 3 !== 0);

                if (!isOddMatch) {
                    const lastJump = openerIdx > 0 && !delimiters[openerIdx - 1]!.open ? jumps[openerIdx - 1]! + 1 : 0;

                    jumps[closerIdx] = closerIdx - openerIdx + lastJump;
                    jumps[openerIdx] = lastJump;
                    closer.open = false;
                    opener.end = closerIdx;
                    opener.close = false;
                    newMinOpenerIdx = -1;
                    lastTokenIdx = -2;
                    break;
                }
            }
        }

        if (newMinOpenerIdx !== -1) {
            bottoms[(closer.open ? 3 : 0) + (closer.length % 3)] = newMinOpenerIdx;
        }
    }
};

const delimiterToken = (tokens: TokenStream, index: number): DelimiterToken => {
    const token = tokens[index];

    if (!token) {
        throw new Error('Delimiter bookkeeping is out of sync with the token stream');
    }

    return token;
};

/** Emit spans for the delimiter pairs of one scope, following markdown-it's emphasis and strikethrough post-processing. */
const pairDelimiters = (tokens: TokenStream, delimiters: Delimiter[], spans: MarkdownSpan[]): void => {
    balancePairs(delimiters);

    for (let index = delimiters.length - 1; index >= 0; index -= 1) {
        const start = delimiters[index]!;

        if (start.end === -1) {
            continue;
        }

        const end = delimiters[start.end]!;
        const opener = delimiterToken(tokens, start.token);
        const closer = delimiterToken(tokens, end.token);

        if (start.marker !== STAR && start.marker !== UNDERSCORE) {
            // markdown-it renders the lone marker of an odd closing run (`~~x~~~`) after the
            // closing tag; in source order it sits inside the content, so it is styled as content.
            spans.push({contentEnd: closer.start, contentStart: opener.end, end: closer.end, start: opener.start, type: opener.format});
            continue;
        }

        const previous = index > 0 ? delimiters[index - 1]! : null;
        const following = delimiters[start.end + 1];
        const isStrong = previous !== null && following !== undefined && previous.end === start.end + 1 && previous.marker === start.marker && previous.token === start.token - 1 && following.token === end.token + 1;

        if (isStrong) {
            spans.push({contentEnd: closer.start, contentStart: opener.end, end: delimiterToken(tokens, following.token).end, start: delimiterToken(tokens, previous.token).start, type: 'bold'});
            index -= 1;
            continue;
        }

        spans.push({contentEnd: closer.start, contentStart: opener.end, end: closer.end, start: opener.start, type: 'italic'});
    }
};

/**
 * Per inline block parse state, mirroring the parts of markdown-it's
 * `StateInline` that change what gets parsed: the backtick scan cache and the
 * `skipToken` position cache. Both are shared by link label scans and the main
 * tokenizer, exactly as in markdown-it, so a failed link label scan affects the
 * code spans after it the same way.
 */
interface InlineState {
    backticks: number[];
    backticksScanned: boolean;
    cache: Map<number, number>;
    /** Start of the inline source: characters before it count as whitespace for flanking. */
    lower: number;
    /** End of the inline source (markdown-it's `src.length`). */
    srcEnd: number;
    underline: boolean;
}

const createInlineState = (from: number, to: number, underline: boolean): InlineState => ({backticks: [], backticksScanned: false, cache: new Map(), lower: from, srcEnd: to, underline});

/** Port of markdown-it's backticks rule: the end of the token and, for a code span, its content range. */
const scanBackticks = (line: string, start: number, max: number, state: InlineState): {code: {contentEnd: number; contentStart: number} | null; end: number} => {
    let pos = start + 1;

    while (pos < max && line.charCodeAt(pos) === CODE_MARKER) {
        pos += 1;
    }

    const openerLength = pos - start;

    if (state.backticksScanned && (state.backticks[openerLength] ?? 0) <= start) {
        return {code: null, end: pos};
    }

    let matchEnd = pos;

    for (;;) {
        const matchStart = line.indexOf('`', matchEnd);

        if (matchStart === -1 || matchStart >= state.srcEnd) {
            break;
        }

        matchEnd = matchStart + 1;

        while (matchEnd < max && line.charCodeAt(matchEnd) === CODE_MARKER) {
            matchEnd += 1;
        }

        const closerLength = matchEnd - matchStart;

        if (closerLength === openerLength) {
            const padding = /^ (.+) $/.test(line.slice(pos, matchStart)) ? 1 : 0;

            return {code: {contentEnd: matchStart - padding, contentStart: pos + padding}, end: matchEnd};
        }

        state.backticks[closerLength] = matchStart;
    }

    state.backticksScanned = true;

    return {code: null, end: pos};
};

const entityEnd = (line: string, start: number, max: number): number => {
    if (start + 1 >= max) {
        return -1;
    }

    if (line.charCodeAt(start + 1) === 0x23) {
        const match = DIGITAL_ENTITY_RE.exec(line.slice(start, start + 12));

        return match ? start + match[0].length : -1;
    }

    const match = NAMED_ENTITY_RE.exec(line.slice(start, start + 34));

    return match && utils.unescapeAll(match[0]) !== match[0] ? start + match[0].length : -1;
};

/** markdown-it's text rule stops at these characters (rules_inline/text.mjs). */
const isTerminatorChar = (code: number): boolean => code === 0x0a || code === 0x21 || code === 0x23 || code === 0x24 || code === 0x25 || code === 0x26 || code === 0x2a || code === 0x2b || code === 0x2d || code === 0x3a || code === 0x3c || code === 0x3d || code === 0x3e || code === 0x40 || code === 0x5b || code === 0x5c || code === 0x5d || code === 0x5e || code === 0x5f || code === 0x60 || code === 0x7b || code === 0x7d || code === 0x7e;

/** End of the token the silent inline rules recognise at `pos`, or -1 (markdown-it's rule order). */
const silentRuleEnd = (line: string, pos: number, max: number, state: InlineState): number => {
    const code = line.charCodeAt(pos);

    if (!isTerminatorChar(code)) {
        let end = pos + 1;

        while (end < max && !isTerminatorChar(line.charCodeAt(end))) {
            end += 1;
        }

        return end;
    }

    switch (code) {
        case 0x5c:
            return pos + 1 < max ? pos + 2 : -1;
        case CODE_MARKER:
            return scanBackticks(line, pos, max, state).end;
        case 0x5b:
            return linkEnd(line, pos, max, state);
        case 0x21:
            return imageEnd(line, pos, max, state);
        case 0x3c:
            return autolinkEnd(line, pos, max);
        case 0x26:
            return entityEnd(line, pos, max);
        default:
            return -1;
    }
};

/** Port of markdown-it's `ParserInline.skipToken`, including its position cache. */
const skipToken = (line: string, pos: number, max: number, state: InlineState): number => {
    const cached = state.cache.get(pos);

    if (cached !== undefined) {
        return cached;
    }

    const end = silentRuleEnd(line, pos, max, state);
    const next = end === -1 ? pos + 1 : end;

    state.cache.set(pos, next);

    return next;
};

/** Port of markdown-it's `parseLinkLabel`: the offset of the closing `]`, or -1. */
const parseLinkLabel = (line: string, start: number, max: number, state: InlineState, disableNested: boolean): number => {
    let level = 1;
    let pos = start + 1;

    while (pos < max) {
        const marker = line.charCodeAt(pos);

        if (marker === 0x5d) {
            level -= 1;

            if (level === 0) {
                return pos;
            }
        }

        const previous = pos;

        pos = skipToken(line, pos, max, state);

        if (marker === 0x5b) {
            if (previous === pos - 1) {
                level += 1;
            } else if (disableNested) {
                return -1;
            }
        }
    }

    return -1;
};

const skipLinkSpaces = (line: string, from: number, limit: number): number => {
    let pos = from;

    while (pos < limit && (utils.isSpace(line.charCodeAt(pos)) || line.charCodeAt(pos) === 0x0a)) {
        pos += 1;
    }

    return pos;
};

/** Port of the inline part of markdown-it's link and image rules: the offset after `)`, or -1. */
const inlineLinkEnd = (line: string, labelEnd: number, limit: number): number => {
    let pos = labelEnd + 1;

    if (pos >= limit || line.charCodeAt(pos) !== 0x28) {
        return -1;
    }

    pos = skipLinkSpaces(line, pos + 1, limit);

    if (pos >= limit) {
        return -1;
    }

    const destination = helpers.parseLinkDestination(line, pos, limit);

    if (destination.ok) {
        if (md.validateLink(md.normalizeLink(destination.str))) {
            pos = destination.pos;
        }

        const titleStart = skipLinkSpaces(line, pos, limit);
        const title = helpers.parseLinkTitle(line, titleStart, limit);

        if (titleStart < limit && titleStart !== pos && title.ok) {
            pos = skipLinkSpaces(line, title.pos, limit);
        } else {
            pos = titleStart;
        }
    }

    return pos < limit && line.charCodeAt(pos) === 0x29 ? pos + 1 : -1;
};

/** markdown-it's link rule without reference links (no definitions are known): the end, or -1. */
function linkEnd(line: string, start: number, max: number, state: InlineState): number {
    const labelEnd = parseLinkLabel(line, start, max, state, true);

    return labelEnd < 0 ? -1 : inlineLinkEnd(line, labelEnd, max);
}

function imageEnd(line: string, start: number, max: number, state: InlineState): number {
    if (line.charCodeAt(start + 1) !== 0x5b) {
        return -1;
    }

    const labelEnd = parseLinkLabel(line, start + 1, max, state, false);

    return labelEnd < 0 ? -1 : inlineLinkEnd(line, labelEnd, max);
}

/** Port of markdown-it's autolink rule: the offset after `>`, or -1. */
function autolinkEnd(line: string, start: number, limit: number): number {
    let pos = start + 1;

    while (pos < limit) {
        const code = line.charCodeAt(pos);

        if (code === 0x3c) {
            return -1;
        }

        if (code === 0x3e) {
            break;
        }

        pos += 1;
    }

    if (pos >= limit) {
        return -1;
    }

    const url = line.slice(start + 1, pos);

    if (AUTOLINK_RE.test(url)) {
        return md.validateLink(md.normalizeLink(url)) ? pos + 1 : -1;
    }

    if (EMAIL_RE.test(url)) {
        return md.validateLink(md.normalizeLink(`mailto:${url}`)) ? pos + 1 : -1;
    }

    return -1;
}

/**
 * Tokenize one inline scope (a paragraph line, heading content, table cell or
 * link label) like markdown-it's `ParserInline.tokenize`. Spans for code,
 * escapes, links and images are emitted directly; the returned delimiters
 * still have to be paired with `pairDelimiters`.
 */
const tokenizeScope = (line: string, from: number, to: number, state: InlineState, tokens: TokenStream, spans: MarkdownSpan[]): Delimiter[] => {
    const delimiters: Delimiter[] = [];
    const bounds: ScopeBounds = {lower: state.lower, upper: to};
    let pos = from;

    while (pos < to) {
        const code = line.charCodeAt(pos);

        if (!isTerminatorChar(code)) {
            tokens.push(null);
            pos += 1;

            while (pos < to && !isTerminatorChar(line.charCodeAt(pos))) {
                pos += 1;
            }

            continue;
        }

        if (code === 0x5c && pos + 1 < to) {
            if (ESCAPABLE.includes(line[pos + 1]!)) {
                spans.push({contentEnd: pos + 2, contentStart: pos + 1, end: pos + 2, start: pos, type: 'escape'});
            }

            tokens.push(null);
            pos += 2;
            continue;
        }

        if (code === CODE_MARKER) {
            const scanned = scanBackticks(line, pos, to, state);

            if (scanned.code) {
                spans.push({contentEnd: scanned.code.contentEnd, contentStart: scanned.code.contentStart, end: scanned.end, start: pos, type: 'inline-code'});
            }

            tokens.push(null);
            pos = scanned.end;
            continue;
        }

        if (code === TILDE || (code === PLUS && state.underline)) {
            const scanned = scanDelims(line, pos, bounds, true);

            if (scanned.length >= 2) {
                let offset = 0;

                if (scanned.length % 2 === 1) {
                    tokens.push(null);
                    offset = 1;
                }

                for (; offset < scanned.length; offset += 2) {
                    tokens.push({end: pos + offset + 2, format: DELIMITER_FORMATS[code]!, start: pos + offset});

                    // markdown-it-ins skips delimiters that can neither open nor close.
                    if (code === PLUS && !scanned.canOpen && !scanned.canClose) {
                        continue;
                    }

                    delimiters.push({close: scanned.canClose, end: -1, length: 0, marker: code, open: scanned.canOpen, token: tokens.length - 1});
                }

                pos += scanned.length;
                continue;
            }
        }

        if (code === STAR || code === UNDERSCORE) {
            const scanned = scanDelims(line, pos, bounds, code === STAR);

            for (let offset = 0; offset < scanned.length; offset += 1) {
                tokens.push({end: pos + offset + 1, format: DELIMITER_FORMATS[code]!, start: pos + offset});
                delimiters.push({close: scanned.canClose, end: -1, length: scanned.length, marker: code, open: scanned.canOpen, token: tokens.length - 1});
            }

            pos += scanned.length;
            continue;
        }

        if (code === 0x5b) {
            const labelEnd = parseLinkLabel(line, pos, to, state, true);
            const end = labelEnd < 0 ? -1 : inlineLinkEnd(line, labelEnd, to);

            if (end !== -1) {
                // The label is tokenized with the same state; its delimiters form a scope of their own.
                const labelSpans: MarkdownSpan[] = [];

                tokens.push(null);
                pairDelimiters(tokens, tokenizeScope(line, pos + 1, labelEnd, state, tokens, labelSpans), labelSpans);
                tokens.push(null);
                spans.push({contentEnd: labelEnd, contentStart: pos + 1, end, start: pos, type: 'link'}, ...labelSpans);
                pos = end;
                continue;
            }
        }

        if (code === 0x21 && line.charCodeAt(pos + 1) === 0x5b) {
            const labelEnd = parseLinkLabel(line, pos + 1, to, state, false);
            const end = labelEnd < 0 ? -1 : inlineLinkEnd(line, labelEnd, to);

            if (end !== -1) {
                // markdown-it parses the alt text as a separate inline source.
                const altSpans: MarkdownSpan[] = [];
                const altTokens: TokenStream = [];
                const altState = createInlineState(pos + 2, labelEnd, state.underline);

                pairDelimiters(altTokens, tokenizeScope(line, pos + 2, labelEnd, altState, altTokens, altSpans), altSpans);
                tokens.push(null);
                spans.push({contentEnd: labelEnd, contentStart: pos + 2, end, start: pos, type: 'image'}, ...altSpans);
                pos = end;
                continue;
            }
        }

        if (code === 0x3c) {
            const end = autolinkEnd(line, pos, to);

            if (end !== -1) {
                tokens.push(null);
                spans.push({contentEnd: end - 1, contentStart: pos + 1, end, start: pos, type: 'autolink'});
                pos = end;
                continue;
            }
        }

        if (code === 0x26) {
            const end = entityEnd(line, pos, to);

            if (end !== -1) {
                tokens.push(null);
                pos = end;
                continue;
            }
        }

        // A terminator no rule claims is literal text.
        tokens.push(null);
        pos += 1;
    }

    return delimiters;
};

const parseInline = (line: string, from: number, to: number, spans: MarkdownSpan[], underline: boolean): void => {
    if (from >= to) {
        return;
    }

    const tokens: TokenStream = [];
    const state = createInlineState(from, to, underline);

    pairDelimiters(tokens, tokenizeScope(line, from, to, state, tokens, spans), spans);
};

const leadingSpacesEnd = (text: string, from: number): number => {
    let pos = from;

    while (pos < text.length && (text.charCodeAt(pos) === 0x20 || text.charCodeAt(pos) === 0x09)) {
        pos += 1;
    }

    return pos;
};

const trailingSpacesStart = (text: string, from: number, to: number): number => {
    let pos = to;

    while (pos > from && (text.charCodeAt(pos - 1) === 0x20 || text.charCodeAt(pos - 1) === 0x09)) {
        pos -= 1;
    }

    return pos;
};

/** Unescaped pipe offsets of a table line, following markdown-it's `escapedSplit`. */
const tablePipes = (text: string, from: number): number[] => {
    const pipes: number[] = [];
    let escaped = false;

    for (let pos = from; pos < text.length; pos += 1) {
        const code = text.charCodeAt(pos);

        if (code === 0x7c && !escaped) {
            pipes.push(pos);
        }

        // markdown-it treats any pipe directly after a backslash as escaped.
        escaped = code === 0x5c;
    }

    return pipes;
};

const parseTableRow = (text: string, from: number, header: boolean, spans: MarkdownSpan[], underline: boolean): void => {
    const pipes = tablePipes(text, from);
    const boundaries = [from - 1, ...pipes, text.length];

    for (const pipe of pipes) {
        spans.push({contentEnd: pipe + 1, contentStart: pipe + 1, end: pipe + 1, start: pipe, type: 'table-pipe'});
    }

    for (let index = 0; index + 1 < boundaries.length; index += 1) {
        const cellStart = leadingSpacesEnd(text, boundaries[index]! + 1);
        const cellEnd = trailingSpacesStart(text, cellStart, boundaries[index + 1]!);

        if (cellStart >= cellEnd) {
            continue;
        }

        spans.push({contentEnd: cellEnd, contentStart: cellStart, end: cellEnd, start: cellStart, type: header ? 'table-header-cell' : 'table-cell'});
        parseInline(text, cellStart, cellEnd, spans, underline);
    }
};

/** Content range of an ATX heading, following markdown-it's heading rule. */
const atxContent = (text: string, from: number, hashesEnd: number): {contentEnd: number; contentStart: number} => {
    const contentStart = leadingSpacesEnd(text, hashesEnd);
    let max = trailingSpacesStart(text, contentStart, text.length);
    let closing = max;

    while (closing > contentStart && text.charCodeAt(closing - 1) === 0x23) {
        closing -= 1;
    }

    if (closing < max && (closing === contentStart || text.charCodeAt(closing - 1) === 0x20 || text.charCodeAt(closing - 1) === 0x09)) {
        max = trailingSpacesStart(text, contentStart, closing);
    }

    return {contentEnd: Math.max(max, contentStart), contentStart: Math.max(contentStart, from)};
};

const blockStyleKeys = (context: LineContext): MarkdownStyleKey[] => {
    const keys: MarkdownStyleKey[] = [];

    if (context.kind === 'heading' || context.kind === 'setext-text') {
        keys.push(`heading${Math.min(Math.max(context.level, 1), 6)}` as MarkdownStyleKey);
    }

    if (context.quoteDepth > 0) {
        keys.push('blockquote');
    }

    if (context.kind === 'fence-open' || context.kind === 'fence-body' || context.kind === 'fence-close' || context.kind === 'indented-code') {
        keys.push('code-block');
    }

    if (context.kind === 'table-header' || context.kind === 'table-delimiter' || context.kind === 'table-row') {
        keys.push('table');
    }

    return keys;
};

const INLINE_CONTENT_KEYS: Partial<Record<MarkdownSpanType, MarkdownStyleKey>> = {autolink: 'link', bold: 'bold', image: 'image', 'inline-code': 'inline-code', italic: 'italic', link: 'link', strikethrough: 'strikethrough', 'table-header-cell': 'table-header', underline: 'underline'};

const KEY_RANK = new Map<MarkdownStyleKey, number>(MARKDOWN_STYLE_KEY_ORDER.map((key, index) => [key, index]));

/** Split a line into runs that share style keys. */
const computeRuns = (text: string, context: LineContext, spans: readonly MarkdownSpan[]): MarkdownStyledRun[] => {
    const intervals: {end: number; key: MarkdownStyleKey; start: number}[] = [];
    const push = (start: number, end: number, key: MarkdownStyleKey): void => {
        if (end > start) {
            intervals.push({end, key, start});
        }
    };

    for (const span of spans) {
        const contentKey = INLINE_CONTENT_KEYS[span.type];

        if (contentKey) {
            push(span.contentStart, span.contentEnd, contentKey);
        }

        const markerKey: MarkdownStyleKey = span.type === 'list-item' ? 'list-marker' : 'syntax';

        if (span.type !== 'table-header-cell' && span.type !== 'table-cell') {
            push(span.start, span.contentStart, markerKey);
            push(span.contentEnd, span.end, markerKey);
        }
    }

    if (context.kind === 'fence-open' || context.kind === 'fence-close' || context.kind === 'setext-underline' || context.kind === 'table-delimiter' || context.kind === 'thematic-break') {
        push(context.quoteEnd, text.length, 'syntax');
    }

    const block = blockStyleKeys(context);
    const boundaries = new Set<number>([0, text.length]);

    for (const interval of intervals) {
        boundaries.add(interval.start);
        boundaries.add(interval.end);
    }

    const points = [...boundaries].sort((left, right) => left - right);
    const runs: MarkdownStyledRun[] = [];

    for (let index = 0; index + 1 < points.length; index += 1) {
        const start = points[index]!;
        const end = points[index + 1]!;
        const keys = new Set<MarkdownStyleKey>(block);

        for (const interval of intervals) {
            if (interval.start <= start && interval.end >= end) {
                keys.add(interval.key);
            }
        }

        const styleKey = [...keys].sort((left, right) => KEY_RANK.get(left)! - KEY_RANK.get(right)!).join('|');
        const previous = runs[runs.length - 1];

        if (previous && previous.styleKey === styleKey) {
            previous.text += text.slice(start, end);
        } else {
            runs.push({styleKey, text: text.slice(start, end)});
        }
    }

    return runs;
};

const parseLine = (text: string, context: LineContext, underline: boolean): MarkdownParsedLine => {
    const spans: MarkdownSpan[] = [];
    const rest = context.quoteEnd;

    if (context.quoteDepth > 0) {
        spans.push({contentEnd: text.length, contentStart: rest, end: text.length, level: context.quoteDepth, start: 0, type: 'blockquote'});
    }

    switch (context.kind) {
        case 'heading': {
            const match = ATX_RE.exec(text.slice(rest));
            const hashesEnd = rest + (match ? match[0].length : 0);
            const {contentEnd, contentStart} = atxContent(text, hashesEnd, hashesEnd);

            spans.push({contentEnd, contentStart, end: text.length, level: context.level, start: rest, type: 'heading'});
            parseInline(text, contentStart, contentEnd, spans, underline);
            break;
        }
        case 'list-item': {
            const match = LIST_RE.exec(text.slice(rest));

            if (!match) {
                parseInline(text, leadingSpacesEnd(text, rest), text.length, spans, underline);
                break;
            }

            const indent = match[1]!;
            const markerEnd = rest + indent.length + match[2]!.length;
            const spaces = match[3]!.length;
            // Five or more spaces after the marker start indented code: the content starts after one space.
            const contentStart = spaces >= 5 ? markerEnd + 1 : markerEnd + spaces;

            spans.push({contentEnd: text.length, contentStart, end: text.length, level: indent.replace(/\t/g, '    ').length, ordered: /^\d/.test(match[2]!), start: rest, type: 'list-item'});
            parseInline(text, contentStart, text.length, spans, underline);
            break;
        }
        case 'thematic-break':
            spans.push({contentEnd: text.length, contentStart: text.length, end: text.length, start: rest, type: 'thematic-break'});
            break;
        case 'table-delimiter':
            spans.push({contentEnd: text.length, contentStart: text.length, end: text.length, start: rest, type: 'table-delimiter'});
            break;
        case 'table-header':
        case 'table-row':
            parseTableRow(text, rest, context.kind === 'table-header', spans, underline);
            break;
        case 'paragraph':
        case 'setext-text':
            parseInline(text, leadingSpacesEnd(text, rest), text.length, spans, underline);
            break;
        default:
            break;
    }

    spans.sort((left, right) => left.start - right.start || right.end - left.end);

    return {runs: computeRuns(text, context, spans), spans};
};

const LINE_CACHE_LIMIT = 4000;
const MODEL_CACHE_LIMIT = 8;
const lineCache = new Map<string, MarkdownParsedLine>();
const modelCache = new Map<string, MarkdownEditorModel>();

const remember = <T>(cache: Map<string, T>, key: string, value: T, limit: number): T => {
    cache.set(key, value);

    if (cache.size > limit) {
        const oldest = cache.keys().next();

        if (!oldest.done) {
            cache.delete(oldest.value);
        }
    }

    return value;
};

const contextKey = (context: LineContext, underline: boolean): string => `${context.kind}:${context.level}:${context.quoteDepth}:${context.quoteEnd}:${underline ? 1 : 0}`;

const parseLineCached = (text: string, context: LineContext, underline: boolean): {key: string; parsed: MarkdownParsedLine} => {
    const key = `${contextKey(context, underline)}\u0000${text}`;
    const cached = lineCache.get(key);

    return {key, parsed: cached ?? remember(lineCache, key, parseLine(text, context, underline), LINE_CACHE_LIMIT)};
};

interface RawLine {
    start: number;
    terminator: string;
    text: string;
}

const splitLines = (source: string): RawLine[] => {
    const lines: RawLine[] = [];
    let start = 0;

    for (;;) {
        const newline = source.indexOf('\n', start);

        if (newline === -1) {
            lines.push({start, terminator: '', text: source.slice(start)});
            return lines;
        }

        const carriageReturn = newline > start && source.charCodeAt(newline - 1) === 0x0d;

        lines.push({start, terminator: carriageReturn ? '\r\n' : '\n', text: source.slice(start, carriageReturn ? newline - 1 : newline)});
        start = newline + 1;
    }
};

const quotePrefix = (text: string): {depth: number; end: number} => {
    let end = 0;
    let depth = 0;

    for (;;) {
        const match = QUOTE_RE.exec(text.slice(end));

        if (!match) {
            return {depth, end};
        }

        end += match[0].length;
        depth += 1;
    }
};

/** Cell count of a table row after markdown-it drops an empty first and last cell. */
const tableCellCount = (rest: string): number => {
    const trimmed = rest.trim();
    const cells: string[] = [];
    let last = 0;

    for (const pipe of tablePipes(trimmed, 0)) {
        cells.push(trimmed.slice(last, pipe));
        last = pipe + 1;
    }

    cells.push(trimmed.slice(last));

    if (cells.length > 0 && cells[0] === '') {
        cells.shift();
    }

    if (cells.length > 0 && cells[cells.length - 1] === '') {
        cells.pop();
    }

    return cells.length;
};

/** Port of markdown-it's delimiter-row checks: the column count, or -1. */
const delimiterRowColumns = (rest: string): number => {
    const trimmed = rest.replace(/^ {0,3}/, '');
    const first = trimmed.charCodeAt(0);
    const second = trimmed.charCodeAt(1);

    if (first !== 0x7c && first !== 0x2d && first !== 0x3a) {
        return -1;
    }

    if (second !== 0x7c && second !== 0x2d && second !== 0x3a && second !== 0x20 && second !== 0x09) {
        return -1;
    }

    if (first === 0x2d && (second === 0x20 || second === 0x09)) {
        return -1;
    }

    if (!/^[|\-: \t]+$/.test(trimmed)) {
        return -1;
    }

    const columns = trimmed.split('|');
    let count = 0;

    for (let index = 0; index < columns.length; index += 1) {
        const cell = columns[index]!.trim();

        if (!cell) {
            if (index === 0 || index === columns.length - 1) {
                continue;
            }

            return -1;
        }

        if (!DELIMITER_CELL_RE.test(cell)) {
            return -1;
        }

        count += 1;
    }

    return count;
};

/** Whether a line ends a table body (markdown-it uses the blockquote terminator rules). */
const endsTable = (rest: string, quoteDepth: number, tableQuoteDepth: number): boolean => quoteDepth !== tableQuoteDepth || INDENTED_RE.test(rest) || FENCE_RE.test(rest) || HR_RE.test(rest) || LIST_RE.test(rest) || ATX_RE.test(rest);

/** Classify every line. Only cheap regular expressions run here; the inline parse is cached per line. */
const classifyLines = (lines: readonly RawLine[]): LineContext[] => {
    const contexts: LineContext[] = [];
    let fence: {length: number; marker: string} | null = null;
    let tableQuoteDepth = -1;
    let listOpen = false;

    for (let index = 0; index < lines.length; index += 1) {
        const text = lines[index]!.text;
        const previous = contexts[index - 1];

        if (fence) {
            const match = FENCE_RE.exec(text);
            const closes: boolean = match !== null && match[2]![0] === fence.marker && match[2]!.length >= fence.length && match[3]!.trim().length === 0;

            contexts.push({kind: closes ? 'fence-close' : 'fence-body', level: 0, quoteDepth: 0, quoteEnd: 0});
            fence = closes ? null : fence;
            continue;
        }

        const quote = quotePrefix(text);
        const rest = text.slice(quote.end);
        const context = (kind: MarkdownLineKind, level = 0): LineContext => ({kind, level, quoteDepth: quote.depth, quoteEnd: quote.end});

        if (BLANK_RE.test(rest)) {
            contexts.push(context('blank'));
            tableQuoteDepth = -1;
            continue;
        }

        const indented = INDENTED_RE.test(rest);

        if (tableQuoteDepth !== -1 && !endsTable(rest, quote.depth, tableQuoteDepth)) {
            contexts.push(context('table-row'));
            continue;
        }

        tableQuoteDepth = -1;

        if (indented && quote.depth === 0 && !listOpen && (!previous || previous.kind === 'blank' || previous.kind === 'indented-code')) {
            contexts.push(context('indented-code'));
            continue;
        }

        const next = lines[index + 1];

        if (!indented && next && rest.includes('|')) {
            const nextQuote = quotePrefix(next.text);
            const columns = nextQuote.depth === quote.depth ? delimiterRowColumns(next.text.slice(nextQuote.end)) : -1;

            if (columns > 0 && columns === tableCellCount(rest)) {
                contexts.push(context('table-header'), {kind: 'table-delimiter', level: 0, quoteDepth: nextQuote.depth, quoteEnd: nextQuote.end});
                index += 1;
                tableQuoteDepth = quote.depth;
                listOpen = false;
                continue;
            }
        }

        const fenceMatch = indented ? null : FENCE_RE.exec(rest);

        if (fenceMatch && !(fenceMatch[2]![0] === '`' && fenceMatch[3]!.includes('`'))) {
            contexts.push(context('fence-open'));
            fence = quote.depth === 0 ? {length: fenceMatch[2]!.length, marker: fenceMatch[2]![0]!} : null;
            listOpen = false;
            continue;
        }

        if (previous && previous.kind === 'paragraph' && previous.quoteDepth === quote.depth && SETEXT_RE.test(rest)) {
            const level = rest.trim()[0] === '=' ? 1 : 2;

            contexts[index - 1] = {...previous, kind: 'setext-text', level};
            contexts.push(context('setext-underline', level));
            continue;
        }

        if (!indented && HR_RE.test(rest)) {
            contexts.push(context('thematic-break'));
            listOpen = false;
            continue;
        }

        const atx = indented ? null : ATX_RE.exec(rest);

        if (atx) {
            contexts.push(context('heading', atx[2]!.length));
            listOpen = false;
            continue;
        }

        if (LIST_RE.test(rest)) {
            contexts.push(context('list-item'));
            listOpen = true;
            continue;
        }

        if (!indented && previous && previous.kind === 'blank') {
            listOpen = false;
        }

        contexts.push(context('paragraph'));
    }

    return contexts;
};

/**
 * Parse markdown source into editor lines with styled runs. Lines are parsed
 * independently and cached by text and block context, so a keystroke only
 * re-parses the line it touched; whole models are cached by source so every
 * consumer of one value shares a model.
 */
export const buildMarkdownEditorModel = (source: string, options: MarkdownSpanOptions = {}): MarkdownEditorModel => {
    const underline = options.underline === true;
    const cacheKey = `${underline ? 1 : 0}${source}`;
    const cached = modelCache.get(cacheKey);

    if (cached) {
        return cached;
    }

    const rawLines = splitLines(source);
    const contexts = classifyLines(rawLines);
    const occurrences = new Map<string, number>();
    const lines: MarkdownEditorLine[] = rawLines.map((raw, index) => {
        const context = contexts[index]!;
        const {key, parsed} = parseLineCached(raw.text, context, underline);
        const occurrence = occurrences.get(key) ?? 0;

        occurrences.set(key, occurrence + 1);

        return {key: `${occurrence}\u0001${key}`, kind: context.kind, level: context.level, parsed, quoteDepth: context.quoteDepth, quoteEnd: context.quoteEnd, start: raw.start, terminator: raw.terminator, text: raw.text};
    });

    return remember(modelCache, cacheKey, {lines, source}, MODEL_CACHE_LIMIT);
};

const isCodeLine = (kind: MarkdownLineKind): boolean => kind === 'fence-open' || kind === 'fence-body' || kind === 'fence-close';

/**
 * All markdown spans of a source string in absolute offsets, sorted by start
 * (outer spans first). Multi-line blocks (fenced and indented code, tables,
 * setext headings) are reported as one span each.
 */
export const buildMarkdownSpans = (source: string, options: MarkdownSpanOptions = {}): MarkdownSpan[] => {
    const {lines} = buildMarkdownEditorModel(source, options);
    const spans: MarkdownSpan[] = [];
    const textEnd = (line: MarkdownEditorLine): number => line.start + line.text.length;

    for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index]!;

        for (const span of line.parsed.spans) {
            spans.push({...span, contentEnd: span.contentEnd + line.start, contentStart: span.contentStart + line.start, end: span.end + line.start, start: span.start + line.start});
        }

        if (line.kind === 'fence-open') {
            let last = index;

            while (last + 1 < lines.length && (lines[last + 1]!.kind === 'fence-body' || lines[last + 1]!.kind === 'fence-close') && !(last > index && lines[last]!.kind === 'fence-close')) {
                last += 1;
            }

            const closed = last > index && lines[last]!.kind === 'fence-close';
            const contentStart = index + 1 < lines.length && last > index ? lines[index + 1]!.start : textEnd(line);
            const contentEnd = closed ? lines[last]!.start : textEnd(lines[last]!);

            spans.push({contentEnd: Math.max(contentEnd, contentStart), contentStart, end: textEnd(lines[last]!), start: line.start + line.quoteEnd, type: 'code-block'});
        } else if (line.kind === 'indented-code' && (index === 0 || lines[index - 1]!.kind !== 'indented-code')) {
            let last = index;

            while (last + 1 < lines.length && lines[last + 1]!.kind === 'indented-code') {
                last += 1;
            }

            spans.push({contentEnd: textEnd(lines[last]!), contentStart: line.start, end: textEnd(lines[last]!), start: line.start, type: 'code-block'});
        } else if (line.kind === 'table-header') {
            let last = index + 1;

            while (last + 1 < lines.length && lines[last + 1]!.kind === 'table-row') {
                last += 1;
            }

            spans.push({contentEnd: textEnd(lines[last]!), contentStart: line.start + line.quoteEnd, end: textEnd(lines[last]!), start: line.start + line.quoteEnd, type: 'table'});
        } else if (line.kind === 'setext-text') {
            const underlineLine = lines[index + 1]!;
            const contentStart = leadingSpacesEnd(line.text, line.quoteEnd) + line.start;

            spans.push({contentEnd: line.start + trailingSpacesStart(line.text, line.quoteEnd, line.text.length), contentStart, end: textEnd(underlineLine), level: line.level, start: contentStart, type: 'heading'});
        }
    }

    spans.sort((left, right) => left.start - right.start || right.end - left.end);

    return spans;
};

const INLINE_COMMANDS: Partial<Record<MarkdownSpanType, MarkdownCommand>> = {bold: 'bold', 'inline-code': 'inline-code', italic: 'italic', strikethrough: 'strikethrough', underline: 'underline'};
const HEADING_COMMANDS: Record<number, MarkdownCommand> = {1: 'heading-one', 2: 'heading-two', 3: 'heading-three'};

/** Line index containing a source offset. */
const lineIndexAt = (model: MarkdownEditorModel, offset: number): number => {
    let low = 0;
    let high = model.lines.length - 1;

    while (low < high) {
        const middle = Math.ceil((low + high) / 2);

        if (model.lines[middle]!.start <= offset) {
            low = middle;
        } else {
            high = middle - 1;
        }
    }

    return low;
};

/**
 * Commands that are active at a source offset, used to highlight toolbar
 * buttons: inline formats whose content contains the character before the
 * caret (or that start right at it), plus the block format of the line.
 */
export const getActiveCommandsAt = (model: MarkdownEditorModel, offset: number): Set<MarkdownCommand> => {
    const active = new Set<MarkdownCommand>();

    if (model.lines.length === 0) {
        return active;
    }

    const line = model.lines[lineIndexAt(model, offset)]!;
    const relative = offset - line.start;

    for (const span of line.parsed.spans) {
        const command = INLINE_COMMANDS[span.type];
        const inside = (relative - 1 >= span.contentStart && relative - 1 < span.contentEnd) || (relative === span.contentStart && span.contentEnd > span.contentStart);

        if (command && inside) {
            active.add(command);
        } else if (span.type === 'list-item') {
            active.add(span.ordered ? 'ordered-list' : 'bullet-list');
        } else if (span.type === 'blockquote') {
            active.add('blockquote');
        }
    }

    const headingCommand = line.kind === 'heading' || line.kind === 'setext-text' ? HEADING_COMMANDS[line.level] : undefined;

    if (headingCommand) {
        active.add(headingCommand);
    }

    if (isCodeLine(line.kind)) {
        active.add('code-block');
    }

    return active;
};
