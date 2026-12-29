import MarkdownIt from 'markdown-it';

import type {MarkdownCommand} from '../types';

type Token = ReturnType<MarkdownIt['parse']>[number];

/**
 * Kinds of markdown structure the editor recognises in a source string.
 *
 * Inline: `bold`, `italic`, `underline`, `strikethrough`, `inline-code`,
 * `escape`, `entity`, `link`, `image`, `autolink`. Blocks: `heading`,
 * `list-item`, `blockquote`, `quote-marker`, `code-block`, `thematic-break`,
 * `table`, `table-header-cell`, `table-cell`, `table-pipe`, `table-delimiter`,
 * `table-extra-cell` (a cell beyond the header's columns, which the renderer
 * drops), `reference-definition`.
 */
export type MarkdownSpanType = 'bold' | 'italic' | 'underline' | 'strikethrough' | 'inline-code' | 'escape' | 'entity' | 'link' | 'image' | 'autolink' | 'heading' | 'list-item' | 'blockquote' | 'quote-marker' | 'code-block' | 'thematic-break' | 'table' | 'table-header-cell' | 'table-cell' | 'table-pipe' | 'table-delimiter' | 'table-extra-cell' | 'reference-definition';

/**
 * A recognised piece of markdown structure, in UTF-16 offsets of the source.
 *
 * `[start, contentStart)` and `[contentEnd, end)` are syntax (markers such as
 * `**`, `# `, `](url)` or a fence line); `[contentStart, contentEnd)` is the
 * content they format. Marker-only spans (pipes, thematic breaks, quote
 * markers) have `contentStart === contentEnd === end`. An `entity` span covers
 * a character reference whose rendered text is `replacement`.
 *
 * This is the contract between the parser and any surface that draws markdown
 * source, including native add-ons: the text never changes, only how these
 * ranges are drawn.
 */
export interface MarkdownSpan {
    contentEnd: number;
    contentStart: number;
    end: number;
    /** Heading level, blockquote depth, or the list marker's column in its line. */
    level?: number;
    /** For `list-item`: whether the marker is a number. */
    ordered?: boolean;
    /** For `entity`: the text the renderer shows. */
    replacement?: string;
    start: number;
    type: MarkdownSpanType;
}

export interface MarkdownSpanOptions {
    /**
     * markdown-it instance whose block rules decide the structure, for example
     * the renderer's instance with container plugins. Inline styling follows
     * markdown-it's core inline rules. Defaults to `new MarkdownIt()`.
     */
    markdownit?: MarkdownIt | undefined;
    /**
     * Offset of closing markers that count although a space stands before them,
     * as in `**bold |**` while the user is typing: the source reads as with a
     * letter in front of them. Without it the source reads as it is rendered.
     */
    openFormat?: number | undefined;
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

export type MarkdownLineKind = 'blank' | 'paragraph' | 'heading' | 'setext-text' | 'setext-underline' | 'thematic-break' | 'fence-open' | 'fence-body' | 'fence-close' | 'indented-code' | 'table-header' | 'table-delimiter' | 'table-row' | 'html' | 'reference-definition' | 'container-marker';

/** Parse result of one line; cached and shared between documents. */
export interface MarkdownParsedLine {
    readonly runs: readonly MarkdownStyledRun[];
    /** Spans that touch this line, clipped to it, in line-relative offsets (container spans excluded, quote markers included). */
    readonly spans: readonly MarkdownSpan[];
}

export interface MarkdownEditorLine {
    /** Unique within the model and unchanged while the line's parse is unchanged; `keepLineKeys` gives keys that also survive an edit of the line. */
    readonly key: string;
    readonly kind: MarkdownLineKind;
    /** Heading level for heading lines, otherwise 0. */
    readonly level: number;
    /** Type of the innermost list item containing the line, if any. */
    readonly listType: 'bullet' | 'ordered' | null;
    readonly parsed: MarkdownParsedLine;
    readonly quoteDepth: number;
    readonly start: number;
    /** `'\n'`, `'\r\n'`, `'\r'` or `''` for the last line. */
    readonly terminator: string;
    readonly text: string;
}

export interface MarkdownEditorModel {
    readonly lines: readonly MarkdownEditorLine[];
    readonly source: string;
}

/** The lines of a model with keys that follow each line from edit to edit; see `keepLineKeys`. */
export interface MarkdownKeyedLines {
    readonly lines: readonly MarkdownEditorLine[];
    readonly model: MarkdownEditorModel;
    readonly nextKey: number;
}

const defaultParser = new MarkdownIt();
const {helpers, utils} = defaultParser;

/** markdown-it's default `maxNesting`. */
const MAX_NESTING = 100;
/** CommonMark's limit for a reference label, in code points. */
const MAX_REFERENCE_LABEL = 999;

type InlineFormat = 'bold' | 'italic' | 'underline' | 'strikethrough';

const ESCAPABLE = '\\!"#$%&\'()*+,./:;<=>?@[]^_`{|}~-';
const DIGITAL_ENTITY_RE = /^&#((?:x[a-f0-9]{1,6}|[0-9]{1,7}));/i;
const NAMED_ENTITY_RE = /^&([a-z][a-z0-9]{1,31});/i;
// markdown-it rules_inline/autolink.mjs
const EMAIL_RE = /^([a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*)$/;
// eslint-disable-next-line no-control-regex -- copied verbatim from markdown-it
const AUTOLINK_RE = /^([a-zA-Z][a-zA-Z0-9+.-]{1,31}):([^<>\x00-\x20]*)$/;

const QUOTE_MARKER_RE = /^[ \t]{0,3}>[ \t]?/;
const LIST_MARKER_RE = /^([ \t]*)([-*+]|\d{1,9}[.)])(?=[ \t]|$)([ \t]*)/;
const FENCE_CLOSER_RE = /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/;
/** The characters `String.prototype.trim` removes. */
const TRIM_RE = /\s/;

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

/** markdown-it's `env.references`; only the presence of a label matters here. */
type References = Record<string, object>;

/**
 * Per inline source parse state, mirroring the parts of markdown-it's
 * `StateInline` that change the result: nesting level, the backtick runs, the
 * link label ends and the `skipToken` position cache. Label scans, image alt
 * texts and the main tokenizer share them exactly as in markdown-it.
 */
interface InlineState {
    /** Start of the last backtick run of each length, or null until the first backtick. */
    backticks: Map<number, number> | null;
    cache: Map<number, number>;
    /** Closing bracket of each opening bracket, or -1, for labels that may contain links (images). */
    imageLabelEnds: Map<number, number>;
    level: number;
    /** The same for labels that may not contain links. */
    linkLabelEnds: Map<number, number>;
    md: MarkdownIt;
    references: References | undefined;
    underline: boolean;
}

/** markdown-it reads a surrogate without its partner as U+FFFD. */
const wholeCodePoint = (code: number): number => (code >= 0xd800 && code <= 0xdfff ? 0xfffd : code);

export const codePointBefore = (src: string, pos: number): number => {
    const pair = pos > 1 ? src.codePointAt(pos - 2)! : 0;

    return pair > 0xffff ? pair : wholeCodePoint(src.charCodeAt(pos - 1));
};

export const isPunctuation = (code: number): boolean => utils.isMdAsciiPunct(code) || utils.isPunctChar(utils.fromCodePoint(code));

/** Port of markdown-it's `StateInline.scanDelims`. */
const scanDelims = (src: string, start: number, upper: number, canSplitWord: boolean): {canClose: boolean; canOpen: boolean; length: number} => {
    const marker = src.charCodeAt(start);
    const lastChar = start > 0 ? codePointBefore(src, start) : 0x20;
    let pos = start;

    while (pos < upper && src.charCodeAt(pos) === marker) {
        pos += 1;
    }

    const nextChar = pos < upper ? wholeCodePoint(src.codePointAt(pos)!) : 0x20;
    const isLastPunct = isPunctuation(lastChar);
    const isNextPunct = isPunctuation(nextChar);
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

/** Start of the last backtick run of each length. */
const lastBacktickRuns = (src: string): Map<number, number> => {
    const runs = new Map<number, number>();

    for (let start = src.indexOf('`'); start !== -1; ) {
        let end = start + 1;

        while (src.charCodeAt(end) === CODE_MARKER) {
            end += 1;
        }

        runs.set(end - start, start);
        start = src.indexOf('`', end);
    }

    return runs;
};

/** Port of markdown-it's backticks rule: the end of the token and, for a code span, its content range. */
const scanBackticks = (src: string, start: number, max: number, state: InlineState): {code: {contentEnd: number; contentStart: number} | null; end: number} => {
    let pos = start + 1;

    while (pos < max && src.charCodeAt(pos) === CODE_MARKER) {
        pos += 1;
    }

    const openerLength = pos - start;

    state.backticks ??= lastBacktickRuns(src);

    if ((state.backticks.get(openerLength) ?? -1) < pos) {
        return {code: null, end: pos};
    }

    for (let matchStart = src.indexOf('`', pos); matchStart !== -1 && matchStart < max; ) {
        let matchEnd = matchStart + 1;

        while (src.charCodeAt(matchEnd) === CODE_MARKER) {
            matchEnd += 1;
        }

        if (matchEnd > max) {
            break;
        }

        if (matchEnd - matchStart === openerLength) {
            const padding = /^ (.+) $/.test(src.slice(pos, matchStart).replace(/\n/g, ' ')) ? 1 : 0;

            return {code: {contentEnd: matchStart - padding, contentStart: pos + padding}, end: matchEnd};
        }

        matchStart = src.indexOf('`', matchEnd);
    }

    return {code: null, end: pos};
};

/** Port of markdown-it's entity rule: the end and the decoded text, or null. */
const matchEntity = (src: string, start: number, max: number): {end: number; text: string} | null => {
    if (start + 1 >= max) {
        return null;
    }

    if (src.charCodeAt(start + 1) === 0x23) {
        const match = DIGITAL_ENTITY_RE.exec(src.slice(start, start + 12));

        if (!match) {
            return null;
        }

        const digits = match[1]!;
        const code = digits[0]!.toLowerCase() === 'x' ? parseInt(digits.slice(1), 16) : parseInt(digits, 10);

        return {end: start + match[0].length, text: utils.isValidEntityCode(code) ? utils.fromCodePoint(code) : utils.fromCodePoint(0xfffd)};
    }

    const match = NAMED_ENTITY_RE.exec(src.slice(start, start + 34));

    if (!match) {
        return null;
    }

    const decoded = utils.unescapeAll(match[0]);
    // unescapeAll also decodes a name that only starts with an entity (`&notit;` to `¬it;`); the entity rule does not.
    const isPartial = decoded.length > 1 && decoded.endsWith(';');

    return isPartial ? null : {end: start + match[0].length, text: decoded};
};

/** markdown-it's text rule stops at these characters (rules_inline/text.mjs). */
const isTerminatorChar = (code: number): boolean => code === 0x0a || code === 0x21 || code === 0x23 || code === 0x24 || code === 0x25 || code === 0x26 || code === 0x2a || code === 0x2b || code === 0x2d || code === 0x3a || code === 0x3c || code === 0x3d || code === 0x3e || code === 0x40 || code === 0x5b || code === 0x5c || code === 0x5d || code === 0x5e || code === 0x5f || code === 0x60 || code === 0x7b || code === 0x7d || code === 0x7e;

const skipSpaces = (src: string, from: number, max: number): number => {
    let pos = from;

    while (pos < max && utils.isSpace(src.charCodeAt(pos))) {
        pos += 1;
    }

    return pos;
};

const skipSpacesBack = (src: string, from: number, max: number): number => {
    let pos = max;

    while (pos > from && utils.isSpace(src.charCodeAt(pos - 1))) {
        pos -= 1;
    }

    return pos;
};

/** Port of markdown-it's escape rule: the end of the escape token, or -1. */
const escapeEnd = (src: string, start: number, max: number): number => {
    const pos = start + 1;

    if (pos >= max) {
        return -1;
    }

    const next = src.charCodeAt(pos);

    if (next === 0x0a) {
        return skipSpaces(src, pos + 1, max);
    }

    if (next === 0x20) {
        return pos;
    }

    if (next >= 0xd800 && next <= 0xdbff && pos + 1 < max) {
        const low = src.charCodeAt(pos + 1);

        if (low >= 0xdc00 && low <= 0xdfff) {
            return pos + 2;
        }
    }

    return pos + 1;
};

/** End of the token the silent inline rules recognise at `pos`, or -1 (markdown-it's rule order). */
const silentRuleEnd = (src: string, pos: number, max: number, state: InlineState): number => {
    const code = src.charCodeAt(pos);

    if (!isTerminatorChar(code)) {
        let end = pos + 1;

        while (end < max && !isTerminatorChar(src.charCodeAt(end))) {
            end += 1;
        }

        return end;
    }

    switch (code) {
        case 0x0a:
            return skipSpaces(src, pos + 1, max);
        case 0x5c:
            return escapeEnd(src, pos, max);
        case CODE_MARKER:
            return scanBackticks(src, pos, max, state).end;
        case 0x5b:
            return matchLink(src, pos, max, state, false)?.end ?? -1;
        case 0x21:
            return matchLink(src, pos, max, state, true)?.end ?? -1;
        case 0x3c:
            return autolinkEnd(src, pos, max, state.md);
        case 0x26:
            return matchEntity(src, pos, max)?.end ?? -1;
        default:
            return -1;
    }
};

/** Port of markdown-it's `ParserInline.skipToken`, including its nesting limit and position cache. */
const skipToken = (src: string, pos: number, max: number, state: InlineState): number => {
    const cached = state.cache.get(pos);

    if (cached !== undefined) {
        return cached;
    }

    let next: number;

    if (state.level < MAX_NESTING) {
        state.level += 1;
        const end = silentRuleEnd(src, pos, max, state);

        state.level -= 1;
        next = end === -1 ? pos + 1 : end;
    } else {
        next = max + 1;
    }

    state.cache.set(pos, next);

    return next;
};

/** Port of markdown-it's `parseLinkLabel`: the offset of the closing `]`, or -1. */
const parseLinkLabel = (src: string, start: number, max: number, state: InlineState, disableNested: boolean): number => {
    const ends = disableNested ? state.linkLabelEnds : state.imageLabelEnds;
    const cached = ends.get(start);

    if (cached !== undefined) {
        return cached < max ? cached : -1;
    }

    let labelEnd = -1;
    let level = 1;
    let pos = start + 1;

    while (pos < max) {
        const marker = src.charCodeAt(pos);

        if (marker === 0x5d) {
            level -= 1;

            if (level === 0) {
                labelEnd = pos;
                break;
            }
        }

        const previous = pos;

        pos = skipToken(src, pos, max, state);

        if (marker !== 0x5b) {
            continue;
        }

        if (pos !== previous + 1) {
            if (disableNested) {
                break;
            }

            continue;
        }

        const nestedEnd = ends.get(previous);

        if (nestedEnd === -1) {
            break;
        }

        // skipToken may have found the bracket that closes this literal `[`.
        const end = nestedEnd ?? state.linkLabelEnds.get(previous) ?? -1;

        if (end >= 0) {
            pos = end;
        }

        level += 1;
    }

    // A label may still close beyond a range narrower than the source.
    if (labelEnd >= 0 || max === src.length) {
        ends.set(start, labelEnd);
    }

    return labelEnd;
};

/** The offset of the `]` that ends a full reference's label starting at `start`, or -1. */
const referenceLabelEnd = (src: string, start: number, max: number): number => {
    let escaped = false;
    let pos = start;

    for (let length = 0; pos < max && length <= MAX_REFERENCE_LABEL; length += 1) {
        const code = src.codePointAt(pos)!;

        if (!escaped && (code === 0x5b || code === 0x5d)) {
            return code === 0x5d ? pos : -1;
        }

        escaped = !escaped && code === 0x5c;
        pos += code > 0xffff ? 2 : 1;
    }

    return -1;
};

const skipLinkSpaces = (src: string, from: number, max: number): number => {
    let pos = from;

    while (pos < max && (utils.isSpace(src.charCodeAt(pos)) || src.charCodeAt(pos) === 0x0a)) {
        pos += 1;
    }

    return pos;
};

interface LinkMatch {
    end: number;
    labelEnd: number;
    labelStart: number;
}

/** Port of markdown-it's link and image rules, including reference links. */
function matchLink(src: string, start: number, max: number, state: InlineState, image: boolean): LinkMatch | null {
    if (image && src.charCodeAt(start + 1) !== 0x5b) {
        return null;
    }

    const labelStart = start + (image ? 2 : 1);
    const labelEnd = parseLinkLabel(src, labelStart - 1, max, state, !image);

    if (labelEnd < 0) {
        return null;
    }

    let pos = labelEnd + 1;
    let parseReference = true;

    if (pos < max && src.charCodeAt(pos) === 0x28) {
        parseReference = false;
        pos = skipLinkSpaces(src, pos + 1, max);

        if (pos >= max) {
            return null;
        }

        const destination = helpers.parseLinkDestination(src, pos, max);

        if (destination.ok) {
            if (state.md.validateLink(state.md.normalizeLink(destination.str))) {
                pos = destination.pos;
            }

            const titleStart = skipLinkSpaces(src, pos, max);
            const title = helpers.parseLinkTitle(src, titleStart, max);

            pos = titleStart < max && titleStart !== pos && title.ok ? skipLinkSpaces(src, title.pos, max) : titleStart;
        }

        if (pos >= max || src.charCodeAt(pos) !== 0x29) {
            if (image) {
                return null;
            }

            parseReference = true;
        }

        pos += 1;
    }

    if (parseReference) {
        if (!state.references) {
            return null;
        }

        const referenceEnd = pos < max && src.charCodeAt(pos) === 0x5b ? referenceLabelEnd(src, pos + 1, max) : -1;
        let label = referenceEnd >= 0 ? src.slice(pos + 1, referenceEnd) : '';

        pos = referenceEnd >= 0 ? referenceEnd + 1 : labelEnd + 1;

        if (!label) {
            label = src.slice(labelStart, labelEnd);

            if (label.length > MAX_REFERENCE_LABEL && (label.length > MAX_REFERENCE_LABEL * 2 || [...label].length > MAX_REFERENCE_LABEL)) {
                return null;
            }
        }

        if (state.references[utils.normalizeReference(label)] === undefined) {
            return null;
        }
    }

    return {end: pos, labelEnd, labelStart};
}

/** Port of markdown-it's autolink rule: the offset after `>`, or -1. */
function autolinkEnd(src: string, start: number, max: number, md: MarkdownIt): number {
    let pos = start + 1;

    while (pos < max) {
        const code = src.charCodeAt(pos);

        if (code === 0x3c) {
            return -1;
        }

        if (code === 0x3e) {
            break;
        }

        pos += 1;
    }

    if (pos >= max) {
        return -1;
    }

    const url = src.slice(start + 1, pos);

    if (AUTOLINK_RE.test(url)) {
        return md.validateLink(md.normalizeLink(url)) ? pos + 1 : -1;
    }

    if (EMAIL_RE.test(url)) {
        return md.validateLink(md.normalizeLink(`mailto:${url}`)) ? pos + 1 : -1;
    }

    return -1;
}

/**
 * Tokenize one inline scope like markdown-it's `ParserInline.tokenize`. Spans
 * for code, escapes, entities, links and images are emitted directly; the
 * returned delimiters still have to be paired with `pairDelimiters`.
 */
const tokenizeScope = (src: string, from: number, to: number, state: InlineState, tokens: TokenStream, spans: MarkdownSpan[]): Delimiter[] => {
    const delimiters: Delimiter[] = [];
    let pos = from;

    while (pos < to) {
        const code = src.charCodeAt(pos);

        if (state.level >= MAX_NESTING || !isTerminatorChar(code)) {
            tokens.push(null);
            pos += 1;

            while (pos < to && !isTerminatorChar(src.charCodeAt(pos))) {
                pos += 1;
            }

            continue;
        }

        if (code === 0x0a) {
            tokens.push(null);
            pos = skipSpaces(src, pos + 1, to);
            continue;
        }

        if (code === 0x5c) {
            const end = escapeEnd(src, pos, to);

            if (end !== -1) {
                const escaped = src[pos + 1]!;

                if (escaped === '\n') {
                    // A hard break: the backslash is syntax.
                    spans.push({contentEnd: pos + 1, contentStart: pos + 1, end: pos + 1, start: pos, type: 'escape'});
                } else if (ESCAPABLE.includes(escaped)) {
                    spans.push({contentEnd: pos + 2, contentStart: pos + 1, end: pos + 2, start: pos, type: 'escape'});
                }

                tokens.push(null);
                pos = end;
                continue;
            }
        }

        if (code === CODE_MARKER) {
            const scanned = scanBackticks(src, pos, to, state);

            if (scanned.code) {
                spans.push({contentEnd: scanned.code.contentEnd, contentStart: scanned.code.contentStart, end: scanned.end, start: pos, type: 'inline-code'});
            }

            tokens.push(null);
            pos = scanned.end;
            continue;
        }

        if (code === TILDE || (code === PLUS && state.underline)) {
            const scanned = scanDelims(src, pos, to, true);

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
            const scanned = scanDelims(src, pos, to, code === STAR);

            for (let offset = 0; offset < scanned.length; offset += 1) {
                tokens.push({end: pos + offset + 1, format: DELIMITER_FORMATS[code]!, start: pos + offset});
                delimiters.push({close: scanned.canClose, end: -1, length: scanned.length, marker: code, open: scanned.canOpen, token: tokens.length - 1});
            }

            pos += scanned.length;
            continue;
        }

        if (code === 0x5b) {
            const link = matchLink(src, pos, to, state, false);

            if (link) {
                // The label is tokenized with the same state one level deeper; its delimiters form a scope of their own.
                const labelSpans: MarkdownSpan[] = [];

                tokens.push(null);
                state.level += 1;
                pairDelimiters(tokens, tokenizeScope(src, link.labelStart, link.labelEnd, state, tokens, labelSpans), labelSpans);
                state.level -= 1;
                tokens.push(null);
                spans.push({contentEnd: link.labelEnd, contentStart: link.labelStart, end: link.end, start: pos, type: 'link'}, ...labelSpans);
                pos = link.end;
                continue;
            }
        }

        if (code === 0x21) {
            const image = matchLink(src, pos, to, state, true);

            if (image) {
                // The alt text is tokenized with the same state from nesting level 0; its tokens and delimiters are its own.
                const altSpans: MarkdownSpan[] = [];
                const altTokens: TokenStream = [];
                const {level} = state;

                state.level = 0;
                pairDelimiters(altTokens, tokenizeScope(src, image.labelStart, image.labelEnd, state, altTokens, altSpans), altSpans);
                state.level = level;
                tokens.push(null);
                spans.push({contentEnd: image.labelEnd, contentStart: image.labelStart, end: image.end, start: pos, type: 'image'}, ...altSpans);
                pos = image.end;
                continue;
            }
        }

        if (code === 0x3c) {
            const end = autolinkEnd(src, pos, to, state.md);

            if (end !== -1) {
                tokens.push(null);
                spans.push({contentEnd: end - 1, contentStart: pos + 1, end, start: pos, type: 'autolink'});
                pos = end;
                continue;
            }
        }

        if (code === 0x26) {
            const entity = matchEntity(src, pos, to);

            if (entity) {
                tokens.push(null);
                spans.push({contentEnd: entity.end, contentStart: pos, end: entity.end, replacement: entity.text, start: pos, type: 'entity'});
                pos = entity.end;
                continue;
            }
        }

        // A terminator no rule claims is literal text.
        tokens.push(null);
        pos += 1;
    }

    return delimiters;
};

/** Parse an inline source; spans are in offsets of `src`. */
const parseInlineSource = (src: string, context: BlockContext): MarkdownSpan[] => {
    const spans: MarkdownSpan[] = [];

    if (src.length > 0) {
        const tokens: TokenStream = [];
        const state: InlineState = {backticks: null, cache: new Map(), imageLabelEnds: new Map(), level: 0, linkLabelEnds: new Map(), md: context.md, references: context.references, underline: context.underline};

        pairDelimiters(tokens, tokenizeScope(src, 0, src.length, state, tokens, spans), spans);
    }

    return spans;
};

/* ------------------------------------------------------------------------ */
/* Block structure                                                          */
/* ------------------------------------------------------------------------ */

type Container = {kind: 'quote'} | {contentIndent: number; firstLine: number; kind: 'item'; ordered: boolean} | {from: number; kind: 'other'; to: number};

type Leaf = {from: number; kind: 'paragraph' | 'code' | 'hr' | 'html' | 'other'; to: number} | {from: number; kind: 'heading'; level: number; setext: boolean; to: number} | {from: number; kind: 'fence'; markup: string; to: number} | {columns: number; from: number; kind: 'table'; to: number};

export interface Interval {
    end: number;
    start: number;
}

interface LinePrefix {
    /** Offset after the container prefixes. */
    end: number;
    /** List items whose first line this is, outermost first, with their marker range. */
    items: {container: Container; marker: Interval}[];
    quoteDepth: number;
    quoteMarkers: Interval[];
}

/** One line of a block: its text, offset in the block's canonical text (lines joined with `\n`) and container prefix. */
interface BlockLine {
    offset: number;
    prefix: LinePrefix;
    text: string;
}

interface BlockContext {
    md: MarkdownIt;
    references: References | undefined;
    underline: boolean;
}

interface BlockResult {
    kinds: MarkdownLineKind[];
    levels: number[];
    lineOffsets: number[];
    parsed: MarkdownParsedLine[];
    /** Spans in canonical block offsets, not clipped to lines. */
    spans: MarkdownSpan[];
    /** The ranges read as inline markdown, in canonical block offsets. */
    texts: Interval[];
}

const trimStart = (text: string, from: number, to: number): number => {
    let pos = from;

    while (pos < to && TRIM_RE.test(text[pos]!)) {
        pos += 1;
    }

    return pos;
};

const trimEnd = (text: string, from: number, to: number): number => {
    let pos = to;

    while (pos > from && TRIM_RE.test(text[pos - 1]!)) {
        pos -= 1;
    }

    return pos;
};

/** Measure a line's container prefixes in nesting order: blockquote markers, list markers, list content indentation. */
const measurePrefix = (text: string, lineIndex: number, containers: readonly Container[]): LinePrefix => {
    const quoteMarkers: Interval[] = [];
    const items: LinePrefix['items'] = [];
    let pos = 0;

    for (const container of containers) {
        if (container.kind === 'quote') {
            const match = QUOTE_MARKER_RE.exec(text.slice(pos, pos + 8));

            // A lazy continuation line has no marker; the rest of the line is content.
            if (!match) {
                break;
            }

            quoteMarkers.push({end: pos + match[0].length, start: pos + match[0].indexOf('>')});
            pos += match[0].length;
            continue;
        }

        if (container.kind !== 'item') {
            continue;
        }

        if (lineIndex === container.firstLine) {
            const match = LIST_MARKER_RE.exec(text.slice(pos));

            if (!match) {
                break;
            }

            const markerStart = pos + match[1]!.length;
            const markerEnd = markerStart + match[2]!.length;
            const spaces = match[3]!.length;
            // Five or more spaces, or an empty first line, put the content one column after the marker.
            const contentStart = spaces >= 5 || markerEnd + spaces === text.length ? markerEnd + Math.min(spaces, 1) : markerEnd + spaces;

            container.contentIndent = contentStart - pos;
            items.push({container, marker: {end: contentStart, start: markerStart}});
            pos = contentStart;
            continue;
        }

        let columns = 0;
        let next = pos;

        while (next < text.length && columns < container.contentIndent && (text[next] === ' ' || text[next] === '\t')) {
            columns += text[next] === '\t' ? 4 - (columns % 4) : 1;
            next += 1;
        }

        pos = next;

        if (columns < container.contentIndent) {
            break;
        }
    }

    return {end: pos, items, quoteDepth: quoteMarkers.length, quoteMarkers};
};

/** Walk markdown-it's block tokens: the containers of each line and the leaf blocks. */
const collectStructure = (tokens: readonly Token[], lineCount: number): {containers: Container[][]; leaves: Leaf[]} => {
    const containers: Container[][] = Array.from({length: lineCount}, () => []);
    const leaves: Leaf[] = [];
    const lists: boolean[] = [];
    const clamp = (line: number): number => Math.min(Math.max(line, 0), lineCount);

    for (let index = 0; index < tokens.length; index += 1) {
        const token = tokens[index]!;

        if (token.type === 'bullet_list_open' || token.type === 'ordered_list_open') {
            lists.push(token.type === 'ordered_list_open');
            continue;
        }

        if (token.type === 'bullet_list_close' || token.type === 'ordered_list_close') {
            lists.pop();
            continue;
        }

        if (!token.map) {
            continue;
        }

        const from = clamp(token.map[0]);
        const to = clamp(token.map[1]);
        const mark = (container: Container): void => {
            for (let line = from; line < to; line += 1) {
                containers[line]!.push(container);
            }
        };

        switch (token.type) {
            case 'blockquote_open':
                mark({kind: 'quote'});
                break;
            case 'list_item_open':
                mark({contentIndent: 0, firstLine: from, kind: 'item', ordered: lists[lists.length - 1] === true});
                break;
            case 'paragraph_open':
                leaves.push({from, kind: 'paragraph', to});
                break;
            case 'heading_open':
                leaves.push({from, kind: 'heading', level: Number(token.tag.slice(1)) || 1, setext: token.markup === '=' || token.markup === '-', to});
                break;
            case 'fence':
                leaves.push({from, kind: 'fence', markup: token.markup, to});
                break;
            case 'code_block':
                leaves.push({from, kind: 'code', to});
                break;
            case 'hr':
                leaves.push({from, kind: 'hr', to});
                break;
            case 'html_block':
                leaves.push({from, kind: 'html', to});
                break;
            case 'table_open': {
                let columns = 0;

                while (index + 1 < tokens.length && tokens[index + 1]!.type !== 'table_close') {
                    index += 1;

                    if (tokens[index]!.type === 'th_open') {
                        columns += 1;
                    }
                }

                leaves.push({columns, from, kind: 'table', to});
                break;
            }
            default:
                // Plugin blocks: containers mark their lines, other mapped tokens are plain leaves.
                if (token.nesting === 1) {
                    mark({from, kind: 'other', to});
                } else if (token.nesting === 0 && token.type !== 'inline') {
                    leaves.push({from, kind: 'other', to});
                }
        }
    }

    return {containers, leaves};
};

/** Virtual inline source with a map from its offsets to canonical block offsets. */
interface InlineSource {
    map: number[];
    src: string;
}

const appendRange = (source: InlineSource, text: string, from: number, to: number, offset: number): void => {
    source.src += text.slice(from, to);

    for (let index = from; index < to; index += 1) {
        source.map.push(offset + index);
    }
};

/** Map spans from a virtual inline source back to canonical block offsets. */
const mapSpans = (spans: readonly MarkdownSpan[], source: InlineSource, out: MarkdownSpan[]): void => {
    const {length} = source.src;
    const endAt = (index: number): number => (index === 0 ? (source.map[0] ?? 0) : source.map[index - 1]! + 1);
    const startAt = (index: number): number => (index < length ? source.map[index]! : endAt(index));

    for (const span of spans) {
        // The content starts right behind the marker, also in front of an escaped pipe, whose backslash the source lost; behind a line break it starts after the prefix of that line.
        const startsBehindMarker = span.contentStart > span.start && source.src[span.contentStart - 1] !== '\n';

        out.push({...span, contentEnd: endAt(span.contentEnd), contentStart: startsBehindMarker || span.contentStart === span.contentEnd ? endAt(span.contentStart) : startAt(span.contentStart), end: endAt(span.end), start: startAt(span.start)});
    }
};

/** Inline-parse paragraph-like lines as one source, as markdown-it does; returns the content range. */
const parseParagraphLines = (lines: readonly BlockLine[], context: BlockContext, spans: MarkdownSpan[]): Interval | null => {
    const source: InlineSource = {map: [], src: ''};
    let range: Interval | null = null;

    lines.forEach((line, index) => {
        const contentStart = skipSpaces(line.text, line.prefix.end, line.text.length);
        const contentEnd = index === lines.length - 1 ? skipSpacesBack(line.text, contentStart, line.text.length) : line.text.length;

        if (index > 0) {
            const previous = lines[index - 1]!;

            source.src += '\n';
            source.map.push(previous.offset + previous.text.length);
        }

        range = {end: line.offset + contentEnd, start: range?.start ?? line.offset + contentStart};
        appendRange(source, line.text, contentStart, contentEnd, line.offset);
    });

    mapSpans(parseInlineSource(source.src, context), source, spans);

    return range;
};

/** Port of markdown-it's heading rule: the hashes and the content range of an ATX heading line. */
const atxContent = (text: string, from: number): Interval & {hashesStart: number} => {
    const hashesStart = skipSpaces(text, from, text.length);
    let pos = hashesStart;

    while (pos < text.length && text.charCodeAt(pos) === 0x23) {
        pos += 1;
    }

    let max = skipSpacesBack(text, pos, text.length);
    let closing = max;

    while (closing > pos && text.charCodeAt(closing - 1) === 0x23) {
        closing -= 1;
    }

    if (closing > pos && utils.isSpace(text.charCodeAt(closing - 1))) {
        max = closing;
    }

    const start = skipSpaces(text, pos, max);

    return {end: skipSpacesBack(text, start, max), hashesStart, start};
};

/** Cells of a table row as markdown-it extracts them: an escaped pipe loses its backslash, cells are trimmed. */
const tableRowCells = (text: string, from: number): {cells: InlineSource[]; escapes: number[]; pipes: number[]} => {
    const start = trimStart(text, from, text.length);
    const end = trimEnd(text, start, text.length);
    const cells: InlineSource[] = [];
    const escapes: number[] = [];
    const pipes: number[] = [];
    let current: InlineSource = {map: [], src: ''};
    let escaped = false;

    for (let pos = start; pos < end; pos += 1) {
        const code = text.charCodeAt(pos);

        if (code === 0x7c && !escaped) {
            pipes.push(pos);
            cells.push(current);
            current = {map: [], src: ''};
        } else if (code === 0x7c) {
            // markdown-it drops the character before an escaped pipe.
            current.src = current.src.slice(0, -1);
            current.map.pop();
            escapes.push(pos - 1);
            current.src += '|';
            current.map.push(pos);
        } else {
            current.src += text[pos]!;
            current.map.push(pos);
        }

        // markdown-it treats any pipe directly after a backslash as escaped.
        escaped = code === 0x5c;
    }

    cells.push(current);

    if (cells.length > 0 && cells[0]!.src === '') {
        cells.shift();
    }

    if (cells.length > 0 && cells[cells.length - 1]!.src === '') {
        cells.pop();
    }

    return {
        cells: cells.map(cell => {
            const cellStart = trimStart(cell.src, 0, cell.src.length);
            const cellEnd = trimEnd(cell.src, cellStart, cell.src.length);

            return {map: cell.map.slice(cellStart, cellEnd), src: cell.src.slice(cellStart, cellEnd)};
        }),
        escapes,
        pipes,
    };
};

const isFenceCloser = (text: string, from: number, markup: string): boolean => {
    const match = FENCE_CLOSER_RE.exec(text.slice(from));

    return match !== null && match[1]![0] === markup[0] && match[1]!.length >= markup.length;
};

const INLINE_CONTENT_KEYS: Partial<Record<MarkdownSpanType, MarkdownStyleKey>> = {autolink: 'link', bold: 'bold', image: 'image', 'inline-code': 'inline-code', italic: 'italic', link: 'link', strikethrough: 'strikethrough', 'table-header-cell': 'table-header', underline: 'underline'};

/** Spans whose marker ranges are not drawn as syntax: cells, entities and the block ranges styled by line. */
const UNMARKED_SPANS: ReadonlySet<MarkdownSpanType> = new Set(['table-header-cell', 'table-cell', 'entity', 'code-block', 'table']);

const WHOLE_LINE_SYNTAX: ReadonlySet<MarkdownLineKind> = new Set(['fence-open', 'fence-close', 'setext-underline', 'container-marker']);

const KEY_RANK = new Map<MarkdownStyleKey, number>(MARKDOWN_STYLE_KEY_ORDER.map((key, index) => [key, index]));

const blockKeys = (kind: MarkdownLineKind, level: number, quoteDepth: number): MarkdownStyleKey[] => {
    const keys: MarkdownStyleKey[] = [];

    if (kind === 'heading' || kind === 'setext-text') {
        keys.push(`heading${Math.min(Math.max(level, 1), 6)}` as MarkdownStyleKey);
    }

    if (quoteDepth > 0) {
        keys.push('blockquote');
    }

    if (kind === 'fence-open' || kind === 'fence-body' || kind === 'fence-close' || kind === 'indented-code') {
        keys.push('code-block');
    }

    if (kind === 'table-header' || kind === 'table-delimiter' || kind === 'table-row') {
        keys.push('table');
    }

    return keys;
};

type StyledInterval = Interval & {key: MarkdownStyleKey};

/** Split a line into runs that share style keys, with one sweep over the interval boundaries. */
const computeRuns = (text: string, block: readonly MarkdownStyleKey[], intervals: readonly StyledInterval[]): MarkdownStyledRun[] => {
    const opens = new Map<number, MarkdownStyleKey[]>();
    const closes = new Map<number, MarkdownStyleKey[]>();
    const points = new Set<number>([0, text.length]);
    const add = (map: Map<number, MarkdownStyleKey[]>, point: number, key: MarkdownStyleKey): void => {
        const list = map.get(point);

        if (list) {
            list.push(key);
        } else {
            map.set(point, [key]);
        }
    };

    for (const interval of intervals) {
        if (interval.end > interval.start) {
            add(opens, interval.start, interval.key);
            add(closes, interval.end, interval.key);
            points.add(interval.start);
            points.add(interval.end);
        }
    }

    const sorted = [...points].sort((left, right) => left - right);
    const counts = new Array<number>(MARKDOWN_STYLE_KEY_ORDER.length).fill(0);
    const runs: MarkdownStyledRun[] = [];

    for (const key of block) {
        counts[KEY_RANK.get(key)!]! += 1;
    }

    for (let index = 0; index + 1 < sorted.length; index += 1) {
        const start = sorted[index]!;

        for (const key of closes.get(start) ?? []) {
            counts[KEY_RANK.get(key)!]! -= 1;
        }

        for (const key of opens.get(start) ?? []) {
            counts[KEY_RANK.get(key)!]! += 1;
        }

        const styleKey = MARKDOWN_STYLE_KEY_ORDER.filter((_key, rank) => counts[rank]! > 0).join('|');
        const segment = text.slice(start, sorted[index + 1]!);
        const previous = runs[runs.length - 1];

        if (previous && previous.styleKey === styleKey) {
            previous.text += segment;
        } else {
            runs.push({styleKey, text: segment});
        }
    }

    return runs;
};

/** Clip spans to one line and compute its styled runs; spans that only touch the line are skipped. */
const buildParsedLine = (line: BlockLine, kind: MarkdownLineKind, level: number, spans: readonly MarkdownSpan[]): MarkdownParsedLine => {
    const lineEnd = line.offset + line.text.length;
    const clip = (value: number): number => Math.min(Math.max(value - line.offset, 0), line.text.length);
    const lineSpans: MarkdownSpan[] = [];
    const intervals: StyledInterval[] = [];

    for (const marker of line.prefix.quoteMarkers) {
        lineSpans.push({contentEnd: marker.end, contentStart: marker.end, end: marker.end, start: marker.start, type: 'quote-marker'});
        intervals.push({...marker, key: 'syntax'});
    }

    for (const item of line.prefix.items) {
        intervals.push({...item.marker, key: 'list-marker'});
    }

    for (const span of spans) {
        if (span.start >= lineEnd + (span.start === span.end ? 1 : 0) || span.end <= line.offset) {
            continue;
        }

        const clipped: MarkdownSpan = {...span, contentEnd: clip(span.contentEnd), contentStart: clip(span.contentStart), end: clip(span.end), start: clip(span.start)};
        const contentKey = INLINE_CONTENT_KEYS[span.type];

        lineSpans.push(clipped);

        if (contentKey) {
            intervals.push({end: clipped.contentEnd, key: contentKey, start: clipped.contentStart});
        }

        if (!UNMARKED_SPANS.has(span.type)) {
            intervals.push({end: clipped.contentStart, key: 'syntax', start: clipped.start}, {end: clipped.end, key: 'syntax', start: clipped.contentEnd});
        }
    }

    if (WHOLE_LINE_SYNTAX.has(kind)) {
        intervals.push({end: line.text.length, key: 'syntax', start: line.prefix.end});
    }

    return {runs: computeRuns(line.text, blockKeys(kind, level, line.prefix.quoteDepth), intervals), spans: lineSpans};
};

/** Build the lines of a block in one sweep over its spans, which are sorted by start. */
const buildParsedLines = (lines: readonly BlockLine[], kinds: readonly MarkdownLineKind[], levels: readonly number[], spans: readonly MarkdownSpan[]): MarkdownParsedLine[] => {
    let open: MarkdownSpan[] = [];
    let next = 0;

    return lines.map((line, index) => {
        const lineEnd = line.offset + line.text.length;

        open = open.filter(span => span.end > line.offset);

        while (next < spans.length && spans[next]!.start <= lineEnd) {
            open.push(spans[next]!);
            next += 1;
        }

        return buildParsedLine(line, kinds[index]!, levels[index]!, open);
    });
};

const parseTable = (columns: number, lines: readonly BlockLine[], context: BlockContext, spans: MarkdownSpan[], texts: Interval[]): void => {
    lines.forEach((line, index) => {
        if (index === 1) {
            return;
        }

        const row = tableRowCells(line.text, line.prefix.end);

        for (const pipe of row.pipes) {
            spans.push({contentEnd: line.offset + pipe + 1, contentStart: line.offset + pipe + 1, end: line.offset + pipe + 1, start: line.offset + pipe, type: 'table-pipe'});
        }

        for (const backslash of row.escapes) {
            spans.push({contentEnd: line.offset + backslash + 2, contentStart: line.offset + backslash + 1, end: line.offset + backslash + 2, start: line.offset + backslash, type: 'escape'});
        }

        row.cells.forEach((cell, column) => {
            if (cell.map.length === 0) {
                return;
            }

            const source: InlineSource = {map: cell.map.map(position => line.offset + position), src: cell.src};
            // A cell that starts with an escaped pipe starts at its backslash.
            const cellStart = source.map[0]! - (row.escapes.includes(cell.map[0]! - 1) ? 1 : 0);
            const cellEnd = source.map[source.map.length - 1]! + 1;

            if (column >= columns) {
                // markdown-it drops cells beyond the header's column count.
                spans.push({contentEnd: cellEnd, contentStart: cellEnd, end: cellEnd, start: cellStart, type: 'table-extra-cell'});
                return;
            }

            spans.push({contentEnd: cellEnd, contentStart: cellStart, end: cellEnd, start: cellStart, type: index === 0 ? 'table-header-cell' : 'table-cell'});
            texts.push({end: cellEnd, start: cellStart});
            mapSpans(parseInlineSource(cell.src, context), source, spans);
        });
    });
};

type BlockKind = Leaf | 'line' | 'container-marker';

/** Parse one leaf block, or one line outside any leaf, into per-line kinds, runs and spans. */
const parseBlock = (leaf: BlockKind, lines: readonly BlockLine[], context: BlockContext): BlockResult => {
    const count = lines.length;
    const kinds: MarkdownLineKind[] = new Array<MarkdownLineKind>(count).fill('paragraph');
    const levels: number[] = new Array<number>(count).fill(0);
    const spans: MarkdownSpan[] = [];
    const texts: Interval[] = [];
    const lineEnd = (index: number): number => lines[index]!.offset + lines[index]!.text.length;
    const contentOf = (index: number): number => lines[index]!.offset + trimStart(lines[index]!.text, lines[index]!.prefix.end, lines[index]!.text.length);

    if (leaf === 'line' || leaf === 'container-marker') {
        const line = lines[0]!;
        const blank = trimStart(line.text, line.prefix.end, line.text.length) === line.text.length;

        kinds[0] = leaf === 'container-marker' ? 'container-marker' : blank ? 'blank' : 'reference-definition';

        if (kinds[0] === 'reference-definition') {
            spans.push({contentEnd: lineEnd(0), contentStart: lineEnd(0), end: lineEnd(0), start: contentOf(0), type: 'reference-definition'});
        }
    } else {
        switch (leaf.kind) {
            case 'paragraph': {
                const content = parseParagraphLines(lines, context, spans);

                if (content) {
                    texts.push(content);
                }
                break;
            }
            case 'heading':
                if (leaf.setext) {
                    const content = parseParagraphLines(lines.slice(0, -1), context, spans);

                    kinds.fill('setext-text');
                    kinds[count - 1] = 'setext-underline';
                    levels.fill(leaf.level);

                    if (content) {
                        texts.push(content);
                        spans.push({contentEnd: content.end, contentStart: content.start, end: lineEnd(count - 1), level: leaf.level, start: content.start, type: 'heading'});
                    }
                } else {
                    const line = lines[0]!;
                    const content = atxContent(line.text, line.prefix.end);
                    const source: InlineSource = {map: [], src: ''};

                    kinds[0] = 'heading';
                    levels[0] = leaf.level;
                    spans.push({contentEnd: line.offset + content.end, contentStart: line.offset + content.start, end: lineEnd(0), level: leaf.level, start: line.offset + content.hashesStart, type: 'heading'});
                    texts.push({end: line.offset + content.end, start: line.offset + content.start});
                    appendRange(source, line.text, content.start, content.end, line.offset);
                    mapSpans(parseInlineSource(source.src, context), source, spans);
                }
                break;
            case 'fence': {
                const closed = count > 1 && isFenceCloser(lines[count - 1]!.text, lines[count - 1]!.prefix.end, leaf.markup);

                kinds.fill('fence-body');
                kinds[0] = 'fence-open';

                if (closed) {
                    kinds[count - 1] = 'fence-close';
                }

                spans.push({contentEnd: closed ? lines[count - 1]!.offset : lineEnd(count - 1), contentStart: count > 1 ? lines[1]!.offset : lineEnd(0), end: lineEnd(count - 1), start: contentOf(0), type: 'code-block'});
                break;
            }
            case 'code': {
                const start = lines[0]!.offset + lines[0]!.prefix.end;

                kinds.fill('indented-code');
                spans.push({contentEnd: lineEnd(count - 1), contentStart: start, end: lineEnd(count - 1), start, type: 'code-block'});
                break;
            }
            case 'hr':
                kinds.fill('thematic-break');
                spans.push({contentEnd: lineEnd(0), contentStart: lineEnd(0), end: lineEnd(0), start: contentOf(0), type: 'thematic-break'});
                break;
            case 'html':
                kinds.fill('html');
                break;
            case 'table':
                kinds.fill('table-row');
                kinds[0] = 'table-header';

                if (count > 1) {
                    kinds[1] = 'table-delimiter';
                    spans.push({contentEnd: lineEnd(1), contentStart: lineEnd(1), end: lineEnd(1), start: contentOf(1), type: 'table-delimiter'});
                }

                spans.push({contentEnd: lineEnd(count - 1), contentStart: contentOf(0), end: lineEnd(count - 1), start: contentOf(0), type: 'table'});
                parseTable(leaf.columns, lines, context, spans, texts);
                break;
            default:
                break;
        }
    }

    spans.sort((left, right) => left.start - right.start || right.end - left.end);

    return {kinds, levels, lineOffsets: lines.map(line => line.offset), parsed: buildParsedLines(lines, kinds, levels, spans), spans, texts};
};

/* ------------------------------------------------------------------------ */
/* Caches and models                                                        */
/* ------------------------------------------------------------------------ */

interface ModelBlock {
    firstLine: number;
    result: BlockResult;
}

interface InternalModel {
    blocks: ModelBlock[];
    containers: Container[][];
    model: MarkdownEditorModel;
    prefixes: LinePrefix[];
}

/** In characters rather than blocks, because every keystroke in a long block caches the whole block again. */
const BLOCK_CACHE_MINIMUM = 50000;
const MODEL_CACHE_LIMIT = 8;
/**
 * Blocks used in the current cache generation, and those of the generation before. A keystroke reads every block of
 * its document, so reordering a least-recently-used map on each hit would cost more than the parse.
 */
let recentBlocks = new Map<string, BlockResult>();
let olderBlocks = new Map<string, BlockResult>();
let recentCharacters = 0;
const modelCache = new Map<string, InternalModel>();
/** Ids of reference name sets, so that a block's cache key does not repeat every name of the document. */
const referenceIds = new Map<string, number>();
const parsedIds = new WeakMap<MarkdownParsedLine, number>();
const parserIds = new WeakMap<MarkdownIt, number>();
let nextParsedId = 1;
let nextParserId = 1;
let nextReferenceId = 1;

/** Least-recently-used insert: refresh the key and evict the oldest entries above `limit`. */
const remember = <T>(cache: Map<string, T>, key: string, value: T, limit: number): T => {
    cache.delete(key);
    cache.set(key, value);

    while (cache.size > limit) {
        const oldest = cache.keys().next();

        if (oldest.done) {
            break;
        }

        cache.delete(oldest.value);
    }

    return value;
};

const recall = <T>(cache: Map<string, T>, key: string): T | undefined => {
    const value = cache.get(key);

    if (value !== undefined) {
        cache.delete(key);
        cache.set(key, value);
    }

    return value;
};

/** A copy that does not keep a larger string alive (engines may share memory between a slice and its source). */
const ownString = (text: string): string => (text.length < 13 ? text : ` ${text}`.slice(1));

/** Start a new cache generation, but not on every keystroke in a document that fills one alone. The last build's blocks stay cached as the older generation. */
const rotateBlocks = (source: string): void => {
    if (recentCharacters > Math.max(BLOCK_CACHE_MINIMUM, source.length * 2)) {
        olderBlocks = recentBlocks;
        recentBlocks = new Map();
        recentCharacters = 0;
    }
};

const parserId = (md: MarkdownIt): number => {
    let id = parserIds.get(md);

    if (id === undefined) {
        id = nextParserId;
        nextParserId += 1;
        parserIds.set(md, id);
    }

    return id;
};

const referencesId = (references: References): number => {
    const names = Object.keys(references).sort().join('\u0003');
    const id = recall(referenceIds, names);

    if (id !== undefined) {
        return id;
    }

    nextReferenceId += 1;

    return remember(referenceIds, names, nextReferenceId, MODEL_CACHE_LIMIT);
};

interface RawLine {
    start: number;
    terminator: string;
    text: string;
}

/** Split on `\r\n`, `\r` and `\n`, which markdown-it all treats as line breaks. */
const splitLines = (source: string): RawLine[] => {
    const lines: RawLine[] = [];
    const breaks = /\r\n|\r|\n/g;
    let start = 0;

    for (let match = breaks.exec(source); match; match = breaks.exec(source)) {
        lines.push({start, terminator: match[0], text: source.slice(start, match.index)});
        start = match.index + match[0].length;
    }

    lines.push({start, terminator: '', text: source.slice(start)});

    return lines;
};

const prefixSignature = (prefix: LinePrefix): string => `${prefix.end},${prefix.items.map(item => `${item.marker.start}-${item.marker.end}`).join(';')},${prefix.quoteMarkers.map(marker => `${marker.start}-${marker.end}`).join(';')}`;

const kindSignature = (kind: BlockKind): string => {
    if (typeof kind === 'string') {
        return kind;
    }

    switch (kind.kind) {
        case 'heading':
            return `heading${kind.level}${kind.setext ? 's' : ''}`;
        case 'fence':
            return `fence${kind.markup}`;
        case 'table':
            return `table${kind.columns}`;
        default:
            return kind.kind;
    }
};

const buildInternalModel = (source: string, options: MarkdownSpanOptions): InternalModel => {
    const md = options.markdownit ?? defaultParser;
    const underline = options.underline === true;
    const modelKey = `${parserId(md)}:${underline ? 1 : 0}:${source}`;
    const cached = recall(modelCache, modelKey);

    if (cached) {
        return cached;
    }

    rotateBlocks(source);

    const rawLines = splitLines(source);
    const env: {references?: References} = {};
    let tokens: Token[] = [];

    try {
        // markdown-it normalizes line breaks to \n and NUL to U+FFFD; most sources need neither.
        md.block.parse(/[\r\0]/.test(source) ? rawLines.map(line => line.text.replace(/\0/g, '\uFFFD')).join('\n') : source, md, env, tokens);
    } catch {
        // A failing block plugin must not break the editor: the lines are then shown unstyled.
        tokens = [];
    }

    const {containers, leaves} = collectStructure(tokens, rawLines.length);
    const references = env.references && Object.keys(env.references).length > 0 ? env.references : undefined;
    const referenceSignature = references ? `|${referencesId(references)}` : '';
    const context: BlockContext = {md, references, underline};
    const prefixes = rawLines.map((line, index) => measurePrefix(line.text, index, containers[index]!));
    const leafAt = new Int32Array(rawLines.length).fill(-1);
    const lines: MarkdownEditorLine[] = [];
    const blocks: ModelBlock[] = [];
    const occurrences = new Map<number, number>();

    leaves.forEach((leaf, index) => {
        for (let line = leaf.from; line < leaf.to; line += 1) {
            leafAt[line] = index;
        }
    });

    for (let index = 0; index < rawLines.length; ) {
        const leaf = leafAt[index]! >= 0 ? leaves[leafAt[index]!]! : null;
        const isContainerMarker = leaf === null && containers[index]!.some(container => container.kind === 'other' && (container.from === index || container.to - 1 === index));
        const kind: BlockKind = leaf && leaf.from === index ? leaf : isContainerMarker ? 'container-marker' : 'line';
        const to = typeof kind === 'string' ? index + 1 : Math.max(kind.to, index + 1);
        let signature = `${parserId(md)}:${underline ? 1 : 0}:${kindSignature(kind)}`;
        let blockText = '';

        for (let line = index; line < to; line += 1) {
            signature += `|${prefixSignature(prefixes[line]!)}`;
            blockText += (line > index ? '\n' : '') + rawLines[line]!.text;
        }

        if (blockText.includes('[')) {
            signature += referenceSignature;
        }

        const key = `${signature}\u0002${blockText}`;
        let result = recentBlocks.get(key) ?? olderBlocks.get(key);

        if (!result) {
            const blockLines: BlockLine[] = [];
            let offset = 0;

            for (let line = index; line < to; line += 1) {
                const text = ownString(rawLines[line]!.text);

                blockLines.push({offset, prefix: prefixes[line]!, text});
                offset += text.length + 1;
            }

            result = parseBlock(kind, blockLines, context);

            for (const parsed of result.parsed) {
                parsedIds.set(parsed, nextParsedId);
                nextParsedId += 1;
            }
        }

        if (!recentBlocks.has(key)) {
            recentBlocks.set(ownString(key), result);
            recentCharacters += blockText.length + 1;
        }

        blocks.push({firstLine: index, result});

        for (let line = index; line < to; line += 1) {
            const inBlock = line - index;
            const parsed = result.parsed[inBlock]!;
            const id = parsedIds.get(parsed) ?? 0;
            const occurrence = occurrences.get(id) ?? 0;
            const item = [...containers[line]!].reverse().find(container => container.kind === 'item');
            const raw = rawLines[line]!;

            occurrences.set(id, occurrence + 1);
            lines.push({key: `${id}:${occurrence}`, kind: result.kinds[inBlock]!, level: result.levels[inBlock]!, listType: item && item.kind === 'item' ? (item.ordered ? 'ordered' : 'bullet') : null, parsed, quoteDepth: prefixes[line]!.quoteDepth, start: raw.start, terminator: raw.terminator, text: raw.text});
        }

        index = to;
    }

    return remember(modelCache, modelKey, {blocks, containers, model: {lines, source}, prefixes}, MODEL_CACHE_LIMIT);
};

/** A source with an open format as it reads with a letter in front of the closing markers; null for one without. */
const insertLetter = (source: string, {openFormat, ...options}: MarkdownSpanOptions): {letter: number; options: MarkdownSpanOptions; source: string} | null => {
    if (openFormat === undefined || openFormat <= 0 || openFormat > source.length) {
        return null;
    }

    return {letter: openFormat, options, source: `${source.slice(0, openFormat)}x${source.slice(openFormat)}`};
};

/** Spans of a source with a letter in it, in offsets of the source without the letter. */
const spansWithoutLetter = (spans: readonly MarkdownSpan[], letter: number): MarkdownSpan[] => {
    const move = (offset: number): number => (offset > letter ? offset - 1 : offset);

    return spans.map(span => ({...span, contentEnd: move(span.contentEnd), contentStart: move(span.contentStart), end: move(span.end), start: move(span.start)}));
};

const lineWithoutLetter = (line: MarkdownEditorLine, letter: number): MarkdownEditorLine => {
    const cut = (text: string, at: number): string => (at >= 0 && at < text.length ? text.slice(0, at) + text.slice(at + 1) : text);
    let start = 0;
    const runs = line.parsed.runs.map(({styleKey, text}) => {
        const run = {styleKey, text: cut(text, letter - start)};

        start += text.length;

        return run;
    });

    return {...line, key: `${line.key}:${letter}`, parsed: {runs, spans: spansWithoutLetter(line.parsed.spans, letter)}, text: cut(line.text, letter)};
};

/**
 * Parse markdown source into editor lines with styled runs. markdown-it's own
 * block parser decides the structure; each leaf block (paragraph, heading,
 * fence, table, ...) is then inline-parsed once and cached by its text and
 * container prefixes, so a keystroke only re-parses the block it touched.
 * Whole models are cached by source so every consumer of a value shares one.
 */
export const buildMarkdownEditorModel = (source: string, options: MarkdownSpanOptions = {}): MarkdownEditorModel => {
    const open = insertLetter(source, options);

    if (!open) {
        return buildInternalModel(source, options).model;
    }

    const {lines} = buildInternalModel(open.source, open.options).model;
    const opened = lastStartAt(lines.length, index => lines[index]!.start, open.letter);
    const restore = (line: MarkdownEditorLine, index: number): MarkdownEditorLine => (index === opened ? lineWithoutLetter(line, open.letter - line.start) : {...line, start: line.start - 1});

    return {lines: lines.map((line, index) => (index < opened ? line : restore(line, index))), source};
};

/** Last of `count` ascending starts that is not after `offset`, or 0. */
const lastStartAt = (count: number, startOf: (index: number) => number, offset: number): number => {
    let low = 0;
    let high = count - 1;

    while (low < high) {
        const middle = Math.ceil((low + high) / 2);

        if (startOf(middle) <= offset) {
            low = middle;
        } else {
            high = middle - 1;
        }
    }

    return low;
};

/** Absolute offset of a canonical block offset. */
const toAbsolute = (lines: readonly MarkdownEditorLine[], block: ModelBlock, offset: number): number => {
    const {lineOffsets} = block.result;
    const index = lastStartAt(lineOffsets.length, line => lineOffsets[line]!, offset);
    const line = lines[block.firstLine + index]!;

    return line.start + Math.min(offset - lineOffsets[index]!, line.text.length);
};

/** Index after the last non-blank line in `[from, to)`. */
const contentEndLine = (lines: readonly MarkdownEditorLine[], from: number, to: number): number => {
    let last = from;

    for (let line = from; line < to; line += 1) {
        if (lines[line]!.kind !== 'blank') {
            last = line;
        }
    }

    return last;
};

/**
 * All markdown spans of a source string in absolute offsets, sorted by start
 * (outer spans first). Multi-line structures (paragraph emphasis, fenced and
 * indented code, tables, setext headings, list items and blockquotes) are
 * reported as one span each, plus a `quote-marker` for every `>`.
 */
export const buildMarkdownSpans = (source: string, options: MarkdownSpanOptions = {}): MarkdownSpan[] => {
    const open = insertLetter(source, options);

    if (open) {
        return spansWithoutLetter(buildMarkdownSpans(open.source, open.options), open.letter);
    }

    const {blocks, containers, model, prefixes} = buildInternalModel(source, options);
    const {lines} = model;
    const spans: MarkdownSpan[] = [];
    const seen = new Set<Container>();

    for (const block of blocks) {
        for (const span of block.result.spans) {
            spans.push({...span, contentEnd: toAbsolute(lines, block, span.contentEnd), contentStart: toAbsolute(lines, block, span.contentStart), end: toAbsolute(lines, block, span.end), start: toAbsolute(lines, block, span.start)});
        }
    }

    lines.forEach((line, index) => {
        const prefix = prefixes[index]!;
        let quoteDepth = 0;

        for (const marker of prefix.quoteMarkers) {
            spans.push({contentEnd: line.start + marker.end, contentStart: line.start + marker.end, end: line.start + marker.end, start: line.start + marker.start, type: 'quote-marker'});
        }

        for (const container of containers[index]!) {
            if (container.kind === 'quote') {
                quoteDepth += 1;
            }

            if (container.kind === 'other' || seen.has(container)) {
                continue;
            }

            seen.add(container);

            let to = index;

            while (to < lines.length && containers[to]!.includes(container)) {
                to += 1;
            }

            const last = lines[contentEndLine(lines, index, to)]!;
            const end = last.start + last.text.length;

            if (container.kind === 'item') {
                const marker = prefix.items.find(item => item.container === container)?.marker;

                if (marker) {
                    spans.push({contentEnd: end, contentStart: line.start + marker.end, end, level: marker.start, ordered: container.ordered, start: line.start + marker.start, type: 'list-item'});
                }
            } else {
                const marker = prefix.quoteMarkers[quoteDepth - 1];
                const start = line.start + (marker ? marker.start : 0);

                spans.push({contentEnd: end, contentStart: start, end, level: quoteDepth, start, type: 'blockquote'});
            }
        }
    });

    spans.sort((left, right) => left.start - right.start || right.end - left.end);

    return spans;
};

/** The spans that touch the line of an offset, clipped to it, without lists and quotes. For a source that was read before, this costs nothing. */
export const buildLineSpans = (source: string, offset: number, options: MarkdownSpanOptions = {}): MarkdownSpan[] => {
    const open = insertLetter(source, options);

    if (open) {
        return spansWithoutLetter(buildLineSpans(open.source, offset > open.letter ? offset + 1 : offset, open.options), open.letter);
    }

    const {lines} = buildInternalModel(source, options).model;
    const {parsed, start} = lines[lastStartAt(lines.length, index => lines[index]!.start, offset)]!;

    return parsed.spans.map(span => ({...span, contentEnd: start + span.contentEnd, contentStart: start + span.contentStart, end: start + span.end, start: start + span.start}));
};

/** The ranges of a source that markdown-it reads as inline markdown, in order: each paragraph, heading and table cell without its block markers. */
export const buildInlineRanges = (source: string, options: MarkdownSpanOptions = {}): Interval[] => {
    const open = insertLetter(source, options);

    if (open) {
        const move = (offset: number): number => (offset > open.letter ? offset - 1 : offset);

        return buildInlineRanges(open.source, open.options).map(({end, start}) => ({end: move(end), start: move(start)}));
    }

    const {blocks, model} = buildInternalModel(source, options);

    return blocks.flatMap(block => block.result.texts.map(({end, start}) => ({end: toAbsolute(model.lines, block, end), start: toAbsolute(model.lines, block, start)})));
};

const INLINE_COMMANDS: Partial<Record<MarkdownSpanType, MarkdownCommand>> = {bold: 'bold', 'inline-code': 'inline-code', italic: 'italic', strikethrough: 'strikethrough', underline: 'underline'};
const HEADING_COMMANDS: Record<number, MarkdownCommand> = {1: 'heading-one', 2: 'heading-two', 3: 'heading-three'};

/**
 * Commands that are active at a source offset, used to highlight toolbar
 * buttons: inline formats whose content contains the character before the
 * caret (or that start right at it), plus the block formats of the line.
 */
export const getActiveCommandsAt = (model: MarkdownEditorModel, offset: number): Set<MarkdownCommand> => {
    const active = new Set<MarkdownCommand>();

    if (model.lines.length === 0) {
        return active;
    }

    const line = model.lines[lastStartAt(model.lines.length, index => model.lines[index]!.start, offset)]!;
    const relative = offset - line.start;

    for (const span of line.parsed.spans) {
        const command = INLINE_COMMANDS[span.type];
        const inside = (relative - 1 >= span.contentStart && relative - 1 < span.contentEnd) || (relative === span.contentStart && span.contentEnd > span.contentStart);

        if (command && inside) {
            active.add(command);
        }
    }

    const headingCommand = line.kind === 'heading' || line.kind === 'setext-text' ? HEADING_COMMANDS[line.level] : undefined;

    if (headingCommand) {
        active.add(headingCommand);
    }

    if (line.listType) {
        active.add(line.listType === 'ordered' ? 'ordered-list' : 'bullet-list');
    }

    if (line.quoteDepth > 0) {
        active.add('blockquote');
    }

    if (line.kind === 'fence-open' || line.kind === 'fence-body' || line.kind === 'fence-close') {
        active.add('code-block');
    }

    return active;
};

const isSameSpan = (left: MarkdownSpan, right: MarkdownSpan): boolean => left.type === right.type && left.start === right.start && left.end === right.end && left.contentStart === right.contentStart && left.contentEnd === right.contentEnd && left.level === right.level && left.ordered === right.ordered && left.replacement === right.replacement;

const isSameParse = (left: MarkdownParsedLine, right: MarkdownParsedLine): boolean => left === right || (left.runs.length === right.runs.length && left.spans.length === right.spans.length && left.runs.every((run, index) => run.styleKey === right.runs[index]!.styleKey && run.text === right.runs[index]!.text) && left.spans.every((span, index) => isSameSpan(span, right.spans[index]!)));

/**
 * The lines of `model` with the keys their counterparts had in `previous`, for a list that renders one element per line.
 *
 * Unchanged lines at the start and at the end keep their key, and the changed lines in between take over the old keys
 * in order, so the line being typed in keeps its key and every other line keeps its key when lines are added or
 * removed. A line that parses as before also keeps its `parsed` object, even when its block was parsed again. Keys are
 * unique within the result. Pass each result back in as `previous`, separately for every rendered list.
 */
export const keepLineKeys = (previous: MarkdownKeyedLines | null, model: MarkdownEditorModel): MarkdownKeyedLines => {
    if (previous?.model === model) {
        return previous;
    }

    const before = previous?.lines ?? [];
    const shared = Math.min(before.length, model.lines.length);
    let head = 0;
    let tail = 0;
    let nextKey = previous?.nextKey ?? 0;

    while (head < shared && before[head]!.text === model.lines[head]!.text) {
        head += 1;
    }

    while (tail < shared - head && before[before.length - 1 - tail]!.text === model.lines[model.lines.length - 1 - tail]!.text) {
        tail += 1;
    }

    const lines = model.lines.map((line, index) => {
        const fromEnd = model.lines.length - index;
        const old = fromEnd <= tail ? before[before.length - fromEnd] : index < shared - tail ? before[index] : undefined;

        if (!old) {
            nextKey += 1;

            return {...line, key: String(nextKey)};
        }

        return {...line, key: old.key, parsed: isSameParse(old.parsed, line.parsed) ? old.parsed : line.parsed};
    });

    return {lines, model, nextKey};
};
