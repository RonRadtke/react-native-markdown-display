import renderer from 'react-test-renderer';

import {createDevice, type Device} from './helpers/nativeDevice';

import type {MarkdownTextInputCommandPayload} from '../src';

/** Taps into `text` where the `|` is. */
const tapAt = (marked: string, options?: Parameters<typeof createDevice>[1]): Device => {
    const offset = marked.indexOf('|');
    const text = marked.replace('|', '');
    const device = createDevice(text, options);

    device.tap(text, offset);

    return device;
};

describe.each([false, true])('a space at the end of bold text (parent takes texts over later: %s)', isLateParent => {
    test('stays inside while the user types on', () => {
        const device = tapAt('a **b|**', {isLateParent});

        device.type(' ');
        expect(device.show()).toBe('a **b []**');
        device.type('c');
        expect(device.show()).toBe('a **b c[]**');
    });

    test('goes behind the markers when the user taps somewhere else', () => {
        const device = tapAt('a **b|** c', {isLateParent});

        device.type(' ');
        device.select(1);
        expect(device.show()).toBe('a[] **b**  c');
        device.type('x');
        expect(device.value()).toBe('ax **b**  c');
    });

    test('goes behind the markers when the user steps over them', () => {
        const device = tapAt('a **b|** c', {isLateParent});

        device.type(' ');
        device.select(7);
        expect(device.show()).toBe('a **b *[]* c');
        device.select(8);
        expect(device.show()).toBe('a **b** [] c');
        device.type('x');
        expect(device.value()).toBe('a **b** x c');
    });

    test('goes behind the markers when the keyboard closes', () => {
        const device = tapAt('a **b|** c', {isLateParent});

        device.type(' ');
        device.blur();
        expect(device.value()).toBe('a **b**  c');
    });

    test('goes behind the markers when the user selects another word', () => {
        const device = tapAt('one **b|** two', {isLateParent});

        device.type(' ');
        device.select(0, 3);
        device.select(3);
        expect(device.value()).toBe('one **b**  two');
        expect(device.show()).toBe('one[] **b**  two');
    });
});

describe('a key that overtakes the text of JavaScript', () => {
    test.each([
        ['in front of the format', 1, 'aXY **b ** c', 'aXY **b**  c'],
        ['behind the format', 9, 'a **b ** XYc', 'a **b**  XYc'],
        ['right behind the markers', 8, 'a **b **XY c', 'a **b** XY c'],
    ])('leaves the format open when it is typed %s', async (_, caret, typed, tidied) => {
        const device = tapAt('a **b|** c');

        device.type(' ');
        await device.overtake(
            () => device.select(caret),
            () => device.type('X'),
        );
        device.type('Y');
        expect(device.value()).toBe(typed);
        device.blur();
        expect(device.value()).toBe(tidied);
    });

    test.each([false, true])('leaves it open when a second one comes with it (React renders in between: %s)', async isSplit => {
        const device = tapAt('a **b|** c', {isSplit});

        device.type(' ');
        await device.overtake(
            () => device.select(1),
            () => device.type('XY'),
        );
        expect(device.value()).toBe('aXY **b ** c');
        device.blur();
        expect(device.value()).toBe('aXY **b**  c');
    });

    test.each([
        ['Quote', '> **two \n> words **'],
        ['Bullet list', '- **two \n- words **'],
        ['Numbered list', '1. **two \n2. words **'],
    ])('is no Enter that comes after the text of %s', async (label, expected) => {
        const device = tapAt('**two words|**');

        device.type(' ');
        await device.press(label);
        device.select(device.value().indexOf('words'));
        device.type('\n');
        expect(device.value()).toBe(expected);
    });

    test('leaves it open each time that happens', async () => {
        const device = tapAt('a **b|** c');

        device.type(' ');

        for (const caret of [1, 0]) {
            await device.overtake(
                () => device.select(caret),
                () => device.type('X'),
            );
        }

        expect(device.value()).toBe('XaX **b ** c');
        device.select(4);
        expect(device.value()).toBe('XaX **b**  c');
    });

    test('leaves the format open that a button was to take off', async () => {
        const device = tapAt('a **b|** c');

        await device.overtake(
            () => device.press('Bold'),
            () => device.type(' '),
        );
        expect(device.value()).toBe('a **b ** c');
        device.select(1);
        expect(device.value()).toBe('a **b**  c');
    });

    test('continues a list', async () => {
        const device = tapAt('- a\n- **b|**');

        device.type(' ');
        await device.overtake(
            () => device.select(3),
            () => device.type('\n'),
        );
        device.select(0);
        expect(device.value()).toBe('- a\n- \n- **b** ');
    });
});

test('a tap in the same moment as the space keeps what was typed', () => {
    const device = tapAt('a **b|** c');

    device.batch(() => {
        device.type(' ');
        device.select(1);
    });
    device.type('x');
    expect(device.show()).toBe('ax[] **b ** c');
    device.select(0);
    expect(device.show()).toBe('[]ax **b**  c');
});

test.each([
    ['at the end of a bold item', '- **one|**', '- **one**\n- two'],
    ['at the start of a bold item', '- **|one**', '- \n- two**one**'],
])('Enter %s keeps the caret in the new item', (_, marked, expected) => {
    const device = tapAt(marked);

    device.type('\n');
    device.type('two');
    expect(device.value()).toBe(expected);
});

test('Enter behind the space goes behind the markers', () => {
    const device = tapAt('- **one|**');

    device.type(' ');
    device.type('\n');
    device.type('two');
    expect(device.value()).toBe('- **one** \n- two');
});

test.each(['Insert link', 'Inline code', 'Italic'])('%s after the keyboard was closed goes behind the bold text', async label => {
    const device = tapAt('Hello **the|**');

    device.type(' ');
    device.blur();
    await device.press(label);
    expect(device.value()).toMatch(/^Hello \*\*the\*\* \S+$/);
});

test('a caret between nested markers stays in the outer format', () => {
    const device = tapAt('**_b|_** c');

    device.type(' ');
    device.select(6);
    device.type('x');
    expect(device.value()).toBe('**_b _x** c');
});

test.each(['* ', '3 * '])('%j can be typed in front of a text with a star', text => {
    const device = tapAt('|Preis * Menge');

    [...text].forEach(character => device.type(character));
    expect(device.value()).toBe(`${text}Preis * Menge`);
});

test('a bold word in front of a multiplication gets its space', () => {
    const device = tapAt('**Preis:**|5 * 3');

    device.type(' ');
    expect(device.value()).toBe('**Preis:** 5 * 3');
});

test('a space at the start of a bold cell of a grid stays there', async () => {
    const device = createDevice('| A | B |\n| --- | --- |\n| **dog** | 2 |', {tableEditing: 'grid'});

    await device.press('row 2, column 1');
    device.select(2);
    device.type(' ');
    device.type('x');
    expect(device.value()).toContain('** xdog**');
});

test.each([
    ['Bold', 'Hello **world**'],
    ['Italic', 'Hello *world*'],
])('%s right behind a word, then a space and a word', async (label, expected) => {
    const device = createDevice('Hello');

    device.tap('Hello', 5);
    await device.press(label);
    [...' world'].forEach(character => device.type(character));
    expect(device.value()).toBe(expected);
});

test('a space replaces the bold word "text" of the user', () => {
    const device = createDevice('Der **text** ist');

    device.tap('Der **text** ist', 6);
    device.select(6, 10);
    device.type(' ');
    device.type('x');
    expect(device.value()).toBe('Der ** x** ist');
});

describe.each(['plaintext', 'wysiwyg'] as const)('markers that are text, in %s mode', mode => {
    test.each([
        ['*inkl. MwSt.|** zzgl. Versand', '\n', '*inkl. MwSt.\n** zzgl. Versand'],
        ['*inkl. MwSt.|** zzgl. Versand', ' ', '*inkl. MwSt. ** zzgl. Versand'],
        ['**zzgl. Versand|*** nur Inland', '\n', '**zzgl. Versand\n*** nur Inland'],
        ['Siehe **|zzgl. Versand* hier', '\n', 'Siehe **\nzzgl. Versand* hier'],
        ['Name: _|____ Ort: ____', 'Max ', 'Name: _Max ____ Ort: ____'],
        ['Preise: |Brutto** gilt', 'Netto** ', 'Preise: Netto** Brutto** gilt'],
        ['- |Brutto** (inkl. MwSt.)', 'Netto**\n', '- Netto**\n- Brutto** (inkl. MwSt.)'],
        ['y = |x**2 + 1', 'a ** b', 'y = a ** bx**2 + 1'],
        ['x**2 + |**2', 'y ', 'x**2 + y **2'],
        ['(a+b)**2 = |**2 + 2*a*b', 'a ', '(a+b)**2 = a **2 + 2*a*b'],
        ['f(x)**2 + 10|**-3', ' ', 'f(x)**2 + 10 **-3'],
        ['10**6 + 10|**-3', ' ', '10**6 + 10 **-3'],
        ['2**n + 3|**(n-1)', ' ', '2**n + 3 **(n-1)'],
        ['5 %**, 7 % |**', 'netto ', '5 %**, 7 % netto **'],
        ['5 €**, 7 €|**', ' ', '5 €**, 7 € **'],
        ['5 %**|, 7 %**', '\n', '5 %**\n, 7 %**'],
        ['Preis (netto)**|, Preis (brutto)**', '\n', 'Preis (netto)**\n, Preis (brutto)**'],
        ['src/**|, lib/**', '\n', 'src/**\n, lib/**'],
        ['**/*.ts, lib|/**/*.ts', ' ', '**/*.ts, lib /**/*.ts'],
        ['**/*.ts, lib/|**/*.ts', ' ', '**/*.ts, lib/ **/*.ts'],
        ['Name: ____|____ Ort: ____', 'Max ', 'Name: ____Max ____ Ort: ____'],
        ['Name: _____|___ Ort: ____', 'Max ', 'Name: _____Max ___ Ort: ____'],
        ['Name: _______|_\nOrt: ____', 'Max Muster ', 'Name: _______Max Muster _\nOrt: ____'],
        ['Ich, ____|____, bestelle', 'Max ', 'Ich, ____Max ____, bestelle'],
        ['Name: __|__ Ort: ____', 'Max ', 'Name: __Max __ Ort: ____'],
        ['Name: ___|___', 'Max ', 'Name: ___Max ___'],
        ['3*Cola\n2|*Fanta', ' ', '3*Cola\n2 *Fanta'],
        ['3*25 €\n2|*30 €', '\n', '3*25 €\n2\n*30 €'],
        ['> 3*Cola\n> 2|*Fanta', ' ', '> 3*Cola\n> 2 *Fanta'],
        ['a = x**2\nb = y|**2', ' ', 'a = x**2\nb = y **2'],
        ['a = x**2\nb = y|**2', '\n', 'a = x**2\nb = y\n**2'],
        ['src/**/*.ts\nlib/|**/*.ts', ' ', 'src/**/*.ts\nlib/ **/*.ts'],
        ['Name:____Max\nOrt:|____', 'Berlin ', 'Name:____Max\nOrt:Berlin ____'],
        ['int main(char **argv, |**envp)', 'char ', 'int main(char **argv, char **envp)'],
        ['int main(char **argv, |**envp)', 'char\n', 'int main(char **argv, char\n**envp)'],
        ['Preise: **netto, |**brutto', 'und ', 'Preise: **netto, und **brutto'],
        ['**inkl. MwSt.\n|**zzgl. Versand', 'und ', '**inkl. MwSt.\nund **zzgl. Versand'],
    ])('stay where they are: %j and %j', (marked, typed, expected) => {
        const device = tapAt(marked, {mode});

        [...typed].forEach(character => device.type(character));
        device.select(0);
        device.blur();
        expect(device.value()).toBe(expected);
    });

    test('stay where they are when a space between them is typed again', () => {
        const device = tapAt('Preise Netto** |Brutto** gilt', {mode});

        device.select(14, 15);
        device.type('');
        device.type(' ');
        expect(device.value()).toBe('Preise Netto** Brutto** gilt');
        device.select(14, 15);
        device.type('');
        device.type('\n');
        expect(device.value()).toBe('Preise Netto**\nBrutto** gilt');
    });
});

test('a link on selected text of an open format stays between its markers', async () => {
    const device = tapAt('A **one|** end');

    device.type(' ');
    device.select(4, 8);
    device.blur();
    await device.press('Insert link');
    expect(device.value()).toBe('A **[one](https://)**  end');
});

test('the inner format stays open when a button takes the outer one off', async () => {
    const device = tapAt('Hello ***ab|*** c');

    device.type(' ');
    await device.press('Italic');
    expect(device.show()).toBe('Hello **ab []** c');
    await device.press('Bold');
    device.type('x');
    expect(device.value()).toBe('Hello ab x c');
});

test('formats started and ended by buttons leave no markers', async () => {
    const device = createDevice('Hello ');

    device.tap('Hello ', 6);
    await device.press('Bold');
    await device.press('Italic');
    [...'ab '].forEach(character => device.type(character));
    await device.press('Bold');
    await device.press('Italic');
    device.type('x');
    expect(device.value()).toBe('Hello ab x');
});

test.each([
    ['Es heißt „**Achtung|**“ hier', 'Es heißt „**Achtung ab** “ hier'],
    ['(**Achtung|**) hier', '(**Achtung ab** ) hier'],
    ['Donau**dampf|**, hier', 'Donau**dampf ab** , hier'],
    ['🎉**Party|**🎉', '🎉**Party ab** 🎉'],
    ['Preis:**5|**, hier', 'Preis:**5 ab** , hier'],
    ['_**A|**bc_ d', '_**A ab** bc_ d'],
    ['**_A|_ b** d', '**_A ab_  b** d'],
    ['~~**A|**~~ d', '~~**A ab**~~  d'],
    ['⭐**Top|**⚠️', '⭐**Top ab** ⚠️'],
    ['⚠️**5 Plätze|**⚠️', '⚠️**5 Plätze ab** ⚠️'],
    ['**one\ntwo|** three', '**one\ntwo ab**  three'],
])('a format beside other characters than spaces stays open and is tidied: %j', (marked, expected) => {
    const device = tapAt(marked);

    [...' ab '].forEach(character => device.type(character));
    device.select(0);
    expect(device.value()).toBe(expected);
});

test.each([
    ['- Hallo', 'Bold', ' \nx', '- Hallo \n- x'],
    ['- Hallo', 'Bold', '\nx', '- Hallo\n- x'],
    ['1. Hallo', 'Italic', ' \nx', '1. Hallo \n2. x'],
    ['Hallo', 'Bold', ' \nx', 'Hallo \nx'],
    ['- **Hallo|**', 'Strikethrough', '\nx', '- **Hallo**\n- x'],
    ['- **Hallo |**', 'Strikethrough', '\nx', '- **Hallo** \n- x'],
])('Enter over the unused placeholder takes it away: %j, %s, %j', async (marked, label, typed, expected) => {
    const device = tapAt(marked.includes('|') ? marked : `${marked}|`);

    await device.press(label);
    [...typed].forEach(character => device.type(character));
    expect(device.value()).toBe(expected);
});

test('bold words typed in front of another word stay bold', async () => {
    const device = createDevice('Hello world');

    device.tap('Hello world', 6);
    await device.press('Bold');
    [...'big bad '].forEach(character => device.type(character));
    device.select(0);
    expect(device.value()).toBe('Hello **big bad** world');
});

test('text typed in front of bold text leaves it bold', () => {
    const device = tapAt('|**bold** text');

    [...'new '].forEach(character => device.type(character));
    device.select(10);
    device.type(' ');
    device.type('x');
    device.type(' ');
    device.select(0);
    expect(device.value()).toBe('new **bold x**  text');
});

test('a second look at markers typed in front of leaves them where they are', () => {
    const device = tapAt('int main(char **argv, char |**envp)');

    device.select(26, 27);
    device.type('');
    device.type(' ');
    device.select(0);
    device.blur();
    expect(device.value()).toBe('int main(char **argv, char **envp)');
});

describe('the text after a blur', () => {
    test('can be taken back when the app changes the tidied text', () => {
        const history: string[] = [];
        const device = createDevice('a **b** c', {
            transform: (next, previous) => {
                history.push(previous);

                return next.replace(/ {2,}/g, ' ');
            },
        });

        device.tap('a **b** c', 5);
        device.type(' ');
        device.blur();
        expect(history).toHaveLength(2);
        device.edit(() => history.pop()!);
        expect(device.value()).toBe('a **b ** c');
        expect(history).toHaveLength(1);
    });

    test('can be taken back by the undo of an app', () => {
        const history: string[] = [];
        const device = createDevice('a **b** c', {
            transform: (next, previous) => {
                history.push(previous);

                return next;
            },
        });

        device.tap('a **b** c', 5);
        device.type(' ');
        device.blur();
        expect(device.value()).toBe('a **b**  c');

        while (history.length > 0) {
            const last = history.pop()!;

            device.edit(() => last);
            expect(device.value()).toBe(last);
        }

        expect(device.value()).toBe('a **b** c');
    });

    test('does not change when a locked input is unlocked', () => {
        const device = tapAt('a **b|**');

        device.type(' ');
        device.update({editable: false});
        device.blur();
        device.update({editable: true});
        expect(device.value()).toBe('a **b **');
    });

    test('takes a link into the format the user was writing in', async () => {
        let resolve: (payload: MarkdownTextInputCommandPayload | null) => void = () => undefined;
        const device = tapAt('a **b|** c', {
            resolveCommandPayload: () =>
                new Promise(done => {
                    resolve = done;
                }),
        });

        device.type(' ');
        await device.press('Insert link');
        device.blur();
        expect(device.value()).toBe('a **b ** c');
        await renderer.act(async () => resolve({command: 'link', link: {url: 'https://a.b'}}));
        expect(device.value()).toBe('a **b [link](https://a.b)** c');
    });

    test('is tidied when the user cancels a prompt', async () => {
        let resolve: (payload: MarkdownTextInputCommandPayload | null) => void = () => undefined;
        const device = tapAt('a **b|** c', {
            resolveCommandPayload: () =>
                new Promise(done => {
                    resolve = done;
                }),
        });

        device.type(' ');
        await device.press('Insert link');
        device.blur();
        await renderer.act(async () => resolve(null));
        expect(device.value()).toBe('a **b**  c');
    });
});

test('a blur together with the typed space moves the space out', () => {
    const device = tapAt('a **b|** c');

    device.batch(() => {
        device.type(' ');
        device.blur();
    });
    expect(device.value()).toBe('a **b**  c');
});

test('a key the parent refuses leaves the format open', () => {
    const device = tapAt('**bold|**', {transform: (next, previous) => (next.length > 9 ? previous : next)});

    device.type(' ');
    device.type('x');
    expect(device.value()).toBe('**bold **');
    device.blur();
    expect(device.value()).toBe('**bold** ');
});

describe('a formatted text at the end of a grid cell', () => {
    const openCell = async (cell: string): Promise<Device> => {
        const device = createDevice(`| A | B |\n| --- | --- |\n| ${cell} | 2 |`, {tableEditing: 'grid'});

        await device.press('row 2, column 1');

        return device;
    };

    test('keeps the typed space when its button takes the format off', async () => {
        const device = await openCell('**dog**');

        device.select(5);
        device.type(' ');
        await device.press('Bold');
        device.type('q');
        expect(device.value()).toContain('| dog q  |');
    });

    test('keeps the typed space when the caret leaves the format', async () => {
        const device = await openCell('**dog**');

        device.select(5);
        device.type(' ');
        device.select(8);
        device.type('q');
        expect(device.value()).toContain('| **dog** q  |');
    });

    test('keeps the typed space beside a typed pipe or leading space', async () => {
        const device = await openCell('a **dog**');

        device.select(0);
        device.type(' ');
        device.type('|');
        device.type(' ');
        device.select(10);
        device.type(' ');
        await device.press('Bold');
        device.type('q');
        expect(device.value()).toContain('| \\| a dog q  |');
    });

    test('takes the text of a button after an undo of the app', async () => {
        const start = '| A | B |\n| --- | --- |\n| dog | 2 |';
        const device = createDevice(start, {isSplit: true, tableEditing: 'grid'});

        await device.press('row 2, column 1');
        device.type('s');
        device.edit(() => start);
        await device.press('Bold');
        device.type('x');
        expect(device.value()).toContain('| dog**x** |');
    });

    test('takes the text of a button when another was pressed twice', async () => {
        const device = createDevice('| A | B |\n| --- | --- |\n| dog | 2 |', {isSplit: true, tableEditing: 'grid'});

        await device.press('row 2, column 1');
        device.type('s');
        await device.press('Bold');
        await device.press('Italic');
        await device.press('Italic');
        device.type('x');
        expect(device.value()).toContain('| dogs**x** |');
    });

    test('keeps the space at the end of the cell when a space in front of it moves', async () => {
        const device = await openCell('**dog** x');

        device.select(9);
        device.type('y');
        device.type(' ');
        device.select(5);
        device.type(' ');
        device.select(12);
        device.type('q');
        expect(device.value()).toContain('| **dog**  xy q |');
    });
});

test.each(['Bold', 'Italic'])('%s after a space ends the format for the text that follows', async label => {
    const device = createDevice('Hello ');

    device.tap('Hello ', 6);
    await device.press(label);
    device.type('one');
    device.type(' ');
    await device.press(label);
    expect(device.value()).not.toMatch(/\*{3,}|_{2,}/);
});
