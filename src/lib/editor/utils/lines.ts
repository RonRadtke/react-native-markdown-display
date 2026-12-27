export type LineMarkerKind = 'bullet' | 'heading' | 'ordered';

export interface LinePrefix {
    /** Whitespace between the quote markers and the block marker. */
    indent: string;
    kind: LineMarkerKind | null;
    /** The block marker with the spaces after it, e.g. `- ` or `12) `; empty without one. */
    marker: string;
    /** The quote markers the line starts with. */
    quote: string;
    text: string;
}

export interface MarkdownFence {
    content: string;
    contentStart: number;
    /** End of the closing line, or of the text when the fence is never closed. */
    end: number;
    start: number;
}

const MARKERS: readonly (readonly [LineMarkerKind, RegExp])[] = [
    ['heading', /^#{1,6}(?:[ \t]+|(?=\r?$))/],
    ['bullet', /^[-+*](?:[ \t]+|(?=\r?$))/],
    ['ordered', /^\d{1,9}[.)](?:[ \t]+|(?=\r?$))/],
];

const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*\r?$/;

export const isBlank = (text: string): boolean => text.trim().length === 0;

export const getLineStart = (value: string, offset: number): number => (offset === 0 ? 0 : value.lastIndexOf('\n', offset - 1) + 1);

export const getLineEnd = (value: string, offset: number): number => {
    const lineBreak = value.indexOf('\n', offset);

    return lineBreak === -1 ? value.length : lineBreak;
};

export const parseLinePrefix = (line: string): LinePrefix => {
    const quote = /^(?: {0,3}>[ \t]?)*/.exec(line)?.[0] ?? '';
    const content = line.slice(quote.length);
    const indent = /^[ \t]*/.exec(content)?.[0] ?? '';
    const rest = content.slice(indent.length);

    if (!RULE.test(content)) {
        for (const [kind, pattern] of MARKERS) {
            const marker = pattern.exec(rest)?.[0];

            if (marker !== undefined) {
                return {indent, kind, marker, quote, text: rest.slice(marker.length)};
            }
        }
    }

    return {indent, kind: null, marker: '', quote, text: rest};
};

/** Everything a fence may stand behind: quote and list markers and indentation. */
const CONTAINERS = /^(?:[ \t]*(?:>|(?:[-+*]|\d{1,9}[.)])(?=[ \t])))*[ \t]*/;

/** The fenced code block around an offset, its fence lines included. */
export const findFenceAt = (value: string, offset: number): MarkdownFence | null => {
    let open: {contentStart: number; fence: string; start: number} | null = null;

    for (let start = 0; start <= value.length && (open !== null || start <= offset); ) {
        const end = getLineEnd(value, start);
        const line = value.slice(start, end);

        if (open === null) {
            const fence = /^(?:(`{3,})[^`]*|(~{3,}).*)$/.exec(line.replace(CONTAINERS, ''));

            if (fence) {
                open = {contentStart: Math.min(end + 1, value.length), fence: fence[1] ?? fence[2] ?? '', start};
            }
        } else {
            const closing = line.replace(/^[ \t>]*/, '').trimEnd();

            if (closing.length >= open.fence.length && closing === (open.fence[0] ?? '').repeat(closing.length)) {
                if (offset <= end) {
                    return {content: value.slice(open.contentStart, Math.max(open.contentStart, start - 1)), contentStart: open.contentStart, end, start: open.start};
                }

                open = null;
            }
        }

        start = end + 1;
    }

    return open ? {content: value.slice(open.contentStart), contentStart: open.contentStart, end: value.length, start: open.start} : null;
};
