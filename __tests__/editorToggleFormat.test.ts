import {buildMarkdownSpans, type MarkdownInlineFormat} from '../src';
import {hasInlineFormat, toggleInlineFormat} from '../src/lib/editor/commands/toggleInlineFormat';

const parse = (value: string) => buildMarkdownSpans(value, {underline: true});

/** Reads `⟦...⟧` as the selection and writes the result the same way. */
const toggle = (marked: string, format: MarkdownInlineFormat): string | null => {
    const start = marked.indexOf('⟦');
    const end = marked.indexOf('⟧') - 1;
    const value = marked.replace(/[⟦⟧]/g, '');
    const result = toggleInlineFormat(value, {end, start}, format, parse);

    return result && result.value.slice(0, result.selection.start) + '⟦' + result.value.slice(result.selection.start, result.selection.end) + '⟧' + result.value.slice(result.selection.end);
};

describe('toggleInlineFormat', () => {
    test.each<[string, MarkdownInlineFormat, string]>([
        ['**hello ⟦⟧world**', 'bold', 'hello ⟦⟧world'],
        ['**hello ⟦world**⟧', 'bold', '**hello** ⟦world⟧'],
        ['⟦**hello** ⟧world', 'bold', '⟦hello⟧ world'],
        ['**_⟦hello world⟧_**', 'bold', '_⟦hello world⟧_'],
        ['***⟦both⟧***', 'italic', '**⟦both⟧**'],
        ['***⟦both⟧***', 'bold', '*⟦both⟧*'],
        ['**a _b ⟦c⟧ d_ e**', 'bold', '**a** _**b** ⟦c⟧ **d**_ **e**'],
        ['**a [li⟦nk](url) b⟧**', 'bold', '**a** [**li**⟦nk](url) b⟧'],
        ['_hel⟦lo⟧_', 'italic', '*hel*⟦lo⟧'],
        ['_⟦hel⟧lo_', 'italic', '⟦hel⟧*lo*'],
        ['~~one ⟦two⟧ three~~', 'strikethrough', '~~one~~ ⟦two⟧ ~~three~~'],
        ['**run `co⟦de⟧` now**', 'bold', '**run** `co⟦de⟧` **now**'],
        ['`npm ⟦run⟧`', 'inline-code', '`npm` ⟦run⟧'],
        ['> **first line\n> ⟦second⟧ line**', 'bold', '> **first line**\n> ⟦second⟧ **line**'],
        ['**first\\\n⟦second⟧**', 'bold', '**first**\\\n⟦second⟧'],
        ['**foo!⟦bar⟧**', 'bold', '**foo**!⟦bar⟧'],
    ])('takes the format off: %j, %s', (marked, format, expected) => {
        expect(toggle(marked, format)).toBe(expected);
    });

    test.each<[string, MarkdownInlineFormat, string]>([
        ['**bo⟦ld** and⟧ more', 'bold', '**bo⟦ld and⟧** more'],
        ['⟦one **two** three⟧', 'bold', '**⟦one two three⟧**'],
        ['⟦one **two** _three⟧ four_', 'bold', '**⟦one two** _**three⟧** four_'],
        ['⟦_one_ two⟧', 'italic', '_⟦one two⟧_'],
    ])('extends the format: %j, %s', (marked, format, expected) => {
        expect(toggle(marked, format)).toBe(expected);
    });

    test('leaves text without the format to the plain command', () => {
        expect(toggle('⟦plain⟧ **bold**', 'bold')).toBeNull();
        expect(toggle('pla⟦⟧in', 'bold')).toBeNull();
    });

    test('does not extend a format into another block', () => {
        expect(toggle('- **on⟦e**\n- tw⟧o', 'bold')).toBeNull();
        expect(toggle('**on⟦e**\n\ntw⟧o', 'bold')).toBeNull();
    });

    test('takes the format off the whole span where markers inside a word would pair up wrongly', () => {
        expect(toggle('***don\\*ü⟦be⟧r***', 'bold')).toBe('*don\\*ü⟦be⟧r*');
    });

    test('a button is on only for a selection that has the format as a whole', () => {
        const value = '**bold** plain';
        const has = (start: number, end: number): boolean => hasInlineFormat(value, parse(value), {end, start}, 'bold');

        expect(has(2, 6)).toBe(true);
        expect(has(0, 9)).toBe(true);
        expect(has(3, 12)).toBe(false);
        expect(has(9, 14)).toBe(false);
    });
});
