import React from 'react';
import {StyleSheet, Text, TextInput} from 'react-native';
import renderer from 'react-test-renderer';

import {EditorToolbar, findTables, MarkdownEditor, MarkdownIslandInput, MarkdownStyledTextContext, MarkdownStyledTextInput, MarkdownTableEditor, setTableCell} from '../src';
import type {MarkdownEditorMode, MarkdownTextInputCommandPayload} from '../src';

const findPressableByLabel = (
    tree: renderer.ReactTestRenderer,
    label: string,
): renderer.ReactTestInstance =>
    tree.root.find(
        (node) =>
            node.props.accessibilityLabel === label &&
            typeof node.props.onPress === 'function',
    );

const renderEditor = (
    props: Partial<React.ComponentProps<typeof MarkdownEditor>> = {},
): {onChangeText: jest.Mock; tree: renderer.ReactTestRenderer} => {
    const onChangeText = jest.fn();
    let tree: renderer.ReactTestRenderer | undefined;

    renderer.act(() => {
        tree = renderer.create(
            <MarkdownEditor onChangeText={onChangeText} value="" {...props} />,
        );
    });

    if (!tree) {
        throw new Error('Failed to render MarkdownEditor');
    }

    return {onChangeText, tree};
};

describe('MarkdownEditor', () => {
    test.each<MarkdownEditorMode>(['plaintext', 'wysiwyg'])('pending commands preserve intervening edits in %s', async (mode) => {
        let resolvePayload: (payload: MarkdownTextInputCommandPayload | null) => void = () => {};
        const pendingPayload = new Promise<MarkdownTextInputCommandPayload | null>((resolve) => { resolvePayload = resolve; });
        const resolveCommandPayload = () => pendingPayload;
        const {tree, onChangeText} = renderEditor({mode, value: 'Hello', resolveCommandPayload});
        let pendingCommand: Promise<void> | undefined;

        renderer.act(() => { pendingCommand = tree.root.findByType(EditorToolbar).props.onCommand('link'); });
        renderer.act(() => {
            tree.update(<MarkdownEditor mode={mode} value="Hello!" onChangeText={onChangeText} resolveCommandPayload={resolveCommandPayload} />);
        });
        await renderer.act(async () => {
            resolvePayload({command: 'link', link: {url: 'https://example.com'}});
            await pendingCommand;
        });

        expect(onChangeText.mock.calls[0]?.[0]).toContain('!');
    });

    test('clamps the selection after an external value change', async () => {
        const {tree, onChangeText} = renderEditor({mode: 'wysiwyg', value: 'Hello world'});
        renderer.act(() => {
            tree.root.findByType(TextInput).props.onSelectionChange({nativeEvent: {selection: {start: 2, end: 8}}});
        });
        renderer.act(() => {
            tree.update(<MarkdownEditor mode="wysiwyg" value="Hi" onChangeText={onChangeText} />);
        });
        await renderer.act(async () => { await tree.root.findByType(EditorToolbar).props.onCommand('bold'); });

        // The stale range is clamped to a caret at the end of the new value.
        expect(onChangeText).toHaveBeenCalledWith('Hi**text**');
    });

    test.each([{editable: false}, {readOnly: true}])('disables commands and custom actions with %s', async (props) => {
        const {tree, onChangeText} = renderEditor({mode: 'wysiwyg', value: 'Hello', ...props});
        const bold = findPressableByLabel(tree, 'Bold');
        expect(bold.props.disabled).toBe(true);
        await renderer.act(async () => {
            bold.props.onPress();
            await tree.root.findByType(EditorToolbar).props.onCommand('bold');
            tree.root.findByType(EditorToolbar).props.onAction({type: 'insert', markdown: '!'});
        });

        expect(onChangeText).not.toHaveBeenCalled();
    });

    test.each(['disabled', 'unmounted'])('does not apply a pending command after the editor is %s', async (change) => {
        let resolvePayload: (payload: MarkdownTextInputCommandPayload | null) => void = () => {};
        const pendingPayload = new Promise<MarkdownTextInputCommandPayload | null>((resolve) => { resolvePayload = resolve; });
        const {tree, onChangeText} = renderEditor({value: 'Hello', resolveCommandPayload: () => pendingPayload});
        let pendingCommand: Promise<void> | undefined;
        renderer.act(() => { pendingCommand = tree.root.findByType(EditorToolbar).props.onCommand('bold'); });
        renderer.act(() => {
            if (change === 'disabled') {
                tree.update(<MarkdownEditor editable={false} value="Hello" onChangeText={onChangeText} />);
            } else {
                tree.unmount();
            }
        });
        await renderer.act(async () => {
            resolvePayload({command: 'bold'});
            await pendingCommand;
        });

        expect(onChangeText).not.toHaveBeenCalled();
    });

    test('keeps the selection when the parent changes the controlled mode', () => {
        const {tree, onChangeText} = renderEditor({mode: 'plaintext', value: '**Hello** world'});
        renderer.act(() => {
            tree.root.findByType(TextInput).props.onSelectionChange({nativeEvent: {selection: {start: 2, end: 7}}});
        });
        renderer.act(() => {
            tree.update(<MarkdownEditor mode="wysiwyg" value="**Hello** world" onChangeText={onChangeText} />);
        });
        expect(tree.root.findByType(TextInput).props.selection).toEqual({start: 2, end: 7});
        expect(tree.root.findAllByType(MarkdownStyledTextInput)).toHaveLength(1);
        renderer.act(() => {
            tree.update(<MarkdownEditor mode="plaintext" value="**Hello** world" onChangeText={onChangeText} />);
        });
        expect(tree.root.findByType(TextInput).props.selection).toEqual({start: 2, end: 7});
        expect(tree.root.findAllByType(MarkdownStyledTextInput)).toHaveLength(0);
    });

    test('uses the resolved command in rich mode', async () => {
        const {tree, onChangeText} = renderEditor({mode: 'wysiwyg', value: 'Hello', resolveCommandPayload: () => ({command: 'italic'})});
        renderer.act(() => {
            tree.root.findByType(TextInput).props.onSelectionChange({nativeEvent: {selection: {start: 0, end: 5}}});
        });
        await renderer.act(async () => { await tree.root.findByType(EditorToolbar).props.onCommand('bold'); });

        expect(onChangeText).toHaveBeenCalledWith('_Hello_');
    });

    test('wraps the caret with markers in plain-text mode', async () => {
        const {onChangeText, tree} = renderEditor({value: ''});

        await renderer.act(async () => {
            findPressableByLabel(tree, 'Bold').props.onPress();
        });

        expect(onChangeText).toHaveBeenCalledWith('**text**');
    });

    test('formats the display selection in wysiwyg mode', async () => {
        const {onChangeText, tree} = renderEditor({
            mode: 'wysiwyg',
            value: 'Hello',
        });

        const input = tree.root.findByType(TextInput);

        renderer.act(() => {
            input.props.onSelectionChange({
                nativeEvent: {selection: {end: 5, start: 0}},
            });
        });

        await renderer.act(async () => {
            findPressableByLabel(tree, 'Bold').props.onPress();
        });

        expect(onChangeText).toHaveBeenCalledWith('**Hello**');
    });

    test('renders the mode toggle and reports mode changes', () => {
        const onModeChange = jest.fn();
        const {tree} = renderEditor({onModeChange});

        renderer.act(() => {
            findPressableByLabel(tree, 'Rich text').props.onPress();
        });

        expect(onModeChange).toHaveBeenCalledWith('wysiwyg');
    });

    test.each<MarkdownEditorMode>(['plaintext', 'wysiwyg'])('continues a list on Enter and places the caret after the marker in %s', (mode) => {
        const {tree, onChangeText} = renderEditor({mode, value: '- item'});
        const input = (): renderer.ReactTestInstance => tree.root.findByType(TextInput);

        renderer.act(() => { input().props.onSelectionChange({nativeEvent: {selection: {start: 6, end: 6}}}); });
        renderer.act(() => { input().props.onChangeText('- item\n'); });
        expect(onChangeText).toHaveBeenLastCalledWith('- item\n- ');

        renderer.act(() => {
            tree.update(<MarkdownEditor mode={mode} value="- item\n- " onChangeText={onChangeText} />);
        });
        // A late native caret event for the raw Enter keystroke is ignored once.
        renderer.act(() => { input().props.onSelectionChange({nativeEvent: {selection: {start: 7, end: 7}}}); });
        expect(input().props.selection).toEqual({start: 9, end: 9});

        renderer.act(() => { input().props.onSelectionChange({nativeEvent: {selection: {start: 7, end: 7}}}); });
        expect(input().props.selection).toEqual({start: 7, end: 7});
    });

    test('passes typed text through unchanged in rich mode', () => {
        const {tree, onChangeText} = renderEditor({mode: 'wysiwyg', value: ''});
        const typed = 'snake_case_name and 2 * 3 * 4 and C++ and **bold**';

        renderer.act(() => { tree.root.findByType(TextInput).props.onChangeText(typed); });

        expect(onChangeText).toHaveBeenCalledWith(typed);
    });

    test.each<MarkdownEditorMode>(['plaintext', 'wysiwyg'])('highlights the formats at the caret in %s', (mode) => {
        const {tree} = renderEditor({mode, value: '## A **bold** word'});

        renderer.act(() => { tree.root.findByType(TextInput).props.onSelectionChange({nativeEvent: {selection: {start: 9, end: 9}}}); });

        expect(tree.root.findByType(EditorToolbar).props.activeCommands).toEqual(new Set(['bold', 'heading-two']));
    });

    test('passes styling options to the rich input', () => {
        const formatStyles = {syntax: {color: 'red'}};
        const {tree} = renderEditor({colorScheme: 'dark', formatStyles, mode: 'wysiwyg', underline: true, value: '++u++'});
        const styledRuns = tree.root.findAll(node => node.type === Text && node.props.children === '++');

        expect(styledRuns.length).toBe(2);
        expect(StyleSheet.flatten(styledRuns[0]!.props.style)).toMatchObject({color: 'red'});
    });

    test.each<MarkdownEditorMode>(['plaintext', 'wysiwyg'])('uses a dark surface for colorScheme dark in %s', (mode) => {
        const {tree} = renderEditor({colorScheme: 'dark', mode, value: 'x'});

        expect(StyleSheet.flatten(tree.root.findByType(TextInput).props.style)).toMatchObject({backgroundColor: '#1B1F24', color: '#E4E7EB'});
    });

    test('falls back to an outer MarkdownStyledTextContext', () => {
        let tree: renderer.ReactTestRenderer | undefined;

        renderer.act(() => {
            tree = renderer.create(
                <MarkdownStyledTextContext.Provider value={{formatStyles: {syntax: {color: 'red'}}, underline: true}}>
                    <MarkdownEditor mode="wysiwyg" onChangeText={jest.fn()} value="++u++" />
                </MarkdownStyledTextContext.Provider>,
            );
        });

        const markers = tree!.root.findAll(node => node.type === Text && node.props.children === '++');

        expect(StyleSheet.flatten(markers[0]!.props.style)).toMatchObject({color: 'red'});
    });
    describe('tableEditing', () => {
        const TABLE_VALUE = 'Intro\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nOutro';

        test('keeps tables as styled source by default', () => {
            const {tree} = renderEditor({mode: 'wysiwyg', value: TABLE_VALUE});

            expect(tree.root.findAllByType(MarkdownIslandInput)).toHaveLength(0);
            expect(tree.root.findAllByType(MarkdownTableEditor)).toHaveLength(0);
        });

        test('edits tables as grids with tableEditing="grid"', () => {
            const {tree, onChangeText} = renderEditor({mode: 'wysiwyg', tableEditing: 'grid', value: TABLE_VALUE});

            expect(tree.root.findAllByType(MarkdownTableEditor)).toHaveLength(1);
            renderer.act(() => {
                tree.root.find(node => node.props.accessibilityLabel === 'row 2, column 2' && typeof node.props.onPress === 'function').props.onPress();
            });
            renderer.act(() => {
                tree.root.findByType(MarkdownTableEditor).findByType(TextInput).props.onChangeText('2|3');
            });

            expect(onChangeText).toHaveBeenLastCalledWith(setTableCell(TABLE_VALUE, findTables(TABLE_VALUE)[0]!, 1, 1, '2|3').value);
        });

        test('applies inline commands inside the active cell', async () => {
            let value = TABLE_VALUE;
            let tree: renderer.ReactTestRenderer | undefined;
            const Parent = (): React.JSX.Element => {
                const [current, setCurrent] = React.useState(value);

                value = current;

                return <MarkdownEditor mode="wysiwyg" onChangeText={setCurrent} tableEditing="grid" value={current} />;
            };

            renderer.act(() => {
                tree = renderer.create(<Parent />);
            });
            renderer.act(() => {
                tree!.root.find(node => node.props.accessibilityLabel === 'row 2, column 1' && typeof node.props.onPress === 'function').props.onPress();
            });

            const cell = tree!.root.findByType(MarkdownTableEditor).findByType(TextInput);

            renderer.act(() => {
                cell.props.onFocus({nativeEvent: {}});
                cell.props.onSelectionChange({nativeEvent: {selection: {end: 1, start: 0}}});
            });
            await renderer.act(async () => {
                await tree!.root.findByType(EditorToolbar).props.onCommand('bold');
            });

            expect(value).toBe(TABLE_VALUE.replace('| 1 |', '| **1** |'));
            expect(tree!.root.findAllByType(MarkdownTableEditor)).toHaveLength(1);
        });

        /** A controlled editor in grid mode with a live cell: tap the cell, focus it and report a caret in it. */
        const renderWithLiveCell = (initial: string, grid: number, label: string, caret: {end: number; start: number}): {tree: renderer.ReactTestRenderer; value: () => string} => {
            let value = initial;
            let tree: renderer.ReactTestRenderer | undefined;
            const Parent = (): React.JSX.Element => {
                const [current, setCurrent] = React.useState(initial);

                value = current;

                return <MarkdownEditor mode="wysiwyg" onChangeText={setCurrent} tableEditing="grid" value={current} />;
            };

            renderer.act(() => {
                tree = renderer.create(<Parent />);
            });
            renderer.act(() => {
                tree!.root.findAllByType(MarkdownTableEditor)[grid]!.find(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function').props.onPress();
            });

            const cell = tree!.root.findAllByType(MarkdownTableEditor)[grid]!.findByType(TextInput);

            renderer.act(() => {
                cell.props.onFocus({nativeEvent: {}});
                cell.props.onSelectionChange({nativeEvent: {selection: caret}});
            });

            return {tree: tree!, value: () => value};
        };

        test.each(['heading-one', 'bullet-list'] as const)('%s leaves the table of the live cell as it is', async command => {
            const initial = 'Intro\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nMid\n\n| c | d |\n|---|---|\n| 3 | 4 |\n\nOutro';
            const {tree, value} = renderWithLiveCell(initial, 0, 'row 1, column 2', {end: 1, start: 1});

            await renderer.act(async () => {
                await tree.root.findByType(EditorToolbar).props.onCommand(command);
            });

            expect(value()).toBe(initial);

            const grids = tree.root.findAllByType(MarkdownTableEditor);

            expect(grids.map(grid => grid.findAllByType(TextInput).map(cell => cell.props.value))).toEqual([['b'], []]);
        });

        test('switching to rich mode keeps the focus on the text with the caret', () => {
            const value = 'Intro\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nOutro';
            const focused: TextInput[] = [];
            const ref = (input: TextInput | null): void => {
                if (input) {
                    jest.spyOn(input, 'focus').mockImplementation(() => focused.push(input));
                }
            };
            const create = (mode: 'plaintext' | 'wysiwyg'): React.JSX.Element => <MarkdownEditor mode={mode} onChangeText={() => undefined} ref={ref} tableEditing="grid" value={value} />;
            let tree: renderer.ReactTestRenderer | undefined;

            renderer.act(() => {
                tree = renderer.create(create('plaintext'));
            });
            renderer.act(() => {
                const input = tree!.root.findByType(TextInput);

                input.props.onFocus({nativeEvent: {}});
                input.props.onSelectionChange({nativeEvent: {selection: {end: value.length - 2, start: value.length - 2}}});
            });
            renderer.act(() => {
                tree!.update(create('wysiwyg'));
            });

            const outro = tree!.root.findAllByType(MarkdownStyledTextInput)[1]!;

            expect(outro.props.value).toBe('Outro');
            expect(outro.props.selection).toEqual({end: 3, start: 3});
            expect(focused).toEqual([outro.findByType(TextInput).instance]);
        });

        test('a command selects its placeholder inside the live cell', async () => {
            const {tree, value} = renderWithLiveCell(TABLE_VALUE, 0, 'row 2, column 1', {end: 1, start: 1});

            await renderer.act(async () => {
                await tree.root.findByType(EditorToolbar).props.onCommand('bold');
            });

            const cell = tree.root.findByType(MarkdownTableEditor).findByType(TextInput);

            expect(value()).toBe(TABLE_VALUE.replace('| 1 |', '| 1**text** |'));
            expect(cell.props.value).toBe('1**text**');
            expect(cell.props.selection).toEqual({end: 7, start: 3});
        });

        test('richInputComponent takes precedence over tableEditing', () => {
            const {tree} = renderEditor({mode: 'wysiwyg', richInputComponent: MarkdownStyledTextInput, tableEditing: 'grid', value: TABLE_VALUE});

            expect(tree.root.findAllByType(MarkdownIslandInput)).toHaveLength(0);
            expect(tree.root.findAllByType(MarkdownStyledTextInput)).toHaveLength(1);
        });
    });

    test('keeps the focus when the tables become grids while the user types', () => {
        const focus = TextInput.prototype.focus as jest.Mock;
        const create = (tableEditing: 'grid' | 'source'): React.JSX.Element => <MarkdownEditor autoFocus mode="wysiwyg" onChangeText={() => undefined} tableEditing={tableEditing} value="hello" />;
        let tree: renderer.ReactTestRenderer | undefined;

        renderer.act(() => {
            tree = renderer.create(create('source'));
        });
        renderer.act(() => tree!.root.findByType(TextInput).props.onFocus({nativeEvent: {}}));
        focus.mockClear();
        renderer.act(() => tree!.update(create('grid')));

        expect(focus.mock.contexts.map(input => input === tree!.root.findByType(TextInput).instance)).toEqual([true]);
    });

    test.each(['grid', 'source'] as const)('autoFocus counts until an input had the focus, tables as %s', tableEditing => {
        const create = (mode: MarkdownEditorMode): React.JSX.Element => <MarkdownEditor autoFocus mode={mode} onChangeText={() => undefined} tableEditing={tableEditing} value="hello" />;
        let tree: renderer.ReactTestRenderer | undefined;
        const input = (): renderer.ReactTestInstance => tree!.root.findByType(TextInput);

        renderer.act(() => {
            tree = renderer.create(create('plaintext'));
        });
        // A stored mode arrives before the input has the focus.
        renderer.act(() => tree!.update(create('wysiwyg')));
        expect(input().props.autoFocus).toBe(true);

        renderer.act(() => input().props.onFocus({nativeEvent: {}}));
        renderer.act(() => input().props.onBlur({nativeEvent: {}}));
        renderer.act(() => tree!.update(create('plaintext')));
        expect(input().props.autoFocus).toBe(false);
    });

    test('reports native caret moves', () => {
        const onSelectionChange = jest.fn();
        let tree: renderer.ReactTestRenderer | undefined;

        renderer.act(() => {
            tree = renderer.create(<MarkdownEditor onChangeText={jest.fn()} onSelectionChange={onSelectionChange} value="hello" />);
        });
        renderer.act(() => tree!.root.findByType(TextInput).props.onSelectionChange({nativeEvent: {selection: {end: 3, start: 1}}}));

        expect(onSelectionChange).toHaveBeenCalledTimes(1);
        expect(onSelectionChange.mock.calls[0][0].nativeEvent.selection).toEqual({end: 3, start: 1});
        expect(tree!.root.findByType(TextInput).props.selection).toEqual({end: 3, start: 1});
    });

    test('keeps the focus when the mode changes while typing, and only then', () => {
        const focused: string[] = [];
        const ref = (input: {focus: () => void} | null): void => {
            if (input) {
                jest.spyOn(input, 'focus').mockImplementation(() => focused.push('focus'));
            }
        };
        const render = (mode: 'plaintext' | 'wysiwyg'): React.JSX.Element => <MarkdownEditor mode={mode} onChangeText={jest.fn()} ref={ref} value="hello" />;
        let tree: renderer.ReactTestRenderer | undefined;

        renderer.act(() => {
            tree = renderer.create(render('plaintext'));
        });
        renderer.act(() => tree!.update(render('wysiwyg')));
        expect(focused).toHaveLength(0);

        renderer.act(() => tree!.root.findByType(TextInput).props.onFocus({nativeEvent: {}}));
        renderer.act(() => tree!.update(render('plaintext')));
        expect(focused).toHaveLength(1);

        renderer.act(() => tree!.root.findByType(TextInput).props.onBlur({nativeEvent: {}}));
        renderer.act(() => tree!.update(render('wysiwyg')));
        expect(focused).toHaveLength(1);
    });

    test('moves the focus to a rich input whose handle only has a focus method', () => {
        const focus = jest.fn();
        const RichInput = React.forwardRef<TextInput, React.ComponentProps<typeof MarkdownStyledTextInput>>(function RichInput(props, ref) {
            React.useImperativeHandle(ref, () => ({focus}) as unknown as TextInput);

            return <TextInput {...props} />;
        });
        const render = (mode: MarkdownEditorMode): React.JSX.Element => <MarkdownEditor mode={mode} onChangeText={jest.fn()} richInputComponent={RichInput} value="hello" />;
        let tree: renderer.ReactTestRenderer | undefined;

        renderer.act(() => {
            tree = renderer.create(render('plaintext'));
        });
        renderer.act(() => tree!.root.findByType(TextInput).props.onFocus({nativeEvent: {}}));
        renderer.act(() => tree!.update(render('wysiwyg')));

        expect(focus).toHaveBeenCalledTimes(1);
    });

    test.each([
        ['Bold', 'a **bo|ld** b', 'a bo|ld b'],
        ['Bold', 'a **bold text| here** b', 'a bold text| here b'],
        ['Bold', '**hello [world] again**', '**hello** [world] **again**'],
        ['Bold', '**[hello] world**', '[hello] **world**'],
        ['Bold', 'a **bold**| b', 'a **bold[text]** b'],
        ['Bold', '[# Heading with **bold** text]', '# **[Heading with bold text]**'],
        ['Bold', '[- one\n- two]', '- **[one**\n- **two]**'],
        ['Bold', '**Note**[:] this', '**Note[:]** this'],
        ['Italic', 'Hello **[world** foo]', 'Hello **_[world_** _foo]_'],
        ['Italic', '***bo|th***', '**bo|th**'],
        ['Italic', '**bold _in|ner_ more**', '**bold in|ner more**'],
        ['Inline code', 'run `np|m i` now', 'run np|m i now'],
        ['Strikethrough', '~~go|ne~~', 'go|ne'],
    ])('%s on %s', async (label, before, after) => {
        const parse = (marked: string): {end: number; start: number; value: string} => {
            const caret = marked.indexOf('|');

            return caret === -1 ? {end: marked.indexOf(']') - 1, start: marked.indexOf('['), value: marked.replace(/[[\]]/g, '')} : {end: caret, start: caret, value: marked.replace('|', '')};
        };
        const {end, start, value} = parse(before);
        const Parent = (): React.JSX.Element => {
            const [current, setCurrent] = React.useState(value);

            return <MarkdownEditor onChangeText={setCurrent} value={current} />;
        };
        let tree: renderer.ReactTestRenderer | undefined;

        renderer.act(() => {
            tree = renderer.create(<Parent />);
        });
        renderer.act(() => tree!.root.findByType(TextInput).props.onSelectionChange({nativeEvent: {selection: {end, start}}}));
        await renderer.act(async () => {
            tree!.root.findAll(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function')[0]!.props.onPress();
        });

        const input = tree!.root.findByType(TextInput).props;

        expect({end: input.selection.end, start: input.selection.start, value: input.value}).toEqual(parse(after));
    });
});
