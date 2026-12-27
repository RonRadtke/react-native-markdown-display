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

const MARKERS: readonly (readonly [LineMarkerKind, RegExp])[] = [
    ['heading', /^#{1,6}(?:[ \t]+|(?=\r?$))/],
    ['bullet', /^[-+*](?:[ \t]+|(?=\r?$))/],
    ['ordered', /^\d{1,9}[.)](?:[ \t]+|(?=\r?$))/],
];

const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*\r?$/;

export const isBlank = (text: string): boolean => text.trim().length === 0;

/** A thematic break such as `---` or `* * *`; the line comes without its quote markers. */
export const isRule = (line: string): boolean => RULE.test(line);

/** Columns a text takes at the start of a line, with tab stops of four. */
export const getColumns = (text: string): number => {
    let columns = 0;

    for (const character of text) {
        columns += character === '\t' ? 4 - (columns % 4) : 1;
    }

    return columns;
};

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

    if (!isRule(content)) {
        for (const [kind, pattern] of MARKERS) {
            const marker = pattern.exec(rest)?.[0];

            if (marker !== undefined) {
                return {indent, kind, marker, quote, text: rest.slice(marker.length)};
            }
        }
    }

    return {indent, kind: null, marker: '', quote, text: rest};
};
