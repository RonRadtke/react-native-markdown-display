import React from 'react';
import {StyleSheet, Text, TextInput} from 'react-native';
import renderer from 'react-test-renderer';

import {MarkdownComposer, MarkdownStyledTextContext, MarkdownStyledTextInput, MarkdownTextInput} from '../src';

type StyledProps = React.ComponentProps<typeof MarkdownStyledTextInput>;

const render = (props: Partial<StyledProps> = {}): {onChangeText: jest.Mock; tree: renderer.ReactTestRenderer} => {
    const onChangeText = jest.fn();
    let tree: renderer.ReactTestRenderer | undefined;

    renderer.act(() => {
        tree = renderer.create(<MarkdownStyledTextInput onChangeText={onChangeText} selection={{end: 0, start: 0}} value="" {...props} />);
    });

    if (!tree) {
        throw new Error('Failed to render');
    }

    return {onChangeText, tree};
};

/** Concatenated text of the input's children, as the native side receives it. */
const childText = (node: renderer.ReactTestInstance): string =>
    node.children.map(child => (typeof child === 'string' ? child : childText(child))).join('');

const styledRun = (tree: renderer.ReactTestRenderer, text: string): renderer.ReactTestInstance => {
    const [first] = tree.root.findAll(node => node.type === Text && node.props.children === text && node.props.style !== undefined);

    if (!first) {
        throw new Error(`No styled run ${JSON.stringify(text)}`);
    }

    return first;
};

describe('MarkdownStyledTextInput', () => {
    test.each(['', 'plain', '# Title\n\n- **bold** item\n> quote', 'a\r\nb\r\n```\r\ncode\r\n```\r\n', '| a | b |\n|---|---|\n| 1 | 2 |\n', 'line\n\nline\n\n'])('renders exactly the value as its text: %j', (value) => {
        const {tree} = render({value});

        expect(childText(tree.root.findByType(TextInput))).toBe(value);
        expect(tree.root.findByType(TextInput).props.value).toBeUndefined();
    });

    test('styles markers as syntax and content by format', () => {
        const {tree} = render({value: 'say **hi** and `code`'});

        expect(StyleSheet.flatten(styledRun(tree, 'hi').props.style)).toMatchObject({fontWeight: '700'});
        expect(StyleSheet.flatten(styledRun(tree, '**').props.style)).toMatchObject({color: '#9AA5B1'});
        expect(StyleSheet.flatten(styledRun(tree, 'code').props.style)).toMatchObject({backgroundColor: '#EFF4F8'});
    });

    test('keeps identifiers and arithmetic plain', () => {
        const {tree} = render({value: 'snake_case_name and 2 * 3 * 4'});

        expect(tree.root.findAll(node => node.type === Text && node.props.style !== undefined)).toHaveLength(0);
    });

    test('applies heading, list and quote styles to their lines', () => {
        const {tree} = render({value: '## Title\n- item\n> quote'});

        expect(StyleSheet.flatten(styledRun(tree, 'Title').props.style)).toMatchObject({fontSize: 22});
        expect(StyleSheet.flatten(styledRun(tree, '- ').props.style)).toMatchObject({color: '#0A66C2'});
        expect(StyleSheet.flatten(styledRun(tree, 'quote').props.style)).toMatchObject({color: '#52606D'});
    });

    test('combines underline and strikethrough decorations', () => {
        const {tree} = render({underline: true, value: '~~++both++~~'});

        expect(StyleSheet.flatten(styledRun(tree, 'both').props.style)).toMatchObject({textDecorationLine: 'underline line-through'});
    });

    test('styles ++ only when underline is enabled', () => {
        expect(render({value: 'a ++b++ c'}).tree.root.findAll(node => node.type === Text && node.props.style !== undefined)).toHaveLength(0);
        expect(StyleSheet.flatten(styledRun(render({underline: true, value: 'a ++b++ c'}).tree, 'b').props.style)).toMatchObject({textDecorationLine: 'underline'});
    });

    test('uses the dark palette, overrides and context defaults', () => {
        const {tree} = render({colorScheme: 'dark', formatStyles: {bold: {color: 'orange'}}, value: '**x**'});

        expect(StyleSheet.flatten(tree.root.findByType(TextInput).props.style)).toMatchObject({color: '#E4E7EB'});
        expect(StyleSheet.flatten(styledRun(tree, 'x').props.style)).toMatchObject({color: 'orange', fontWeight: '700'});

        let contextTree: renderer.ReactTestRenderer | undefined;

        renderer.act(() => {
            contextTree = renderer.create(
                <MarkdownStyledTextContext.Provider value={{formatStyles: {syntax: {color: 'red'}}}}>
                    <MarkdownStyledTextInput onChangeText={jest.fn()} selection={{end: 0, start: 0}} value="*y*" />
                </MarkdownStyledTextContext.Provider>,
            );
        });

        expect(StyleSheet.flatten(styledRun(contextTree!, '*').props.style)).toMatchObject({color: 'red'});
    });

    test('reports typed text unchanged', () => {
        const {tree, onChangeText} = render({value: ''});

        renderer.act(() => {
            tree.root.findByType(TextInput).props.onChangeText('my_var * 2');
        });

        expect(onChangeText).toHaveBeenCalledWith('my_var * 2');
    });

    test('keeps the native input when the parent accepts an edit and recreates it on rejection', () => {
        const ref = React.createRef<TextInput>();
        let value = 'a';
        const accept = (next: string): void => {
            value = next;
        };
        let tree: renderer.ReactTestRenderer | undefined;
        const Parent = ({onChangeText}: {onChangeText: (next: string) => void}): React.JSX.Element => {
            const [state, setState] = React.useState(value);

            return (
                <MarkdownStyledTextInput
                    onChangeText={next => {
                        onChangeText(next);
                        setState(value);
                    }}
                    ref={ref}
                    selection={{end: 0, start: 0}}
                    value={state}
                />
            );
        };

        renderer.act(() => {
            tree = renderer.create(<Parent onChangeText={accept} />);
        });

        const original = tree!.root.findByType(TextInput).instance;

        renderer.act(() => {
            tree!.root.findByType(TextInput).props.onChangeText('ab');
        });
        expect(tree!.root.findByType(TextInput).instance).toBe(original);
        expect(childText(tree!.root.findByType(TextInput))).toBe('ab');

        renderer.act(() => {
            tree!.update(<Parent onChangeText={() => undefined} />);
        });
        renderer.act(() => {
            tree!.root.findByType(TextInput).props.onChangeText('abc');
        });
        expect(tree!.root.findByType(TextInput).instance).not.toBe(original);
        expect(childText(tree!.root.findByType(TextInput))).toBe('ab');
        expect(ref.current).toBe(tree!.root.findByType(TextInput).instance);
    });

    test('works as the input component of MarkdownTextInput and MarkdownComposer', () => {
        let tree: renderer.ReactTestRenderer | undefined;

        renderer.act(() => {
            tree = renderer.create(<MarkdownTextInput inputComponent={MarkdownStyledTextInput} onChangeText={jest.fn()} value="**x**" />);
        });
        expect(tree!.root.findAllByType(MarkdownStyledTextInput)).toHaveLength(1);
        expect(childText(tree!.root.findByType(TextInput))).toBe('**x**');

        renderer.act(() => {
            tree = renderer.create(<MarkdownComposer inputComponent={MarkdownStyledTextInput} onChangeText={jest.fn()} value="_y_" />);
        });
        expect(tree!.root.findAllByType(MarkdownStyledTextInput)).toHaveLength(1);
    });

    test('ignores defaultValue so the text stays the value', () => {
        const {tree} = render({defaultValue: 'draft', value: '# kept'});

        expect(tree.root.findByType(TextInput).props.defaultValue).toBeUndefined();
        expect(childText(tree.root.findByType(TextInput))).toBe('# kept');
    });

    test('runs the cleanup of a React 19 callback ref instead of calling it with null', () => {
        const calls: string[] = [];
        const ref = (instance: TextInput | null): (() => void) => {
            calls.push(instance ? 'attach' : 'null');

            return () => calls.push('cleanup');
        };
        const {tree} = render({ref, value: 'x'});

        renderer.act(() => tree.unmount());

        expect(calls).toEqual(['attach', 'cleanup']);
    });

    test('lets formatStyles override combined decorations', () => {
        const {tree} = render({formatStyles: {link: {textDecorationLine: 'none'}, strikethrough: {textDecorationLine: 'none'}}, value: '~~[struck](u)~~'});

        expect(StyleSheet.flatten(styledRun(tree, 'struck').props.style)).toMatchObject({textDecorationLine: 'none'});
    });

    test('typing updates the text of a line instead of mounting the line again', () => {
        const Parent = (): React.JSX.Element => {
            const [value, setValue] = React.useState('# Title\n\n```\nconst a = 1;\n```');

            return <MarkdownStyledTextInput onChangeText={setValue} selection={{end: 0, start: 0}} value={value} />;
        };
        let mounted = 0;
        let tree: renderer.ReactTestRenderer | undefined;

        renderer.act(() => {
            tree = renderer.create(
                <React.StrictMode>
                    <Parent />
                </React.StrictMode>,
            );
        });

        const input = (): renderer.ReactTestInstance => tree!.root.findByType(TextInput);
        const lines = (): React.Key[] => (React.Children.toArray(input().props.children) as React.ReactElement[]).map(line => line.key!);
        const before = lines();

        for (const typed of ['# Title!\n\n```\nconst a = 1;\n```', '# Title!\n\n```\nconst a = 12;\n```']) {
            renderer.act(() => {
                input().props.onChangeText(typed);
            });
            mounted += lines().filter(key => !before.includes(key)).length;
        }

        expect(mounted).toBe(0);
        expect(lines()).toHaveLength(5);
    });
});
