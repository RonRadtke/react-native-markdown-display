import React from 'react';
import {StyleSheet, Text, TextInput} from 'react-native';
import renderer from 'react-test-renderer';

import {addTableColumn, addTableRow, findTables, MarkdownTableEditor, pasteTableCells, removeTableColumn, removeTableRow, setTableAlignment, setTableCell} from '../src';
import type {MarkdownSelection, MarkdownTableEditorProps} from '../src';
import * as tableModel from '../src/lib/editor/utils/tableModel';

const VALUE = 'Intro\n\n| Name | Ops |\n|:-----|----:|\n| C++  | 2 * 3 |\n\nOutro\n';

/** A parent that commits every change, like a controlled input's owner. */
const renderEditor = (props: Partial<MarkdownTableEditorProps> = {}, initial = VALUE): {changes: string[]; tree: renderer.ReactTestRenderer; value: () => string} => {
    const changes: string[] = [];
    let current = initial;
    const Parent = (): React.JSX.Element => {
        const [value, setValue] = React.useState(initial);

        current = value;

        return (
            <MarkdownTableEditor
                tableIndex={0}
                value={value}
                {...props}
                onChangeText={next => {
                    changes.push(next);
                    setValue(next);
                }}
            />
        );
    };
    let tree: renderer.ReactTestRenderer | undefined;

    renderer.act(() => {
        tree = renderer.create(<Parent />);
    });

    return {changes, tree: tree!, value: () => current};
};

const cell = (tree: renderer.ReactTestRenderer, row: number, column: number): renderer.ReactTestInstance => tree.root.find(node => node.props.accessibilityLabel === `row ${row}, column ${column}` && (typeof node.props.onPress === 'function' || node.type === TextInput));

const press = (node: renderer.ReactTestInstance): void => {
    renderer.act(() => {
        node.props.onPress();
    });
};

const input = (tree: renderer.ReactTestRenderer): renderer.ReactTestInstance => tree.root.findByType(TextInput);

const type = (tree: renderer.ReactTestRenderer, text: string): void => {
    renderer.act(() => {
        input(tree).props.onChangeText(text);
    });
};

const action = (tree: renderer.ReactTestRenderer, label: string): renderer.ReactTestInstance => tree.root.find(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function');

const textOf = (node: renderer.ReactTestInstance): string => node.children.map(child => (typeof child === 'string' ? child : textOf(child))).join('');

describe('MarkdownTableEditor', () => {
    test('renders the table as an accessible grid without a live input', () => {
        const {tree} = renderEditor();

        expect(tree.root.findAll(node => node.props.role === 'grid' && typeof node.type === 'string')).toHaveLength(1);
        expect(tree.root.findAll(node => node.props.role === 'row' && typeof node.type === 'string')).toHaveLength(2);
        expect(tree.root.findAll(node => node.props.role === 'columnheader' && typeof node.type === 'string').map(node => node.props.accessibilityLabel)).toEqual(['row 1, column 1', 'row 1, column 2']);
        expect(textOf(cell(tree, 2, 2))).toBe('2 * 3');
        expect(tree.root.findAllByType(TextInput)).toHaveLength(0);
        expect(tree.root).toBeAccessible();
    });

    test('edits one cell through one live input and keeps the other bytes', () => {
        const {tree, value} = renderEditor();

        press(cell(tree, 2, 1));
        expect(tree.root.findAllByType(TextInput)).toHaveLength(1);
        expect(input(tree).props.value).toBe('C++');

        type(tree, 'C++ | x');
        expect(value()).toBe(VALUE.replace('| C++  |', '| C++ \\| x  |'));
        // The input keeps the typed text; the source has the escaped pipe.
        expect(input(tree).props.value).toBe('C++ | x');

        type(tree, 'C++ | x ');
        expect(input(tree).props.value).toBe('C++ | x ');
        expect(value()).toBe(VALUE.replace('| C++  |', '| C++ \\| x  |'));
    });

    test('shows the inline styling of the cell markdown', () => {
        const {tree} = renderEditor({}, '| **b** | `c` |\n|---|---|\n');
        const bold = tree.root.find(node => node.type === Text && node.props.children === 'b');

        expect(StyleSheet.flatten(bold.props.style)).toMatchObject({fontWeight: '700'});
    });

    test('Enter moves down and adds a row in the last row', () => {
        const {tree, value} = renderEditor();

        press(cell(tree, 1, 2));
        renderer.act(() => {
            input(tree).props.onSubmitEditing();
        });
        expect(input(tree).props.accessibilityLabel).toBe('row 2, column 2');
        expect(value()).toBe(VALUE);

        renderer.act(() => {
            input(tree).props.onSubmitEditing();
        });
        expect(value()).toBe(addTableRow(VALUE, findTables(VALUE)[0]!, 2).value);
        expect(input(tree).props.accessibilityLabel).toBe('row 3, column 2');

        // A typed line break is Enter as well.
        type(tree, '\n');
        expect(input(tree).props.accessibilityLabel).toBe('row 4, column 2');
        expect(findTables(value())[0]!.rows).toHaveLength(4);
    });

    test('a typed tab moves right and Tab after the last cell exits', () => {
        const onExit = jest.fn();
        const {tree, value} = renderEditor({onExit});

        press(cell(tree, 1, 2));
        type(tree, 'Ops\t');
        expect(input(tree).props.accessibilityLabel).toBe('row 2, column 1');

        press(cell(tree, 2, 2));
        type(tree, '2 * 3\t');
        expect(onExit).toHaveBeenCalledWith('after');
        expect(value()).toBe(VALUE);
    });

    test('a paste with tabs and line breaks fills the grid', () => {
        const {tree, value} = renderEditor();

        press(cell(tree, 2, 1));
        type(tree, 'Rust\t1\tfast\nGo\t2\tok');
        expect(value()).toBe(pasteTableCells(VALUE, findTables(VALUE)[0]!, 1, 0, 'Rust\t1\tfast\nGo\t2\tok').value);
        expect(input(tree).props.value).toBe('Rust');
    });

    test.each([
        ['one\ntwo', 'one two'],
        ['12 Main St\r\nSpringfield\rUSA', '12 Main St Springfield USA'],
        ['line\n', 'line'],
        // One spreadsheet cell, copied on its own.
        ['"one\ntwo"', 'one two'],
        ['"say ""hi"""\r\n', 'say "hi"'],
        ['"one" "two"', '"one" "two"'],
        ['"one"\n"two"', '"one" "two"'],
    ])('a paste without a tab stays in its cell: %j', (pasted, expected) => {
        const initial = '| a | b |\n|---|---|\n| x | 1 |\n| below | 2 |\n';
        const {tree, value} = renderEditor({}, initial);

        press(cell(tree, 2, 1));
        type(tree, 'x ');
        type(tree, `x ${pasted}`);
        expect(value()).toBe(initial.replace('| x |', `| x ${expected} |`));
        expect(input(tree).props.accessibilityLabel).toBe('row 2, column 1');
        expect(input(tree).props.value).not.toMatch(/[\r\n]/);
    });

    test('a pasted range reads quoted spreadsheet cells', () => {
        const initial = '| a | b |\n|---|---|\n| x | 1 |\n| below | 2 |\n';
        const {tree, value} = renderEditor({}, initial);

        press(cell(tree, 2, 1));
        type(tree, 'x"line one\r\nline two"\t"say ""hi"""\r\nlast\t"quoted"');
        expect(findTables(value())[0]!.rows.map(row => row.cells.map(entry => entry.content))).toEqual([
            ['a', 'b'],
            ['xline one line two', 'say "hi"'],
            ['last', '"quoted"'],
        ]);
    });

    test('typing into a cell that holds a tab edits only that cell', () => {
        const initial = '| a\tb | c |\n|---|---|\n| 1 | 2 |\n';
        const {tree, value} = renderEditor({}, initial);

        press(cell(tree, 1, 1));
        expect(input(tree).props.value).toBe('a\tb');

        type(tree, 'a\tbx');
        expect(value()).toBe('| a\tbx | c |\n|---|---|\n| 1 | 2 |\n');
    });

    test('a paste at the caret keeps the text around it in the cell', () => {
        const initial = '| a\tb | c |\n|---|---|\n| 1 | 2 |\n';
        const {tree, value} = renderEditor({}, initial);

        press(cell(tree, 1, 1));
        // "X<TAB>Y" pasted between "a<TAB>" and "b".
        type(tree, 'a\tX\tYb');

        const table = findTables(value())[0]!;

        expect(table.alignments).toHaveLength(2);
        expect(table.rows.map(row => row.cells.map(entry => entry.content))).toEqual([
            ['a\tX', 'Yb'],
            ['1', '2'],
        ]);
    });

    test('a line break typed over a selection moves down and keeps both cells', () => {
        const initial = '| Name | Note |\n|---|---|\n| hello world | keep me |\n| below | x |\n';
        const {tree, value} = renderEditor({}, initial);

        press(cell(tree, 2, 1));
        // The web types Enter as a line break over the selection "lo wo".
        type(tree, 'hel\nrld');
        expect(value()).toBe(initial);
        expect(input(tree).props.accessibilityLabel).toBe('row 3, column 1');
        expect(input(tree).props.value).toBe('below');
    });

    test('applies a selection of the whole value to the live cell and keeps its own caret', () => {
        let setSelection: (selection: MarkdownSelection) => void = () => undefined;
        const Parent = (): React.JSX.Element => {
            const [value, setValue] = React.useState(VALUE);
            const [selection, setCurrent] = React.useState<MarkdownSelection>({end: 0, start: 0});

            setSelection = setCurrent;

            return <MarkdownTableEditor onChangeText={setValue} onSelectionChange={event => setCurrent(event.nativeEvent.selection)} selection={selection} tableIndex={0} value={value} />;
        };
        let tree: renderer.ReactTestRenderer | undefined;

        renderer.act(() => {
            tree = renderer.create(<Parent />);
        });
        press(cell(tree!, 2, 1));
        // The parent's selection lies outside the cell: the input keeps its native caret.
        expect(input(tree!).props.selection).toBeUndefined();

        renderer.act(() => {
            input(tree!).props.onSelectionChange({nativeEvent: {selection: {end: 3, start: 3}}});
        });
        type(tree!, 'C++ ');
        renderer.act(() => {
            input(tree!).props.onSelectionChange({nativeEvent: {selection: {end: 4, start: 4}}});
        });
        // The typed trailing space is not in the source; the caret stays behind it.
        expect(input(tree!).props.selection).toEqual({end: 4, start: 4});

        type(tree!, 'a | b');
        renderer.act(() => {
            input(tree!).props.onSelectionChange({nativeEvent: {selection: {end: 5, start: 5}}});
        });

        const start = findTables(tree!.root.findByType(MarkdownTableEditor).props.value)[0]!.rows[1]!.cells[0]!.start;

        // A selection set by the parent (a command) maps back over the escaped pipe.
        renderer.act(() => setSelection({end: start + 6, start: start + 5}));
        expect(input(tree!).props.value).toBe('a | b');
        expect(input(tree!).props.selection).toEqual({end: 5, start: 4});
    });

    test('a typed character after a trailing space keeps the caret where the input has it', () => {
        const Parent = (): React.JSX.Element => {
            const [value, setValue] = React.useState(VALUE);
            const [selection, setSelection] = React.useState<MarkdownSelection>({end: 0, start: 0});

            return <MarkdownTableEditor onChangeText={setValue} onSelectionChange={event => setSelection(event.nativeEvent.selection)} selection={selection} tableIndex={0} value={value} />;
        };
        let tree: renderer.ReactTestRenderer | undefined;
        const report = (caret: number): void => {
            renderer.act(() => {
                input(tree!).props.onSelectionChange({nativeEvent: {selection: {end: caret, start: caret}}});
            });
        };

        renderer.act(() => {
            tree = renderer.create(<Parent />);
        });
        press(cell(tree!, 2, 2));
        report(5);
        type(tree!, '2 * 3 ');
        report(6);
        // The pipe makes the space part of the source; the parent still has the caret reported before it.
        type(tree!, '2 * 3 |');
        expect(input(tree!).props.selection).toEqual({end: 6, start: 6});
    });

    test('a text a cell sent before it was left does not show in the next cell', () => {
        const {tree, value} = renderEditor();

        press(cell(tree, 2, 1));

        const {onChangeText} = input(tree).props;

        press(cell(tree, 2, 2));
        renderer.act(() => onChangeText('late'));

        expect(input(tree).props.value).toBe('2 * 3');
        expect(findTables(value())[0]!.rows[1]!.cells.map(({markdown}) => markdown)).toEqual(['late', '2 * 3']);
    });

    test('the actions edit rows, columns and alignment of the selected cell', () => {
        const table = findTables(VALUE)[0]!;
        const run = (label: string, expected: string): void => {
            const {tree, value} = renderEditor();

            press(cell(tree, 2, 1));
            renderer.act(() => {
                action(tree, label).props.onPress();
            });
            expect(value()).toBe(expected);
        };

        run('Add row', addTableRow(VALUE, table, 2).value);
        run('Add column', addTableColumn(VALUE, table, 1).value);
        run('Remove row', removeTableRow(VALUE, table, 1).value);
        run('Remove column', removeTableColumn(VALUE, table, 0).value);
        run('Change column alignment', setTableAlignment(VALUE, table, 0, 'center').value);
    });

    test('the remove actions wait for a selected cell', () => {
        const {changes, tree, value} = renderEditor();
        const states = (): boolean[][] => ['Remove row', 'Remove column'].map(label => [action(tree, label).props.disabled, action(tree, label).props.accessibilityState.disabled]);

        expect(states()).toEqual([
            [true, true],
            [true, true],
        ]);

        press(cell(tree, 2, 1));
        expect(states()).toEqual([
            [false, false],
            [false, false],
        ]);

        // The header cannot be removed.
        press(cell(tree, 1, 1));
        expect(states()).toEqual([
            [true, true],
            [false, false],
        ]);

        press(cell(tree, 2, 1));
        press(action(tree, 'Remove row'));
        expect(value()).toBe(removeTableRow(VALUE, findTables(VALUE)[0]!, 1).value);
        // The selected row is gone.
        expect(states()).toEqual([
            [true, true],
            [true, true],
        ]);
        expect(changes).toHaveLength(1);
    });

    test.each([
        ['Remove row', 'Remove row', '| A | B |\n|---|---|'],
        ['Remove row', 'Add row', '| A | B |\n|---|---|\n|  |  |'],
        ['Remove column', 'Remove column', '| A |\n|---|\n| 1 |'],
        ['Remove column', 'Add column', '| A |  |\n|---| --- |\n| 1 |'],
        ['Remove column', 'Change column alignment', '| A |\n|:---|\n| 1 |'],
    ])('two taps handled before the grid renders: %s, %s', (first, second, expected) => {
        const {tree, value} = renderEditor({}, '| A | B |\n|---|---|\n| 1 | 2 |');

        press(cell(tree, 2, 2));

        const buttons = [action(tree, first), action(tree, second)];

        renderer.act(() => buttons.forEach(button => button.props.onPress()));
        expect(value()).toBe(expected);
    });

    test('a text the cell of a removed row still sends does not reach the next row', () => {
        const {tree, value} = renderEditor({}, '| A |\n|---|\n| 1 |\n| 2 |');

        press(cell(tree, 2, 1));

        const live = input(tree);
        const button = action(tree, 'Remove row');

        renderer.act(() => {
            button.props.onPress();
            live.props.onChangeText('1x');
        });
        expect(value()).toBe('| A |\n|---|\n| 2 |');

        type(tree, '2y');
        expect(value()).toBe('| A |\n|---|\n| 2y |');
    });

    test('the action buttons are at least 44 high', () => {
        const {tree} = renderEditor({onEditAsMarkdown: jest.fn()});
        const buttons = tree.root.findAll(node => node.props.accessibilityRole === 'button' && typeof node.props.onPress === 'function');

        expect(buttons).toHaveLength(6);

        for (const button of buttons) {
            expect(StyleSheet.flatten(button.props.style).minHeight).toBeGreaterThanOrEqual(44);
        }
    });

    test('a failed edit is not committed', () => {
        const {changes, tree} = renderEditor();
        const failed = {status: 'failed', value: 'not the table'} as const;
        const spies = [jest.spyOn(tableModel, 'setTableCell').mockReturnValue(failed), jest.spyOn(tableModel, 'fillTableCells').mockReturnValue(failed), jest.spyOn(tableModel, 'addTableRow').mockReturnValue(failed)];

        try {
            press(cell(tree, 2, 1));
            type(tree, 'C++ x');
            // The cell shows the source again.
            expect(input(tree).props.value).toBe('C++');
            type(tree, 'C++a\tb');
            expect(input(tree).props.value).toBe('C++');
            press(action(tree, 'Add row'));
            // Enter in the last row stays in its cell.
            renderer.act(() => {
                input(tree).props.onSubmitEditing();
            });
            expect(input(tree).props.accessibilityLabel).toBe('row 2, column 1');
            expect(changes).toEqual([]);
        } finally {
            spies.forEach(spy => spy.mockRestore());
        }
    });

    test('an edit that would dissolve the table is refused', () => {
        const initial = '\n1. one\n> q|``\n --- |:---:\n';
        const {changes, tree} = renderEditor({}, initial);

        press(cell(tree, 1, 1));
        type(tree, '\\|\\');
        expect(changes).toEqual([]);
        expect(findTables(tree.root.findByType(MarkdownTableEditor).props.value)).toHaveLength(1);
    });

    test('reports the caret in offsets of the whole value', () => {
        const onSelectionChange = jest.fn();
        const {tree} = renderEditor({onSelectionChange});

        press(cell(tree, 2, 2));
        renderer.act(() => {
            input(tree).props.onSelectionChange({nativeEvent: {selection: {end: 5, start: 2}}});
        });
        expect(onSelectionChange.mock.calls[0]![0].nativeEvent.selection).toEqual({end: VALUE.indexOf('2 * 3') + 5, start: VALUE.indexOf('2 * 3') + 2});
    });

    test('offers "Edit as markdown" with the selected cell offset', () => {
        const onEditAsMarkdown = jest.fn();
        const {tree} = renderEditor({onEditAsMarkdown});

        press(cell(tree, 2, 2));
        renderer.act(() => {
            action(tree, 'Edit table as markdown').props.onPress();
        });
        expect(onEditAsMarkdown).toHaveBeenCalledWith(VALUE.indexOf('2 * 3'));
    });

    test('resets the input text when the source changes from outside', () => {
        const {tree, value} = renderEditor();

        press(cell(tree, 2, 1));
        type(tree, 'C++ ');
        expect(input(tree).props.value).toBe('C++ ');

        const edit = setTableCell(value(), findTables(value())[0]!, 1, 0, 'Rust');

        renderer.act(() => {
            tree.root.findByType(MarkdownTableEditor).props.onChangeText(edit.value);
        });
        expect(input(tree).props.value).toBe('Rust');
    });

    test('is read-only when not editable', () => {
        const {tree} = renderEditor({editable: false});

        expect(cell(tree, 1, 1).props.disabled).toBe(true);
        expect(tree.root.findAll(node => node.props.accessibilityLabel === 'Add row')).toHaveLength(0);
    });

    test('renders nothing for a missing table', () => {
        const {tree} = renderEditor({tableIndex: 1});

        expect(tree.toJSON()).toBeNull();
    });
});
