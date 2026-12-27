import React from 'react';
import {Text, TextInput, View} from 'react-native';
import renderer from 'react-test-renderer';

import {findTables, MarkdownIslandInput, MarkdownStyledTextInput, MarkdownTableEditor, setTableCell} from '../src';
import type {MarkdownSelection} from '../src';
import {MAX_GRID_CELLS} from '../src/lib/editor/MarkdownIslandInput';
import * as tableModel from '../src/lib/editor/utils/tableModel';

const TABLE = '| Name | Ops |\n|:-----|----:|\n| C++  | 2 * 3 |';
const VALUE = `Intro\n\n${TABLE}\n\nOutro\n`;

interface Harness {
    selection: () => MarkdownSelection;
    tree: renderer.ReactTestRenderer;
    value: () => string;
}

/** A parent that owns value and selection, as `MarkdownTextInput` and `MarkdownEditor` do. */
const renderIslands = (initial: string, initialSelection: MarkdownSelection = {end: initial.length, start: initial.length}, extra: Partial<React.ComponentProps<typeof MarkdownIslandInput>> = {}): Harness => {
    let currentValue = initial;
    let currentSelection = initialSelection;
    const Parent = (): React.JSX.Element => {
        const [value, setValue] = React.useState(initial);
        const [selection, setSelection] = React.useState(initialSelection);

        currentValue = value;
        currentSelection = selection;

        return <MarkdownIslandInput onChangeText={setValue} onSelectionChange={event => setSelection(event.nativeEvent.selection)} selection={selection} value={value} {...extra} />;
    };
    let tree: renderer.ReactTestRenderer | undefined;

    renderer.act(() => {
        tree = renderer.create(<Parent />);
    });

    return {selection: () => currentSelection, tree: tree!, value: () => currentValue};
};

const prose = (tree: renderer.ReactTestRenderer): renderer.ReactTestInstance[] => tree.root.findAllByType(MarkdownStyledTextInput);

const childText = (node: renderer.ReactTestInstance): string => node.children.map(child => (typeof child === 'string' ? child : childText(child))).join('');

const act = (callback: () => void): void => {
    renderer.act(callback);
};

/** The mocked `TextInput.focus` is shared by all instances; its contexts tell which inputs were focused. */
const focusedInputs = (): jest.Mock['mock']['contexts'] => (TextInput.prototype.focus as jest.Mock).mock.contexts;

const cellButton = (tree: renderer.ReactTestRenderer, label: string, grid = 0): renderer.ReactTestInstance => tree.root.findAllByType(MarkdownTableEditor)[grid]!.find(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function');

/** The prose input mounted with this native instance; undefined once it is unmounted. */
const mounted = (tree: renderer.ReactTestRenderer, instance: object): renderer.ReactTestInstance | undefined => prose(tree).find(input => input.findByType(TextInput).instance === instance);

const focusProse = (tree: renderer.ReactTestRenderer, index: number): object => {
    act(() => prose(tree)[index]!.props.onFocus({nativeEvent: {}}));

    return prose(tree)[index]!.findByType(TextInput).instance;
};

/** Types characters at the end of the prose input with this instance, with the events a native input sends. */
const typeInto = (tree: renderer.ReactTestRenderer, instance: object, text: string): void => {
    for (const character of text) {
        const typed = `${mounted(tree, instance)!.props.value}${character}`;

        act(() => mounted(tree, instance)!.props.onChangeText(typed));
        expect(mounted(tree, instance)?.props.value).toBe(typed);
        act(() => mounted(tree, instance)!.props.onSelectionChange({nativeEvent: {selection: {end: typed.length, start: typed.length}}}));
        expect(mounted(tree, instance)!.props.selection).toEqual({end: typed.length, start: typed.length});
    }
};

const setValue = (tree: renderer.ReactTestRenderer, value: string): void => act(() => tree.root.findByType(MarkdownIslandInput).props.onChangeText(value));

beforeEach(() => {
    jest.useFakeTimers();
    (TextInput.prototype.focus as jest.Mock).mockClear();
});

afterEach(() => {
    jest.useRealTimers();
});

describe('MarkdownIslandInput', () => {
    test('renders exactly one styled input when the value has no table', () => {
        const onContentSizeChange = jest.fn();
        const {tree} = renderIslands('# Title\n\n- **item**', {end: 3, start: 3}, {onContentSizeChange, placeholder: 'Message'});
        const [input] = prose(tree);

        expect(tree.root.children[0]!.children[0]).toBe(input);
        expect(prose(tree)).toHaveLength(1);
        expect(input!.props).toMatchObject({onContentSizeChange, placeholder: 'Message', selection: {end: 3, start: 3}, value: '# Title\n\n- **item**'});
        expect(tree.root.findAllByType(View).filter(node => node.props.role === 'grid')).toHaveLength(0);
    });

    test('splits the value into prose inputs and a table island', () => {
        const {tree} = renderIslands(VALUE);

        expect(prose(tree).map(input => input.props.value)).toEqual(['Intro', 'Outro\n']);
        expect(tree.root.findAllByType(MarkdownTableEditor)).toHaveLength(1);
        expect(childText(tree.root.findAllByType(TextInput)[0]!)).toBe('Intro');
    });

    test('splices prose edits into the whole value and keeps the table bytes', () => {
        const {tree, value} = renderIslands(VALUE);

        act(() => prose(tree)[1]!.props.onChangeText('Outro and **more**\n'));
        expect(value()).toBe(`Intro\n\n${TABLE}\n\nOutro and **more**\n`);

        act(() => prose(tree)[0]!.props.onChangeText('Intro text'));
        expect(value()).toBe(`Intro text\n\n${TABLE}\n\nOutro and **more**\n`);
    });

    test('reports and receives selections in offsets of the whole value', () => {
        const {selection, tree} = renderIslands(VALUE, {end: 2, start: 2});
        const outroStart = VALUE.indexOf('Outro');

        expect(prose(tree).map(input => input.props.selection)).toEqual([
            {end: 2, start: 2},
            {end: 6, start: 6},
        ]);

        act(() => prose(tree)[1]!.props.onSelectionChange({nativeEvent: {selection: {end: 5, start: 1}}}));
        expect(selection()).toEqual({end: outroStart + 5, start: outroStart + 1});
        expect(prose(tree).map(input => input.props.selection)).toEqual([
            {end: 5, start: 5},
            {end: 5, start: 1},
        ]);
    });

    test('shows a table as source while the caret is inside it', () => {
        const {tree} = renderIslands(VALUE, {end: VALUE.indexOf('C++'), start: VALUE.indexOf('C++')});

        expect(prose(tree)).toHaveLength(1);
        expect(tree.root.findAllByType(MarkdownTableEditor)).toHaveLength(0);
    });

    test('keeps a table typed by hand as source until its input loses focus', () => {
        const {tree} = renderIslands('Intro');
        const typed = 'Intro\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n';
        const original = prose(tree)[0]!.instance;

        act(() => prose(tree)[0]!.props.onFocus({nativeEvent: {}}));
        act(() => prose(tree)[0]!.props.onChangeText(typed));
        act(() => prose(tree)[0]!.props.onSelectionChange({nativeEvent: {selection: {end: typed.length, start: typed.length}}}));

        expect(prose(tree)).toHaveLength(1);
        expect(prose(tree)[0]!.instance).toBe(original);
        expect(tree.root.findAllByType(MarkdownTableEditor)).toHaveLength(0);

        act(() => prose(tree)[0]!.props.onBlur({nativeEvent: {}}));
        expect(tree.root.findAllByType(MarkdownTableEditor)).toHaveLength(1);
        expect(prose(tree).map(input => input.props.value)).toEqual(['Intro', '']);
    });

    test('keeps the focused prose input mounted while islands change elsewhere', () => {
        const {tree} = renderIslands(VALUE, {end: 1, start: 1});
        const outro = prose(tree)[1]!.instance;

        act(() => prose(tree)[1]!.props.onFocus({nativeEvent: {}}));
        act(() => prose(tree)[1]!.props.onChangeText('Outro\n\n| x |\n|---|\n\nend\n'));

        expect(prose(tree)[1]!.instance).toBe(outro);
        expect(tree.root.findAllByType(MarkdownTableEditor)).toHaveLength(1);
    });

    test('edits cells through the island and keeps it while the cell reports its caret', () => {
        const {tree, value} = renderIslands(VALUE, {end: 1, start: 1});
        const cell = tree.root.find(node => node.props.accessibilityLabel === 'row 2, column 1' && typeof node.props.onPress === 'function');

        act(() => cell.props.onPress());

        const input = tree.root.findByType(MarkdownTableEditor).findByType(TextInput);

        act(() => input.props.onFocus({nativeEvent: {}}));
        act(() => input.props.onSelectionChange({nativeEvent: {selection: {end: 1, start: 1}}}));
        act(() => tree.root.findByType(MarkdownTableEditor).findByType(TextInput).props.onChangeText('C++ | x'));

        expect(value()).toBe(setTableCell(VALUE, findTables(VALUE)[0]!, 1, 0, 'C++ | x').value);
        expect(tree.root.findAllByType(MarkdownTableEditor)).toHaveLength(1);
    });

    test('"Edit as markdown" turns the island into source with the caret in the cell', () => {
        const {tree} = renderIslands(VALUE, {end: 1, start: 1});

        act(() => tree.root.find(node => node.props.accessibilityLabel === 'row 2, column 2' && typeof node.props.onPress === 'function').props.onPress());
        act(() => tree.root.find(node => node.props.accessibilityLabel === 'Edit table as markdown' && typeof node.props.onPress === 'function').props.onPress());

        const [input] = prose(tree);
        const caret = VALUE.indexOf('2 * 3');

        expect(prose(tree)).toHaveLength(1);
        expect(input!.props.selection).toEqual({end: caret, start: caret});
        expect(focusedInputs()).toContain(input!.findByType(TextInput).instance);
    });

    test('a row added above the caret does not put the caret into the table', () => {
        const {tree, value} = renderIslands(`Intro\n\n${TABLE}\n\nOutro`);

        // The parent starts with the caret at the end of the value, and no input has reported one.
        act(() => cellButton(tree, 'Add row').props.onPress());
        expect(value()).toBe(`Intro\n\n${TABLE}\n|  |  |\n\nOutro`);
        expect(tree.root.findAllByType(MarkdownTableEditor)).toHaveLength(1);
        act(() => cellButton(tree, 'Add row').props.onPress());
        expect(prose(tree).map(input => input.props.value)).toEqual(['Intro', 'Outro']);
    });

    test('the reported caret moves with a table edited above it', () => {
        const {selection, tree, value} = renderIslands(`${TABLE}\n\nMid\n\n${TABLE}\n\nOutro`);
        const outro = focusProse(tree, 2);

        act(() => mounted(tree, outro)!.props.onSelectionChange({nativeEvent: {selection: {end: 3, start: 2}}}));
        // A button takes no focus on native platforms.
        act(() => cellButton(tree, 'Add row').props.onPress());
        expect(value().slice(selection().start, selection().end)).toBe('t');
        expect(mounted(tree, outro)!.props.selection).toEqual({end: 3, start: 2});

        // The blur event comes first; the second table must still be there for the focus event of its cell.
        act(() => cellButton(tree, 'row 2, column 1', 1).props.onPress());
        act(() => mounted(tree, outro)!.props.onBlur({nativeEvent: {}}));
        expect(tree.root.findAllByType(MarkdownTableEditor)[1]!.findAllByType(TextInput)).toHaveLength(1);

        // A caret above the edited table stays.
        const mid = focusProse(tree, 1);

        act(() => mounted(tree, mid)!.props.onSelectionChange({nativeEvent: {selection: {end: 1, start: 1}}}));

        const caret = selection();

        act(() => cellButton(tree, 'Add row', 1).props.onPress());
        expect(selection()).toEqual(caret);
    });

    test.each([
        ['Add column', TABLE],
        ['Change column alignment', TABLE],
        ['Remove column', TABLE],
        // The last cell ends with the table.
        ['Add row', 'Name | Ops\n---|---\nC++ | 23'],
    ])('the caret keeps its place in its cell: %s', (action, table) => {
        const {selection, tree, value} = renderIslands(`Intro\n\n${table}\n\nOutro`);

        act(() => cellButton(tree, action === 'Remove column' ? 'row 2, column 1' : 'row 2, column 2').props.onPress());

        const cell = tree.root.findByType(MarkdownTableEditor).findByType(TextInput);

        act(() => cell.props.onFocus({nativeEvent: {}}));
        act(() => cell.props.onSelectionChange({nativeEvent: {selection: {end: 2, start: 1}}}));

        const cells = (): string[] => findTables(value())[0]!.rows[1]!.cells.map(({markdown, start}) => (selection().start - start === 1 && selection().end - start === 2 ? 'caret' : markdown));

        act(() => cellButton(tree, action).props.onPress());
        // Removing a column selects the one after it.
        expect(cells()).toEqual(action === 'Remove column' ? ['caret'] : ['C++', 'caret']);
    });

    test('adds a blank line when typed text would join a table', () => {
        const {tree, value} = renderIslands(TABLE, {end: 0, start: 0});

        expect(prose(tree).map(input => input.props.value)).toEqual(['', '']);

        act(() => prose(tree)[1]!.props.onChangeText('after'));
        expect(value()).toBe(`${TABLE}\n\nafter`);

        act(() => prose(tree)[0]!.props.onChangeText('before'));
        expect(value()).toBe(`before\n\n${TABLE}\n\nafter`);
    });

    test('Tab after the last cell focuses the prose after the table', () => {
        const {tree} = renderIslands(VALUE, {end: 1, start: 1});

        act(() => tree.root.find(node => node.props.accessibilityLabel === 'row 2, column 2' && typeof node.props.onPress === 'function').props.onPress());
        act(() => tree.root.findByType(MarkdownTableEditor).findByType(TextInput).props.onChangeText('2 * 3\t'));

        expect(focusedInputs()).toEqual([prose(tree)[1]!.findByType(TextInput).instance]);
    });
    test('Tab after the last cell puts the caret at the start of the prose after the table', () => {
        const {tree} = renderIslands(VALUE, {end: 1, start: 1});

        act(() => tree.root.find(node => node.props.accessibilityLabel === 'row 2, column 2' && typeof node.props.onPress === 'function').props.onPress());
        act(() => tree.root.findByType(MarkdownTableEditor).findByType(TextInput).props.onChangeText('2 * 3\t'));

        expect(prose(tree)[1]!.props.selection).toEqual({end: 0, start: 0});
        expect(focusedInputs()).toContain(prose(tree)[1]!.findByType(TextInput).instance);
    });

    test('leaving a grid before its first cell puts the caret at the end of the prose before it', () => {
        const {tree} = renderIslands(VALUE, {end: VALUE.length, start: VALUE.length});

        act(() => tree.root.find(node => node.props.accessibilityLabel === 'row 1, column 1' && typeof node.props.onPress === 'function').props.onPress());
        act(() => tree.root.findByType(MarkdownTableEditor).findByType(TextInput).props.onSelectionChange({nativeEvent: {selection: {end: 0, start: 0}}}));
        act(() => tree.root.findByType(MarkdownTableEditor).props.onExit('before'));

        expect(prose(tree)[0]!.props.selection).toEqual({end: 5, start: 5});
        expect(focusedInputs()).toContain(prose(tree)[0]!.findByType(TextInput).instance);
    });

    test('Enter in the last row keeps the grid and moves its input to the new row', () => {
        const {tree, value} = renderIslands(VALUE, {end: 1, start: 1});

        act(() => tree.root.find(node => node.props.accessibilityLabel === 'row 2, column 1' && typeof node.props.onPress === 'function').props.onPress());

        const cell = tree.root.findByType(MarkdownTableEditor).findByType(TextInput);

        act(() => cell.props.onFocus({nativeEvent: {}}));
        act(() => cell.props.onSelectionChange({nativeEvent: {selection: {end: 3, start: 3}}}));
        act(() => tree.root.findByType(MarkdownTableEditor).findByType(TextInput).props.onSubmitEditing());

        expect(findTables(value())[0]!.rows).toHaveLength(3);
        expect(tree.root.findAllByType(MarkdownTableEditor)).toHaveLength(1);
        expect(tree.root.findByType(MarkdownTableEditor).findByType(TextInput).props.accessibilityLabel).toBe('row 3, column 1');
    });

    test('a grid stays bound to its table when a table before it disappears', () => {
        const value = 'Intro\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nMid\n\n| c | d |\n|---|---|\n| 3 | 4 |\n\nOutro';
        const {tree, value: current} = renderIslands(value, {end: 1, start: 1});
        const outro = prose(tree)[2]!.findByType(TextInput).instance;

        act(() => tree.root.findAllByType(MarkdownTableEditor)[0]!.find(node => node.props.accessibilityLabel === 'row 1, column 2' && typeof node.props.onPress === 'function').props.onPress());

        const cell = tree.root.findAllByType(MarkdownTableEditor)[0]!.findByType(TextInput);

        act(() => cell.props.onFocus({nativeEvent: {}}));
        act(() => cell.props.onSelectionChange({nativeEvent: {selection: {end: 1, start: 1}}}));
        // A command turns the first table's header into a heading: the first table is gone.
        act(() => tree.root.findByType(MarkdownIslandInput).props.onChangeText(current().replace('| a | b |', '# | a | b |')));

        const grids = tree.root.findAllByType(MarkdownTableEditor);

        expect(grids).toHaveLength(1);
        expect(grids[0]!.findAllByType(TextInput)).toHaveLength(0);
        expect(prose(tree).map(input => input.props.value)).toEqual(['Intro\n\n# | a | b |\n|---|---|\n| 1 | 2 |\n\nMid', 'Outro']);
        expect(prose(tree)[1]!.findByType(TextInput).instance === outro).toBe(true);
    });

    test('a keystroke reads the tables once and draws only the grid whose table changed', () => {
        const blocks = Array.from({length: 5}, (_entry, index) => `Text ${index}\n\n| a${index} | b |\n|---|---|\n| 1 | 2 |\n\n`).join('');
        const {tree, value} = renderIslands(`${blocks}End`, {end: 0, start: 0});
        const cellProps = (grid: number): object => tree.root.findAllByType(MarkdownTableEditor)[grid]!.find(node => node.props.accessibilityLabel === 'row 2, column 1' && typeof node.props.onPress === 'function').props;
        const before = [0, 1, 2, 3, 4].map(cellProps);
        const findSpy = jest.spyOn(tableModel, 'findTables');

        try {
            act(() => prose(tree)[5]!.props.onChangeText('End!'));
            expect(value()).toBe(`${blocks}End!`);
            // The island and the blank-line check read the tables; the grids reuse them.
            expect(findSpy.mock.calls.filter(([source]) => source === value()).length).toBeLessThanOrEqual(2);
        } finally {
            findSpy.mockRestore();
        }

        // Unchanged grids keep their rendered cells, also when a change before them moves their offsets.
        act(() => prose(tree)[0]!.props.onChangeText('Text 0 and more'));
        expect([0, 1, 2, 3, 4].map(grid => cellProps(grid) === before[grid])).toEqual([true, true, true, true, true]);

        act(() => tree.root.findAllByType(MarkdownTableEditor)[2]!.find(node => node.props.accessibilityLabel === 'row 2, column 2' && typeof node.props.onPress === 'function').props.onPress());
        act(() => tree.root.findAllByType(MarkdownTableEditor)[2]!.findByType(TextInput).props.onChangeText('2x'));
        expect(value()).toBe(`Text 0 and more${blocks.slice('Text 0'.length).replace('| a2 | b |\n|---|---|\n| 1 | 2 |', '| a2 | b |\n|---|---|\n| 1 | 2x |')}End!`);
        expect([0, 1, 2, 3, 4].map(grid => cellProps(grid) === before[grid])).toEqual([true, true, false, true, true]);
    });

    test('maxLength limits the whole value, not each input', () => {
        const {tree, value} = renderIslands(VALUE, {end: 1, start: 1}, {maxLength: VALUE.length + 3});

        expect(tree.root.findAllByType(TextInput).map(input => input.props.maxLength)).toEqual([undefined, undefined]);

        // What a change inserts is cut to the room left, as TextInput's maxLength does.
        act(() => prose(tree)[1]!.props.onChangeText('Outro and more\n'));
        expect(value()).toBe(`Intro\n\n${TABLE}\n\nOutro an\n`);

        // A cell edit that does not fit is rejected; the cell shows the source again.
        act(() => tree.root.find(node => node.props.accessibilityLabel === 'row 2, column 1' && typeof node.props.onPress === 'function').props.onPress());
        act(() => tree.root.findByType(MarkdownTableEditor).findByType(TextInput).props.onChangeText('C++x'));
        expect(value()).toBe(`Intro\n\n${TABLE}\n\nOutro an\n`);
        expect(tree.root.findByType(MarkdownTableEditor).findByType(TextInput).props.value).toBe('C++');

        // Deleting still works.
        act(() => prose(tree)[1]!.props.onChangeText('Outro\n'));
        expect(value()).toBe(VALUE);
    });

    test('the forwarded ref follows the focused input', () => {
        const ref = React.createRef<TextInput>();
        const {tree} = renderIslands(VALUE, {end: 1, start: 1}, {ref});
        const first = prose(tree)[0]!.findByType(TextInput).instance;

        expect(ref.current === first).toBe(true);

        act(() => tree.root.find(node => node.props.accessibilityLabel === 'row 2, column 1' && typeof node.props.onPress === 'function').props.onPress());

        const cell = tree.root.findByType(MarkdownTableEditor).findByType(TextInput);

        act(() => cell.props.onFocus({nativeEvent: {}}));
        expect(ref.current === cell.instance).toBe(true);

        // The cell loses focus and its input unmounts: the ref falls back to the first input.
        act(() => cell.props.onBlur({nativeEvent: {}}));
        expect(ref.current === first).toBe(true);

        act(() => prose(tree)[1]!.props.onFocus({nativeEvent: {}}));
        expect(ref.current === prose(tree)[1]!.findByType(TextInput).instance).toBe(true);
    });

    test('a line break typed at the edge of a prose input stays in that input', () => {
        const {tree, value} = renderIslands(VALUE, {end: 2, start: 2});

        act(() => prose(tree)[0]!.props.onFocus({nativeEvent: {}}));
        act(() => prose(tree)[0]!.props.onChangeText('Intro\n'));

        expect(value()).toBe(`Intro\n\n\n${TABLE}\n\nOutro\n`);
        expect(prose(tree)[0]!.props.value).toBe('Intro\n');
    });

    test('the grid keeps an island until a prose input reports its caret', () => {
        const {tree} = renderIslands(VALUE, {end: 1, start: 1});

        act(() => tree.root.find(node => node.props.accessibilityLabel === 'row 2, column 1' && typeof node.props.onPress === 'function').props.onPress());

        const cell = tree.root.findByType(MarkdownTableEditor).findByType(TextInput);

        act(() => cell.props.onFocus({nativeEvent: {}}));
        act(() => cell.props.onSelectionChange({nativeEvent: {selection: {end: 1, start: 1}}}));
        act(() => cell.props.onBlur({nativeEvent: {}}));
        // Focus reaches the prose input before its caret does.
        act(() => prose(tree)[1]!.props.onFocus({nativeEvent: {}}));
        expect(tree.root.findAllByType(MarkdownTableEditor)).toHaveLength(1);

        act(() => prose(tree)[1]!.props.onSelectionChange({nativeEvent: {selection: {end: 0, start: 0}}}));
        expect(tree.root.findAllByType(MarkdownTableEditor)).toHaveLength(1);
    });

    test.each([{editable: false}, {readOnly: true}])('%p locks the grids', props => {
        const {tree, value} = renderIslands(VALUE, {end: 1, start: 1}, props);
        const grid = tree.root.findByType(MarkdownTableEditor);

        expect(grid.findAll(node => node.props.accessibilityLabel === 'row 2, column 1' && typeof node.props.onPress === 'function').map(node => node.props.disabled)).toEqual([true]);
        expect(grid.findAll(node => node.props.accessibilityRole === 'button')).toHaveLength(0);
        expect(prose(tree).map(input => [input.props.editable, input.props.readOnly])).toEqual([
            [props.editable, props.readOnly],
            [props.editable, props.readOnly],
        ]);
        expect(value()).toBe(VALUE);
    });

    test('readOnly closes the live cell', () => {
        let setReadOnly: (readOnly: boolean) => void = () => undefined;
        const Parent = (): React.JSX.Element => {
            const [readOnly, setCurrent] = React.useState(false);

            setReadOnly = setCurrent;

            return <MarkdownIslandInput onChangeText={() => undefined} readOnly={readOnly} selection={{end: 1, start: 1}} value={VALUE} />;
        };
        let tree: renderer.ReactTestRenderer | undefined;

        act(() => {
            tree = renderer.create(<Parent />);
        });
        act(() => tree!.root.find(node => node.props.accessibilityLabel === 'row 2, column 1' && typeof node.props.onPress === 'function').props.onPress());
        expect(tree!.root.findByType(MarkdownTableEditor).findAllByType(TextInput)).toHaveLength(1);

        act(() => setReadOnly(true));
        expect(tree!.root.findByType(MarkdownTableEditor).findAllByType(TextInput)).toHaveLength(0);

        // An input mounted again would take the focus from wherever it is by now.
        act(() => setReadOnly(false));
        expect(tree!.root.findByType(MarkdownTableEditor).findAllByType(TextInput)).toHaveLength(0);
        expect(cellButton(tree!, 'Remove row').props.disabled).toBe(false);
    });

    describe('while a prose input is focused', () => {
        const SECOND = '| c | d |\n|---|---|\n| 3 | 4 |';
        const TWO = `Intro\n\n${TABLE}\n\nMid\n\n${SECOND}\n\nOutro`;

        test.each(['```js\nx\n```', '~~~\nx\n~~~', '<!-- a\nb -->'])('%j typed above the only table keeps the input, its caret and the grid', typed => {
            const {tree, value} = renderIslands(VALUE, {end: 5, start: 5});
            const grid = cellButton(tree, 'row 2, column 1').instance;
            const intro = focusProse(tree, 0);

            typeInto(tree, intro, `\n\n${typed}`);

            expect(value()).toBe(`Intro\n\n${typed}\n\n${TABLE}\n\nOutro\n`);
            expect(cellButton(tree, 'row 2, column 1').instance).toBe(grid);
            expect(prose(tree).map(input => input.props.value)).toEqual([`Intro\n\n${typed}`, 'Outro\n']);
            expect(focusedInputs()).toEqual([]);

            act(() => mounted(tree, intro)!.props.onBlur({nativeEvent: {}}));
            expect(prose(tree).map(input => input.props.value)).toEqual([`Intro\n\n${typed}`, 'Outro\n']);
            expect(tree.root.findAllByType(MarkdownTableEditor)).toHaveLength(1);
        });

        test.each([
            ['the whole text', {end: VALUE.length, start: 0}],
            ['a cell', {end: 33, start: 32}],
            ['another input', {end: 2, start: 2}],
        ])('a selection the parent sets to %s stays', (_name, chosen) => {
            const {selection, tree} = renderIslands(VALUE);
            const outro = focusProse(tree, 1);

            act(() => mounted(tree, outro)!.props.onSelectionChange({nativeEvent: {selection: {end: 5, start: 5}}}));
            act(() => tree.root.findByType(MarkdownIslandInput).props.onSelectionChange({nativeEvent: {selection: chosen}}));
            act(() => {
                jest.advanceTimersByTime(500);
            });

            expect(selection()).toEqual(chosen);
        });

        test('a fence typed between two tables stays in its input', () => {
            const {tree, value} = renderIslands(TWO, {end: 1, start: 1});
            const mid = focusProse(tree, 1);

            typeInto(tree, mid, '\n```js\nx');
            expect(prose(tree).map(input => input.props.value)).toEqual(['Intro', 'Mid\n```js\nx', 'Outro']);
            expect(tree.root.findAllByType(MarkdownTableEditor)).toHaveLength(2);

            typeInto(tree, mid, '\n```');
            expect(value()).toBe(TWO.replace('Mid', 'Mid\n```js\nx\n```'));
        });

        test('an open fence takes the tables after it when its input is left', () => {
            jest.useFakeTimers();

            try {
                const {tree, value} = renderIslands(VALUE, {end: 5, start: 5});
                const intro = focusProse(tree, 0);

                typeInto(tree, intro, '\n```');
                act(() => mounted(tree, intro)!.props.onBlur({nativeEvent: {}}));
                act(() => {
                    jest.runAllTimers();
                });

                expect(tree.root.findAllByType(MarkdownTableEditor)).toHaveLength(0);
                expect(prose(tree).map(input => input.props.value)).toEqual([value()]);
                expect(value()).toBe(`Intro\n\`\`\`\n\n${TABLE}\n\nOutro\n`);
            } finally {
                jest.useRealTimers();
            }
        });

        test('a cell tapped below an open fence hands its focus to the source the table becomes', () => {
            const {tree, value} = renderIslands(VALUE, {end: 5, start: 5});
            const intro = focusProse(tree, 0);

            typeInto(tree, intro, '\n```');
            act(() => cellButton(tree, 'row 2, column 1').props.onPress());

            const cell = tree.root.findByType(MarkdownTableEditor).findByType(TextInput);

            act(() => mounted(tree, intro)!.props.onBlur({nativeEvent: {}}));
            jest.mocked(TextInput.prototype.focus).mockClear();
            act(() => cell.props.onFocus({nativeEvent: {}}));

            expect(prose(tree).map(input => input.props.value)).toEqual([value()]);
            expect(prose(tree)[0]!.props.selection).toEqual({end: value().indexOf(TABLE), start: value().indexOf(TABLE)});
            expect(jest.mocked(TextInput.prototype.focus).mock.contexts).toEqual([prose(tree)[0]!.findByType(TextInput).instance]);
        });

        test('the input the focus moves to stays mounted although an open fence takes the table before it', () => {
            jest.useFakeTimers();

            try {
                const {tree, value} = renderIslands(VALUE, {end: 5, start: 5});
                const outro = prose(tree)[1]!.findByType(TextInput).instance;
                const intro = focusProse(tree, 0);

                typeInto(tree, intro, '\n```');
                // The native focus is in the second input already; its event follows the blur of the first one.
                act(() => mounted(tree, intro)!.props.onBlur({nativeEvent: {}}));
                expect(mounted(tree, outro)).toBeDefined();
                act(() => mounted(tree, outro)!.props.onFocus({nativeEvent: {}}));
                act(() => {
                    jest.runAllTimers();
                });
                expect(mounted(tree, outro)?.props.value).toBe('Outro\n');

                typeInto(tree, outro, 'x');
                expect(value()).toBe(`Intro\n\`\`\`\n\n${TABLE}\n\nOutro\nx`);
                expect(prose(tree).map(input => input.props.value)).toEqual([`Intro\n\`\`\`\n\n${TABLE}`, 'Outro\nx']);
            } finally {
                jest.useRealTimers();
            }
        });

        test('a grid below an open fence still edits its table', () => {
            const {tree, value} = renderIslands(VALUE, {end: 5, start: 5});
            const intro = focusProse(tree, 0);

            typeInto(tree, intro, '\n```');
            // A button takes no focus on native platforms.
            act(() => cellButton(tree, 'Add row').props.onPress());
            expect(value()).toBe(`Intro\n\`\`\`\n\n${TABLE}\n|  |  |\n\nOutro\n`);
            expect(mounted(tree, intro)?.props.value).toBe('Intro\n```');
        });

        test('a source table in the input can lose and regain its delimiter row', () => {
            const {tree, value} = renderIslands(TWO, {end: 1, start: 1});

            act(() => cellButton(tree, 'row 2, column 1').props.onPress());
            act(() => cellButton(tree, 'Edit table as markdown').props.onPress());

            const input = focusProse(tree, 0);
            const text: string = mounted(tree, input)!.props.value;

            expect(text).toBe(`Intro\n\n${TABLE}\n\nMid`);

            for (const next of [text.replace('|:-----|----:|', '|:-----|'), text.replace('|:-----|----:|', ''), text.replace('\n|:-----|----:|', ''), text]) {
                act(() => mounted(tree, input)!.props.onChangeText(next));
                expect(mounted(tree, input)?.props.value).toBe(next);
                expect(prose(tree)).toHaveLength(2);
                expect(value()).toBe(TWO.replace(text, next));
            }

            act(() => mounted(tree, input)!.props.onSelectionChange({nativeEvent: {selection: {end: 0, start: 0}}}));
            act(() => mounted(tree, input)!.props.onBlur({nativeEvent: {}}));
            expect(prose(tree).map(entry => entry.props.value)).toEqual(['Intro', 'Mid', 'Outro']);
        });

        test('"Edit as markdown" of another table keeps its caret when the input loses the focus', () => {
            const {tree, value} = renderIslands(TWO, {end: 1, start: 1});
            const intro = focusProse(tree, 0);

            // The button takes no focus; the effect moves it from the first input to the source of the second table.
            act(() => cellButton(tree, 'Edit table as markdown', 1).props.onPress());
            expect(focusedInputs()).toContain(prose(tree)[1]!.findByType(TextInput).instance);
            act(() => mounted(tree, intro)!.props.onBlur({nativeEvent: {}}));

            const caret = `Mid\n\n${SECOND}`.indexOf('4');

            expect(prose(tree).map(input => input.props.value)).toEqual(['Intro', `Mid\n\n${SECOND}\n\nOutro`]);
            expect(prose(tree)[1]!.props.selection).toEqual({end: caret, start: caret});

            // Leaving the source before it reports a caret does not bring the focus back.
            const source = focusProse(tree, 1);

            act(() => mounted(tree, source)!.props.onBlur({nativeEvent: {}}));
            jest.mocked(TextInput.prototype.focus).mockClear();
            setValue(tree, `${value()}!`);
            expect(focusedInputs()).toEqual([]);
        });

        test('two tables do not merge when the text between them is deleted', () => {
            const initial = `${TABLE}\n# Mid\n${SECOND}`;
            const {tree, value} = renderIslands(initial, {end: 0, start: 0});
            const mid = focusProse(tree, 1);

            for (const next of ['# Mi', '#M', '#', '', 'x']) {
                act(() => mounted(tree, mid)!.props.onChangeText(next));
                expect(mounted(tree, mid)?.props.value).toBe(next);
                expect(findTables(value()).map(table => value().slice(table.start, table.end))).toEqual([TABLE, SECOND]);
            }
        });

        test('a fence directly before a table adds no blank line', () => {
            const {tree, value} = renderIslands(`Intro\n${TABLE}`, {end: 5, start: 5});
            const intro = focusProse(tree, 0);

            typeInto(tree, intro, '\n```\nx\n```');
            expect(value()).toBe(`Intro\n\`\`\`\nx\n\`\`\`\n${TABLE}`);
        });

        test('a value replaced from outside keeps the input mounted', () => {
            const {tree} = renderIslands(TWO, {end: 1, start: 1}, {placeholder: 'Message'});
            const mid = focusProse(tree, 1);

            typeInto(tree, mid, '!');
            // A sent message is cleared while the keyboard stays open.
            setValue(tree, '');
            expect(prose(tree)).toHaveLength(1);
            expect(mounted(tree, mid)!.props).toMatchObject({placeholder: 'Message', value: ''});

            typeInto(tree, mid, 'Hi');
            setValue(tree, VALUE);
            expect(prose(tree)).toHaveLength(1);
            expect(mounted(tree, mid)!.props.value).toBe(VALUE);

            act(() => mounted(tree, mid)!.props.onSelectionChange({nativeEvent: {selection: {end: 0, start: 0}}}));
            act(() => mounted(tree, mid)!.props.onBlur({nativeEvent: {}}));
            expect(prose(tree).map(input => input.props.value)).toEqual(['Intro', 'Outro\n']);
        });

        test('an input focused again right away keeps its text', () => {
            jest.useFakeTimers();

            try {
                const {tree} = renderIslands(VALUE, {end: 5, start: 5});
                const intro = focusProse(tree, 0);

                typeInto(tree, intro, '\n```');
                act(() => mounted(tree, intro)!.props.onBlur({nativeEvent: {}}));
                act(() => mounted(tree, intro)!.props.onFocus({nativeEvent: {}}));
                act(() => {
                    jest.runAllTimers();
                });
                expect(mounted(tree, intro)?.props.value).toBe('Intro\n```');
            } finally {
                jest.useRealTimers();
            }
        });

        test('the focus can move to text that appeared directly beside the input', () => {
            const {tree, value} = renderIslands(TWO, {end: 1, start: 1});
            const mid = focusProse(tree, 1);

            setValue(tree, value().replace('C++ ', 'Rust').replace('2 * 3 |', '2 * 3 |\n\nNew'));

            const added = prose(tree)[1]!.findByType(TextInput).instance;

            act(() => mounted(tree, mid)!.props.onBlur({nativeEvent: {}}));
            act(() => mounted(tree, added)!.props.onFocus({nativeEvent: {}}));
            expect(mounted(tree, added)?.props.value).toBe('New');
        });

        test('changes from outside around the input leave its text alone', () => {
            const {tree, value} = renderIslands(TWO, {end: 1, start: 1});
            const mid = focusProse(tree, 1);

            typeInto(tree, mid, '\n```');
            setValue(tree, value().replace('Intro', 'A longer intro').replace('C++ ', 'Rust'));
            expect(prose(tree).map(input => input.props.value)).toEqual(['A longer intro', 'Mid\n```', 'Outro']);
            setValue(tree, value().replace('Outro', 'End').replace('| 3 | 4 |', '| 5 | 6 |'));
            expect(prose(tree).map(input => input.props.value)).toEqual(['A longer intro', 'Mid\n```', 'End']);
            expect(tree.root.findAllByType(MarkdownTableEditor)).toHaveLength(2);

            // Both tables disappear: the text around the input is shown next to it.
            setValue(tree, value().replace('|:-----|----:|\n', ''));
            setValue(tree, value().replace('|---|---|\n', ''));
            expect(tree.root.findAllByType(MarkdownTableEditor)).toHaveLength(0);
            expect(prose(tree).map(input => input.props.value)).toEqual(['A longer intro\n\n| Name | Ops |\n| Rust | 2 * 3 |', 'Mid\n```', '| c | d |\n| 5 | 6 |\n\nEnd']);
            expect(mounted(tree, mid)?.props.value).toBe('Mid\n```');

            // So is text that appears between a changed table and the input.
            const other = renderIslands(TWO, {end: 1, start: 1});
            const input = focusProse(other.tree, 1);

            setValue(other.tree, other.value().replace('C++ ', 'Rust').replace('2 * 3 |', '2 * 3 |\n\nNew'));
            expect(prose(other.tree).map(entry => entry.props.value)).toEqual(['Intro', 'New', 'Mid', 'Outro']);
            expect(mounted(other.tree, input)?.props.value).toBe('Mid');
        });

        test('random typing never remounts the input or changes the text around it', () => {
            let seed = 11;
            const random = (count: number): number => {
                seed = (seed * 1103515245 + 12345) % 2147483648;

                return Math.floor((seed / 2147483648) * count);
            };
            const keys = ['a', ' ', '\n', '\n\n', '|', '```', '```\n', '~~~\n', '#', '- ', '> ', '    ', '<!--', '-->', '<pre>\n', '---\n', '| a | b |\n|---|---|\n', ''];
            const starts = ['', '\n', 'Intro\n\n', '- item\n', '> quote\n\n', '```\ncode\n```\n'];
            const middles = ['\n\n', '\n# Mid\n', '\n\nMid\n\n', '\n\n```\ncode\n```\n\n'];

            for (let run = 0; run < 60; run += 1) {
                const initial = `${starts[random(starts.length)]!}${TABLE}${middles[random(middles.length)]!}${SECOND}${starts[random(starts.length)]!.replace(/^(?=.)/, '\n\n')}`;
                const {tree, value} = renderIslands(run % 3 === 0 ? initial.replace(/\n/g, '\r\n') : initial, {end: 0, start: 0});
                const index = random(3);

                if (prose(tree).length !== 3) {
                    continue;
                }

                const around = prose(tree).map(input => input.props.value as string);
                const focused = focusProse(tree, index);

                for (let step = 0; step < 6; step += 1) {
                    const text: string = mounted(tree, focused)!.props.value;
                    const at = random(text.length + 1);
                    const key = keys[random(keys.length)]!;
                    const typed = key === '' ? text.slice(0, at) + text.slice(at + 3) : text.slice(0, at) + key + text.slice(at);

                    act(() => mounted(tree, focused)!.props.onChangeText(typed));
                    around[index] = typed;
                    expect(prose(tree).map(input => input.props.value)).toEqual(around);
                    expect(mounted(tree, focused)?.props.value).toBe(typed);
                    expect(tree.root.findAllByType(MarkdownTableEditor)).toHaveLength(2);
                    // Only blank lines may be added around the typed text.
                    expect(value().replace(/[\r\n]/g, '')).toBe([around[0], TABLE, around[1], SECOND, around[2]].join('').replace(/[\r\n]/g, ''));
                }

                act(() => tree.unmount());
            }

            expect(focusedInputs()).toEqual([]);
        });
    });

    test('a cell tapped in one grid leaves the grid with the last reported caret alone', () => {
        const {tree} = renderIslands(`${TABLE}\n\nMid\n\n| c |\n|---|\n|  |`, {end: 0, start: 0});

        act(() => cellButton(tree, 'row 2, column 1').props.onPress());

        const cell = tree.root.findAllByType(MarkdownTableEditor)[0]!.findByType(TextInput);

        act(() => cell.props.onFocus({nativeEvent: {}}));
        act(() => cell.props.onSelectionChange({nativeEvent: {selection: {end: 1, start: 1}}}));
        act(() => cell.props.onBlur({nativeEvent: {}}));
        // An empty cell may get the focus without a selection event.
        act(() => cellButton(tree, 'row 2, column 1', 1).props.onPress());
        act(() => tree.root.findAllByType(MarkdownTableEditor)[1]!.findByType(TextInput).props.onFocus({nativeEvent: {}}));

        expect(tree.root.findAllByType(MarkdownTableEditor)).toHaveLength(2);
    });

    describe('input props', () => {
        const cellProps = {autoCapitalize: 'none', autoCorrect: false, inputAccessoryViewID: 'bar', keyboardAppearance: 'dark', keyboardType: 'email-address', maxFontSizeMultiplier: 1.5, returnKeyType: 'next', selectionColor: 'red', spellCheck: false} as const;

        test('the live cell takes the keyboard and appearance props', () => {
            const {tree} = renderIslands(VALUE, {end: 1, start: 1}, cellProps);
            const text = cellButton(tree, 'row 2, column 1').findByType(Text);

            // The cells without an input scale their text like the live one.
            expect(text.props.maxFontSizeMultiplier).toBe(1.5);

            act(() => cellButton(tree, 'row 2, column 1').props.onPress());
            expect(tree.root.findByType(MarkdownTableEditor).findByType(TextInput).props).toMatchObject(cellProps);
            expect(prose(tree)[1]!.props).toMatchObject(cellProps);
        });

        test('a changed prop reaches the grids', () => {
            let setSpellCheck: (spellCheck: boolean) => void = () => undefined;
            const Parent = (): React.JSX.Element => {
                const [spellCheck, setCurrent] = React.useState(true);

                setSpellCheck = setCurrent;

                return <MarkdownIslandInput onChangeText={() => undefined} selection={{end: 1, start: 1}} spellCheck={spellCheck} value={VALUE} />;
            };
            let tree: renderer.ReactTestRenderer | undefined;

            act(() => {
                tree = renderer.create(<Parent />);
            });
            act(() => cellButton(tree!, 'row 2, column 1').props.onPress());
            act(() => setSpellCheck(false));
            expect(tree!.root.findByType(MarkdownTableEditor).findByType(TextInput).props.spellCheck).toBe(false);
        });

        test('onKeyPress hears the keys of the live cell', () => {
            const first = jest.fn();
            const second = jest.fn();
            const event = {nativeEvent: {key: 'a'}};
            const handlers = [first, second];
            let update: () => void = () => undefined;
            const Parent = (): React.JSX.Element => {
                const [index, setIndex] = React.useState(0);

                update = () => setIndex(1);

                return <MarkdownIslandInput onChangeText={() => undefined} onKeyPress={handlers[index]!} selection={{end: 1, start: 1}} value={VALUE} />;
            };
            let tree: renderer.ReactTestRenderer | undefined;

            act(() => {
                tree = renderer.create(<Parent />);
            });
            act(() => cellButton(tree!, 'row 2, column 1').props.onPress());
            act(() => tree!.root.findByType(MarkdownTableEditor).findByType(TextInput).props.onKeyPress(event));
            expect(first.mock.calls).toEqual([[event]]);

            act(() => update());
            act(() => tree!.root.findByType(MarkdownTableEditor).findByType(TextInput).props.onKeyPress(event));
            expect(second.mock.calls).toEqual([[event]]);
            expect(first).toHaveBeenCalledTimes(1);
        });

        test('identifying props stay on the first prose input', () => {
            const ids = {accessibilityLabel: 'Message', 'aria-label': 'Message', id: 'message', nativeID: 'message', testID: 'message'};
            const none = {accessibilityLabel: undefined, 'aria-label': undefined, id: undefined, nativeID: undefined, testID: undefined};
            const pick = (input: renderer.ReactTestInstance): object => Object.fromEntries(Object.keys(ids).map(name => [name, input.props[name]]));
            const {tree} = renderIslands(VALUE, {end: 1, start: 1}, ids);

            expect(prose(tree).map(pick)).toEqual([ids, none]);

            setValue(tree, 'No table');
            expect(prose(tree).map(pick)).toEqual([ids]);
        });
    });

    test('a ref callback called with null, as React 18 does, releases the cell input', () => {
        const ref = React.createRef<TextInput>();
        const {tree} = renderIslands(`${VALUE}\n${TABLE}\n`, {end: 1, start: 1}, {ref});
        const first = prose(tree)[0]!.findByType(TextInput).instance;
        const refOf = (grid: number): React.RefCallback<TextInput> => tree.root.findAllByType(MarkdownTableEditor)[grid]!.find(node => typeof node.props.inputRef === 'function').props.inputRef;

        act(() => cellButton(tree, 'row 2, column 1').props.onPress());

        const cell = tree.root.findAllByType(MarkdownTableEditor)[0]!.findByType(TextInput).instance;

        expect(ref.current === cell).toBe(true);
        // React 18 ignores a returned cleanup and logs an error for it.
        expect(refOf(0)(cell)).toBeUndefined();
        act(() => {
            refOf(0)(null);
        });
        expect(ref.current === first).toBe(true);

        // The next grid's input mounts before the input of the grid the focus leaves is gone.
        act(() => {
            refOf(0)(cell);
        });
        act(() => cellButton(tree, 'row 2, column 2', 1).props.onPress());

        const next = tree.root.findAllByType(MarkdownTableEditor)[1]!.findByType(TextInput).instance;

        act(() => {
            refOf(0)(null);
        });
        expect(ref.current === next).toBe(true);
    });

    test('runs the cleanup of a React 19 callback ref when it points to another input', () => {
        const calls: string[] = [];
        const ref = (instance: TextInput | null): (() => void) => {
            calls.push(instance ? 'attach' : 'null');

            return () => calls.push('cleanup');
        };
        const {tree} = renderIslands(VALUE, {end: 1, start: 1}, {ref});

        expect(calls).toEqual(['attach']);

        act(() => cellButton(tree, 'row 2, column 1').props.onPress());
        expect(calls).toEqual(['attach', 'cleanup', 'attach']);

        act(() => tree.unmount());
        expect(calls.filter(call => call === 'null')).toEqual([]);
        expect(calls.filter(call => call === 'attach')).toHaveLength(calls.filter(call => call === 'cleanup').length);
    });

    test('a table above the cell limit stays source', () => {
        const table = (rows: number): string => ['| a | b | c | d | e |', '|---|---|---|---|---|', ...Array.from({length: rows - 1}, (_, row) => `| ${row} | x | x | x | x |`)].join('\n');
        const doc = (rows: number): string => `Intro\n\n${table(rows)}\n\nOutro`;
        const grids = (tree: renderer.ReactTestRenderer): number => tree.root.findAllByType(MarkdownTableEditor).length;

        // 5 columns, the header row counts.
        expect(MAX_GRID_CELLS % 5).toBe(0);

        const above = renderIslands(doc(MAX_GRID_CELLS / 5 + 1), {end: 0, start: 0});

        expect(grids(above.tree)).toBe(0);
        expect(prose(above.tree).map(input => input.props.value)).toEqual([above.value()]);

        // A grid that grows above the limit stays one until its cell is left.
        const {tree, value} = renderIslands(doc(MAX_GRID_CELLS / 5), {end: 0, start: 0});

        expect(grids(tree)).toBe(1);
        act(() => cellButton(tree, 'row 2, column 1').props.onPress());

        const live = tree.root.findByType(MarkdownTableEditor).findByType(TextInput);

        act(() => live.props.onFocus({nativeEvent: {}}));
        act(() => cellButton(tree, 'Add row').props.onPress());
        expect(findTables(value())[0]!.rows).toHaveLength(MAX_GRID_CELLS / 5 + 1);
        expect(grids(tree)).toBe(1);

        const outro = focusProse(tree, 1);

        act(() => prose(tree)[1]!.props.onSelectionChange({nativeEvent: {selection: {end: 0, start: 0}}}));
        expect(grids(tree)).toBe(0);
        expect(mounted(tree, outro)?.props.value).toBe('Outro');

        jest.useFakeTimers();

        try {
            act(() => prose(tree)[1]!.props.onBlur({nativeEvent: {}}));
            act(() => {
                jest.runAllTimers();
            });
            expect(prose(tree).map(input => input.props.value)).toEqual([value()]);
        } finally {
            jest.useRealTimers();
        }
    });

    test('autoFocus applies to the first mount only', () => {
        const {tree} = renderIslands('Hi', {end: 2, start: 2}, {autoFocus: true});
        const typed = `Hi\n\n${TABLE}\n`;

        expect(prose(tree)[0]!.props.autoFocus).toBe(true);

        focusProse(tree, 0);
        act(() => prose(tree)[0]!.props.onChangeText(typed));
        act(() => prose(tree)[0]!.props.onSelectionChange({nativeEvent: {selection: {end: typed.length, start: typed.length}}}));
        // The mounted input keeps the prop: a change before the native view exists would cancel its focus.
        expect(prose(tree)[0]!.props.autoFocus).toBe(true);

        act(() => prose(tree)[0]!.props.onBlur({nativeEvent: {}}));
        expect(tree.root.findAllByType(MarkdownTableEditor)).toHaveLength(1);
        expect(prose(tree).map(input => Boolean(input.props.autoFocus))).toEqual([false, false]);

        // Back to one plain input.
        setValue(tree, 'Hi');
        expect(prose(tree).map(input => Boolean(input.props.autoFocus))).toEqual([false]);
    });
});
