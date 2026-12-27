import {Platform} from 'react-native';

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
