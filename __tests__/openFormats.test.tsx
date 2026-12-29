import React, {useState} from 'react';
import {StyleSheet, Text, TextInput} from 'react-native';
import renderer from 'react-test-renderer';

import {applyMarkdownShortcut, buildMarkdownEditorModel, buildMarkdownSpans, EditorToolbar, executeCommand, getActiveCommandsAt, MarkdownEditor, type MarkdownEditorProps, type MarkdownInlineFormat, type MarkdownSpan, type MarkdownSpanOptions} from '../src';
import {closeFormat, findOpenFormat} from '../src/lib/editor/utils/formatEdges';

const FORMATS: ReadonlySet<MarkdownSpan['type']> = new Set(['bold', 'italic', 'strikethrough', 'underline']);

/** Splits a text at the `|` that marks the caret in it. */
const parse = (marked: string): {caret: number; value: string} => ({caret: marked.indexOf('|'), value: marked.replace('|', '')});

const show = ({selection, value}: {selection: {end: number; start: number}; value: string}): string => `${value.slice(0, selection.start)}|${value.slice(selection.start)}`;

/** The text with a change made at the `|` of the text before: `typed` replaces the `[…]` in it, or goes to the `|`. */
const change = (marked: string, typed: string): {next: string; previous: string} => {
    const [, head = '', selected = '', tail = ''] = /^([^|{]*)(?:\||\{([^}]*)\})(.*)$/s.exec(marked)!;

    return {next: head + typed + tail, previous: head + selected + tail};
};

/** The formats a text shows after it was typed, with their content. */
const formatsAfter = (marked: string, typed: string, options: MarkdownSpanOptions = {}): string[] => {
    const {next, previous} = change(marked, typed);

    return buildMarkdownSpans(next, {...options, openFormat: findOpenFormat(previous, next, options)})
        .filter(({type}) => FORMATS.has(type))
        .map(({contentEnd, contentStart, type}) => `${type}:${next.slice(contentStart, contentEnd)}`);
};

describe('findOpenFormat', () => {
    test.each([
        ['typed space', 'Hello **the|**', ' ', ['bold:the ']],
        ['second space', '**the|**', '  ', ['bold:the  ']],
        ['suggested word', '**{hou}**', 'house ', ['bold:house ']],
        ['deleted word', '**one {two}**', '', ['bold:one ']],
        ['space between other words', 'a **b|** c', ' ', ['bold:b ']],
        ['space in front of a letter', '**the|**more', ' ', ['bold:the ']],
        ['space in front of a letter and another format', '**a|**b **c**', ' ', ['bold:a ', 'bold:c']],
        ['space after punctuation', '**Note:|** text', ' ', ['bold:Note: ']],
        ['space in italic text', '_a|_', ' ', ['italic:a ']],
        ['space in struck text', '~~a|~~', ' ', ['strikethrough:a ']],
        ['space in bold and italic text', '***a|***', ' ', ['italic:**a **', 'bold:a ']],
        ['space in italic text in bold text', '**b _it|_ more**', ' ', ['bold:b _it _ more', 'italic:it ']],
        ['space behind italic text in bold text', '**one _two_|**', ' ', ['bold:one _two_ ', 'italic:two']],
        ['space in a list', '- **the|**', ' ', ['bold:the ']],
        ['space in a heading', '# **the|**', ' ', ['bold:the ']],
        ['no-break space', '**the|**', '\u00a0', ['bold:the\u00a0']],
    ])('keeps the format after a %s: %j', (_name, marked, typed, expected) => {
        expect(formatsAfter(marked, typed)).toEqual(expected);
    });

    test('knows the underlined text of the options', () => {
        expect(formatsAfter('++a|++', ' ', {underline: true})).toEqual(['underline:a ']);
        expect(formatsAfter('++a|++', ' ')).toEqual([]);
    });

    test('keeps the format in a table cell', () => {
        expect(findOpenFormat('| **a** | b |\n| - | - |', '| **a ** | b |\n| - | - |')).toBe(6);
    });

    test.each([
        ['a multiplication', '2 *3|* 4', ' '],
        ['stars that read as italic text', '10*20|*30 cm', ' '],
        ['a footnote', '*inkl. MwSt.| *zzgl. Versand', ' '],
        ['gendered words', 'Lehrer*innen und {Kund}*innen', ''],
        ['file patterns', '*.ts| *.tsx', ' '],
        ['a footnote with two stars behind one', '*inkl. MwSt.|** zzgl. Versand', ' '],
        ['a footnote with three stars behind two', '**zzgl. Versand|*** nur Inland', ' '],
        ['the line of a form', 'Name: _Max|____ Ort: ____', ' '],
        ['powers', 'x**2 + y|**2', ' '],
        ['footnotes with two stars', '**Preis| **Menge', 'e'],
        ['text behind the format', '**a**|', ' '],
        ['text in front of the format', '|**a**', ' '],
        ['code', '`**the|**`', ' '],
        ['a code block', '```\n**the|**\n```', ' '],
        ['a format that ends in the next line', '**the|\n**', ' '],
        ['escaped markers', '\\*\\*the|\\*\\*', ' '],
        ['pasted text', '|', '**the ** x'],
    ])('finds none in %s: %j', (_name, marked, typed) => {
        const {next, previous} = change(marked, typed);

        expect(findOpenFormat(previous, next)).toBeUndefined();
    });

    test('carries the format through other changes', () => {
        expect(findOpenFormat('a **b ** c', 'xa **b ** c', {openFormat: 6})).toBe(7);
        expect(findOpenFormat('a **b ** c', 'a **b ** cx', {openFormat: 6})).toBe(6);
        expect(findOpenFormat('a **b ** c', 'a **bb ** c', {openFormat: 6})).toBe(7);
        expect(findOpenFormat('a **b ** c', 'a **b c** c', {openFormat: 6})).toBeUndefined();
        expect(findOpenFormat('a **b ** c', 'a **b * c', {openFormat: 6})).toBeUndefined();
        expect(findOpenFormat('a **b ** c', 'a b ** c', {openFormat: 6})).toBeUndefined();
        expect(findOpenFormat('a **b ** c', 'x', {openFormat: 6})).toBeUndefined();
        expect(findOpenFormat('a ***b *** c', 'a **b ** c', {openFormat: 7})).toBe(6);
        expect(findOpenFormat('a **b ** c', '_a **b ** c_', {openFormat: 6})).toBe(7);
        expect(findOpenFormat('a **b ** c', 'x **y ** z', {openFormat: 6})).toBeUndefined();
    });
});

describe('a text with an open format', () => {
    test.each([-1, 0, 3, 10])('is as without one when the offset is %i, outside of the text', openFormat => {
        expect(buildMarkdownEditorModel('ab', {openFormat})).toBe(buildMarkdownEditorModel('ab'));
        expect(buildMarkdownSpans('ab', {openFormat})).toEqual([]);
    });

    test('names its line by its own text', () => {
        expect(buildMarkdownEditorModel('**bold **', {openFormat: 7}).lines[0]!.key).not.toBe(buildMarkdownEditorModel('**bold x**').lines[0]!.key);
    });

    test('has the same characters and lines', () => {
        const pieces = ['**', '*', '_', '~~', ' ', '  ', 'a', 'b', '\n', '- ', '> ', '# ', '|', '`', '[x](u)', '.', '\\'];
        let seed = 7;
        const next = (limit: number): number => {
            seed = (seed * 48271) % 2147483647;

            return seed % limit;
        };

        for (let run = 0; run < 3000; run += 1) {
            const source = Array.from({length: 2 + next(9)}, () => pieces[next(pieces.length)]!).join('');
            const model = buildMarkdownEditorModel(source, {openFormat: next(source.length + 1)});

            expect(model.source).toBe(source);
            expect(model.lines.map(({terminator, text}) => text + terminator).join('')).toBe(source);

            let start = 0;

            for (const line of model.lines) {
                expect(line.start).toBe(start);
                expect(line.parsed.runs.map(({text}) => text).join('')).toBe(line.text);
                start += line.text.length + line.terminator.length;
            }
        }
    });

    test('highlights the button', () => {
        expect([...getActiveCommandsAt(buildMarkdownEditorModel('Hello **the **', {openFormat: 12}), 12)]).toEqual(['bold']);
    });

    test.each<[string, MarkdownInlineFormat, string]>([
        ['Hello **the |**', 'bold', 'Hello the |'],
        ['_a |_', 'italic', 'a |'],
        ['~~a |~~ b', 'strikethrough', 'a | b'],
        ['**a _b |_**', 'italic', '**a b |**'],
    ])('loses the format by its button: %j, %s', (marked, command, expected) => {
        const {caret, value} = parse(marked);

        expect(show(executeCommand(value, {end: caret, start: caret}, {command}, {openFormat: caret}))).toBe(expected);
    });

    test('takes another format in it', () => {
        expect(executeCommand('**the **', {end: 6, start: 6}, {command: 'italic'}, {openFormat: 6}).value).toBe('**the _text_**');
        expect(executeCommand('**one two **', {end: 9, start: 6}, {command: 'italic'}, {openFormat: 10})).toEqual({selection: {end: 10, start: 7}, value: '**one _two_ **'});
    });
});

describe('Enter at the edge of a format', () => {
    const enter = (marked: string, openFormat?: number, caretOrigin: 'typing' | 'user' = 'user'): string => {
        const {caret, value} = parse(marked);
        const result = applyMarkdownShortcut({caretOrigin, nextValue: `${value.slice(0, caret)}\n${value.slice(caret)}`, previousSelection: {end: caret, start: caret}, previousValue: value}, {openFormat});

        return result ? show(result) : 'newline';
    };

    test.each([
        ['goes behind the markers of an item', '- **one|**', '- **one**\n- |'],
        ['goes behind all markers', '- ***one|***', '- ***one***\n- |'],
        ['goes behind code', '- `one|`', '- `one`\n- |'],
        ['goes behind a link', '- [one|](u)', '- [one](u)\n- |'],
        ['goes behind the markers in a quote', '> **one|**', '> **one**\n> |'],
        ['goes behind the markers of a paragraph', '**one|**', '**one**\n|'],
        ['goes behind the markers of a heading', '# **one|**', '# **one**\n|'],
        ['takes the text behind the format along', '1. a **b|** c', '1. a **b**\n2. | c'],
        ['goes in front of the markers', '- **|one**', '- \n- |**one**'],
    ])('%s: %j', (_name, marked, expected) => {
        expect(enter(marked)).toBe(expected);
    });

    test('is left alone behind markers that were just typed', () => {
        expect(enter('- Netto**|Brutto** gilt', undefined, 'typing')).toBe('- Netto**\n- |Brutto** gilt');
        expect(enter('- **one|**', undefined, 'typing')).toBe('- **one**\n- |');
    });

    test('goes behind the space of an open format, too', () => {
        expect(enter('- **one |**', 8)).toBe('- **one** \n- |');
        expect(enter('- **one| **', 8)).toBe('- **one** \n- |');
        expect(enter('- **o|ne **', 8)).toBe('- **o\n- |ne **');
    });

    test.each(['2 *3 |* 4', '*Milch |*Brot *Käse', '*Milch| *Brot *Käse', 'Hinweise: *inkl. MwSt.| *zzgl. Versand', '*.ts |*.tsx *.js', 'Lehrer*innen und Kund|*innen', '**zzgl. Versand |***nur Inland', '*inkl. MwSt.|** zzgl. Versand', '**zzgl. Versand|*** nur Inland', 'Siehe **|zzgl. Versand* hier', 'x**2 + y|**2', '- **one |**x', '**on|e**', '**one**|', '|**one**', '**|**', '```\n**one|**\n```'])('is left alone in %j', marked => {
        expect(enter(marked)).toBe(marked.startsWith('- ') ? marked.replace('|', '\n- |') : 'newline');
    });
});

describe('a space typed over the placeholder of a format button', () => {
    const typeSpace = (marked: string, caretOrigin?: 'placeholder' | 'typing'): string | undefined => {
        const {next, previous} = change(marked, ' ');
        const start = marked.indexOf('{');
        const result = applyMarkdownShortcut({caretOrigin, nextValue: next, previousSelection: {end: start + 'text'.length, start}, previousValue: previous});

        return result ? `${result.value.slice(0, result.selection.start)}{${result.value.slice(result.selection.start, result.selection.end)}}${result.value.slice(result.selection.end)}` : undefined;
    };

    test.each([
        ['Hello**{text}**', 'Hello **{text}**'],
        ['Hello*{text}*', 'Hello *{text}*'],
        ['a **_{text}_**', 'a  **_{text}_**'],
        ['- a~~{text}~~ b', '- a ~~{text}~~ b'],
    ])('goes in front of the markers: %j', (marked, expected) => {
        expect(typeSpace(marked, 'placeholder')).toBe(expected);
    });

    test.each(['**{text}**', '- **{text}**', '# _{text}_', '`{text}`', '[{text}](u)', 'a ***{text}** b', '| **{text}** | c |\n| - | - |'])('is a space in %j', marked => {
        expect(typeSpace(marked, 'placeholder')).toBeUndefined();
    });

    test('replaces the word "text" that no button inserted', () => {
        expect(typeSpace('Hello**{text}**')).toBeUndefined();
        expect(typeSpace('Hello**{text}**', 'typing')).toBeUndefined();
    });
});

describe('closeFormat', () => {
    test.each([
        ['Hello **the |**', 'Hello **the** |'],
        ['**the  |** end', '**the**  | end'],
        ['***a |***', '***a*** |'],
        ['**b _it |_ more**', '**b _it_ | more**'],
        ['**_a |_**', '**_a_** |'],
        ['**dear, |**world', '**dear,** |world'],
    ])('moves the space out of the format: %j', (marked, expected) => {
        const {caret, value} = parse(marked);

        expect(show(closeFormat(value, {end: caret, start: caret}, caret)!)).toBe(expected);
    });

    test('keeps a caret where it is in the text', () => {
        const move = (caret: number): number => closeFormat('a **_b  _** c', {end: caret, start: caret}, 8)!.selection.start;

        expect(closeFormat('a **_b  _** c', {end: 0, start: 0}, 8)!.value).toBe('a **_b_**   c');
        expect([5, 6, 7, 8, 9, 10, 11, 12].map(move)).toEqual([5, 6, 10, 11, 7, 8, 11, 12]);
    });

    test.each([
        ['A **{one }** end', 'A **{one}**  end'],
        ['A **o{ne *}* end', 'A **o{ne}**  end'],
        ['A **one{ }** end', 'A **one**{ } end'],
        ['A **one{ *}* end', 'A **one**{ } end'],
        ['A {**one }** end', 'A {**one** } end'],
        ['A **{one ** e}nd', 'A **{one**  e}nd'],
        ['{A} **one ** end', '{A} **one**  end'],
    ])('keeps the markers of selected text in pairs: %j', (marked, expected) => {
        const value = marked.replace(/[{}]/g, '');
        const {selection, value: closed} = closeFormat(value, {end: marked.indexOf('}') - 1, start: marked.indexOf('{')}, value.indexOf(' **', 4) + 1)!;

        expect(`${closed.slice(0, selection.start)}{${closed.slice(selection.start, selection.end)}}${closed.slice(selection.end)}`).toBe(expected);
    });

    test.each(['**C:\\ |**', '**5 * |**'])('leaves %j alone, which is no format without the space', marked => {
        const {caret, value} = parse(marked);

        expect(closeFormat(value, {end: caret, start: caret}, caret)).toBeNull();
    });
});

describe('MarkdownEditor', () => {
    const mount = (initial: string, props: Partial<MarkdownEditorProps> = {}, accepts: (next: string) => boolean = () => true): {boldText: () => string[]; caret: (start: number, end?: number) => void; input: () => renderer.ReactTestInstance; tree: renderer.ReactTestRenderer; type: (value: string, caret: number) => void; value: () => string} => {
        const App = (): React.JSX.Element => {
            const [value, setValue] = useState(initial);

            return <MarkdownEditor mode="wysiwyg" {...props} onChangeText={next => (accepts(next) ? setValue(next) : undefined)} value={value} />;
        };
        let tree: renderer.ReactTestRenderer | undefined;

        renderer.act(() => {
            tree = renderer.create(<App />);
        });

        const root = tree!.root;
        const input = (): renderer.ReactTestInstance => root.findByType(TextInput);
        const caret = (start: number, end = start): void => renderer.act(() => input().props.onSelectionChange({nativeEvent: {selection: {end, start}}}));

        renderer.act(() => input().props.onFocus({nativeEvent: {}}));

        return {
            boldText: () =>
                input()
                    .findAllByType(Text)
                    .filter(text => typeof text.props.children === 'string' && StyleSheet.flatten(text.props.style)?.fontWeight === '700')
                    .map(text => String(text.props.children)),
            caret,
            input,
            tree: tree!,
            type: (value, position) => {
                renderer.act(() => input().props.onChangeText(value));
                caret(position);
            },
            value: () => root.findByType(MarkdownEditor).props.value,
        };
    };

    test('shows the text bold while a space is typed in it', () => {
        const editor = mount('Hello **the**');

        editor.caret(11);
        renderer.act(() => editor.input().props.onChangeText('Hello **the **'));
        expect(editor.boldText()).toEqual(['the ']);
        editor.caret(12);
        expect(editor.boldText()).toEqual(['the ']);
        expect(editor.tree.root.findByType(EditorToolbar).props.activeCommands.has('bold')).toBe(true);
        expect(editor.value()).toBe('Hello **the **');
        editor.type('Hello **the x**', 13);
        expect(editor.value()).toBe('Hello **the x**');
    });

    test('moves the space out when the caret leaves the format', () => {
        const editor = mount('Hello **the**');

        editor.caret(11);
        editor.type('Hello **the **', 12);
        editor.caret(3);
        expect(editor.value()).toBe('Hello **the** ');
        expect(editor.input().props.selection).toEqual({end: 3, start: 3});
        expect(editor.boldText()).toEqual(['the']);
    });

    test('moves the space out when the input loses the focus', () => {
        const editor = mount('Hello **the**');

        editor.caret(11);
        editor.type('Hello **the **', 12);
        renderer.act(() => editor.input().props.onBlur({nativeEvent: {}}));
        expect(editor.value()).toBe('Hello **the** ');
    });

    test('moves the space out when the blur comes together with the space', () => {
        const editor = mount('Hello **the**');

        editor.caret(11);
        renderer.act(() => {
            editor.input().props.onChangeText('Hello **the **');
            editor.input().props.onSelectionChange({nativeEvent: {selection: {end: 12, start: 12}}});
            editor.input().props.onBlur({nativeEvent: {}});
        });
        expect(editor.value()).toBe('Hello **the** ');
    });

    test('keeps the format open when the parent refuses a key', () => {
        const onChangeText = jest.fn();
        const editor = mount('**bold**', {}, next => {
            onChangeText(next);

            return next.length <= 9;
        });

        editor.caret(6);
        editor.type('**bold **', 7);
        renderer.act(() => editor.input().props.onChangeText('**bold x**'));
        expect(onChangeText).toHaveBeenLastCalledWith('**bold x**');
        expect(editor.value()).toBe('**bold **');
        expect(editor.boldText()).toEqual(['bold ']);
        editor.caret(0);
        expect(editor.value()).toBe('**bold** ');
    });

    test('waits for a caret while text is being selected', () => {
        const editor = mount('Hello **the**');

        editor.caret(11);
        editor.type('Hello **the **', 12);
        editor.caret(0, 5);
        expect(editor.value()).toBe('Hello **the **');
        editor.caret(2);
        expect(editor.value()).toBe('Hello **the** ');
    });

    test('keeps the space of what was no format before', () => {
        const editor = mount('**bold** and ~~2 *3 * 4~~ and _Preis *inkl *zzgl_');
        const last = '**bolds** and ~~2 *35 * 4~~ and _Preis *inkl. *zzgl_';

        editor.caret(6);
        editor.type('**bolds** and ~~2 *3 * 4~~ and _Preis *inkl *zzgl_', 7);
        editor.caret(20);
        editor.caret(0);
        editor.caret(20);
        editor.type('**bolds** and ~~2 *35 * 4~~ and _Preis *inkl *zzgl_', 21);
        editor.caret(0);
        editor.caret(44);
        editor.type(last, 45);
        editor.caret(0);
        renderer.act(() => editor.input().props.onBlur({nativeEvent: {}}));
        expect(editor.value()).toBe(last);
    });

    test('leaves the calculation alone that the caret goes to from an open format', () => {
        const editor = mount('2 *3 * 4\n\nx **bold** y');

        editor.caret(18);
        editor.type('2 *3 * 4\n\nx **bold ** y', 19);
        editor.caret(4);
        expect(editor.value()).toBe('2 *3 * 4\n\nx **bold**  y');
        editor.caret(0);
        expect(editor.value()).toBe('2 *3 * 4\n\nx **bold**  y');
    });

    test('ends the format after a word was selected and replaced', () => {
        const editor = mount('one **b** two');

        editor.caret(7);
        editor.type('one **b ** two', 8);
        editor.caret(11, 14);
        editor.type('one **b ** x', 12);
        expect(editor.value()).toBe('one **b ** x');
        editor.caret(2);
        expect(editor.value()).toBe('one **b**  x');
    });

    test('keeps the format open through another button', async () => {
        const editor = mount('**one**');

        editor.caret(5);
        editor.type('**one **', 6);
        editor.caret(2, 5);
        await renderer.act(async () => editor.tree.root.findByType(EditorToolbar).props.onCommand('italic'));
        expect(editor.value()).toBe('**_one_ **');
        expect(editor.boldText().join('')).toContain('one');
        editor.caret(0);
        expect(editor.value()).toBe('**_one_** ');
    });

    test('ends the format after several edits in it', () => {
        const editor = mount('a **b**');

        editor.caret(5);
        editor.type('a **b **', 6);
        editor.type('a **b c**', 7);
        editor.type('a **b c **', 8);
        editor.type('a **b c  **', 9);
        editor.caret(0);
        expect(editor.value()).toBe('a **b c**  ');
    });

    test.each<[string, Partial<MarkdownEditorProps>]>([
        ['text that was not typed', {}],
        ['plain text mode', {mode: 'plaintext'}],
    ])('leaves %s as it is', (_name, props) => {
        const editor = mount('**Note: ** text', props);

        if (props.mode) {
            editor.type('**Note:  ** text', 9);
        } else {
            editor.caret(8);
        }

        const before = editor.value();

        editor.caret(14);
        renderer.act(() => editor.input().props.onBlur({nativeEvent: {}}));
        expect(editor.value()).toBe(before);
    });
});
