import React from 'react';
import {TextInput, View} from 'react-native';
import renderer from 'react-test-renderer';

import {findTables, MarkdownIslandInput, MarkdownStyledTextInput, MarkdownTableEditor, setTableCell} from '../src';
import type {MarkdownSelection} from '../src';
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

beforeEach(() => {
    (TextInput.prototype.focus as jest.Mock).mockClear();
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
    });
});
