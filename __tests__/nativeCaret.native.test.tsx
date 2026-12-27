import {Platform} from 'react-native';
import renderer from 'react-test-renderer';

import {createDevice} from './helpers/nativeDevice';

const TABLE = '| A | B |\n| --- | --- |\n| C | 2 |';

describe.each(['plaintext', 'wysiwyg'] as const)('the native caret in %s mode', mode => {
    test('a command keeps the selected word selected', async () => {
        const device = createDevice('hello world foo', {mode});

        device.tap('hello world foo');
        device.select(6, 11);
        await device.press('Bold');
        expect(device.show()).toBe('hello **[world]** foo');

        device.type('X');
        expect(device.value()).toBe('hello **X** foo');
    });

    test('Enter in the middle of a list puts the caret into the new item', () => {
        const device = createDevice('- a\n- b\n- c', {mode});

        device.tap('- a\n- b\n- c', 3);
        device.type('\nNEW');

        expect(device.value()).toBe('- a\n- NEW\n- b\n- c');
        expect(device.show()).toBe('- a\n- NEW[]\n- b\n- c');
    });

    test('a block command above other text keeps the caret', async () => {
        const device = createDevice('intro\n\nlast paragraph', {mode});

        device.tap('intro\n\nlast paragraph', 6);
        await device.press('Bullet list');
        device.type('milk');

        expect(device.value()).toBe('intro\n- milk\nlast paragraph');
    });

    test('a command that changes the text but not the offset of the caret keeps the caret', async () => {
        const text = '- first item\n- second item\n- third item';
        const device = createDevice(text, {mode});

        device.tap(text, text.indexOf('- third'));
        await device.press('Bullet list');
        device.type('x');

        expect(device.value()).toBe('- first item\n- second item\nxthird item');
    });

    test('typing leaves the caret behind the text', () => {
        const device = createDevice('plain **text** here', {mode});

        device.tap('plain **text** here', 5);
        device.type('s!');

        expect(device.show()).toBe('plains![] **text** here');
        expect(device.lastReported()).toEqual({end: 7, start: 7});
    });
});

test('an input that is not editable any more does not lose the carets after it is editable again', () => {
    const device = createDevice('one two', {mode: 'plaintext'});

    device.tap('one two', 3);
    device.update({editable: false});
    device.switchMode('wysiwyg');
    device.update({editable: true});
    device.tap('one two', 5);

    expect(device.show()).toBe('one t[]wo');
    expect(device.lastReported()).toEqual({end: 5, start: 5});
});

describe('the rich input', () => {
    test('is styled again right after a command', async () => {
        const device = createDevice('hello world');

        device.tap('hello world');
        device.select(0, 5);
        await device.press('Bold');

        expect(device.isStyled()).toBe(true);
        expect(device.styledPieces()).toBeGreaterThan(0);
        expect(device.texts()).toEqual(['**hello** world']);
    });

    test('is styled when its text is set before the native view exists', () => {
        const device = createDevice('', {draft: 'A **draft**'});

        device.tap('A **draft**');
        expect(device.isStyled()).toBe(true);

        device.type('!');
        expect(device.show()).toBe('A **draft**![]');
        expect(device.isStyled()).toBe(true);
    });

    test('shows the end of a very heavily formatted text as plain source on Android', () => {
        const source = Array.from({length: 600}, (_, index) => `**a${index}** _b_`).join('\n');
        const device = createDevice(source);

        expect(device.texts()).toEqual([source]);
        expect(device.styledPieces()).toBeGreaterThan(500);
        expect(device.styledPieces() <= 1000).toBe(Platform.OS === 'android');
    });

    test('styles all of a long ordinary text', () => {
        const source = 'A sentence as people write it, with one **strong** word, and then it goes on for a while.\n'.repeat(200);
        const device = createDevice(source);

        expect(device.texts()).toEqual([source]);
        expect(device.styledPieces()).toBe(600);
    });
});

describe('table grids', () => {
    test.each([
        ['at the end of the document', `Intro\n\n${TABLE}\n\nAfter`, 'After', `Intro\n\n${TABLE}\n\nAfterXYZ`],
        ['above a table', `Intro\n\n${TABLE}\n\nAfter`, 'Intro', `IntroXYZ\n\n${TABLE}\n\nAfter`],
        ['in the empty line below a table', `${TABLE}\n`, '', `${TABLE}\n\nXYZ`],
        ['in a short text between two tables', `${TABLE}\n\nMid\n\n${TABLE}`, 'Mid', `${TABLE}\n\nMidXYZ\n\n${TABLE}`],
        ['in a cell', `Intro\n\n${TABLE}`, null, `Intro\n\n${TABLE.replace('C', 'CXYZ')}`],
    ])('typing %s keeps the order of the characters and reports the caret', async (_, value, text, expected) => {
        const device = createDevice(value, {tableEditing: 'grid'});

        if (text === null) {
            await device.press('row 2, column 1');
        } else {
            device.tap(text);
        }

        device.type('XYZ');

        expect(device.value()).toBe(expected);
        expect(device.lastReported()).toEqual({end: expected.indexOf('XYZ') + 3, start: expected.indexOf('XYZ') + 3});
    });

    test('Bold right after typing in a cell goes behind the typed text', async () => {
        const device = createDevice(TABLE, {tableEditing: 'grid'});

        await device.press('row 2, column 1');
        device.type('X');
        await device.press('Bold');

        expect(device.value()).toContain('| CX**text** |');
        expect(device.show()).toBe('CX**[text]**');
    });
});

// Seen on the emulator in both orders.
describe.each(['before the focus', 'after the focus'] as const)('an input the editor gives the focus to, its caret reported %s,', caretEvent => {
    test.each(['plaintext', 'wysiwyg'] as const)('switching from %s to the other mode keeps the caret and the focus', mode => {
        const device = createDevice('- a\n- b **bold**\n- c', {caretEvent, mode});

        device.tap('- a\n- b **bold**\n- c', 5);
        device.switchMode(mode === 'wysiwyg' ? 'plaintext' : 'wysiwyg');
        expect(device.show()).toBe('- a\n-[] b **bold**\n- c');

        device.type('X');
        device.switchMode(mode);
        expect(device.show()).toBe('- a\n-X[] b **bold**\n- c');

        // From here on the input reports carets of the user again.
        device.select(0);
        device.type('Y');
        expect(device.value()).toBe('Y- a\n-X b **bold**\n- c');
    });

    test('a mode switch by the user does not take the caret of a later tap', () => {
        const device = createDevice('one two', {caretEvent, mode: 'plaintext'});

        device.tap('one two', 3);
        device.switchMode('wysiwyg');
        device.select(7);
        expect(device.show()).toBe('one two[]');
        expect(device.lastReported()).toEqual({end: 7, start: 7});
    });

    test('leaves the caret where the plain input has it when the parent rejects a typed text', () => {
        const [rich, plain] = (['wysiwyg', 'plaintext'] as const).map(mode => {
            const device = createDevice('one two', {caretEvent, mode, transform: (next, previous) => (next.includes('#') ? previous : next)});

            device.tap('one two', 3);
            device.type('#');

            return device.show();
        });

        expect(rich).toBe(plain);
        // Not at the end of the text, where Android puts the caret of a new input.
        expect(rich).toBe('one []two');
    });

    test('switching to rich mode keeps the caret in the text above a table', () => {
        const value = `Intro\n\n${TABLE}\n\nAfter`;
        const device = createDevice(value, {caretEvent, mode: 'plaintext', tableEditing: 'grid'});

        device.tap(value, 3);
        device.switchMode('wysiwyg');
        expect(device.show()).toBe('Int[]ro');
    });

    test('"Edit as markdown" puts the caret into the source of the cell', async () => {
        const device = createDevice(`Intro\n\n${TABLE}\n\nAfter`, {caretEvent, tableEditing: 'grid'});

        await device.press('row 2, column 1');
        await device.press('Edit table as markdown');
        device.type('X');

        expect(device.value()).toBe(`Intro\n\n${TABLE.replace('C', 'XC')}\n\nAfter`);
    });
});

describe('events that arrive before React has rendered', () => {
    const value = `Intro\n\n${TABLE}\n\nAfter`;

    test('the caret of a cell does not come after the one of the text the user moved to', async () => {
        const device = createDevice(value, {tableEditing: 'grid'});

        await device.press('row 2, column 2');
        device.type('3');
        device.batch(() => {
            device.select(0);
            device.tap('After', 2);
        });
        expect(device.lastReported()).toEqual({end: value.length - 2, start: value.length - 2});

        await device.press('Bold');
        expect(device.value()).toBe(`Intro\n\n${TABLE.replace('2', '23')}\n\nAf**text**ter`);
    });

    test('Tab right after typing in a cell leaves the next cell as it is', async () => {
        const device = createDevice(value, {tableEditing: 'grid'});

        await device.press('row 2, column 1');
        device.batch(() => device.type('X\t'));
        expect(device.value()).toBe(value.replace('C', 'CX'));
        expect(device.show()).toBe('2[]');

        device.batch(() => device.type('YZ'));
        expect(device.value()).toBe(value.replace('C', 'CX').replace('2', '2YZ'));
    });

    test('Enter right after typing in a cell adds a row, and Bold goes into the new one', async () => {
        const device = createDevice(value, {tableEditing: 'grid'});

        await device.press('row 2, column 1');
        device.batch(() => {
            device.type('X');
            device.submit();
        });
        await device.press('Bold');

        expect(device.value().split('\n').slice(4, 6)).toEqual(['| CX | 2 |', '|**text**  |  |']);
    });

    test('Tab right after typing in the last cell goes to the text below the table', async () => {
        const device = createDevice(value, {tableEditing: 'grid'});

        await device.press('row 2, column 2');
        device.batch(() => device.type('X\t'));
        device.type('Z');

        expect(device.value()).toBe(`Intro\n\n${TABLE.replace('2', '2X')}\n\nZAfter`);
    });

    test.each([2, 5])('a tap into the text below the table right after typing in a cell goes to its place (%i)', async offset => {
        const device = createDevice(value, {tableEditing: 'grid'});

        await device.press('row 2, column 1');
        device.batch(() => {
            device.type('XY');
            device.tap('After', offset);
        });
        device.type('Z');

        expect(device.value()).toBe(`Intro\n\n${TABLE.replace('C', 'CXY')}\n\n${'After'.slice(0, offset)}Z${'After'.slice(offset)}`);
    });

    test('text typed in different places stays', async () => {
        const device = createDevice(value, {tableEditing: 'grid'});

        await device.press('row 2, column 1');
        device.batch(() => {
            device.type('X');
            device.tap('After', 2);
            device.type('Y');
            device.tap('Intro', 2);
            device.type('Z');
        });

        expect(device.value()).toBe(`InZtro\n\n${TABLE.replace('C', 'CX')}\n\nAfYter`);
        expect(device.show()).toBe('InZ[]tro');
        expect(device.lastReported()).toEqual({end: 3, start: 3});
    });

    test.each(['Intro', 'After'])('a table button right after typing in "%s" keeps the typed text and its caret', async text => {
        const device = createDevice(value, {tableEditing: 'grid'});

        device.tap(text, 2);
        device.batch(() => {
            device.type('XY');
            void device.press('Add row');
        });
        device.type('Z');

        expect(device.value()).toBe(`Intro\n\n${TABLE}\n|  |  |\n\nAfter`.replace(text, `${text.slice(0, 2)}XYZ${text.slice(2)}`));
    });

    test('a table keeps its selected cell when the texts around it change together', async () => {
        const device = createDevice(value, {tableEditing: 'grid'});

        await device.press('row 2, column 1');
        device.tap('Intro', 2);
        device.batch(() => {
            device.type('X');
            device.tap('After', 2);
            device.type('Y');
        });
        await device.press('Change column alignment');

        expect(device.value()).toContain('| :--- | --- |');
    });

    test('a tap goes to its place after the parent refused what was typed in a cell', async () => {
        const device = createDevice(value, {tableEditing: 'grid', transform: (next, previous) => (next.includes('#') ? previous : next)});

        await device.press('row 2, column 1');
        device.type('#');
        device.tap('After', 2);
        device.type('Z');

        expect(device.value()).toBe(`Intro\n\n${TABLE}\n\nAfZter`);
    });

    test('closing the keyboard right after typing in a cell leaves the caret behind the typed text', async () => {
        const device = createDevice(value, {tableEditing: 'grid'});

        await device.press('row 2, column 1');
        device.batch(() => {
            device.type('X');
            device.blur();
        });
        await device.press('Bold');

        expect(device.value()).toBe(value.replace('C', 'CX**text**'));
    });

    test('typing goes on in the present text after a row that does not fit was refused', async () => {
        const device = createDevice(value, {maxLength: value.length + 3, tableEditing: 'grid'});

        await device.press('row 2, column 1');
        await device.press('Add row');
        expect(device.value()).toBe(value);

        device.type('X');
        expect(device.value()).toBe(value.replace('C', 'CX'));
    });

    test('Enter together with the removal of the last row adds no row', async () => {
        const device = createDevice(`Intro\n\n${TABLE}\n| D | 3 |\n\nAfter`, {tableEditing: 'grid'});

        await device.press('row 3, column 1');
        device.batch(() => {
            void device.press('Remove row');
            device.submit();
        });

        expect(device.value()).toBe(value);
    });

    test('typing quickly keeps the order of the characters', () => {
        const device = createDevice(value, {tableEditing: 'grid'});

        device.tap('Intro', 2);
        device.batch(() => device.type('XYZ'));

        expect(device.value()).toBe(value.replace('Intro', 'InXYZtro'));
    });
});

describe('a parent that takes the text over in a later task', () => {
    test('keeps the order of the characters typed in a cell and hears the right caret', async () => {
        const device = createDevice(TABLE, {isLateParent: true, tableEditing: 'grid'});

        await device.press('row 2, column 1');
        device.type('XYZ');

        expect(device.value()).toBe(TABLE.replace('C', 'CXYZ'));
        expect(device.show()).toBe('CXYZ[]');
        expect(device.lastReported()).toEqual({end: TABLE.indexOf('C') + 4, start: TABLE.indexOf('C') + 4});
    });

    test('keeps a space typed at the end of a cell', async () => {
        const device = createDevice(TABLE, {isLateParent: true, tableEditing: 'grid'});

        await device.press('row 2, column 1');
        device.type(' D');

        expect(device.value()).toBe(TABLE.replace('C', 'C D'));
    });

    test('puts the text of a cell back when it is rejected', async () => {
        const device = createDevice(TABLE, {isLateParent: true, tableEditing: 'grid', transform: (next, previous) => (next.includes('#') ? previous : next)});

        await device.press('row 2, column 1');
        device.type('#');
        expect(device.value()).toBe(TABLE);

        device.type('X');
        expect(device.value()).toBe(TABLE.replace('C', 'CX'));
    });

    test('does not take the caret back into a cell the user has left', async () => {
        const value = `Intro\n\n${TABLE}\n\nAfter`;
        const device = createDevice(value, {isLateParent: true, tableEditing: 'grid'});

        await device.press('row 2, column 1');
        device.batch(() => {
            device.type('X');
            device.tap('After', 2);
        });
        await device.press('Bold');

        expect(device.value()).toBe(`Intro\n\n${TABLE.replace('C', 'CX')}\n\nAf**text**ter`);
    });

    // Android moves the caret itself there, also in the plain input.
    (Platform.OS === 'ios' ? test : test.skip)('keeps the order of the characters typed at the end of the text above a table', () => {
        const value = `Intro\n\n${TABLE}`;
        const device = createDevice(value, {isLateParent: true, tableEditing: 'grid'});

        device.tap('Intro');
        device.type('XY');

        expect(device.value()).toBe(value.replace('Intro', 'IntroXY'));
    });
});

// iOS sends no selection event for a caret that is already there.
describe('a command goes to where the caret is', () => {
    const value = `Intro\n\n${TABLE}\n\nAfter`;

    test('after a tap at the end of another text', async () => {
        const device = createDevice(value, {tableEditing: 'grid'});

        device.tap('Intro', 2);
        device.tap('After');
        expect(device.lastReported()).toEqual({end: value.length, start: value.length});

        await device.press('Bold');
        expect(device.value()).toBe(`${value}**text**`);
    });

    test('after a tap at the end of the last text and a table button', async () => {
        const device = createDevice(value, {tableEditing: 'grid'});

        device.tap('After');
        await device.press('Add row');
        await device.press('Bold');

        expect(device.value()).toMatch(/After\*\*text\*\*$/);
    });

    test('after a cell was opened', async () => {
        const device = createDevice(value, {tableEditing: 'grid'});

        device.tap('Intro', 2);
        await device.press('row 2, column 1');
        await device.press('Bold');

        expect(device.value()).toBe(value.replace('C', 'C**text**'));
    });

    test.each<[boolean, DeviceOptions['caretEvent']]>([
        [false, 'before the focus'],
        [true, 'before the focus'],
        [true, 'after the focus'],
    ])('after Tab left the table (split: %s, caret %s)', async (isSplit, caretEvent) => {
        const device = createDevice(value, {caretEvent, isSplit, tableEditing: 'grid'});

        await device.press('row 2, column 2');
        device.type('\t');
        await device.press('Bold');

        expect(device.value()).toBe(`Intro\n\n${TABLE}\n\n**text**After`);
    });

    test('after "Edit as markdown", also while a text beside the table has the focus', async () => {
        const device = createDevice(value, {tableEditing: 'grid'});

        await device.press('row 2, column 1');
        await device.press('Edit table as markdown');
        await device.press('Bold');
        expect(device.value()).toBe(value.replace('C', '**text**C'));

        const other = createDevice(value, {tableEditing: 'grid'});

        await other.press('row 2, column 1');
        other.tap('Intro', 2);
        await other.press('Edit table as markdown');
        await other.press('Bold');
        expect(other.value()).toBe(value.replace('C', '**text**C'));
    });
});

describe.each(Platform.OS === 'ios' ? (['before the focus'] as const) : (['before the focus', 'after the focus'] as const))('a text input that gets the focus again, its caret reported %s,', caretEvent => {
    const value = `Intro\n\n${TABLE}\n\nAfter`;
    const rejectHash = (next: string, previous: string): string => (next.includes('#') ? previous : next);
    const wait = (): void => {
        renderer.act(() => {
            jest.advanceTimersByTime(150);
        });
    };

    beforeEach(() => {
        jest.useFakeTimers();
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    test('takes the command after a table was typed below its text and the keyboard was closed', async () => {
        const device = createDevice('', {caretEvent, isSplit: true, tableEditing: 'grid'});

        device.tap('');
        device.type(value);
        device.blur();
        wait();
        device.tap('Intro');
        await device.press('Bold');

        expect(device.value()).toBe(value.replace('Intro', 'Intro**text**'));
    });

    test.each([
        ['the parent', {transform: rejectHash}],
        ['maxLength', {maxLength: value.length}],
    ])('takes the command at the end of its text after %s refused a character', async (_name, options) => {
        const device = createDevice(value, {...options, caretEvent, isSplit: true, tableEditing: 'grid'});

        device.tap('Intro');
        device.type('#');
        wait();
        expect(device.lastReported()).toEqual({end: 5, start: 5});

        await device.press('Bold');
        expect(device.value()).toBe(value.replace('Intro', 'Intro**text**'));
    });

    test('writes a command above a table after an empty input refused a character', async () => {
        const device = createDevice(TABLE, {caretEvent, isSplit: true, tableEditing: 'grid', transform: rejectHash});

        device.tap('');
        device.type('#');
        wait();
        await device.press('Bold');

        expect([`**text**\n\n${TABLE}`, `${TABLE}\n\n**text**`]).toContain(device.value());
    });

    test('keeps the focus of the first tap beside a table shown as markdown', async () => {
        for (const isSplit of [true, false]) {
            const device = createDevice(value, {caretEvent, isSplit, tableEditing: 'grid'});

            await device.press('Edit table as markdown');
            device.blur();
            wait();
            device.tap(device.texts()[0]!, 2);
            wait();

            // The input keeps the whole text until it loses the focus.
            expect(device.show()).toMatch(/^In\[\]tro/);
            device.type('X');
            expect(device.value()).toBe(value.replace('Intro', 'InXtro'));
        }
    });

    test('takes the command at the end of its text while the screen renders all the time', async () => {
        const device = createDevice(value, {caretEvent, isSplit: true, tableEditing: 'grid', transform: rejectHash});

        device.tap('Intro');
        device.type('#');

        for (let index = 0; index < 10; index += 1) {
            renderer.act(() => {
                jest.advanceTimersByTime(50);
            });
            device.update({accessibilityLabel: `Render ${index}`});
        }

        await device.press('Bold');
        expect(device.value()).toBe(value.replace('Intro', 'Intro**text**'));
    });

    test.each([
        ['the parent takes over a part of', {transform: (next: string) => next.replace(/#+/, '')}, '######ab', 'Introab'],
        ['maxLength cuts', {maxLength: value.length + 2}, 'abcdefgh', 'Introab'],
    ])('takes the command at the end of its text after %s a pasted text', async (_name, options, pasted, expected) => {
        const device = createDevice(value, {...options, caretEvent, isSplit: true, tableEditing: 'grid'});

        device.tap('Intro');
        device.paste(pasted);
        wait();
        await device.press('Bold');

        expect(device.value()).toBe(value.replace('Intro', `${expected}**text**`));
    });

    test('takes the command where the focus is after a refused character and a tap into a cell at once', async () => {
        const device = createDevice(value, {caretEvent, isSplit: true, tableEditing: 'grid', transform: rejectHash});

        device.tap('Intro');
        wait();
        device.batch(() => {
            device.type('#');
            void device.press('row 2, column 1');
        });
        wait();
        await device.press('Bold');

        expect(device.value()).toBe(value.replace('Intro', 'Intro**text**'));
    });

    test('takes the next command in the same text after the parent put text in front', async () => {
        const device = createDevice(value, {caretEvent, isSplit: true, tableEditing: 'grid'});

        device.tap('After', 2);
        wait();
        await device.press('Bold');

        for (let index = 0; index < 6; index += 1) {
            device.edit(current => `prefix ${index} ${current}`);
            wait();
        }

        await device.press('Italic');
        expect(device.texts()[0]).toBe('prefix 5 prefix 4 prefix 3 prefix 2 prefix 1 prefix 0 Intro');
    });

    test('takes the command in the same text after the parent shortened the text in front', async () => {
        const long = 'A long introduction that the parent removes in one go, with so many words that the caret lies behind the end of the rest';
        const device = createDevice(`${long}\n\n| K |\n| --- |\n| M |\n\n${value.replace('Intro', 'Middle')}`, {caretEvent, isSplit: true, tableEditing: 'grid'});

        device.tap('Middle');
        wait();
        device.edit(current => current.replace(long, 'X'));
        wait();
        await device.press('Bold');

        expect(device.texts()).toEqual(['X', 'Middle**text**', 'After']);
    });

    test('takes the command after the parent put text in front', async () => {
        const device = createDevice(value, {caretEvent, isSplit: true, tableEditing: 'grid', transform: next => (next.startsWith('Hello') ? next : `Hello\n\n${next}`)});

        device.tap('After');
        device.type('X');
        wait();
        await device.press('Bold');

        expect(device.value()).toBe(`Hello\n\n${value.replace('After', 'AfterX**text**')}`);
    });

    test.each([
        ['row 2, column 1', 'Remove row', '| E**text** | 4 |'],
        ['row 1, column 1', 'Remove column', '| B**text** |'],
    ])('takes the command in the cell that takes the place of %s after "%s"', async (cell, button, expected) => {
        const device = createDevice('Intro\n\n| Name of it | B |\n| --- | --- |\n| Tomatoes | 2 |\n| E | 4 |\n| F | 5 |\n\nAfter', {caretEvent, tableEditing: 'grid'});

        await device.press(cell);
        wait();
        await device.press(button);
        wait();
        await device.press('Bold');

        expect(device.value()).toContain(expected);
        expect(device.value()).toContain('| ---');
        expect(device.value()).toContain('| 5 |');
    });

    test.each([
        ['undid the text in front', false, (): string => `Intro\n\n${TABLE}\n| D | 3 |\n\nAfter`],
        ['undid the text in front', true, (): string => `Intro\n\n${TABLE}\n| D | 3 |\n\nAfter`],
        ['put text in front', false, (current: string): string => `Pre\n\n${current}`],
        ['put text in front', true, (current: string): string => `Pre\n\n${current}`],
    ])('takes the command in the same cell after the parent %s (late parent: %s)', async (_label, isLateParent, change) => {
        const device = createDevice(`Intro\n\n${TABLE}\n| D | 3 |\n\nAfter`, {caretEvent, isLateParent, tableEditing: 'grid'});

        await device.press('row 2, column 1');
        device.type('typed');
        wait();
        await device.press('row 3, column 1');
        wait();
        device.edit(change);
        wait();
        await device.press('Bold');
        wait();

        expect(device.value()).toContain('\n| D**text** | 3 |\n\nAfter');
    });

    test('keeps the caret in the cell of a removed row when the parent commits the removal later', async () => {
        const device = createDevice('| Name of it | Amount |\n| --- | --- |\n| Tomatoes | 2 |\n| E | four |\n| F | 5 |', {caretEvent, isLateParent: true, tableEditing: 'grid'});

        await device.press('row 2, column 2');
        wait();
        await device.press('Remove row');
        wait();
        await device.press('Bold');
        wait();

        expect(device.value()).toMatch(/\| E \| f?(our)?\*\*text\*\*(our)? \|/);
    });

    test.each([
        ['behind', 5, ['Bold'], 'Hello**X**'],
        ['inside', 3, ['Bold'], 'Hel**X**lo'],
        ['inside', 3, ['Bold', 'Bold'], 'HelXlo'],
    ])('selects the placeholder of a command %s the text of a cell (%i, %j)', async (_label, offset, commands, expected) => {
        const device = createDevice(value.replace('C', 'Hello'), {caretEvent, isSplit: true, tableEditing: 'grid'});

        await device.press('row 2, column 1');
        device.select(offset, offset);

        for (const command of commands) {
            wait();
            await device.press(command);
        }

        wait();
        device.type('X');

        expect(device.value()).toBe(value.replace('C', expected));
    });

    test('puts a command into the cell also where the caret was before the text in front became shorter', async () => {
        const device = createDevice(`Hello\n\n${TABLE}`, {caretEvent, tableEditing: 'grid', toolbarItems: [{accessibilityLabel: 'Mark', action: {markdown: '§', type: 'insert'}, label: 'Mark'}]});

        await device.press('row 2, column 2');
        wait();
        device.edit(current => current.replace('Hello', 'Hell'));
        wait();
        await device.press('Mark');
        device.type('X');

        expect(device.value()).toBe(`Hell\n\n${TABLE.replace('2', '2§X')}`);
    });

    test('keeps its caret through another mode with autoFocus', () => {
        const device = createDevice(value, {autoFocus: true, caretEvent, isSplit: true, tableEditing: 'grid'});

        device.tap('After', 2);
        wait();
        device.switchMode('plaintext');
        wait();
        device.switchMode('wysiwyg');
        wait();
        device.type('Z');

        expect(device.value()).toBe(value.replace('After', 'AfZter'));
    });
});

test('a focus the native side refuses does not take the caret of a tap later on', () => {
    const now = jest.spyOn(Date, 'now');
    let isRefusing = false;
    const device = createDevice('one two', {mode: 'plaintext', refusesFocus: () => isRefusing});

    device.tap('one two', 3);
    isRefusing = true;
    now.mockReturnValue(1_000_000);
    device.switchMode('wysiwyg');
    isRefusing = false;
    now.mockReturnValue(1_010_000);
    device.tap('one two', 5);
    now.mockRestore();

    expect(device.show()).toBe('one t[]wo');
    expect(device.lastReported()).toEqual({end: 5, start: 5});
});

test('a command mounts only the styled lines it changes', async () => {
    const device = createDevice('**one**\n**two**\n**three**');
    const pieces = (): readonly object[] => device.tree.root.findAll(node => (node.type as unknown) === 'Text' && Boolean(node.props.style)).map(node => node.parent!.instance as object);

    device.tap('**one**\n**two**\n**three**');

    const before = pieces();

    device.select(0, 7);
    await device.press('Quote');

    const kept = pieces().filter(piece => before.includes(piece)).length;

    expect(device.value()).toContain('> **one**');
    // Android needs the changed text without styles first (see `MarkdownStyledTextInput`).
    expect(kept).toBeGreaterThanOrEqual(Platform.OS === 'android' ? 0 : 6);
});
