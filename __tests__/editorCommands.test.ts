import {
    applyBlockFormat,
    applyInlineFormat,
    applyLinkFormat,
    applyTableFormat,
    applyToolbarAction,
    applyToolbarInsertAction,
    applyToolbarWrapAction,
    createMarkdownTable,
    getSelectedText,
    normalizeSelection,
} from '../src';

describe('normalizeSelection', () => {
    test('normalizes inverted selection bounds', () => {
        expect(normalizeSelection('hello', {start: 4, end: 1})).toEqual({
            start: 1,
            end: 4,
        });
    });

    test('returns end-of-string cursor when selection is undefined', () => {
        expect(normalizeSelection('hello', undefined)).toEqual({start: 5, end: 5});
    });

    test('clamps start and end to the valid range', () => {
        expect(normalizeSelection('hi', {start: -1, end: 10})).toEqual({
            start: 0,
            end: 2,
        });
    });

    test('returns zero-length cursor at start for empty value with no selection', () => {
        expect(normalizeSelection('', undefined)).toEqual({start: 0, end: 0});
    });
});

describe('getSelectedText', () => {
    test('returns the selected slice of the value', () => {
        expect(getSelectedText('hello world', {start: 6, end: 11})).toBe('world');
    });

    test('returns an empty string when selection is collapsed', () => {
        expect(getSelectedText('hello', {start: 2, end: 2})).toBe('');
    });

    test('returns an empty string when selection is undefined', () => {
        expect(getSelectedText('hello', undefined)).toBe('');
    });
});

describe('applyInlineFormat', () => {
    test('wraps selected text with bold markers', () => {
        expect(applyInlineFormat('hello world', {start: 6, end: 11}, 'bold')).toEqual({
            value: 'hello **world**',
            selection: {start: 8, end: 13},
        });
    });

    test('wraps selected text with italic markers', () => {
        expect(applyInlineFormat('hello world', {start: 6, end: 11}, 'italic')).toEqual({
            value: 'hello _world_',
            selection: {start: 7, end: 12},
        });
    });

    test('wraps selected text with strikethrough markers', () => {
        expect(applyInlineFormat('hello world', {start: 6, end: 11}, 'strikethrough')).toEqual({
            value: 'hello ~~world~~',
            selection: {start: 8, end: 13},
        });
    });

    test('wraps selected text with inline-code markers', () => {
        expect(applyInlineFormat('hello world', {start: 6, end: 11}, 'inline-code')).toEqual({
            value: 'hello `world`',
            selection: {start: 7, end: 12},
        });
    });

    test('wraps selected text with underline markers', () => {
        expect(applyInlineFormat('hello world', {start: 6, end: 11}, 'underline')).toEqual({
            value: 'hello ++world++',
            selection: {start: 8, end: 13},
        });
    });

    test('inserts placeholder and selects it when no text is selected', () => {
        expect(applyInlineFormat('hello ', {start: 6, end: 6}, 'bold')).toEqual({
            value: 'hello **text**',
            selection: {start: 8, end: 12},
        });
    });

    test('unwraps bold when selection is already inside bold markers', () => {
        expect(applyInlineFormat('hello **world**', {start: 8, end: 13}, 'bold')).toEqual({
            value: 'hello world',
            selection: {start: 6, end: 11},
        });
    });

    test('unwraps italic when selection is already inside italic markers', () => {
        expect(applyInlineFormat('hello _world_', {start: 7, end: 12}, 'italic')).toEqual({
            value: 'hello world',
            selection: {start: 6, end: 11},
        });
    });

    test('unwraps strikethrough when selection is already inside strikethrough markers', () => {
        expect(applyInlineFormat('hello ~~world~~', {start: 8, end: 13}, 'strikethrough')).toEqual({
            value: 'hello world',
            selection: {start: 6, end: 11},
        });
    });

    test('unwraps inline-code when selection is already inside inline-code markers', () => {
        expect(applyInlineFormat('hello `world`', {start: 7, end: 12}, 'inline-code')).toEqual({
            value: 'hello world',
            selection: {start: 6, end: 11},
        });
    });

    test('unwraps underline when selection is already inside underline markers', () => {
        expect(applyInlineFormat('hello ++world++', {start: 8, end: 13}, 'underline')).toEqual({
            value: 'hello world',
            selection: {start: 6, end: 11},
        });
    });
});

describe('applyBlockFormat', () => {
    test('adds heading-one prefix to a line', () => {
        expect(applyBlockFormat('Title', {start: 0, end: 5}, 'heading-one')).toEqual({
            value: '# Title',
            selection: {start: 2, end: 7},
        });
    });

    test('adds heading-three prefix to a line', () => {
        expect(applyBlockFormat('Title', {start: 0, end: 5}, 'heading-three')).toEqual({
            value: '### Title',
            selection: {start: 4, end: 9},
        });
    });

    test('applies heading-two prefix across selected lines', () => {
        expect(
            applyBlockFormat('first line\nsecond line', {start: 0, end: 21}, 'heading-two'),
        ).toEqual({
            value: '## first line\n## second line',
            selection: {start: 3, end: 27},
        });
    });

    test('removes heading prefix when it already exists', () => {
        expect(applyBlockFormat('## Title', {start: 3, end: 8}, 'heading-two')).toEqual({
            value: 'Title',
            selection: {start: 0, end: 5},
        });
    });

    test('adds bullet-list prefix to a line', () => {
        expect(applyBlockFormat('item', {start: 0, end: 4}, 'bullet-list')).toEqual({
            value: '- item',
            selection: {start: 2, end: 6},
        });
    });

    test('removes bullet-list prefix when it already exists', () => {
        expect(applyBlockFormat('- item', {start: 2, end: 6}, 'bullet-list')).toEqual({
            value: 'item',
            selection: {start: 0, end: 4},
        });
    });

    test('adds blockquote prefix to a line', () => {
        expect(applyBlockFormat('text', {start: 0, end: 4}, 'blockquote')).toEqual({
            value: '> text',
            selection: {start: 2, end: 6},
        });
    });

    test('removes blockquote prefix when it already exists', () => {
        expect(applyBlockFormat('> text', {start: 2, end: 6}, 'blockquote')).toEqual({
            value: 'text',
            selection: {start: 0, end: 4},
        });
    });

    test('toggles ordered list prefixes off when they already exist', () => {
        expect(
            applyBlockFormat('1. first\n2. second', {start: 0, end: 18}, 'ordered-list'),
        ).toEqual({
            value: 'first\nsecond',
            selection: {start: 0, end: 12},
        });
    });

    test('wraps selected text in a code block', () => {
        expect(applyBlockFormat('hello world', {start: 0, end: 11}, 'code-block')).toEqual({
            value: '```\nhello world\n```',
            selection: {start: 4, end: 15},
        });
    });

    test('inserts an empty code block with a newline placeholder when no text is selected', () => {
        expect(applyBlockFormat('', {start: 0, end: 0}, 'code-block')).toEqual({
            value: '```\n\n\n```',
            selection: {start: 4, end: 5},
        });
    });

    test('unwraps a code block when the selection is already inside the fences', () => {
        expect(applyBlockFormat('```\nhello world\n```', {start: 4, end: 15}, 'code-block')).toEqual({
            value: 'hello world',
            selection: {start: 0, end: 11},
        });
    });

    test('unwraps a mid-document code block without disturbing surrounding text', () => {
        expect(
            applyBlockFormat('before\n```\ncode\n```\nafter', {start: 11, end: 15}, 'code-block'),
        ).toEqual({
            value: 'before\ncode\nafter',
            selection: {start: 7, end: 11},
        });
    });
});

describe('applyLinkFormat', () => {
    test('wraps selection in a markdown link and selects the url', () => {
        expect(
            applyLinkFormat('visit docs', {start: 6, end: 10}, {url: 'https://example.com'}),
        ).toEqual({
            value: 'visit [docs](https://example.com)',
            selection: {start: 13, end: 32},
        });
    });

    test('uses "link" as the title when no text is selected', () => {
        expect(
            applyLinkFormat('visit ', {start: 6, end: 6}, {url: 'https://example.com'}),
        ).toEqual({
            value: 'visit [link](https://example.com)',
            selection: {start: 13, end: 32},
        });
    });

    test('defaults to https:// when no url is provided', () => {
        const result = applyLinkFormat('docs', {start: 0, end: 4}, {title: 'Documentation'});
        expect(result.value).toBe('[Documentation](https://)');
    });

    test('defaults both title and url when called with an empty payload', () => {
        const result = applyLinkFormat('', {start: 0, end: 0}, {});
        expect(result.value).toBe('[link](https://)');
    });
});

describe('applyTableFormat', () => {
    test('creates a deterministic markdown table template', () => {
        expect(createMarkdownTable({columns: 2, rows: 2})).toBe(
            '| Column 1 | Column 2 |\n| --- | --- |\n| Value | Value |\n| Value | Value |',
        );
    });

    test('inserts a table above the line the cursor starts', () => {
        expect(applyTableFormat('before\nafter', {start: 7, end: 7}, {columns: 1, rows: 1})).toEqual({
            value: 'before\n\n| Column 1 |\n| --- |\n| Value |\n\nafter',
            selection: {start: 10, end: 18},
        });
    });

    test('defaults to 3 columns and 2 rows when no payload is given', () => {
        const result = applyTableFormat('', undefined);
        expect(result.value).toBe(
            '| Column 1 | Column 2 | Column 3 |\n| --- | --- | --- |\n| Value | Value | Value |\n| Value | Value | Value |',
        );
    });
});

describe('applyToolbarInsertAction', () => {
    test('inserts markdown and places cursor at the end by default', () => {
        expect(
            applyToolbarInsertAction('', {start: 0, end: 0}, {
                type: 'insert',
                markdown: 'hello',
            }),
        ).toEqual({value: 'hello', selection: {start: 5, end: 5}});
    });

    test('positions cursor using explicit selection offsets', () => {
        expect(
            applyToolbarInsertAction('', {start: 0, end: 0}, {
                type: 'insert',
                markdown: '::: warning\ntext\n:::',
                selectionStartOffset: 12,
                selectionEndOffset: 16,
            }),
        ).toEqual({
            value: '::: warning\ntext\n:::',
            selection: {start: 12, end: 16},
        });
    });
});

describe('applyToolbarWrapAction', () => {
    test('wraps selected text with prefix and suffix', () => {
        expect(
            applyToolbarWrapAction('hello world', {start: 6, end: 11}, {
                type: 'wrap',
                prefix: '**',
                suffix: '**',
            }),
        ).toEqual({value: 'hello **world**', selection: {start: 8, end: 13}});
    });

    test('uses prefix as suffix when suffix is omitted', () => {
        expect(
            applyToolbarWrapAction('text', {start: 0, end: 4}, {
                type: 'wrap',
                prefix: '`',
            }),
        ).toEqual({value: '`text`', selection: {start: 1, end: 5}});
    });

    test('inserts the placeholder text when no text is selected', () => {
        expect(
            applyToolbarWrapAction('', {start: 0, end: 0}, {
                type: 'wrap',
                prefix: '::: warning\n',
                suffix: '\n:::',
                placeholder: 'Warning text',
            }),
        ).toEqual({
            value: '::: warning\nWarning text\n:::',
            selection: {start: 12, end: 24},
        });
    });
});

describe('applyToolbarAction', () => {
    test('dispatches insert actions', () => {
        const result = applyToolbarAction('', {start: 0, end: 0}, {
            type: 'insert',
            markdown: 'foo',
        });
        expect(result.value).toBe('foo');
    });

    test('dispatches wrap actions', () => {
        const result = applyToolbarAction('bar', {start: 0, end: 3}, {
            type: 'wrap',
            prefix: '__',
        });
        expect(result.value).toBe('__bar__');
    });
});

/** Runs a command on a text with the selection marked by [ ] (or | for a caret, ¦ when the text holds pipes) and marks the result the same way. */
const run = (marked: string, command: (value: string, selection: {end: number; start: number}) => {selection: {end: number; start: number}; value: string}): string => {
    const mark = marked.includes('¦') ? '¦' : '|';
    const caret = marked.includes('[') ? -1 : marked.indexOf(mark);
    const start = caret === -1 ? marked.indexOf('[') : caret;
    const end = caret === -1 ? marked.indexOf(']') - 1 : caret;
    const value = caret === -1 ? marked.replace('[', '').replace(']', '') : marked.replace(mark, '');
    const result = command(value, {start, end});
    const {selection} = result;

    return selection.start === selection.end ? `${result.value.slice(0, selection.start)}${mark}${result.value.slice(selection.start)}` : `${result.value.slice(0, selection.start)}[${result.value.slice(selection.start, selection.end)}]${result.value.slice(selection.end)}`;
};
const block = (marked: string, format: Parameters<typeof applyBlockFormat>[2]): string => run(marked, (value, selection) => applyBlockFormat(value, selection, format));
const inline = (marked: string, format: Parameters<typeof applyInlineFormat>[2]): string => run(marked, (value, selection) => applyInlineFormat(value, selection, format));

describe('block commands keep the caret in the text', () => {
    test.each([
        ['an empty line', '|', 'bullet-list', '- |'],
        ['the end of a line', 'My title|', 'heading-one', '# My title|'],
        ['the middle of a word', 'one\ntw|o\nthree', 'blockquote', 'one\n> tw|o\nthree'],
        ['the start of a line', '|item', 'ordered-list', '1. |item'],
        ['a caret inside a removed marker', '#|# Title', 'heading-two', '|Title'],
        ['a caret behind a removed marker', '- a|b', 'bullet-list', 'a|b'],
        ['an empty line before other text', '|\nfoo', 'bullet-list', '- |\nfoo'],
        ['a selection over two lines', 'o[ne\ntw]o', 'bullet-list', '- o[ne\n- tw]o'],
    ] as const)('%s', (_name, marked, format, expected) => {
        expect(block(marked, format)).toBe(expected);
    });
});

describe('block commands replace a marker instead of stacking another', () => {
    test.each([
        ['# Title|', 'heading-two', '## Title|'],
        ['1. a|', 'bullet-list', '- a|'],
        ['* a|', 'ordered-list', '1. a|'],
        ['# Title|', 'bullet-list', '- Title|'],
        ['* a|', 'bullet-list', 'a|'],
        ['2) a|', 'ordered-list', 'a|'],
        ['  - nested|', 'ordered-list', '  1. nested|'],
        ['  - nested|', 'bullet-list', '  nested|'],
        ['> quoted|', 'bullet-list', '> - quoted|'],
        ['- a|', 'blockquote', '> - a|'],
    ] as const)('%s with %s', (marked, format, expected) => {
        expect(block(marked, format)).toBe(expected);
    });

    test.each([
        ['a heading in a list item', '- # Title|', 'heading-two', '## Title|'],
        ['a tab before a title', 'text\n\tTitle|', 'heading-one', 'text\n# Title|'],
        ['four spaces that would make it code', 'text\n\n    item|', 'bullet-list', 'text\n\n- item|'],
        ['four spaces inside a list item', '- a\n\n    text|', 'bullet-list', '- a\n\n    - text|'],
        ['nested items', '[- a\n  - b\n    - c\n- d]', 'ordered-list', '1. [a\n   1. b\n      1. c\n2. d]'],
        ['the lines inside an item', '- a|\n  - b\n\n  text\n- c', 'ordered-list', '1. a|\n   - b\n\n   text\n- c'],
        ['code inside an item', '- a|\n  ```\n    x\n  ```\nend', 'ordered-list', '1. a|\n   ```\n     x\n   ```\nend'],
        ['an item whose lines are indented far enough', '- a|\n    - b', 'ordered-list', '1. a|\n    - b'],
        ['a rule', '---|', 'bullet-list', '---|'],
        ['a rule between lines', '[a\n\n---\n\nb]', 'bullet-list', '- [a\n\n---\n\n- b]'],
        ['a list around a rule', '[- a\n\n---\n\n- b]', 'bullet-list', '[a\n\n---\n\nb]'],
        ['a table row', '| a¦ |\n|---|\n| b |', 'bullet-list', '| a¦ |\n|---|\n| b |'],
    ] as const)('handles %s', (_name, marked, format, expected) => {
        expect(block(marked, format)).toBe(expected);
    });

    test('a mixed selection gets the format on every line instead of toggling each', () => {
        expect(block('[- a\nb]', 'bullet-list')).toBe('- [a\n- b]');
    });

    test('blank lines between list items stay blank, and numbering skips them', () => {
        expect(block('[a\n\nb]', 'ordered-list')).toBe('1. [a\n\n2. b]');
        expect(block('[a\n\nb]', 'blockquote')).toBe('> [a\n> \n> b]');
    });
});

describe('code blocks and tables stand on their own lines', () => {
    test.each([
        ['at the end of a line', 'Hello|\n\nMore\n\n- list', 'Hello\n```\n[\n]\n```\n\nMore\n\n- list'],
        ['inside a word', 'Hel|lo\nnext', 'Hello\n```\n[\n]\n```\nnext'],
        ['at the start of a line', 'one\n|two', 'one\n```\n[\n]\n```\ntwo'],
        ['on an empty line', 'one\n|\ntwo', 'one\n```\n[\n]\n```\ntwo'],
        ['around a part of a line', 'keep [this] text', 'keep \n```\n[this]\n```\n text'],
        ['around whole lines', 'a\n[b\n]c', 'a\n```\n[b\n]```\nc'],
        ['below code that is only indented', '    ```js\n    x\n\ntext|\n\nmore', '    ```js\n    x\n\ntext\n```\n[\n]\n```\n\nmore'],
        ['below a quote with an open fence', '> ```\n> x\n\ntext|', '> ```\n> x\n\ntext\n```\n[\n]\n```'],
        ['below an underlined heading', 'Title|\n---\ntext', 'Title\n---\n```\n[\n]\n```\ntext'],
        ['around text that holds a fence', '[x\n```\na\n```]', '````\n[x\n```\na\n```]\n````'],
    ])('code block %s', (_name, marked, expected) => {
        expect(block(marked, 'code-block')).toBe(expected);
    });

    test.each([
        ['with the caret in the code', '```js\nconst a|;\n```\nafter', 'const a|;\nafter'],
        ['with the caret on the opening line', 'x\n```|\na\n```', 'x\n|a'],
        ['without a closing fence', '```\na|', 'a|'],
        ['with tildes', '~~~\na|\n~~~', 'a|'],
        ['and keeps the list item it stands in', '1. a\n2. ```sh\n   npm| i\n   ```\n3. b', '1. a\n2. npm| i\n3. b'],
        ['and keeps the lines of the item', '- ```\n  a\n    b|\n  ```', '- a\n    b|'],
        ['in a quote', '> ```\n> a|\n> ```\n> b', '> a|\n> b'],
        ['with the whole block selected', 'x\n[```\na\n```]', 'x\n[a]'],
    ])('code block toggles off %s', (_name, marked, expected) => {
        expect(block(marked, 'code-block')).toBe(expected);
    });

    const table = '| [Column 1] |\n| --- |\n| Value |';

    test.each([
        ['at the end of a line', 'Hello|', `Hello\n\n${table}`],
        ['keeping the selected text', 'keep [this] text', `keep this text\n\n${table}`],
        ['between paragraphs', 'a|\n\nb', `a\n\n${table}\n\nb`],
        ['directly above text', 'a\n|\nb', `a\n\n${table}\n\nb`],
        ['into an empty text', '|', table],
    ])('table %s', (_name, marked, expected) => {
        expect(run(marked, (value, selection) => applyTableFormat(value, selection, {columns: 1, rows: 1}))).toBe(expected);
    });
});

describe('commands next to a table', () => {
    const table = '| Column 1 |\n| --- |\n| Value |';
    const insertTable = (value: string, selection: {end: number; start: number}): ReturnType<typeof applyTableFormat> => applyTableFormat(value, selection, {columns: 1, rows: 1});
    const first = insertTable('', {start: 0, end: 0});

    test('a second table goes below the first', () => {
        expect(insertTable(first.value, first.selection).value).toBe(`${table}\n\n${table}`);
    });

    test('a table goes below the row with the caret', () => {
        expect(run('| a |\n|---|\n| b¦ |\n| c |\n\nend', insertTable).replace(/[[\]]/g, '')).toBe(`| a |\n|---|\n| b |\n| c |\n\n${table}\n\nend`);
    });

    test.each([
        ['in front of the first pipe', `¦${table}`, `**[text]**\n\n${table}`],
        ['behind the last pipe', `${table}¦`, `${table}\n\n**[text]**`],
        ['directly below the table', `${table}\n¦`, `${table}\n\n**[text]**`],
        ['between two tables', `${table}\n¦\n${table}`, `${table}\n\n**[text]**\n\n${table}`],
        ['on a line of its own', `${table}\n\n¦`, `${table}\n\n**[text]**`],
        ['in a cell', '| a¦ |\n|---|', '| a**[text]** |\n|---|'],
        ['behind a table without an outer pipe', 'a | b\n--|--\nc | d¦', 'a | b\n--|--\nc | d**[text]**'],
        ['behind an escaped pipe', 'a | b\n--|--\nc | d\\|¦', 'a | b\n--|--\nc | d\\|**[text]**'],
        ['in the next cell of a row typed by hand', '| A | B |\n|---|---|\n| C | ¦', '| A | B |\n|---|---|\n| C | **[text]**'],
        ['in the first cell of a row typed by hand', '| A | B |\n|---|---|\n| ¦\n\nend', '| A | B |\n|---|---|\n| **[text]**\n\nend'],
        ['in the next cell without outer pipes', 'A | B\n---|---\nC | ¦', 'A | B\n---|---\nC | **[text]**'],
        ['in the next cell of a table in a quote', '> | A | B |\n> |---|---|\n> | C | ¦', '> | A | B |\n> |---|---|\n> | C | **[text]**'],
        ['behind a header without rows', '| A | B |\n|---|---|¦', '| A | B |\n|---|---|\n\n**[text]**'],
        ['in front of spaces behind the last pipe', `${table}¦ `, `${table} \n\n**[text]**`],
        ['in front of a table in a list item', '- Fruit\n\n  ¦| a |\n  |---|\n\n  End\n- Bread', '- Fruit\n\n  **[text]**\n\n  | a |\n  |---|\n\n  End\n- Bread'],
        ['behind a table in a list item', '1. Prices:\n\n   | a |\n   |---|\n   | 1 |¦\n\n   End\n2. Pay', '1. Prices:\n\n   | a |\n   |---|\n   | 1 |\n\n   **[text]**\n\n   End\n2. Pay'],
        ['below a table in a list item', '1. Prices:\n\n   | a |\n   |---|\n   | 1 |\n¦\n   End\n   - mail\n2. Pay', '1. Prices:\n\n   | a |\n   |---|\n   | 1 |\n\n   **[text]**\n\n   End\n   - mail\n2. Pay'],
        ['behind a table in a nested item', '- Fruit\n  - | a |\n    |---|¦\n  - Pears\n- Bread', '- Fruit\n  - | a |\n    |---|\n\n    **[text]**\n\n  - Pears\n- Bread'],
        ['behind a row that starts with an escaped pipe', 'a | b\n--|--\n\\|| c |¦', 'a | b\n--|--\n\\|| c |\n\n**[text]**'],
        ['in front of an indented table', '  ¦| a |\n  |---|', '**[text]**\n\n  | a |\n  |---|'],
    ])('a format without a selection keeps the table: %s', (_name, marked, expected) => {
        expect(run(marked, (value, selection) => applyInlineFormat(value, selection, 'bold'))).toBe(expected);
    });

    test('a link and a wrap action do not become a part of the table either', () => {
        expect(run(`${table}¦`, applyLinkFormat)).toMatch(/\| Value \|\n\n\[link\]\(\[https:\/\/.*\]\)$/);
        expect(run(`¦${table}`, (value, selection) => applyToolbarWrapAction(value, selection, {placeholder: 'x', prefix: '<', suffix: '>', type: 'wrap'}))).toBe(`<[x]>\n\n${table}`);
    });

    test.each([
        ['behind the table', '- Prices\n\n  | a |\n  |---|\n¦\nThe end', '- Prices\n\n  | a |\n  |---|\n\n  ```\n  [code]\n\n  more\n  ```\n\nThe end'],
        ['in front of the table', '- Prices\n\n  ¦| a |\n  |---|', '- Prices\n\n  ```\n  [code]\n\n  more\n  ```\n\n  | a |\n  |---|'],
    ])('a wrap action of several lines stays in the list item with all of them: %s', (_name, marked, expected) => {
        expect(run(marked, (value, selection) => applyToolbarWrapAction(value, selection, {placeholder: 'code', prefix: '```\n', suffix: '\n\nmore\n```', type: 'wrap'}))).toBe(expected);
    });

    test('a code block goes below the row with the caret', () => {
        expect(block('| a¦ |\n|---|\n| b |', 'code-block')).toBe('| a |\n|---|\n| b |\n```\n[\n]\n```');
    });

    test.each([
        ['blockquote', '> | Column 1 |\n> | --- |\n> | Value |'],
        ['code-block', `\`\`\`\n${table}\n\`\`\``],
        ['bullet-list', table],
        ['heading-one', table],
    ] as const)('%s takes the whole table and gives it back', (format, expected) => {
        const once = applyBlockFormat(first.value, first.selection, format);

        expect(once.value).toBe(expected);
        expect(applyBlockFormat(once.value, once.selection, format).value).toBe(table);
    });
});

describe('block commands keep lists, quotes, code blocks and tables intact', () => {
    const code = (indentation: string, caret = ''): string => ['```sh', `npm i${caret}`, '```'].map(line => indentation + line).join('\n');
    const table = (indentation: string, caret = ''): string => ['| A | B |', '|---|---|', `| 1 | 2${caret} |`].map(line => indentation + line).join('\n');
    const unmark = (marked: string): string => marked.replace(marked.includes('¦') ? '¦' : /[[\]]/g, '');

    test.each([
        ['words in a list item', 'code-block', '1. Install:\n   [npm i]\n2. Run it', '1. Install:\n   ```\n   [npm i]\n   ```\n2. Run it'],
        ['words in the last line of an item', 'code-block', '- a\n  [npm i]', '- a\n  ```\n  [npm i]\n  ```'],
        ['a whole line of a list item', 'code-block', '1. Install:\n[   npm i]\n2. Run it', '1. Install:\n   ```\n   [npm i]\n   ```\n2. Run it'],
        ['words behind four spaces', 'code-block', '    [npm i]\nnext', '```\n[    npm i]\n```\nnext'],
        ['the text of a list item', 'code-block', '- [npm i]\n- b', '- ```\n  [npm i]\n  ```\n- b'],
        ['words in a quote', 'code-block', '> [npm i]\n> b', '> ```\n> [npm i]\n> ```\n> b'],
        ['the text of a heading', 'code-block', '# [Title]\ntext', '```\n[# Title]\n```\ntext'],
        ['two items from the text of the first', 'code-block', '- [a\n- b]\ntext', '```\n[- a\n- b]\n```\ntext'],
        ['code in a nested item', 'blockquote', `- Setup\n  - Install:\n${code('    ', '¦')}\n  - Run`, `- Setup\n  - Install:\n${code('    > ', '¦')}\n  - Run`],
        ['code indented by four spaces', 'blockquote', `1. Install\n\n${code('    ', '¦')}\n\n2. Run`, `1. Install\n\n${code('    > ', '¦')}\n\n2. Run`],
        ['a text directly above a table', 'blockquote', `Intro:¦\n${table('')}\n\nend`, `> Intro:¦\n${table('> ')}\n\nend`],
        ['a text and the table below it', 'bullet-list', `[Intro:\n${table('')}]\n\nend`, `- [Intro:\n${table('  ')}]\n\nend`],
        ['a text directly above a table', 'ordered-list', `Intro:¦\n${table('')}\n\nend`, `1. Intro:¦\n${table('   ')}\n\nend`],
        ['a text above a table in a quote', 'bullet-list', `> Intro:¦\n${table('> ')}`, `> - Intro:¦\n${table('>   ')}`],
        ['a text above indented code', 'bullet-list', 'Install¦\n\n    npm i\n\nend', '- Install¦\n\n      npm i\n\nend'],
        ['a list with code', 'bullet-list', `[- Install:\n${code('  ')}\n- Run]`, `[Install:\n${code('  ')}\nRun]`],
        ['a nested list with code', 'bullet-list', `[- Setup\n  - Install:\n${code('    ')}\n  - Run]`, `[Setup\n  Install:\n${code('   ')}\n  Run]`],
        ['the opening line of a code block', 'bullet-list', '```sh¦\nnpm i\n```\nend', '- ```sh¦\n  npm i\n  ```\nend'],
        ['an item that starts with a table', 'bullet-list', '- | A¦ |\n  |---|\n  | 1 |', '| A¦ |\n  |---|\n  | 1 |'],
        ['an item below which a list goes on', 'bullet-list', '- a\n    - b¦\n        - c', '- a\n    b¦\n     - c', '- a\n    - b\n      - c'],
        ['words in a quote below a number', 'code-block', '1. Ask Tom:\n    > [due when]\n    > or never\n2. Call Ann', '1. Ask Tom:\n    > ```\n    > [due when]\n    > ```\n    > or never\n2. Call Ann'],
        ['a quote in a nested item', 'bullet-list', '- a\n  - b\n    - c\n      > d¦', '- a\n  - b\n    - c\n      > - d¦'],
        ['a line below a list in a quote', 'blockquote', '- a\n  > 1. b\n  > c¦', '- a\n  > 1. b\n  c¦'],
        ['an item above a quote', 'ordered-list', '1. Ask Tom:¦\n    > due when\n2. Call Ann', 'Ask Tom:¦\n   > due when\n2. Call Ann', '1. Ask Tom:\n   > due when\n2. Call Ann'],
        ['a nested item above a quote', 'bullet-list', '- a\n    - b¦\n        > c', '- a\n    b¦\n     > c', '- a\n    - b\n      > c'],
        ['an item directly above a table', 'bullet-list', `- a\n- Intro:¦\n${table('  ')}\n- b`, `- a\nIntro:¦\n${table('  ')}\n- b`],
        ['the first item of a list with code in the next one', 'ordered-list', `1. Clone¦\n2. Install\n\n${code('    ')}\n3. Run`, `Clone¦\n2. Install\n\n${code('    ')}\n3. Run`],
    ] as const)('%s: %s, and back', (_name, format, marked, expected, back: string = unmark(marked)) => {
        const once = block(marked, format);

        expect(once).toBe(expected);
        expect(unmark(block(once, format))).toBe(back);
    });

    test.each([
        ['code moves along when a list becomes numbered', 'ordered-list', `[- Install:\n${code('  ')}\n- Run]`, `1. [Install:\n${code('   ')}\n2. Run]`],
        ['a quote stays in an item that becomes numbered', 'ordered-list', '- Ask Tom:¦\n  > when is it due?\n- Call Ann', '1. Ask Tom:¦\n   > when is it due?\n- Call Ann'],
        ['an item indented by a tab keeps its list', 'ordered-list', '[- a\n\t- b]\n\t  - c', '1. [a\n\t1. b]\n\t   - c'],
        ['a heading above a table becomes an item with the table', 'bullet-list', `## Intro:¦\n${table('')}`, `- Intro:¦\n${table('  ')}`],
        ['the opening line of a code block takes no heading', 'heading-two', 'Try this:\n```sh¦\nnpm i\n```\nThen restart.', 'Try this:\n```sh¦\nnpm i\n```\nThen restart.'],
        ['code stays code without the item around it', 'ordered-list', `1. Install¦\n\n${code('    ')}`, `Install¦\n\n${code('   ')}`],
        ['text stays text without the item around it', 'ordered-list', '1. a¦\n\n    b', 'a¦\n\n   b'],
        ['code stays code below a heading', 'heading-one', `1. Install¦\n\n${code('    ')}`, `# Install¦\n\n${code('   ')}`],
        ['a list stays a list without the item around it', 'ordered-list', '1. a¦\n    - b\n    - c', 'a¦\n   - b\n   - c'],
        ['a quote sign in indented code is no quote', 'code-block', 'a\n\n    > [b]', 'a\n\n```\n[    > b]\n```'],
        ['a table takes the text above it out of a quote', 'blockquote', `> Intro:\n${table('> ', '¦')}`, `Intro:\n${table('', '¦')}`],
    ] as const)('%s', (_name, format, marked, expected) => {
        expect(block(marked, format)).toBe(expected);
    });

    test('a table and an empty code block go behind the items below the caret', () => {
        const list = '1. First\n2. Second¦\n    - detail a\n    - detail b\n3. Third';

        expect(block(list, 'code-block')).toBe('1. First\n2. Second\n    - detail a\n    - detail b\n```\n[\n]\n```\n3. Third');
        expect(run(list, (value, selection) => applyTableFormat(value, selection, {columns: 1, rows: 1}))).toBe('1. First\n2. Second\n    - detail a\n    - detail b\n\n| [Column 1] |\n| --- |\n| Value |\n\n3. Third');
    });
});

describe('link command', () => {
    test('selects the url also when the text contains it', () => {
        const {selection, value} = applyLinkFormat('https://a.b', {start: 0, end: 11});

        expect(value).toBe('[https://a.b](https://)');
        expect(value.slice(selection.start - 1, selection.end)).toBe('(https://');
    });
});

describe('inline commands', () => {
    test.each([
        ['keeps spaces outside the markers', 'a[ word ]b', 'bold', 'a **[word]** b'],
        ['unwraps a selection that includes the markers', 'a [**bold**] b', 'bold', 'a [bold] b'],
        ['unwraps the other bold marker', 'a __[bold]__ b', 'bold', 'a [bold] b'],
        ['unwraps the other italic marker', 'a *[it]* b', 'italic', 'a [it] b'],
        ['does not take bold for italic', 'a **[bold]** b', 'italic', 'a **_[bold]_** b'],
        ['takes italic out of bold italic', 'a ***[both]*** b', 'italic', 'a **[both]** b'],
        ['takes bold out of bold italic', 'a ***[both]*** b', 'bold', 'a *[both]* b'],
        ['does not unwrap across two bold parts', '[**a** b **c**]', 'bold', '**[**a** b **c**]**'],
        ['uses the marker that works inside a word', 'wo[rl]d', 'italic', 'wo*[rl]*d'],
        ['does not take underscores of a name for italic', 'snake_[case]_name', 'italic', 'snake_*[case]*_name'],
        ['wraps a selection of spaces only as it is', 'a[ ]b', 'inline-code', 'a`[ ]`b'],
    ] as const)('%s', (_name, marked, format, expected) => {
        expect(inline(marked, format)).toBe(expected);
    });
});
