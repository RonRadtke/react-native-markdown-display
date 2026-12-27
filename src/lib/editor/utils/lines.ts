export type LineMarkerKind = 'bullet' | 'heading' | 'ordered';

export interface LinePrefix {
    /** Columns of the indentation in front of each quote marker and, last, behind them. */
    columns: number[];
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

/** Quote markers and the indentation in front of them, which has no limit for the first one: it can stand in a nested item. */
const QUOTE = /^(?:[ \t]*>[ \t]?(?: {0,3}>[ \t]?)*)?/;

const QUOTE_MARKER = /[ \t]*>[ \t]?/g;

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

/** Index in a line where its indentation reaches a column, or where the indentation ends. */
export const getColumnIndex = (line: string, column: number): number => {
    let index = 0;

    while (/[ \t]/.test(line.charAt(index)) && getColumns(line.slice(0, index)) < column) {
        index += 1;
    }

    return index;
};

export const getLineStart = (value: string, offset: number): number => (offset === 0 ? 0 : value.lastIndexOf('\n', offset - 1) + 1);

export const getLineEnd = (value: string, offset: number): number => {
    const lineBreak = value.indexOf('\n', offset);

    return lineBreak === -1 ? value.length : lineBreak;
};

export const parseLinePrefix = (line: string): LinePrefix => {
    const quote = QUOTE.exec(line)?.[0] ?? '';
    const content = line.slice(quote.length);
    const indent = /^[ \t]*/.exec(content)?.[0] ?? '';
    const rest = content.slice(indent.length);
    const columns = [...(quote.match(QUOTE_MARKER) ?? []).map(part => getColumns(part.slice(0, part.indexOf('>')))), getColumns(indent)];

    if (!isRule(content)) {
        for (const [kind, pattern] of MARKERS) {
            const marker = pattern.exec(rest)?.[0];

            if (marker !== undefined) {
                return {columns, indent, kind, marker, quote, text: rest.slice(marker.length)};
            }
        }
    }

    return {columns, indent, kind: null, marker: '', quote, text: rest};
};

/** Moves the indentation a text starts with by a number of columns, to the left as far as it goes. The spaces stand behind tabs, which would take them up. */
export const moveIndent = (text: string, shift: number): string =>
    text.replace(/^[ \t]*/, indent => {
        if (shift >= 0) {
            return indent + ' '.repeat(shift);
        }

        return indent.endsWith(' '.repeat(-shift)) ? indent.slice(0, shift) : ' '.repeat(Math.max(getColumns(indent) + shift, 0));
    });

/** Moves the quote markers of a line, by one shift for every entry of its `columns`. */
export const moveQuote = (quote: string, shifts: readonly number[]): string => {
    let depth = 0;

    return quote.replace(QUOTE_MARKER, part => {
        depth += 1;

        return moveIndent(part, shifts[depth - 1] ?? 0);
    });
};

/** Where the lines of a list item have their text. */
export interface ItemColumn {
    contentColumn: number;
    quoteDepth: number;
}

export const getContentColumn = ({indent, marker}: LinePrefix): number => getColumns(indent + marker) + (marker === '' || /[ \t]$/.test(marker) ? 0 : 1);

/** Whether a line is quoted and indented far enough to belong to an item. */
export const isInItem = ({columns}: LinePrefix, {contentColumn, quoteDepth}: ItemColumn): boolean => (columns[quoteDepth] ?? -1) >= contentColumn;
