import MarkdownIt from 'markdown-it';

import {executeCommand, type MarkdownInlineFormat, type MarkdownSpanOptions} from '../src';
import {getInlineFormats, toggleInlineFormat} from '../src/lib/editor/commands/toggleInlineFormat';
import {findTables} from '../src/lib/editor/utils/tableModel';

/** Reads `⟦...⟧` as the selection and writes the result the same way. */
const toggle = (marked: string, format: MarkdownInlineFormat, options?: MarkdownSpanOptions): string | null => {
    const start = marked.indexOf('⟦');
    const end = marked.indexOf('⟧') - 1;
    const value = marked.replace(/[⟦⟧]/g, '');
    const result = toggleInlineFormat(value, {end, start}, format, options);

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
        ['***"Note" fir⟦st***, then⟧ go', 'bold', '*__"Note" fir⟦st__*__, then⟧__ go'],
    ])('extends the format: %j, %s', (marked, format, expected) => {
        expect(toggle(marked, format)).toBe(expected);
    });

    test.each<[string, MarkdownInlineFormat, string]>([
        ['⟦# Heading with **bold** text⟧', 'bold', '# **⟦Heading with bold text⟧**'],
        ['- one\n⟦- item **two** x⟧', 'bold', '- one\n- **⟦item two x⟧**'],
        ['⟦- item one⟧', 'bold', '- **⟦item one⟧**'],
        ['⟦1. first⟧', 'italic', '1. _⟦first⟧_'],
        ['⟦> quoted text⟧', 'strikethrough', '> ~~⟦quoted text⟧~~'],
        ['⟦- [ ] task⟧', 'inline-code', '- [ ] `⟦task⟧`'],
        ['⟦Title\n===⟧', 'bold', '**⟦Title⟧**\n==='],
    ])('keeps block markers in front of the format: %j, %s', (marked, format, expected) => {
        expect(toggle(marked, format)).toBe(expected);
    });

    test.each<[string, MarkdownInlineFormat, string]>([
        ['⟦first\n\nsecond⟧ one', 'bold', '**⟦first**\n\n**second⟧** one'],
        ['⟦- one\n- two⟧', 'italic', '- _⟦one_\n- _two⟧_'],
        ['- **on⟦e**\n- tw⟧o', 'bold', '- **on⟦e**\n- **tw⟧**o'],
        ['⟦one line\nand the next⟧', 'bold', '**⟦one line\nand the next⟧**'],
        ['> ⟦one\n> two⟧', 'bold', '> **⟦one\n> two⟧**'],
        ['⟦| a | b |\n| - | - |\n| c | d |⟧', 'bold', '| **⟦a** | **b** |\n| - | - |\n| **c** | **d⟧** |'],
        ['⟦text\n\n```\ncode\n```⟧', 'bold', '**⟦text⟧**\n\n```\ncode\n```'],
        ['⟦- **one**\n- **two**⟧', 'bold', '- ⟦one\n- two⟧'],
    ])('formats every block of the selection on its own: %j, %s', (marked, format, expected) => {
        expect(toggle(marked, format)).toBe(expected);
    });

    test.each<[string, MarkdownInlineFormat, string]>([
        ['Hello **⟦world** foo⟧', 'italic', 'Hello **_⟦world_** _foo⟧_'],
        ['⟦See [the docs⟧](http://x.y) now', 'bold', '**⟦See** [**the docs⟧**](http://x.y) now'],
        ['Use `⟦npm⟧ install` now', 'italic', 'Use _`⟦npm⟧ install`_ now'],
        ['⟦use `npm`⟧ now', 'bold', '**⟦use `npm`⟧** now'],
        ['[docs](http://⟦x⟧.y)', 'bold', '[docs](http://⟦x⟧.y)'],
        ['```\nco⟦d⟧e\n```', 'bold', '```\nco⟦d⟧e\n```'],
        ['⟦[docs] now⟧\n\n[docs]: http://x.y', 'bold', '**⟦[docs] now⟧**\n\n[docs]: http://x.y'],
        ['[do⟦cs⟧]\n\n[docs]: http://x.y', 'bold', '**[do⟦cs⟧]**\n\n[docs]: http://x.y'],
        ['⟦a *b⟧ c*', 'inline-code', '`⟦a` *`b⟧` c*'],
        ['⟦a **b** c⟧', 'inline-code', '`⟦a **b** c⟧`'],
        ['⟦a `b` c⟧', 'inline-code', '`⟦a b c⟧`'],
    ])('splits markers around links and other formats and never writes into code: %j, %s', (marked, format, expected) => {
        expect(toggle(marked, format)).toBe(expected);
    });

    test.each<[string, MarkdownInlineFormat, string]>([
        ['**Note**⟦:⟧ this', 'bold', '**Note⟦:⟧** this'],
        ['**重要**⟦事項⟧ です', 'bold', '**重要⟦事項⟧** です'],
        ['⟦one⟧ _two_', 'italic', '_⟦one⟧ two_'],
        ['**one** ⟦two⟧', 'bold', '**one ⟦two⟧**'],
    ])('joins the format it touches: %j, %s', (marked, format, expected) => {
        expect(toggle(marked, format)).toBe(expected);
    });

    test.each<[string, MarkdownInlineFormat, string]>([
        ['a⟦ word ⟧b', 'bold', 'a **⟦word⟧** b'],
        ['Hello⟦!⟧', 'bold', 'Hello⟦!⟧'],
        ['one⟦, tw⟧o', 'bold', 'one, **⟦tw⟧**o'],
        ['in⟦si⟧de', 'italic', 'in*⟦si⟧*de'],
        ['"**Qu⟦oted**" s⟧he', 'italic', '"**Qu*⟦oted***" *s⟧*he'],
        ['**⟦1. Intro⟧**', 'bold', '⟦1\\. Intro⟧'],
        ['- _⟦# tag⟧_', 'italic', '- \\⟦# tag⟧'],
        ['`⟦# comment⟧`', 'inline-code', '\\⟦# comment⟧'],
        ['`⟦1. step⟧`', 'inline-code', '⟦1\\. step⟧'],
        ['**1. In⟦tro⟧**', 'bold', '**1. In**⟦tro⟧'],
        ['# **⟦1. Intro⟧**', 'bold', '# ⟦1. Intro⟧'],
        ['- [ ] **⟦1. Intro⟧**', 'bold', '- [ ] ⟦1. Intro⟧'],
        ['⟦import exports.* bits⟧', 'bold', '__⟦import exports.* bits⟧__'],
        ['⟦a ` b⟧', 'inline-code', '``⟦a ` b⟧``'],
        ['__one ⟦two⟧__', 'bold', '__one__ ⟦two⟧'],
        ['⟦` ` ` ` x⟧', 'inline-code', '` ` ` ` `⟦x⟧`'],
    ])('writes markers only where they are read as such: %j, %s', (marked, format, expected) => {
        expect(toggle(marked, format)).toBe(expected);
    });

    test.each<[string, MarkdownInlineFormat]>([
        ['**Note⟦:⟧** this', 'bold'],
        ['**重要⟦事項⟧** です', 'bold'],
        ['# ⟦Title⟧', 'bold'],
        ['say ⟦hello⟧ world', 'inline-code'],
        ['Hello **⟦world** foo⟧', 'italic'],
        ['See [the ⟦docs](http://x.y) now⟧', 'strikethrough'],
        ['- ⟦one\n- two⟧', 'bold'],
        ['"**Qu⟦oted**" s⟧he', 'italic'],
    ])('a second press brings the text back: %j, %s', (marked, format) => {
        const once = toggle(marked, format)!;

        expect(once).not.toBe(marked);
        expect(toggle(once, format)).toBe(marked);
    });

    test('a caret outside the format and a selection without text get the plain command', () => {
        expect(toggle('pla⟦⟧in', 'bold')).toBeNull();
        expect(toggle('**bold**⟦⟧', 'italic')).toBeNull();
        expect(toggle('**bold** ⟦⟧', 'bold')).toBeNull();
        expect(toggle('one⟦ ⟧two', 'bold')).toBeNull();
    });

    test.each<[string, MarkdownInlineFormat, string]>([
        ['a **bold**⟦⟧ b', 'bold', 'a **bold⟦text⟧** b'],
        ['a ⟦⟧**bold**', 'bold', 'a **⟦text⟧bold**'],
        ['a **bold**⟦⟧b', 'bold', 'a **bold⟦text⟧**b'],
        ['`npm`⟦⟧', 'inline-code', '`npm⟦text⟧`'],
        ['`` a` ``⟦⟧', 'inline-code', '`` a`⟦text⟧ ``'],
        ['~~old~~⟦⟧', 'strikethrough', '~~old⟦text⟧~~'],
        ['_a_⟦⟧', 'italic', '_a⟦text⟧_'],
        ['***both***⟦⟧', 'bold', '***both⟦text⟧***'],
        ['***both***⟦⟧', 'italic', '***both**⟦text⟧*'],
        ['**_both_**⟦⟧', 'bold', '**_both⟦text⟧_**'],
        ['⟦⟧**_both_**', 'bold', '**_⟦text⟧both_**'],
        ['~~**Done.**~~⟦⟧', 'strikethrough', '~~**Done.⟦text⟧**~~'],
        ['***Done 🎉***⟦⟧', 'italic', '***Done 🎉⟦text⟧***'],
        ['⟦⟧_**🎉 done**_', 'italic', '_**⟦text⟧🎉 done**_'],
        ['**run `code.`**⟦⟧', 'bold', '**run `code.`⟦text⟧**'],
        ['**see [docs.](url)**⟦⟧', 'bold', '**see [docs.](url)⟦text⟧**'],
        ['| **a**⟦⟧ | b |\n|---|---|', 'bold', '| **a⟦text⟧** | b |\n|---|---|'],
    ])('a caret beside the format puts the placeholder into it: %j, %s', (marked, format, expected) => {
        expect(toggle(marked, format)).toBe(expected);
    });

    test('a caret beside a format whose markers do not touch the new ones gets the plain command', () => {
        expect(toggle('_**both**_⟦⟧', 'bold')).toBeNull();
        expect(toggle('[**link**](url)⟦⟧', 'bold')).toBeNull();
    });

    test('reads the text with the parser of the options', () => {
        const markdownit = new MarkdownIt().disable('table');

        expect(toggle('⟦| a |\n| - |⟧', 'bold')).toBe('| **⟦a⟧** |\n| - |');
        expect(toggle('⟦| a |\n| - |⟧', 'bold', {markdownit})).toBe('**⟦| a |\n| - |⟧**');
        expect(executeCommand('| a |\n| - |', {end: 11, start: 0}, {command: 'bold'}, {markdownit}).value).toBe('**| a |\n| - |**');
    });

    // The row loses the backslash of an escaped pipe before its cells are parsed.
    test.each<[string, MarkdownInlineFormat, string]>([
        ['| P ⟦\\| q⟧ | D |\n| --- | --- |', 'bold', '| P **⟦\\| q⟧** | D |\n| --- | --- |'],
        ['| P **⟦\\| q⟧** | D |\n| --- | --- |', 'bold', '| P ⟦\\| q⟧ | D |\n| --- | --- |'],
        ['| P **⟦⟧\\| q** | D |\n| --- | --- |', 'bold', '| P ⟦⟧\\| q | D |\n| --- | --- |'],
        ['| **\\| q⟦r⟧** | D |\n| --- | --- |', 'bold', '| **\\| q**⟦r⟧ | D |\n| --- | --- |'],
        ['| ⟦\\| q⟧ | D |\n| --- | --- |', 'italic', '| _⟦\\| q⟧_ | D |\n| --- | --- |'],
    ])('keeps an escaped pipe at the start of a format: %j, %s', (marked, format, expected) => {
        expect(toggle(marked, format)).toBe(expected);
    });

    test('every selection in cells with escaped pipes keeps the text and the cells', () => {
        const withoutMarkers = (value: string): string => value.replace(/[*_~`]/g, '');

        for (const cell of ['P **\\| q**', '**\\|**', '\\| q', '~~\\|~~**\\|**', '**a\\|**\\|']) {
            const value = `| ${cell} | D |\n| --- | --- |`;

            for (let start = 0; start < value.indexOf('\n'); start += 1) {
                for (let end = start; end <= value.indexOf('\n'); end += 1) {
                    const result = toggleInlineFormat(value, {end, start}, 'bold')?.value ?? value;

                    expect(withoutMarkers(result.replace('text', ''))).toBe(withoutMarkers(value));
                    expect(findTables(result)[0]?.rows[0]?.cells.length).toBe(2);
                }
            }
        }
    });

    test('takes the format off every numbered title of a long text', () => {
        const titles = Array.from({length: 12}, (_, index) => `**${index + 1}. Title**`).join('\n\n');

        expect(toggle(`⟦${titles}⟧`, 'bold')?.replace(/[⟦⟧]/g, '')).toBe(titles.replace(/\*\*/g, '').replace(/\./g, '\\.'));
    });

    test('takes the format off the whole span where markers inside a word would pair up wrongly', () => {
        expect(toggle('***don\\*ü⟦be⟧r***', 'bold')).toBe('*don\\*ü⟦be⟧r*');
    });

    test('every selection keeps the text and its other formats', () => {
        const markdownit = new MarkdownIt();
        const tags = {bold: /<\/?strong>/g, italic: /<\/?em>/g, strikethrough: /<\/?s>/g};
        /** Every rendered character with the tags around it, except those of a format. */
        const renderWithout = (value: string, format: keyof typeof tags): string => {
            const chars: string[] = [];
            const open: string[] = [];

            for (const part of markdownit.render(value).replace(tags[format], '').match(/<[^>]*>|[^<]/g) ?? []) {
                if (/^<\/(?:strong|em|s|a|code)>/.test(part)) {
                    open.pop();
                } else if (/^<(?:strong|em|s|a|code)\b/.test(part)) {
                    open.push(part);
                } else if (/\S/.test(part)) {
                    chars.push(part + [...open].sort().join(''));
                }
            }

            return chars.join('');
        };

        for (const value of ['# A **bold** _title_', 'a [li**n**k](http://x.y), `co de` b', '- one **two**\n- _three_\n\n~~four~~!', '> it **is\n> so** _ok_', '| a | **b** |\n| - | - |\n| c d | e |']) {
            for (const format of ['bold', 'italic', 'strikethrough'] as const) {
                const expected = renderWithout(value, format);

                for (let start = 0; start < value.length; start += 1) {
                    for (let end = start + 1; end <= value.length; end += 1) {
                        const result = toggleInlineFormat(value, {end, start}, format);

                        if (result && renderWithout(result.value, format) !== expected) {
                            throw new Error(`${format} from ${start} to ${end} of ${JSON.stringify(value)} gives ${JSON.stringify(result.value)}`);
                        }
                    }
                }
            }
        }
    });

    test('a button is on only for a selection that has the format as a whole', () => {
        const value = '**bold** plain';
        const has = (start: number, end: number): boolean => getInlineFormats(value, {end, start}).includes('bold');

        expect(has(2, 6)).toBe(true);
        expect(has(0, 9)).toBe(true);
        expect(has(3, 12)).toBe(false);
        expect(has(9, 14)).toBe(false);
    });
});
