import MarkdownIt from 'markdown-it';

import {buildMarkdownEditorModel, buildMarkdownSpans, type MarkdownSpanOptions} from './markdownSpans';

type Token = ReturnType<MarkdownIt['parse']>[number];

export type MarkdownTableAlignment = 'left' | 'center' | 'right' | null;

export interface MarkdownTableCell {
    /** What markdown-it hands to its inline parser: the backslash of every escaped pipe dropped, trimmed. */
    content: string;
    end: number;
    /** The cell as written in the source between `start` and `end` (escaped pipes keep their backslash). */
    markdown: string;
    /** Source range of the trimmed cell text; for an empty cell, the whitespace between its pipes. */
    start: number;
}

export interface MarkdownTableRow {
    /** Cells as written, in order. A row may have fewer cells than the table (missing cells are empty) or more (markdown-it drops them). */
    cells: MarkdownTableCell[];
    /** End of the row's line, before its line break. */
    end: number;
    /** Start of the row's line. */
    start: number;
}

/**
 * A GFM table of a markdown source, as markdown-it parses it. Offsets are
 * UTF-16 offsets of the source. The table covers whole lines: `start` is the
 * start of the header line and `end` the end of the last row's line, before
 * its line break.
 */
export interface MarkdownTable {
    /** Per column, from the delimiter row; its length is the table's column count. */
    alignments: MarkdownTableAlignment[];
    /** Source range of the delimiter row's line. */
    delimiter: {end: number; start: number};
    end: number;
    /** The header first, then the body rows; the delimiter row is not a grid row. */
    rows: MarkdownTableRow[];
    start: number;
}

/** `ok`: markdown-it sees the intended table. `repaired`: after outer pipes were added to the edited rows. `failed`: it does not (the value is still returned). */
export type MarkdownTableEditStatus = 'ok' | 'repaired' | 'failed';

export interface MarkdownTableEdit {
    status: MarkdownTableEditStatus;
    value: string;
}

/** One line of the table, split at the pipes markdown-it treats as separators. */
interface RowModel {
    /** Index of the first segment that is a cell (1 when the row starts with a pipe). */
    cellStart: number;
    /** Number of cells markdown-it sees in this row. */
    cellCount: number;
    dirty: boolean;
    /** Line break after the row; empty for the last row, whose line break lies outside the table. */
    eol: string;
    /** The line as read, without its line break. */
    original: string;
    /** Whitespace before the trimmed row text. */
    prefix: string;
    /** Raw text between separator pipes; joined with `|` they give the trimmed row. */
    segments: string[];
    /** Whitespace after the trimmed row text. */
    suffix: string;
}

interface TableModel {
    aligns: MarkdownTableAlignment[];
    columnCount: number;
    end: number;
    /** Line index of the header row in the source. */
    firstLine: number;
    /** rows[0] is the header, rows[1] the delimiter, rows[2..] the body. */
    rows: RowModel[];
    start: number;
}

const defaultParser = new MarkdownIt();
/** The characters `String.prototype.trim` removes, as markdown-it trims rows and cells. */
const TRIM_RE = /\s/;
export const LINE_BREAK_RE = /\r\n|\r|\n/g;

const trimStartAt = (text: string, from: number, to: number): number => {
    let pos = from;

    while (pos < to && TRIM_RE.test(text[pos]!)) {
        pos += 1;
    }

    return pos;
};

const trimEndAt = (text: string, from: number, to: number): number => {
    let pos = to;

    while (pos > from && TRIM_RE.test(text[pos - 1]!)) {
        pos -= 1;
    }

    return pos;
};

/** Cell text as markdown-it's escapedSplit produces it: the character before an escaped pipe dropped, then trimmed. */
const cellContent = (raw: string): string => {
    let out = '';
    let escaped = false;

    for (let pos = 0; pos < raw.length; pos += 1) {
        const code = raw.charCodeAt(pos);

        if (code === 0x7c && escaped) {
            out = out.slice(0, -1);
        }

        out += raw[pos]!;
        escaped = code === 0x5c;
    }

    return out.trim();
};

/** Escapes every pipe that does not follow a backslash, so it cannot split the cell (markdown-it treats any pipe after a backslash as escaped). */
const escapePipes = (text: string): string => {
    let out = '';

    for (let pos = 0; pos < text.length; pos += 1) {
        if (text[pos] === '|' && text[pos - 1] !== '\\') {
            out += '\\';
        }

        out += text[pos]!;
    }

    return out;
};

/** The source a cell gets for a text typed into it: line breaks become spaces, the text is trimmed and unescaped pipes are escaped. */
export const toTableCellMarkdown = (text: string): string => escapePipes(text.replace(LINE_BREAK_RE, ' ').trim());

/** Header and body rows: markdown-it drops an empty first and an empty last column. Delimiter row: whitespace-only first and last columns. */
const layoutRow = (row: RowModel, delimiter: boolean): void => {
    const {segments} = row;

    if (delimiter) {
        row.cellStart = segments.length > 1 && segments[0]!.trim() === '' ? 1 : 0;
        const dropLast = segments.length - row.cellStart > 1 && segments[segments.length - 1]!.trim() === '';

        row.cellCount = segments.length - row.cellStart - (dropLast ? 1 : 0);
        return;
    }

    let count = segments.length;

    row.cellStart = 0;

    if (count > 0 && segments[0] === '') {
        row.cellStart = 1;
        count -= 1;
    }

    if (count > 0 && segments[segments.length - 1] === '') {
        count -= 1;
    }

    row.cellCount = count;
};

/** A header or body row, split at the separator pipes the core's parser reports (offsets relative to the line). */
const readRow = (line: string, eol: string, pipes: readonly number[]): RowModel => {
    const start = trimStartAt(line, 0, line.length);
    const end = trimEndAt(line, start, line.length);
    const segments: string[] = [];
    let last = start;

    for (const pipe of pipes) {
        segments.push(line.slice(last, pipe));
        last = pipe + 1;
    }

    segments.push(line.slice(last, end));

    const row: RowModel = {cellCount: 0, cellStart: 0, dirty: false, eol, original: line, prefix: line.slice(0, start), segments, suffix: line.slice(end)};

    layoutRow(row, false);

    return row;
};

/** The delimiter row: markdown-it splits it with a plain `split('|')` after the leading whitespace. */
const readDelimiter = (line: string, eol: string): RowModel => {
    const start = trimStartAt(line, 0, line.length);
    const row: RowModel = {cellCount: 0, cellStart: 0, dirty: false, eol, original: line, prefix: line.slice(0, start), segments: line.slice(start).split('|'), suffix: ''};

    layoutRow(row, true);

    return row;
};

const alignmentOf = (cell: string): MarkdownTableAlignment => {
    const text = cell.trim();

    if (text.endsWith(':')) {
        return text.startsWith(':') ? 'center' : 'right';
    }

    return text.startsWith(':') ? 'left' : null;
};

/** Tables outside blockquotes and lists, read from the core's spans: `table` for the extent, `table-pipe` for the separators. */
const readTables = (source: string, options: MarkdownSpanOptions): TableModel[] => {
    const spans = buildMarkdownSpans(source, options);
    const {lines} = buildMarkdownEditorModel(source, options);
    const pipesByLine = new Map<number, number[]>();
    const tables: TableModel[] = [];
    let lineIndex = 0;

    for (const span of spans) {
        if (span.type !== 'table-pipe') {
            continue;
        }

        while (lineIndex + 1 < lines.length && lines[lineIndex + 1]!.start <= span.start) {
            lineIndex += 1;
        }

        const pipes = pipesByLine.get(lineIndex) ?? [];

        pipes.push(span.start - lines[lineIndex]!.start);
        pipesByLine.set(lineIndex, pipes);
    }

    for (const span of spans) {
        if (span.type !== 'table') {
            continue;
        }

        // The span starts after the header's indentation; tables start at a line start.
        let first = 0;

        while (first + 1 < lines.length && lines[first + 1]!.start <= span.start) {
            first += 1;
        }

        let last = first;

        while (last + 1 < lines.length && lines[last + 1]!.start <= span.end) {
            last += 1;
        }

        const tableLines = lines.slice(first, last + 1);

        // Rows inside a container carry its prefix on every line; those tables stay source.
        if (tableLines.length < 2 || tableLines.some(line => line.quoteDepth > 0 || line.listType !== null)) {
            continue;
        }

        const rows = tableLines.map((line, index) => {
            const eol = index === tableLines.length - 1 ? '' : line.terminator;

            return index === 1 ? readDelimiter(line.text, eol) : readRow(line.text, eol, pipesByLine.get(first + index) ?? []);
        });
        const delimiter = rows[1]!;
        const aligns = delimiter.segments.slice(delimiter.cellStart, delimiter.cellStart + delimiter.cellCount).map(alignmentOf);
        const lastLine = tableLines[tableLines.length - 1]!;

        tables.push({aligns, columnCount: aligns.length, end: lastLine.start + lastLine.text.length, firstLine: first, rows, start: tableLines[0]!.start});
    }

    return tables;
};

/** Public view of a table model. */
const toTable = (model: TableModel): MarkdownTable => {
    const rows: MarkdownTableRow[] = [];
    let lineStart = model.start;
    let delimiter = {end: lineStart, start: lineStart};

    model.rows.forEach((row, index) => {
        const lineEnd = lineStart + row.original.length;

        if (index === 1) {
            delimiter = {end: lineEnd, start: lineStart};
        } else {
            const cells: MarkdownTableCell[] = [];
            let position = lineStart + row.prefix.length;

            row.segments.forEach((segment, segmentIndex) => {
                if (segmentIndex >= row.cellStart && segmentIndex < row.cellStart + row.cellCount) {
                    const from = trimStartAt(segment, 0, segment.length);
                    const to = trimEndAt(segment, from, segment.length);
                    const empty = from === to;
                    const start = position + (empty ? 0 : from);
                    const end = position + (empty ? segment.length : to);

                    cells.push({content: cellContent(segment), end, markdown: segment.slice(from, to), start});
                }

                position += segment.length + 1;
            });

            rows.push({cells, end: lineEnd, start: lineStart});
        }

        lineStart = lineEnd + row.eol.length;
    });

    return {alignments: [...model.aligns], delimiter, end: model.end, rows, start: model.start};
};

/**
 * GFM tables of a markdown source that can be edited as a grid: tables at the
 * top level or inside plugin containers, not inside blockquotes or lists. The
 * structure comes from the core's spans (`buildMarkdownSpans`), so the tables
 * are exactly the ones markdown-it parses.
 */
export const findTables = (source: string, options: MarkdownSpanOptions = {}): MarkdownTable[] => readTables(source, options).map(toTable);

/* ------------------------------------------------------------------------ */
/* Edits on the row model (ported from the block-editor spike)              */
/* ------------------------------------------------------------------------ */

const touch = (row: RowModel): RowModel => {
    row.dirty = true;
    return row;
};

/** Model row index of a grid row (grid row 0 is the header, the delimiter is skipped). */
const rowIndexOf = (gridRow: number): number => (gridRow === 0 ? 0 : gridRow + 1);

const rowAt = (model: TableModel, gridRow: number): RowModel => {
    const row = model.rows[rowIndexOf(gridRow)];

    if (gridRow < 0 || !row) {
        throw new RangeError(`The table has no row ${gridRow}`);
    }

    return row;
};

const assertColumn = (model: TableModel, column: number, max: number): void => {
    if (!Number.isInteger(column) || column < 0 || column > max) {
        throw new RangeError(`The table has no column ${column}`);
    }
};

/** Replaces a cell's trimmed text, keeping its padding; an empty cell gets one space of padding inside the table. */
const withPadding = (oldRaw: string, newRaw: string, innerLeft: boolean, innerRight: boolean): string => {
    const empty = oldRaw.trim() === '';
    const lead = empty ? (innerLeft ? ' ' : '') : oldRaw.slice(0, oldRaw.length - oldRaw.trimStart().length);
    let trail = empty ? (innerRight ? ' ' : '') : oldRaw.slice(oldRaw.trimEnd().length);

    // A trailing backslash would escape the following separator pipe.
    if (innerRight && newRaw.endsWith('\\') && trail === '') {
        trail = ' ';
    }

    return lead + newRaw + trail;
};

const writeCell = (model: TableModel, gridRow: number, column: number, markdown: string): void => {
    const row = touch(rowAt(model, gridRow));

    // Ragged row: append empty cells up to the column.
    while (row.cellCount <= column) {
        const insertAt = row.cellStart + row.cellCount;
        const lastIndex = insertAt - 1;

        if (insertAt >= row.segments.length && row.cellCount > 0 && row.segments[lastIndex]!.trimEnd() === row.segments[lastIndex]) {
            row.segments[lastIndex] += ' ';
        }

        row.segments.splice(insertAt, 0, ' ');
        row.cellCount += 1;
    }

    const index = row.cellStart + column;

    row.segments[index] = withPadding(row.segments[index]!, markdown, index > 0, index < row.segments.length - 1);
};

const writeAlignment = (model: TableModel, column: number, alignment: MarkdownTableAlignment): void => {
    const row = touch(model.rows[1]!);
    const index = row.cellStart + column;
    const raw = row.segments[index]!;
    const dashes = raw.trim().replace(/:/g, '') || '---';
    const next = (alignment === 'left' || alignment === 'center' ? ':' : '') + dashes + (alignment === 'right' || alignment === 'center' ? ':' : '');

    row.segments[index] = raw.slice(0, raw.length - raw.trimStart().length) + next + raw.slice(raw.trimEnd().length);
    model.aligns[column] = alignment;
};

const tableEol = (model: TableModel): string => model.rows.find(row => row.eol !== '')?.eol ?? '\n';

/** Inserts an empty body row before grid row `gridRow` (1 is the first body row; the grid row count appends). */
const insertRow = (model: TableModel, gridRow: number): void => {
    const at = rowIndexOf(gridRow);

    if (gridRow < 1 || at > model.rows.length) {
        throw new RangeError(`Cannot insert a row at ${gridRow}`);
    }

    // Copy the pipe style of the body row above, else the one below, else the header.
    const template = at - 1 >= 2 ? model.rows[at - 1]! : at < model.rows.length ? model.rows[at]! : model.rows[0]!;
    const segments: string[] = template.cellStart === 1 ? [''] : [];

    for (let column = 0; column < model.columnCount; column += 1) {
        segments.push(column === 0 && template.cellStart === 0 ? ' ' : '  ');
    }

    if (template.segments.length > template.cellStart + template.cellCount) {
        segments.push('');
    } else {
        segments[segments.length - 1] = segments[segments.length - 1]!.trimEnd() || ' ';
    }

    const eol = tableEol(model);
    const row: RowModel = {cellCount: 0, cellStart: 0, dirty: true, eol, original: '', prefix: template.prefix, segments, suffix: ''};

    layoutRow(row, false);

    // Appending: the previous last row gets a line break, the new one ends the table.
    if (at === model.rows.length) {
        model.rows[at - 1]!.eol = eol;
        row.eol = '';
    }

    model.rows.splice(at, 0, row);
};

const deleteRow = (model: TableModel, gridRow: number): void => {
    const at = rowIndexOf(gridRow);

    if (gridRow < 1 || at >= model.rows.length) {
        throw new RangeError(`Cannot remove row ${gridRow}`);
    }

    model.rows.splice(at, 1);

    if (at === model.rows.length) {
        model.rows[at - 1]!.eol = '';
    }
};

const insertColumn = (model: TableModel, column: number, alignment: MarkdownTableAlignment): void => {
    model.rows.forEach((row, index) => {
        // A ragged row that ends before the new column keeps its missing cells empty.
        if (index >= 2 && row.cellCount <= column) {
            return;
        }

        touch(row);

        const at = row.cellStart + Math.min(column, row.cellCount);
        const atEnd = at >= row.segments.length;

        if (atEnd && row.segments.length > 0 && !/\s$/.test(row.segments[row.segments.length - 1]!)) {
            row.segments[row.segments.length - 1] += ' ';
        }

        const value = index === 1 ? ` ${alignment === 'left' || alignment === 'center' ? ':' : ''}---${alignment === 'right' || alignment === 'center' ? ':' : ''}${atEnd ? '' : ' '}` : atEnd ? ' ' : '  ';

        row.segments.splice(at, 0, value);
        row.cellCount += 1;
    });
    model.aligns.splice(column, 0, alignment);
    model.columnCount += 1;
};

const deleteColumn = (model: TableModel, column: number): void => {
    model.rows.forEach(row => {
        if (column < row.cellCount) {
            touch(row).segments.splice(row.cellStart + column, 1);
            row.cellCount -= 1;
        }
    });
    model.aligns.splice(column, 1);
    model.columnCount -= 1;
};

/** Adds leading and trailing pipes to every edited row, the canonical safe form. */
const pipeEditedRows = (model: TableModel): void => {
    model.rows.forEach((row, index) => {
        if (!row.dirty || index === 1) {
            return;
        }

        if (row.cellStart === 0) {
            row.segments.unshift('');
            row.cellStart = 1;

            if (row.segments[1] !== undefined && !/^\s/.test(row.segments[1])) {
                row.segments[1] = ` ${row.segments[1]}`;
            }
        }

        if (row.segments.length === row.cellStart + row.cellCount) {
            const lastIndex = row.segments.length - 1;

            if (!/\s$/.test(row.segments[lastIndex]!)) {
                row.segments[lastIndex] += ' ';
            }

            row.segments.push('');
        }

        layoutRow(row, false);
    });
};

/* ------------------------------------------------------------------------ */
/* Verification against markdown-it                                         */
/* ------------------------------------------------------------------------ */

/** Display grid: header first, delimiter skipped, every row padded to the column count. */
const displayGrid = (model: TableModel): string[][] =>
    model.rows
        .filter((_row, index) => index !== 1)
        .map(row => {
            const cells: string[] = [];

            for (let column = 0; column < model.columnCount; column += 1) {
                cells.push(column < row.cellCount ? cellContent(row.segments[row.cellStart + column]!) : '');
            }

            return cells;
        });

const serialize = (model: TableModel): string => model.rows.map(row => (row.dirty ? row.prefix + row.segments.join('|') + row.suffix : row.original) + row.eol).join('');

/** markdown-it's normalization of the source before block parsing. */
const normalize = (text: string): string => text.replace(LINE_BREAK_RE, '\n').replace(/\0/g, '�');

/** Whether markdown-it parses a table at `firstLine` of `source` with exactly this grid, these alignments and line count. */
const verify = (md: MarkdownIt, source: string, firstLine: number, lineCount: number, grid: readonly (readonly string[])[], aligns: readonly MarkdownTableAlignment[]): boolean => {
    const tokens: Token[] = [];

    try {
        md.block.parse(normalize(source), md, {}, tokens);
    } catch {
        return false;
    }

    const open = tokens.findIndex(token => token.type === 'table_open' && token.map?.[0] === firstLine);
    const map = tokens[open]?.map;

    if (!map || map[1] - map[0] !== lineCount) {
        return false;
    }

    const parsed: string[][] = [];
    const parsedAligns: MarkdownTableAlignment[] = [];
    let row: string[] = [];

    for (let index = open + 1; index < tokens.length && tokens[index]!.type !== 'table_close'; index += 1) {
        const token = tokens[index]!;

        if (token.type === 'tr_open') {
            row = [];
        } else if (token.type === 'tr_close') {
            parsed.push(row);
        } else if (token.type === 'th_open' || token.type === 'td_open') {
            row.push(tokens[index + 1]?.content ?? '');

            if (token.type === 'th_open') {
                const style = token.attrGet('style');

                parsedAligns.push(style === 'text-align:left' ? 'left' : style === 'text-align:center' ? 'center' : style === 'text-align:right' ? 'right' : null);
            }
        }
    }

    return parsed.length === grid.length && parsed.every((cells, rowIndex) => cells.length === grid[rowIndex]!.length && cells.every((cell, column) => cell === normalize(grid[rowIndex]![column]!))) && parsedAligns.length === aligns.length && parsedAligns.every((align, column) => align === aligns[column]);
};

type TableOperation = (model: TableModel, grid: string[][]) => string[][];

/** Applies an operation to one table, writes only the rows it touched, verifies with markdown-it and repairs once with outer pipes. */
const editTable = (source: string, table: MarkdownTable, options: MarkdownSpanOptions, operation: TableOperation): MarkdownTableEdit => {
    const model = readTables(source, options).find(candidate => candidate.start === table.start && candidate.end === table.end);

    if (!model) {
        throw new Error('The table is not part of the source');
    }

    const md = options.markdownit ?? defaultParser;
    const expected = operation(model, displayGrid(model));
    const write = (): string => source.slice(0, model.start) + serialize(model) + source.slice(model.end);
    let value = write();

    if (verify(md, value, model.firstLine, model.rows.length, expected, model.aligns)) {
        return {status: 'ok', value};
    }

    pipeEditedRows(model);
    value = write();

    return {status: verify(md, value, model.firstLine, model.rows.length, expected, model.aligns) ? 'repaired' : 'failed', value};
};

/**
 * Sets the text of one cell (grid row 0 is the header). Only the cell's
 * trimmed source range changes: line breaks become spaces and unescaped pipes
 * are written as `\|`. A missing cell of a ragged row is appended.
 */
export const setTableCell = (source: string, table: MarkdownTable, row: number, column: number, text: string, options: MarkdownSpanOptions = {}): MarkdownTableEdit =>
    editTable(source, table, options, (model, grid) => {
        const markdown = toTableCellMarkdown(text);

        assertColumn(model, column, model.columnCount - 1);
        writeCell(model, row, column, markdown);
        grid[row]![column] = cellContent(markdown);

        return grid;
    });

/**
 * The rows of cell texts of a spreadsheet range: tabs between cells, line breaks between rows; a final line break is
 * dropped. A cell with a line break, a tab or a quote in it comes in quotes, with its own quotes doubled; quotes around
 * anything else are text.
 */
export const splitTableTsv = (tsv: string): string[][] => {
    const text = tsv.replace(/\r\n?/g, '\n').replace(/\n$/, '');
    const quotedCell = /"([^"]*(?:""[^"]*)*)"(?=[\t\n]|$)/y;
    const plainCell = /[^\t\n]*/y;
    const rows: string[][] = [[]];
    let position = 0;

    while (position <= text.length) {
        quotedCell.lastIndex = position;
        plainCell.lastIndex = position;

        const quoted = quotedCell.exec(text)?.[1];
        const plain = plainCell.exec(text)?.[0] ?? '';
        const isQuoted = quoted !== undefined && /[\t\n"]/.test(quoted);
        const end = isQuoted ? quotedCell.lastIndex : position + plain.length;

        rows[rows.length - 1]!.push(isQuoted ? quoted.replace(/""/g, '"') : plain);

        if (text[end] === '\n') {
            rows.push([]);
        }

        position = end + 1;
    }

    return rows;
};

/** Writes rows of cell texts from a cell on (grid row 0 is the header): fills the cells to the right and below and adds the body rows and columns it needs. */
export const fillTableCells = (source: string, table: MarkdownTable, row: number, column: number, values: readonly (readonly string[])[], options: MarkdownSpanOptions = {}): MarkdownTableEdit =>
    editTable(source, table, options, (model, grid) => {
        const width = Math.max(model.columnCount, column + Math.max(...values.map(cells => cells.length)));

        assertColumn(model, column, model.columnCount - 1);
        rowAt(model, row);

        while (model.columnCount < width) {
            insertColumn(model, model.columnCount, null);
        }

        while (model.rows.length - 1 < row + values.length) {
            insertRow(model, model.rows.length - 1);
        }

        while (grid.length < row + values.length) {
            grid.push([]);
        }

        grid.forEach(cells => {
            while (cells.length < width) {
                cells.push('');
            }
        });
        values.forEach((cells, rowOffset) =>
            cells.forEach((text, columnOffset) => {
                const markdown = toTableCellMarkdown(text);

                writeCell(model, row + rowOffset, column + columnOffset, markdown);
                grid[row + rowOffset]![column + columnOffset] = cellContent(markdown);
            }),
        );

        return grid;
    });

/**
 * Pastes a spreadsheet range (tabs between cells, line breaks between rows,
 * cells with line breaks, tabs or quotes in quotes) at a cell: fills the cells to the right and below and adds the body rows and
 * columns it needs.
 */
export const pasteTableCells = (source: string, table: MarkdownTable, row: number, column: number, tsv: string, options: MarkdownSpanOptions = {}): MarkdownTableEdit => fillTableCells(source, table, row, column, splitTableTsv(tsv), options);

/** Inserts an empty body row before grid row `row` (1 is the first body row; `table.rows.length` appends). */
export const addTableRow = (source: string, table: MarkdownTable, row: number, options: MarkdownSpanOptions = {}): MarkdownTableEdit =>
    editTable(source, table, options, (model, grid) => {
        insertRow(model, row);
        grid.splice(row, 0, new Array<string>(model.columnCount).fill(''));

        return grid;
    });

/** Removes a body row (grid row 1 or later; the header cannot be removed). */
export const removeTableRow = (source: string, table: MarkdownTable, row: number, options: MarkdownSpanOptions = {}): MarkdownTableEdit =>
    editTable(source, table, options, (model, grid) => {
        deleteRow(model, row);
        grid.splice(row, 1);

        return grid;
    });

/** Inserts an empty column before `column` (the column count appends). */
export const addTableColumn = (source: string, table: MarkdownTable, column: number, alignment: MarkdownTableAlignment = null, options: MarkdownSpanOptions = {}): MarkdownTableEdit =>
    editTable(source, table, options, (model, grid) => {
        assertColumn(model, column, model.columnCount);
        insertColumn(model, column, alignment);
        grid.forEach(cells => cells.splice(column, 0, ''));

        return grid;
    });

/** Removes a column; the last remaining column cannot be removed. */
export const removeTableColumn = (source: string, table: MarkdownTable, column: number, options: MarkdownSpanOptions = {}): MarkdownTableEdit =>
    editTable(source, table, options, (model, grid) => {
        assertColumn(model, column, model.columnCount - 1);

        if (model.columnCount <= 1) {
            throw new RangeError('The last column cannot be removed');
        }

        deleteColumn(model, column);
        grid.forEach(cells => cells.splice(column, 1));

        return grid;
    });

/** Sets a column's alignment; only the delimiter row changes. */
export const setTableAlignment = (source: string, table: MarkdownTable, column: number, alignment: MarkdownTableAlignment, options: MarkdownSpanOptions = {}): MarkdownTableEdit =>
    editTable(source, table, options, (model, grid) => {
        assertColumn(model, column, model.columnCount - 1);
        writeAlignment(model, column, alignment);

        return grid;
    });
