import {applyMarkdownShortcut} from '../src';

describe('editor shortcut utilities', () => {
    test('continues - bullet lists on newline', () => {
        expect(
            applyMarkdownShortcut({
                nextValue: '- item\n',
                previousSelection: {start: 6, end: 6},
                previousValue: '- item',
            }),
        ).toEqual({
            value: '- item\n- ',
            selection: {start: 9, end: 9},
        });
    });

    test('continues + bullet lists on newline', () => {
        expect(
            applyMarkdownShortcut({
                nextValue: '+ item\n',
                previousSelection: {start: 6, end: 6},
                previousValue: '+ item',
            }),
        ).toEqual({
            value: '+ item\n+ ',
            selection: {start: 9, end: 9},
        });
    });

    test('continues * bullet lists on newline', () => {
        expect(
            applyMarkdownShortcut({
                nextValue: '* item\n',
                previousSelection: {start: 6, end: 6},
                previousValue: '* item',
            }),
        ).toEqual({
            value: '* item\n* ',
            selection: {start: 9, end: 9},
        });
    });

    test('increments ordered lists on newline', () => {
        expect(
            applyMarkdownShortcut({
                nextValue: '2. item\n',
                previousSelection: {start: 7, end: 7},
                previousValue: '2. item',
            }),
        ).toEqual({
            value: '2. item\n3. ',
            selection: {start: 11, end: 11},
        });
    });

    test('continues blockquote lines on newline', () => {
        expect(
            applyMarkdownShortcut({
                nextValue: '> quote\n',
                previousSelection: {start: 7, end: 7},
                previousValue: '> quote',
            }),
        ).toEqual({
            value: '> quote\n> ',
            selection: {start: 10, end: 10},
        });
    });

    test('exits empty bullet list markers on newline', () => {
        expect(
            applyMarkdownShortcut({
                nextValue: '- \n',
                previousSelection: {start: 2, end: 2},
                previousValue: '- ',
            }),
        ).toEqual({
            value: '\n',
            selection: {start: 1, end: 1},
        });
    });

    test('exits empty ordered list markers on newline', () => {
        expect(
            applyMarkdownShortcut({
                nextValue: '1. \n',
                previousSelection: {start: 3, end: 3},
                previousValue: '1. ',
            }),
        ).toEqual({
            value: '\n',
            selection: {start: 1, end: 1},
        });
    });

    test('exits empty blockquote markers on newline', () => {
        expect(
            applyMarkdownShortcut({
                nextValue: '> \n',
                previousSelection: {start: 2, end: 2},
                previousValue: '> ',
            }),
        ).toEqual({
            value: '\n',
            selection: {start: 1, end: 1},
        });
    });

    test('returns null when the change is not a newline insertion shortcut', () => {
        expect(
            applyMarkdownShortcut({
                nextValue: 'plain text',
                previousSelection: {start: 5, end: 5},
                previousValue: 'plain',
            }),
        ).toBeNull();
    });

    test('returns null when the previous selection is a range, not a collapsed cursor', () => {
        expect(
            applyMarkdownShortcut({
                nextValue: '- item\n',
                previousSelection: {start: 2, end: 6},
                previousValue: '- item',
            }),
        ).toBeNull();
    });

    test('returns null for a plain line with no list or quote prefix', () => {
        expect(
            applyMarkdownShortcut({
                nextValue: 'just text\n',
                previousSelection: {start: 9, end: 9},
                previousValue: 'just text',
            }),
        ).toBeNull();
    });
});

/** Presses Enter at the | in a text; returns the text the editor should show, or 'newline' when Enter is left alone. */
const enter = (marked: string): string => {
    const cursor = marked.indexOf('|');
    const previousValue = marked.replace('|', '');
    const result = applyMarkdownShortcut({nextValue: `${previousValue.slice(0, cursor)}\n${previousValue.slice(cursor)}`, previousSelection: {start: cursor, end: cursor}, previousValue});

    return result ? `${result.value.slice(0, result.selection.start)}|${result.value.slice(result.selection.start)}` : 'newline';
};

describe('Enter in lists and quotes', () => {
    test.each([
        ['continues a nested item', '- a\n  - nested|', '- a\n  - nested\n  - |'],
        ['continues a list numbered with a parenthesis', '1) a|', '1) a\n2) |'],
        ['continues a list inside a quote', '> - a|', '> - a\n> - |'],
        ['continues a nested quote', '> > a|', '> > a\n> > |'],
        ['continues a quote without a space', '>a|', '>a\n> |'],
        ['continues a quote in an item', '1. a\n    > b|', '1. a\n    > b\n    > |'],
        ['continues a quote inside its code block', '> ```\n> a|\n> ```', '> ```\n> a\n> |\n> ```'],
        ['continues a quote in an item inside its code block', '1. a\n    > ```\n    > b|', '1. a\n    > ```\n    > b\n    > |'],
        ['continues only the quote inside its code block', '> ```\n> - a|\n> ```', '> ```\n> - a\n> |\n> ```'],
        ['continues a quote behind an opening fence', '> ```|', '> ```\n> |'],
        ['continues a list below a quote with an open fence', '> ```\n> a\n\n- b|', '> ```\n> a\n\n- b\n- |'],
        ['continues a list below an item with an open fence', '- ```\n  a\n\ntext\n\n- b|', '- ```\n  a\n\ntext\n\n- b\n- |'],
        ['continues a list below code that is only indented', '    ```\n    a\n\n- b|', '    ```\n    a\n\n- b\n- |'],
        ['continues a task with an open box', '- [x] done|', '- [x] done\n- [ ] |'],
        ['splits an item at the caret', '- ab|cd', '- ab\n- |cd'],
        ['adds an item above when the caret is before the text', '- |a', '- \n- |a'],
        ['works with Windows line endings', '- a|\r\n- b', '- a\n- |\r\n- b'],
        ['leaves an empty nested item', '- a\n  - |', '- a\n\n|'],
        ['leaves an empty item in a quote, then the quote', '> - |', '> |'],
        ['leaves an empty task', '- [ ] |', '\n|'],
    ])('%s', (_name, marked, expected) => {
        expect(enter(marked)).toBe(expected);
    });

    test.each([
        ['inside a code block', '```\n- a|\n```'],
        ['inside an unclosed code block', '```\n- a|'],
        ['inside a code block that holds a quoted fence', '```\n> ```\n- a|\n```'],
        ['on a quote inside a code block', '```\n> a|\n```'],
        ['inside a tilde code block', '~~~\n> a|\n~~~'],
        ['after a rule', '* * *|'],
        ['after a rule of dashes', '- - -|'],
        ['with the caret in the marker', '-| a'],
        ['after plain text', 'a - b|'],
    ])('leaves Enter alone %s', (_name, marked) => {
        expect(enter(marked)).toBe('newline');
    });

    test('continues a list after a closed code block', () => {
        expect(enter('```\ncode\n```\n- a|')).toBe('```\ncode\n```\n- a\n- |');
    });
});
