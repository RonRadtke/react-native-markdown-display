import MarkdownIt from 'markdown-it';

import {addTableColumn, addTableRow, buildMarkdownSpans, findTables, pasteTableCells, removeTableColumn, removeTableRow, setTableAlignment, setTableCell, toTableCellMarkdown} from '../src';
import type {MarkdownTable, MarkdownTableAlignment, MarkdownTableEdit} from '../src';

const md = new MarkdownIt();

interface ParsedTable {
    aligns: MarkdownTableAlignment[];
    grid: string[][];
    /** Line range [first, end) markdown-it maps the table to. */
    lines: [number, number];
}

/** Every table markdown-it parses in a source, with the cell contents it hands to the inline parser. */
const parseTables = (source: string): ParsedTable[] => {
    const tokens = md.parse(source, {});
    const tables: ParsedTable[] = [];
    let current: ParsedTable | null = null;
    let row: string[] = [];

    tokens.forEach((token, index) => {
        if (token.type === 'table_open' && token.map) {
            current = {aligns: [], grid: [], lines: [token.map[0], token.map[1]]};
            tables.push(current);
        } else if (current && token.type === 'tr_open') {
            row = [];
        } else if (current && token.type === 'tr_close') {
            current.grid.push(row);
        } else if (current && (token.type === 'th_open' || token.type === 'td_open')) {
            row.push(tokens[index + 1]?.content ?? '');

            if (token.type === 'th_open') {
                const style = token.attrGet('style');

                current.aligns.push(style ? (style.replace('text-align:', '') as MarkdownTableAlignment) : null);
            }
        } else if (token.type === 'table_close') {
            current = null;
        }
    });

    return tables;
};

const lineOf = (source: string, offset: number): number => (source.slice(0, offset).match(/\r\n|\r|\n/g) ?? []).length;

/** The grid of a found table as markdown-it would render it: one cell per column, missing cells empty. */
const gridOf = (table: MarkdownTable): string[][] => table.rows.map(row => table.alignments.map((_alignment, column) => row.cells[column]?.content ?? ''));

/** markdown-it's view of the table that starts at a line of the source. */
const parsedAt = (source: string, line: number): ParsedTable | undefined => parseTables(source).find(table => table.lines[0] === line);

/** What markdown-it shows for a typed cell text: the backslash of every escaped pipe dropped. */
const contentOf = (text: string): string => toTableCellMarkdown(text).replace(/\\\|/g, '|').trim();

const tableLines = (source: string, table: {end: number; start: number}): string[] => source.slice(table.start, table.end).split(/\r\n|\r|\n/);

/** Checks an edit: markdown-it sees the expected grid at the same line, and every byte outside the table is unchanged. */
const expectEdit = (source: string, table: MarkdownTable, edit: MarkdownTableEdit, grid: string[][], aligns: MarkdownTableAlignment[]): void => {
    const delta = edit.value.length - source.length;
    const parsed = parsedAt(edit.value, lineOf(source, table.start));

    expect(edit.status).not.toBe('failed');
    expect(edit.value.slice(0, table.start)).toBe(source.slice(0, table.start));
    expect(edit.value.slice(table.end + delta)).toBe(source.slice(table.end));
    expect(parsed?.grid).toEqual(grid);
    expect(parsed?.aligns).toEqual(aligns);
    expect(parsed ? parsed.lines[1] - parsed.lines[0] : -1).toBe(grid.length + 1);
};

const TABLES: Record<string, string> = {
    alignVariants: '| l | c | r | n |\n| :--- |:-:| ---: | --- |\n| 1 | 2 | 3 | 4 |',
    codeWithPipe: '| code | other |\n|---|---|\n| `a\\|b` | c |\n| `a\\\\|b` | c |',
    crlf: '| a | b |\r\n|---|---|\r\n| 1 | 2 |',
    doubleBackslash: '| a \\\\| b | c |\n|---|---|\n| 1 | 2 |',
    emptyCells: '| | b |\n|---|---|\n|| |',
    escapedPipe: '| a \\| b | c |\n|---|---|\n| x \\| y \\| z | `q` |',
    headerOnly: '| a | b |\n|---|---|',
    indented: '   | a | b |\n  |---|---|\n | 1 | 2 |',
    inlineMarkup: '| **b** | _i_ | [l](http://x.y/a_b) |\n|---|---|---|\n| snake_case | C++ | 2 * 3 |',
    leadingEscape: '| \\|x | y\\| |\n|---|---|\n| \\| | z |',
    mixedPipes: '| a | b\n--- | ---|\n1 | 2 |\n| 3 | 4',
    padded: '| Name  | Value |\n|:------|------:|\n| a     | 1     |\n| bb    | 22    |',
    pipeless: 'a | b\n--- | :---:\n1 | 2',
    plainRowSwallowed: '| a | b |\n|---|---|\n| 1 | 2 |\nplain line',
    ragged: '| a | b | c |\n|---|---|---|\n| 1 |\n| 1 | 2 | 3 | 4 | 5 |\n|\n||',
    singleColumn: '| a |\n|---|\n| 1 |',
    tabs: '|\ta\t|\tb\t|\n|---|---|\n|\t1\t|\t2\t|',
    trailingBackslash: '| a\\ | b |\n|---|---|\n| c\\\\ | d |',
    unicode: '| 😀 | 한국어 |\n|---|---|\n| é (e+́) | 中文 | ',
};

const EDIT_VALUES = ['x|y', 'a\\', '`code|pipe`', '', '# not heading', '- item', '> quote', '1. one', '```', '***', 'emoji 😀', 'C++ 2 * 3 snake_case', '  padded  ', '\\|', '<div>', '[ref]: /x', '=', '|', 'line\nbreak', '\\\\|', '---'];

const documentWith = (table: string): string => {
    const eol = table.includes('\r\n') ? '\r\n' : '\n';

    return `Intro *text*${eol}${eol}${table}${eol}${eol}Outro **bold**${eol}`;
};

const onlyTable = (source: string): MarkdownTable => {
    const tables = findTables(source);

    expect(tables).toHaveLength(1);

    return tables[0]!;
};

describe('findTables', () => {
    test.each(Object.entries(TABLES))('reads %s like markdown-it', (_name, text) => {
        const source = documentWith(text);
        const table = onlyTable(source);
        const parsed = parsedAt(source, lineOf(source, table.start));

        expect(source.slice(table.start, table.end)).toBe(text);
        expect(gridOf(table)).toEqual(parsed?.grid);
        expect(table.alignments).toEqual(parsed?.aligns);
        expect(source.slice(table.delimiter.start, table.delimiter.end)).toBe(tableLines(source, table)[1]);

        for (const row of table.rows) {
            for (const cell of row.cells) {
                expect(source.slice(cell.start, cell.end).trim()).toBe(cell.markdown);
            }
        }
    });

    test('cell ranges agree with the core cell spans', () => {
        for (const text of Object.values(TABLES)) {
            const source = documentWith(text);
            const table = onlyTable(source);
            const cellSpans = buildMarkdownSpans(source).filter(span => span.type === 'table-header-cell' || span.type === 'table-cell');
            const cells = table.rows.flatMap(row => row.cells.slice(0, table.alignments.length)).filter(cell => cell.markdown !== '');

            // The core starts a cell's content after the backslash of a leading escaped pipe.
            expect(cellSpans.map(span => [span.start, span.end])).toEqual(cells.map(cell => [cell.start + (cell.markdown.startsWith('\\|') ? 1 : 0), cell.end]));
        }
    });

    test('finds several tables and skips tables in blockquotes and lists', () => {
        const source = '| a |\n|---|\n\ntext\n\n> | q |\n> |---|\n\n- | l |\n  |---|\n\n| b | c |\n|:-|-:|\n| 1 | 2 |\n';
        const tables = findTables(source);

        expect(tables.map(table => source.slice(table.start, table.end))).toEqual(['| a |\n|---|', '| b | c |\n|:-|-:|\n| 1 | 2 |']);
        expect(tables[1]!.alignments).toEqual(['left', 'right']);
    });

    test('follows the markdownit option', () => {
        expect(findTables('| a |\n|---|\n', {markdownit: new MarkdownIt().disable('table')})).toEqual([]);
        expect(findTables('```\n| a |\n|---|\n```\n')).toEqual([]);
    });
});

describe('table edits', () => {
    test('setTableCell changes only the cell and escapes typed pipes', () => {
        const source = documentWith(TABLES.padded!);
        const table = onlyTable(source);
        const edit = setTableCell(source, table, 1, 0, 'x|y');

        expect(edit).toEqual({status: 'ok', value: source.replace('| a     | 1     |', '| x\\|y     | 1     |')});
        expect(setTableCell(source, table, 1, 0, 'a\\|b').value).toContain('| a\\|b     |');
        expect(setTableCell(source, table, 2, 1, 'two\nlines').value).toContain('| bb    | two lines    |');
    });

    test('setTableCell appends the missing cells of a ragged row', () => {
        const source = documentWith(TABLES.ragged!);
        const edit = setTableCell(source, onlyTable(source), 1, 2, 'new');

        expect(edit.value).toBe(source.replace('| 1 |\n', '| 1 | | new |\n'));
    });

    test('setTableCell repairs a row that would stop being a table row', () => {
        const source = documentWith(TABLES.pipeless!);
        const edit = setTableCell(source, onlyTable(source), 1, 0, '# not heading');

        expect(edit).toEqual({status: 'repaired', value: source.replace('1 | 2', '| # not heading | 2 |')});
    });

    test('every cell takes every edit value', () => {
        const stats = {failed: 0, ok: 0, repaired: 0};

        for (const text of Object.values(TABLES)) {
            const source = documentWith(text);
            const table = onlyTable(source);
            const before = gridOf(table);
            const lines = tableLines(source, table);

            table.rows.forEach((_row, row) => {
                table.alignments.forEach((_alignment, column) => {
                    for (const value of EDIT_VALUES) {
                        const edit = setTableCell(source, table, row, column, value);
                        const grid = before.map((cells, r) => cells.map((cell, c) => (r === row && c === column ? contentOf(value) : cell)));
                        const after = tableLines(edit.value, {end: table.end + edit.value.length - source.length, start: table.start});

                        stats[edit.status] += 1;
                        expectEdit(source, table, edit, grid, table.alignments);
                        // Only the edited line changes.
                        expect(after.filter((line, index) => line !== lines[index]).length).toBeLessThanOrEqual(1);
                        expect(after).toHaveLength(lines.length);
                    }
                });
            });
        }

        process.stdout.write(`fixed-table cell edits: ${JSON.stringify(stats)}\n`);
        expect(stats.failed).toBe(0);
        expect(stats.ok).toBeGreaterThan(stats.repaired);
    });

    test('structural edits keep the other rows and the text around the table', () => {
        for (const text of Object.values(TABLES)) {
            const source = documentWith(text);
            const table = onlyTable(source);
            const grid = gridOf(table);
            const aligns = table.alignments;
            const lines = tableLines(source, table);
            const columns = aligns.length;
            const empty = new Array<string>(columns).fill('');

            for (let row = 1; row <= table.rows.length; row += 1) {
                const edit = addTableRow(source, table, row);
                const after = tableLines(edit.value, {end: table.end + edit.value.length - source.length, start: table.start});

                expectEdit(source, table, edit, [...grid.slice(0, row), empty, ...grid.slice(row)], aligns);
                expect([...after.slice(0, row + 1), ...after.slice(row + 2)]).toEqual(lines);
            }

            for (let row = 1; row < table.rows.length; row += 1) {
                const edit = removeTableRow(source, table, row);

                expectEdit(source, table, edit, [...grid.slice(0, row), ...grid.slice(row + 1)], aligns);
                expect(tableLines(edit.value, {end: table.end + edit.value.length - source.length, start: table.start})).toEqual([...lines.slice(0, row + 1), ...lines.slice(row + 2)]);
            }

            for (let column = 0; column <= columns; column += 1) {
                expectEdit(source, table, addTableColumn(source, table, column, 'center'), grid.map(cells => [...cells.slice(0, column), '', ...cells.slice(column)]), [...aligns.slice(0, column), 'center', ...aligns.slice(column)]);
            }

            for (let column = 0; column < columns && columns > 1; column += 1) {
                expectEdit(source, table, removeTableColumn(source, table, column), grid.map(cells => [...cells.slice(0, column), ...cells.slice(column + 1)]), [...aligns.slice(0, column), ...aligns.slice(column + 1)]);
            }

            for (let column = 0; column < columns; column += 1) {
                for (const alignment of ['left', 'center', 'right', null] as const) {
                    const edit = setTableAlignment(source, table, column, alignment);
                    const after = tableLines(edit.value, {end: table.end + edit.value.length - source.length, start: table.start});

                    expectEdit(source, table, edit, grid, aligns.map((align, index) => (index === column ? alignment : align)));
                    expect(after.filter((line, index) => index !== 1)).toEqual(lines.filter((line, index) => index !== 1));
                }
            }
        }
    });

    test.each([
        ['"line one\nline two"\tx', [['line one line two', 'x']]],
        ['a\t"say ""hi"""\nb\tc', [['a', 'say "hi"'], ['b', 'c']]],
        ['"a\tb"\tc', [['a\tb', 'c']]],
        ['"one\r\ntwo"\r\n"three\nfour"\r\n', [['one two'], ['three four']]],
        ['\t"x\ny"', [['', 'x y']]],
        // A spreadsheet quotes a cell only for a line break, a tab or a quote in it: other quotes are text.
        ['"a"\t"b" c', [['"a"', '"b" c']]],
        ['5" pipe\t6"\nx\ty', [['5" pipe', '6"'], ['x', 'y']]],
        ['"open\tx\ny\tz', [['"open', 'x'], ['y', 'z']]],
    ])('pasteTableCells reads spreadsheet quoting: %j', (tsv, cells) => {
        const source = '| a | b |\n|---|---|\n|  |  |\n|  |  |\n';
        const table = findTables(source)[0]!;
        const edit = pasteTableCells(source, table, 1, 0, tsv);
        const rows = findTables(edit.value)[0]!.rows.slice(1);

        expect(edit.status).toBe('ok');
        expect(cells.map((row, index) => rows[index]!.cells.slice(0, row.length).map(entry => entry.content))).toEqual(cells);
        expect(rows).toHaveLength(2);
    });

    test('pasteTableCells fills cells and grows the table', () => {
        const source = documentWith('| Lang | Ops |\n|:-----|----:|\n| C++  | 2 * 3 |');
        const table = onlyTable(source);
        const edit = pasteTableCells(source, table, 1, 0, 'Rust\t1\tfast\nGo\t2|x\tok\n');

        expectEdit(
            source,
            table,
            edit,
            [
                ['Lang', 'Ops', ''],
                ['Rust', '1', 'fast'],
                ['Go', '2|x', 'ok'],
            ],
            ['left', 'right', null],
        );
        expect(edit.value).toBe(documentWith('| Lang | Ops |  |\n|:-----|----:| --- |\n| Rust  | 1 | fast |\n| Go | 2\\|x | ok |'));
    });

    test('adds a row at the end of a table without a final line break', () => {
        const source = '| a | b |\n|---|---|\n| 1 | 2 |';
        const edit = addTableRow(source, onlyTable(source), 2);

        expect(edit).toEqual({status: 'ok', value: '| a | b |\n|---|---|\n| 1 | 2 |\n|  |  |'});
        expect(removeTableRow(edit.value, onlyTable(edit.value), 2).value).toBe(source);
    });

    test('rejects rows and columns outside the table', () => {
        const source = documentWith(TABLES.headerOnly!);
        const table = onlyTable(source);

        expect(() => removeTableRow(source, table, 0)).toThrow(RangeError);
        expect(() => setTableCell(source, table, 1, 0, 'x')).toThrow(RangeError);
        expect(() => setTableCell(source, table, 0, 2, 'x')).toThrow(RangeError);
        expect(() => removeTableColumn(documentWith(TABLES.singleColumn!), onlyTable(documentWith(TABLES.singleColumn!)), 0)).toThrow(RangeError);
        expect(() => setTableCell('changed', table, 0, 0, 'x')).toThrow('The table is not part of the source');
    });
});

describe('table model fuzz against markdown-it', () => {
    /** Deterministic pseudo random numbers so failures reproduce. */
    let seed = 4242;
    const random = (count: number): number => {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        return seed % count;
    };
    const pick = <T>(items: readonly T[]): T => items[random(items.length)]!;
    const ATOMS = ['a', 'b', ' ', ' ', '|', '\\', '`', '*', '_', '#', '-', ':', '😀', '\t', 'é', '\\|', '`x|y`', '`x\\|y`', '[l](u)', '<b>', '&amp;', '**', '> ', '1. '];
    const cellText = (): string => Array.from({length: random(5)}, () => pick(ATOMS)).join('');
    const rowText = (cells: number, lead: boolean, trail: boolean): string => (lead ? '|' : '') + Array.from({length: cells}, cellText).join('|') + (trail ? '|' : '');

    test('grids, cell edits and structural edits of random tables', () => {
        const counts = {edits: 0, mismatches: 0, structural: 0, tables: 0};

        for (let iteration = 0; iteration < 6000; iteration += 1) {
            const columns = 1 + random(4);
            const eol = pick(['\n', '\r\n']);
            const lead = random(2) === 0;
            const trail = random(2) === 0;
            const header = rowText(columns, lead || columns === 1, trail);
            const delimiter = (lead ? '|' : '') + Array.from({length: columns}, () => pick(['---', ':--', '--:', ':-:', ' --- '])).join('|') + (trail ? '|' : '');
            const body = Array.from({length: random(4)}, () => rowText(Math.max(1, columns + random(3) - 1), random(2) === 0, random(2) === 0));
            const rows = [header, delimiter, ...body].map(line => (random(6) === 0 ? ' ' : '') + line);
            const before = `Intro ${cellText()}${eol}${eol}`;
            const after = random(3) === 0 ? '' : `${eol}${eol}Outro *${cellText()}*${eol}`;
            const source = before + rows.join(eol) + after;
            const parsed = parseTables(source);

            // Keep only sources where markdown-it sees exactly this table.
            if (parsed.length !== 1 || parsed[0]!.lines[0] !== 2 || parsed[0]!.lines[1] - parsed[0]!.lines[0] !== rows.length) {
                continue;
            }

            counts.tables += 1;

            const tables = findTables(source);
            const table = tables[0]!;

            if (tables.length !== 1 || table.start !== before.length || JSON.stringify(gridOf(table)) !== JSON.stringify(parsed[0]!.grid) || JSON.stringify(table.alignments) !== JSON.stringify(parsed[0]!.aligns)) {
                counts.mismatches += 1;
                continue;
            }

            const grid = parsed[0]!.grid;
            const aligns = parsed[0]!.aligns;
            const row = random(grid.length);
            const column = random(columns);
            const value = cellText();
            const edit = setTableCell(source, table, row, column, value);

            counts.edits += 1;
            expectEdit(
                source,
                table,
                edit,
                grid.map((cells, r) => cells.map((cell, c) => (r === row && c === column ? contentOf(value) : cell))),
                aligns,
            );
            // The edited row is the only line of the table that changes.
            expect(tableLines(edit.value, {end: table.end + edit.value.length - source.length, start: table.start}).filter((line, index) => line !== rows[index]).length).toBeLessThanOrEqual(1);

            const operation = random(6);
            const emptyRow = new Array<string>(columns).fill('');

            counts.structural += 1;

            if (operation === 0) {
                const at = 1 + random(grid.length);

                expectEdit(source, table, addTableRow(source, table, at), [...grid.slice(0, at), emptyRow, ...grid.slice(at)], aligns);
            } else if (operation === 1 && grid.length > 1) {
                const at = 1 + random(grid.length - 1);

                expectEdit(source, table, removeTableRow(source, table, at), [...grid.slice(0, at), ...grid.slice(at + 1)], aligns);
            } else if (operation === 2) {
                const at = random(columns + 1);

                expectEdit(source, table, addTableColumn(source, table, at), grid.map(cells => [...cells.slice(0, at), '', ...cells.slice(at)]), [...aligns.slice(0, at), null, ...aligns.slice(at)]);
            } else if (operation === 3 && columns > 1) {
                const at = random(columns);

                expectEdit(source, table, removeTableColumn(source, table, at), grid.map(cells => [...cells.slice(0, at), ...cells.slice(at + 1)]), [...aligns.slice(0, at), ...aligns.slice(at + 1)]);
            } else if (operation === 4) {
                const alignment = pick(['left', 'center', 'right', null] as const);

                expectEdit(source, table, setTableAlignment(source, table, column, alignment), grid, aligns.map((align, index) => (index === column ? alignment : align)));
            } else {
                const values = [
                    [cellText(), cellText()],
                    [cellText(), cellText()],
                ];
                const width = Math.max(columns, column + 2);
                const expected = [...grid.map(cells => [...cells]), ...Array.from({length: Math.max(0, row + 2 - grid.length)}, () => [])].map(cells => [...cells, ...new Array<string>(width - cells.length).fill('')]);

                values.forEach((cells, r) => cells.forEach((text, c) => (expected[row + r]![column + c] = contentOf(text))));
                expectEdit(source, table, pasteTableCells(source, table, row, column, values.map(cells => cells.join('\t')).join(eol)), expected, [...aligns, ...new Array<MarkdownTableAlignment>(width - columns).fill(null)]);
            }
        }

        // Recorded in the test output for the report.
        process.stdout.write(`table fuzz: ${JSON.stringify(counts)}\n`);
        expect(counts.mismatches).toBe(0);
        expect(counts.tables).toBeGreaterThan(2500);
        expect(counts.edits).toBe(counts.tables);
    });
});
