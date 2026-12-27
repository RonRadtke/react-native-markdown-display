import MarkdownIt from 'markdown-it';
import React from 'react';
import renderer from 'react-test-renderer';
import {Text, TextInput} from 'react-native';

import {MarkdownComposer, MarkdownEditor, type MarkdownManagedTextInputProps, MarkdownStyledTextContext, MarkdownStyledTextInput, MarkdownTextInput} from '../src';
import type {MarkdownTextInputCommandPayload} from '../src';

const renderInput = (props: React.ComponentProps<typeof MarkdownTextInput>): renderer.ReactTestRenderer => {
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => { tree = renderer.create(<MarkdownTextInput {...props} />); });
    if (!tree) {
        throw new Error('Failed to render MarkdownTextInput');
    }
    return tree;
};

describe('MarkdownTextInput', () => {
    test('uses the current value, selection, and callbacks when a pending command resolves', async () => {
        let resolvePayload: (payload: MarkdownTextInputCommandPayload | null) => void = () => {};
        const pendingPayload = new Promise<MarkdownTextInputCommandPayload | null>((resolve) => { resolvePayload = resolve; });
        const oldOnChangeText = jest.fn();
        const onChangeText = jest.fn();
        const onCommand = jest.fn();
        const tree = renderInput({value: 'Hello', onChangeText: oldOnChangeText, resolveCommandPayload: () => pendingPayload});
        const button = tree.root.find((node) => node.props.accessibilityLabel === 'Bold' && typeof node.props.onPress === 'function');
        renderer.act(() => { button.props.onPress(); });
        renderer.act(() => {
            tree.update(<MarkdownTextInput value="Hello you" selection={{start: 6, end: 9}} onChangeText={onChangeText} onCommand={onCommand} />);
        });
        await renderer.act(async () => {
            resolvePayload({command: 'bold'});
            await pendingPayload;
        });

        expect(oldOnChangeText).not.toHaveBeenCalled();
        expect(onChangeText).toHaveBeenCalledWith('Hello **you**');
        expect(onCommand).toHaveBeenCalledWith({command: 'bold'}, {value: 'Hello **you**', selection: {start: 8, end: 11}});
    });

    test.each([{editable: false}, {readOnly: true}])('disables toolbar commands and actions with %s', async (props) => {
        const onChangeText = jest.fn();
        const resolveCommandPayload = jest.fn();
        const tree = renderInput({
            ...props,
            value: 'Hello',
            onChangeText,
            resolveCommandPayload,
            toolbarItems: [{command: 'bold', label: 'Bold'}, {action: {type: 'insert', markdown: '!'}, label: 'Insert'}],
        });
        const buttons = tree.root.findAll((node) => typeof node.props.onPress === 'function');
        await renderer.act(async () => {
            for (const button of buttons) {
                expect(button.props.disabled).toBe(true);
                button.props.onPress();
            }
        });
        expect(resolveCommandPayload).not.toHaveBeenCalled();
        expect(onChangeText).not.toHaveBeenCalled();
    });

    test.each(['disabled', 'unmounted'])('cancels pending input commands when %s', async (change) => {
        let resolvePayload: (payload: MarkdownTextInputCommandPayload | null) => void = () => {};
        const pendingPayload = new Promise<MarkdownTextInputCommandPayload | null>((resolve) => { resolvePayload = resolve; });
        const onChangeText = jest.fn();
        const tree = renderInput({value: 'Hello', onChangeText, resolveCommandPayload: () => pendingPayload});
        const button = tree.root.find((node) => node.props.accessibilityLabel === 'Bold' && typeof node.props.onPress === 'function');
        renderer.act(() => { button.props.onPress(); });
        renderer.act(() => {
            if (change === 'disabled') {
                tree.update(<MarkdownTextInput value="Hello" readOnly onChangeText={onChangeText} />);
            } else {
                tree.unmount();
            }
        });
        await renderer.act(async () => {
            resolvePayload({command: 'bold'});
            await pendingPayload;
        });
        expect(onChangeText).not.toHaveBeenCalled();
    });

    test('uses the command payload resolver for link commands', async () => {
        const onChangeText = jest.fn();
        const resolveCommandPayload = jest.fn(async () => ({
            command: 'link' as const,
            link: {
                url: 'https://example.com',
            },
        }));
        let tree: renderer.ReactTestRenderer | undefined;

        renderer.act(() => {
            tree = renderer.create(
                <MarkdownTextInput
                    onChangeText={onChangeText}
                    resolveCommandPayload={resolveCommandPayload}
                    selection={{start: 0, end: 4}}
                    toolbarItems={[{command: 'link', label: 'Link'}]}
                    value="docs"
                />,
            );
        });

        if (!tree) {
            throw new Error('Failed to render MarkdownTextInput');
        }

        const button = tree.root.find(
            (node) => typeof node.props.onPress === 'function',
        );

        await renderer.act(async () => {
            button.props.onPress();
            await Promise.resolve();
        });

        expect(resolveCommandPayload).toHaveBeenCalledWith('link');
        expect(onChangeText).toHaveBeenCalledWith('[docs](https://example.com)');
    });

    test('does not apply a command when the resolver cancels it', async () => {
        const onChangeText = jest.fn();
        const resolveCommandPayload = jest.fn(async () => null);
        let tree: renderer.ReactTestRenderer | undefined;

        renderer.act(() => {
            tree = renderer.create(
                <MarkdownTextInput
                    onChangeText={onChangeText}
                    resolveCommandPayload={resolveCommandPayload}
                    toolbarItems={[{command: 'table', label: 'Table'}]}
                    value=""
                />,
            );
        });

        if (!tree) {
            throw new Error('Failed to render MarkdownTextInput');
        }

        const button = tree.root.find(
            (node) => typeof node.props.onPress === 'function',
        );

        await renderer.act(async () => {
            button.props.onPress();
            await Promise.resolve();
        });

        expect(onChangeText).not.toHaveBeenCalled();
    });

    test('keeps compact inputs multiline with a single visible row', () => {
        let tree: renderer.ReactTestRenderer | undefined;

        renderer.act(() => {
            tree = renderer.create(
                <MarkdownTextInput
                    multiline
                    numberOfLines={1}
                    onChangeText={() => {}}
                    value=""
                />,
            );
        });

        if (!tree) {
            throw new Error('Failed to render MarkdownTextInput');
        }

        const input = tree.root.findByType(TextInput);

        expect(input.props.multiline).toBe(true);
        expect(input.props.numberOfLines).toBe(1);
    });

    test('renders a custom input component when provided', () => {
        const CustomInput = React.forwardRef<
            TextInput,
            MarkdownManagedTextInputProps
        >(function CustomInput(props, ref) {
            return <TextInput {...props} ref={ref} testID="custom-input"/>;
        });
        let tree: renderer.ReactTestRenderer | undefined;

        renderer.act(() => {
            tree = renderer.create(
                <MarkdownTextInput
                    inputComponent={CustomInput}
                    multiline
                    numberOfLines={3}
                    onChangeText={() => {}}
                    placeholder="Write here"
                    value="Hello"
                />,
            );
        });

        if (!tree) {
            throw new Error('Failed to render MarkdownTextInput with a custom input');
        }

        const input = tree.root.findByProps({testID: 'custom-input'});

        expect(input.props.value).toBe('Hello');
        expect(input.props.numberOfLines).toBe(3);
        expect(input.props.placeholder).toBe('Write here');
    });

    test('hands an object ref to a custom input component as it is', () => {
        const refs: unknown[] = [];
        const CustomInput = React.forwardRef<TextInput, MarkdownManagedTextInputProps>(function CustomInput(props, ref) {
            refs.push(ref);

            return <TextInput {...props} ref={ref} />;
        });
        const own = React.createRef<TextInput>();

        renderer.act(() => {
            renderer.create(<MarkdownTextInput inputComponent={CustomInput} onChangeText={() => {}} ref={own} value="Hello" />);
        });
        expect(refs.every(ref => ref === own)).toBe(true);
        expect(own.current).not.toBeNull();

        refs.length = 0;
        renderer.act(() => {
            renderer.create(<MarkdownTextInput inputComponent={CustomInput} onChangeText={() => {}} value="Hello" />);
        });
        expect(refs.every(ref => typeof ref === 'object' && ref !== null && 'current' in ref)).toBe(true);
    });

    test('renders JSX toolbar labels', () => {
        let tree: renderer.ReactTestRenderer | undefined;

        renderer.act(() => {
            tree = renderer.create(
                <MarkdownTextInput
                    onChangeText={() => {}}
                    toolbarItems={[
                        {
                            accessibilityLabel: 'Bold icon',
                            command: 'bold',
                            label: <Text testID="bold-icon">B</Text>,
                        },
                    ]}
                    value=""
                />,
            );
        });

        if (!tree) {
            throw new Error('Failed to render MarkdownTextInput JSX toolbar label');
        }

        expect(tree.root.findByProps({testID: 'bold-icon'})).toBeTruthy();
    });

    test('applies custom wrap toolbar actions', () => {
        jest.useFakeTimers();

        function DelayedActionHarness(): React.JSX.Element {
            const [value, setValue] = React.useState('');

            return (
                <MarkdownTextInput
                    onChangeText={(nextValue) => {
                        setTimeout(() => {
                            setValue(nextValue);
                        }, 0);
                    }}
                    toolbarItems={[
                        {
                            accessibilityLabel: 'Insert warning',
                            action: {
                                placeholder: 'Warning text',
                                prefix: '::: warning\n',
                                suffix: '\n:::',
                                type: 'wrap',
                            },
                            label: 'Warn',
                        },
                    ]}
                    value={value}
                />
            );
        }

        let tree: renderer.ReactTestRenderer | undefined;

        renderer.act(() => {
            tree = renderer.create(
                <DelayedActionHarness/>,
            );
        });

        if (!tree) {
            throw new Error('Failed to render MarkdownTextInput custom wrap action');
        }

        const button = tree.root.find(
            (node) =>
                typeof node.props.onPress === 'function' &&
                node.findAllByType(Text).some(
                    (textNode) => textNode.props.children === 'Warn',
                ),
        );

        renderer.act(() => {
            button.props.onPress();
        });

        renderer.act(() => {
            jest.runAllTimers();
        });

        const input = tree.root.findByType(TextInput);

        expect(input.props.value).toBe('::: warning\nWarning text\n:::');
        expect(input.props.selection).toEqual({
            end: 24,
            start: 12,
        });

        jest.useRealTimers();
    });

    test('applies custom insert actions from toolbar menus', () => {
        const onChangeText = jest.fn();
        let tree: renderer.ReactTestRenderer | undefined;

        renderer.act(() => {
            tree = renderer.create(
                <MarkdownTextInput
                    onChangeText={onChangeText}
                    toolbarItems={[
                        {
                            accessibilityLabel: 'Insert block',
                            items: [
                                {
                                    accessibilityLabel: 'Insert warning',
                                    action: {
                                        markdown: '::: warning\nWarning text\n:::',
                                        selectionEndOffset: 24,
                                        selectionStartOffset: 12,
                                        type: 'insert',
                                    },
                                    label: 'Warn',
                                },
                            ],
                            label: 'More',
                        },
                    ]}
                    value=""
                />,
            );
        });

        if (!tree) {
            throw new Error('Failed to render MarkdownTextInput custom menu action');
        }

        const menuButton = tree.root.find(
            (node) =>
                typeof node.props.onPress === 'function' &&
                node.findAllByType(Text).some(
                    (textNode) => textNode.props.children === 'More',
                ),
        );

        renderer.act(() => {
            menuButton.props.onPress();
        });

        const actionButton = tree.root.find(
            (node) =>
                typeof node.props.onPress === 'function' &&
                node.findAllByType(Text).some(
                    (textNode) => textNode.props.children === 'Warn',
                ),
        );

        renderer.act(() => {
            actionButton.props.onPress();
        });

        expect(onChangeText).toHaveBeenCalledWith(
            '::: warning\nWarning text\n:::',
        );
    });

    test('fires onCommand with the payload and the resulting value', async () => {
        const onChangeText = jest.fn();
        const onCommand = jest.fn();
        let tree: renderer.ReactTestRenderer | undefined;

        renderer.act(() => {
            tree = renderer.create(
                <MarkdownTextInput
                    onChangeText={onChangeText}
                    onCommand={onCommand}
                    selection={{start: 0, end: 5}}
                    toolbarItems={[{command: 'bold', label: 'B'}]}
                    value="hello"
                />,
            );
        });

        if (!tree) {
            throw new Error('Failed to render MarkdownTextInput');
        }

        const button = tree.root.find(
            (node) => typeof node.props.onPress === 'function',
        );

        await renderer.act(async () => {
            button.props.onPress();
            await Promise.resolve();
        });

        expect(onChangeText).toHaveBeenCalledWith('**hello**');
        expect(onCommand).toHaveBeenCalledWith(
            {command: 'bold'},
            {value: '**hello**', selection: {start: 2, end: 7}},
        );
    });

    test('does not apply shortcuts when enableShortcuts is false', () => {
        const onChangeText = jest.fn();
        let tree: renderer.ReactTestRenderer | undefined;

        renderer.act(() => {
            tree = renderer.create(
                <MarkdownTextInput
                    enableShortcuts={false}
                    multiline
                    onChangeText={onChangeText}
                    value="- item"
                />,
            );
        });

        if (!tree) {
            throw new Error('Failed to render MarkdownTextInput');
        }

        const input = tree.root.findByType(TextInput);

        renderer.act(() => {
            input.props.onChangeText('- item\n');
        });

        expect(onChangeText).toHaveBeenCalledWith('- item\n');
    });

    test('renders no toolbar row when toolbarItems is empty', () => {
        let tree: renderer.ReactTestRenderer | undefined;

        renderer.act(() => {
            tree = renderer.create(
                <MarkdownTextInput
                    onChangeText={() => {}}
                    toolbarItems={[]}
                    value=""
                />,
            );
        });

        if (!tree) {
            throw new Error('Failed to render MarkdownTextInput');
        }

        expect(
            tree.root.findAll((node) => typeof node.props.onPress === 'function'),
        ).toHaveLength(0);
    });

    test('keeps the caret after an auto-continued ordered list when value updates are delayed', () => {
        jest.useFakeTimers();

        function DelayedValueHarness(): React.JSX.Element {
            const [value, setValue] = React.useState('1. TEST');

            return (
                <MarkdownTextInput
                    multiline
                    numberOfLines={1}
                    onChangeText={(nextValue) => {
                        setTimeout(() => {
                            setValue(nextValue);
                        }, 0);
                    }}
                    value={value}
                />
            );
        }

        let tree: renderer.ReactTestRenderer | undefined;

        renderer.act(() => {
            tree = renderer.create(<DelayedValueHarness/>);
        });

        if (!tree) {
            throw new Error('Failed to render delayed MarkdownTextInput harness');
        }

        const input = tree.root.findByType(TextInput);

        renderer.act(() => {
            input.props.onChangeText('1. TEST\n');
        });

        renderer.act(() => {
            input.props.onSelectionChange({
                nativeEvent: {
                    selection: {start: 8, end: 8},
                },
            });
        });

        renderer.act(() => {
            jest.runAllTimers();
        });

        const updatedInput = tree.root.findByType(TextInput);

        expect(updatedInput.props.value).toBe('1. TEST\n2. ');
        expect(updatedInput.props.selection).toEqual({start: 11, end: 11});

        jest.useRealTimers();
    });

    test('keeps the caret after the list marker when the raw Enter caret arrives after a synchronous commit', () => {
        const Parent = (): React.JSX.Element => {
            const [value, setValue] = React.useState('- item');

            return <MarkdownTextInput onChangeText={setValue} toolbarItems={[]} value={value} />;
        };
        let tree: renderer.ReactTestRenderer | undefined;

        renderer.act(() => { tree = renderer.create(<Parent />); });

        const input = (): renderer.ReactTestInstance => tree!.root.findByType(TextInput);

        renderer.act(() => { input().props.onSelectionChange({nativeEvent: {selection: {start: 6, end: 6}}}); });
        renderer.act(() => { input().props.onChangeText('- item\n'); });
        renderer.act(() => { input().props.onSelectionChange({nativeEvent: {selection: {start: 7, end: 7}}}); });

        expect(input().props.value).toBe('- item\n- ');
        expect(input().props.selection).toEqual({start: 9, end: 9});
    });

    test('takes a tap at the start of the new line after Enter continued a list', () => {
        const Parent = (): React.JSX.Element => {
            const [value, setValue] = React.useState('- item');

            return <MarkdownTextInput onChangeText={setValue} toolbarItems={[]} value={value} />;
        };
        let tree: renderer.ReactTestRenderer | undefined;

        renderer.act(() => { tree = renderer.create(<Parent />); });

        const input = (): renderer.ReactTestInstance => tree!.root.findByType(TextInput);
        const select = (caret: number): void => input().props.onSelectionChange({nativeEvent: {selection: {start: caret, end: caret}}});

        renderer.act(() => { select(6); });
        // Both events of the native Enter arrive before the new text is rendered.
        renderer.act(() => {
            input().props.onChangeText('- item\n');
            select(7);
        });

        expect(input().props.value).toBe('- item\n- ');
        expect(input().props.selection).toEqual({start: 9, end: 9});

        renderer.act(() => { select(7); });

        expect(input().props.selection).toEqual({start: 7, end: 7});
    });

    test('takes the next caret after a parent rejected an Enter', () => {
        let tree: renderer.ReactTestRenderer | undefined;

        renderer.act(() => { tree = renderer.create(<MarkdownTextInput onChangeText={() => undefined} toolbarItems={[]} value={'- ab cd'} />); });

        const input = (): renderer.ReactTestInstance => tree!.root.findByType(TextInput);
        const select = (caret: number): void => renderer.act(() => { input().props.onSelectionChange({nativeEvent: {selection: {start: caret, end: caret}}}); });

        select(4);
        renderer.act(() => { input().props.onChangeText('- ab\n cd'); });
        select(5);
        expect(input().props.selection).toEqual({start: 4, end: 4});

        select(5);
        expect(input().props.selection).toEqual({start: 5, end: 5});
    });

    describe('format buttons', () => {
        type InputProps = Pick<React.ComponentProps<typeof MarkdownTextInput>, 'onChangeText' | 'value'>;

        /** Selects a text and presses buttons one after the other; returns the value. */
        const pressAll = async (render: (props: InputProps) => React.JSX.Element, initial: string, selected: string, labels: readonly string[]): Promise<string> => {
            let current = initial;
            const Parent = (): React.JSX.Element => {
                const [value, setValue] = React.useState(initial);

                current = value;

                return render({onChangeText: setValue, value});
            };
            let tree: renderer.ReactTestRenderer | undefined;

            renderer.act(() => {
                tree = renderer.create(<Parent />);
            });

            const start = initial.indexOf(selected);

            renderer.act(() => tree!.root.findByType(TextInput).props.onSelectionChange({nativeEvent: {selection: {end: start + selected.length, start}}}));

            for (const label of labels) {
                await renderer.act(async () => {
                    tree!.root.findAll(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function')[0]!.props.onPress();
                });
            }

            return current;
        };

        test.each<[string, (props: InputProps) => React.JSX.Element]>([
            ['MarkdownTextInput', props => <MarkdownTextInput {...props} />],
            ['MarkdownComposer with the rich input', props => <MarkdownComposer {...props} inputComponent={MarkdownStyledTextInput} />],
            ['MarkdownEditor in rich mode', props => <MarkdownEditor {...props} />],
            ['MarkdownEditor in plain mode', props => <MarkdownEditor {...props} mode="plaintext" />],
        ])('%s takes a nested format off and keeps block markers in front', async (_name, render) => {
            await expect(pressAll(render, 'say hello world', 'hello', ['Bold', 'Italic', 'Bold'])).resolves.toBe('say _hello_ world');
            await expect(pressAll(render, '- one\n- two', '- one\n- two', ['Bold'])).resolves.toBe('- **one**\n- **two**');
        });

        test('read the text with the parser of MarkdownStyledTextContext', async () => {
            const table = '| a |\n| - |';
            const markdownit = new MarkdownIt().disable('table');

            await expect(pressAll(props => <MarkdownTextInput {...props} />, table, table, ['Bold'])).resolves.toBe('| **a** |\n| - |');
            await expect(
                pressAll(
                    props => (
                        <MarkdownStyledTextContext.Provider value={{markdownit}}>
                            <MarkdownTextInput {...props} />
                        </MarkdownStyledTextContext.Provider>
                    ),
                    table,
                    table,
                    ['Bold'],
                ),
            ).resolves.toBe('**| a |\n| - |**');
        });
    });

    describe('typing after a command', () => {
        /** A parent that commits every change, with the native input played by the test: text first, then the caret. */
        const renderEditor = (initial: string, onEach: (value: string) => string = value => value) => {
            let setText: (value: string) => void = () => undefined;
            const Parent = (): React.JSX.Element => {
                const [value, setValue] = React.useState(initial);
                setText = setValue;

                return <MarkdownTextInput onChangeText={next => setValue(onEach(next))} toolbarItems={[{accessibilityLabel: 'List', command: 'bullet-list', label: 'List'}, {accessibilityLabel: 'Title', command: 'heading-one', label: 'Title'}, {command: 'bold', label: 'Bold'}]} value={value} />;
            };
            let tree: renderer.ReactTestRenderer | undefined;

            renderer.act(() => {
                tree = renderer.create(<Parent />);
            });

            const input = () => tree!.root.findByType(TextInput).props;
            const select = (start: number, end = start): void => renderer.act(() => input().onSelectionChange({nativeEvent: {selection: {start, end}}}));

            return {
                input,
                press: async (label: string) => {
                    const button = tree!.root.findAll(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function')[0]!;

                    await renderer.act(async () => {
                        button.props.onPress();
                    });
                },
                select,
                setText: (value: string): void => renderer.act(() => setText(value)),
                type: (text: string): void => {
                    for (const character of text) {
                        const {selection, value} = input();

                        renderer.act(() => input().onChangeText(value.slice(0, selection.start) + character + value.slice(selection.end)));
                        select(selection.start + 1);
                    }
                },
            };
        };

        test('a list button on an empty line keeps its marker', async () => {
            const editor = renderEditor('');

            await editor.press('List');
            editor.type('milk');

            expect(editor.input().value).toBe('- milk');
        });

        test('a heading button keeps the title', async () => {
            const editor = renderEditor('My title');

            await editor.press('Title');
            editor.type('!');

            expect(editor.input().value).toBe('# My title!');
        });

        test('the caret follows the next text when the parent clears the value right after a command', async () => {
            const editor = renderEditor('hello');

            editor.select(0, 5);
            await editor.press('Bold');
            editor.setText('');
            editor.type('good morning');

            expect(editor.input().value).toBe('good morning');
        });

        test('the caret still moves when the parent rejects a command', async () => {
            const editor = renderEditor('abc', () => 'abc');

            await editor.press('Title');
            editor.select(1);

            expect(editor.input().selection).toEqual({start: 1, end: 1});
        });

        test('the selection stays when the parent rejects a command, for example at a length limit', async () => {
            const editor = renderEditor('meeting', () => 'meeting');

            editor.select(0, 4);
            await editor.press('Bold');

            expect(editor.input().selection).toEqual({start: 0, end: 4});
        });

        test('the selection comes back with the text when the parent undoes a command', async () => {
            const editor = renderEditor('meeting');

            editor.select(0, 4);
            await editor.press('Bold');
            editor.setText('meeting');

            expect(editor.input().selection).toEqual({start: 0, end: 4});
        });

        test('the caret follows when the parent changes the result of a command', async () => {
            const editor = renderEditor('ab', value => value.slice(0, 4));

            await editor.press('Title');
            editor.select(1);

            expect(editor.input().selection).toEqual({start: 1, end: 1});
        });
    });
});
