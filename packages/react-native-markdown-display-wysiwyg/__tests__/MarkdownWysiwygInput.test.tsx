import React from 'react';
import {Keyboard, type NativeSyntheticEvent, StyleSheet, TextInput, type TextInputSelectionChangeEventData, UIManager} from 'react-native';
// eslint-disable-next-line @react-native/no-deep-imports -- the commands Keyboard.dismiss sends on iOS
import {Commands as IOSTextInputCommands} from 'react-native/Libraries/Components/TextInput/RCTSingelineTextInputNativeComponent';
// eslint-disable-next-line @react-native/no-deep-imports -- the registry ScrollView reads
import TextInputState from 'react-native/Libraries/Components/TextInput/TextInputState';
import renderer from 'react-test-renderer';

import {buildMarkdownSpans, MarkdownEditor, MarkdownStyledTextContext} from '../../../src';
import {Commands} from '../src/native/MarkdownProseViewNativeComponent';
import MarkdownWysiwygInput from '../src/MarkdownWysiwygInput';
import {encodeSpans, fnv1aUtf16, SPAN_TYPE_CODES} from '../src/wire';

jest.mock('@ronradtke/react-native-markdown-display', () => jest.requireActual('../../../src'), {virtual: true});

jest.mock('../src/native/MarkdownProseViewNativeComponent', () => ({__esModule: true, Commands: {blur: jest.fn(), focus: jest.fn(), setSelection: jest.fn(), setValue: jest.fn()}, default: 'MarkdownProseView'}));

type InputProps = React.ComponentProps<typeof MarkdownWysiwygInput>;

const NODE = {native: 'MarkdownProseView'};

const commands = Commands as jest.Mocked<typeof Commands>;

/** A synthetic event as React Native delivers it to a handler. */
const syntheticEvent = <T,>(nativeEvent: T) => ({bubbles: false, cancelable: false, currentTarget: NODE, defaultPrevented: false, eventPhase: 0, isDefaultPrevented: () => false, isPropagationStopped: () => false, isTrusted: true, nativeEvent, persist: () => undefined, preventDefault: () => undefined, stopPropagation: () => undefined, target: NODE, timeStamp: 0, type: 'test'});

interface Harness {
    native: () => renderer.ReactTestInstance;
    onChangeText: jest.Mock;
    onSelectionChange: jest.Mock;
    ref: React.RefObject<TextInput | null>;
    tree: renderer.ReactTestRenderer;
    update: (props: Partial<InputProps>) => void;
}

interface RenderOptions {
    /** Whether the parent commits what the input reports inside the event, as a controlled parent does; false rejects every edit and selection. */
    commits?: boolean;
    node?: object;
}

const render = (props: Partial<InputProps> = {}, {commits = true, node = NODE}: RenderOptions = {}): Harness => {
    const ref = React.createRef<TextInput>();
    let tree: renderer.ReactTestRenderer | undefined;
    let current: InputProps;
    const commit = (next: Partial<InputProps>): void => {
        if (commits) {
            current = {...current, ...next};
            tree?.update(<MarkdownWysiwygInput {...current} ref={ref} />);
        }
    };
    const onChangeText = jest.fn((text: string) => commit({value: text}));
    const onSelectionChange = jest.fn((event: NativeSyntheticEvent<TextInputSelectionChangeEventData>) => commit({selection: event.nativeEvent.selection}));

    current = {onChangeText, onSelectionChange, selection: {end: 0, start: 0}, value: '', ...props};

    renderer.act(() => {
        tree = renderer.create(<MarkdownWysiwygInput {...current} ref={ref} />, {createNodeMock: () => node});
    });

    if (!tree) {
        throw new Error('Failed to render');
    }

    const created = tree;

    return {
        native: () => created.root.find(instance => instance.type === 'MarkdownProseView'),
        onChangeText,
        onSelectionChange,
        ref,
        tree: created,
        update: next => {
            current = {...current, ...next};
            renderer.act(() => created.update(<MarkdownWysiwygInput {...current} ref={ref} />));
        },
    };
};

/** `MarkdownEditor` with a parent that commits every change, rendered with the native view mocked by `NODE`. */
const renderEditor = (initial: string, onChangeText: jest.Mock = jest.fn()): {native: () => renderer.ReactTestInstance; tree: renderer.ReactTestRenderer} => {
    const Parent = (): React.JSX.Element => {
        const [value, setValue] = React.useState(initial);

        return (
            <MarkdownEditor
                mode="wysiwyg"
                onChangeText={next => {
                    onChangeText(next);
                    setValue(next);
                }}
                richInputComponent={MarkdownWysiwygInput}
                value={value}
            />
        );
    };
    let tree: renderer.ReactTestRenderer | undefined;

    renderer.act(() => {
        tree = renderer.create(<Parent />, {createNodeMock: () => NODE});
    });

    const created = tree!;

    return {native: () => created.root.find(instance => instance.type === 'MarkdownProseView'), tree: created};
};

const fire = (target: {native: () => renderer.ReactTestInstance}, event: string, payload: object): void => {
    renderer.act(() => {
        target.native().props[event](syntheticEvent(payload));
    });
};

beforeEach(() => {
    jest.spyOn(UIManager, 'hasViewManagerConfig').mockImplementation(name => name === 'MarkdownProseView');
    jest.clearAllMocks();
});

describe('MarkdownWysiwygInput', () => {
    test('sends spans and their hash for the value, and the initial text only once', () => {
        const value = '# Title\n\n- **bold** item';
        const harness = render({value});

        expect(harness.native().props.spans).toEqual(encodeSpans(buildMarkdownSpans(value)));
        expect(harness.native().props.spansHash).toBe(fnv1aUtf16(value));
        expect(harness.native().props.text).toBe(value);

        harness.update({value: `${value}!`});

        expect(harness.native().props.spans).toEqual(encodeSpans(buildMarkdownSpans(`${value}!`)));
        expect(harness.native().props.spansHash).toBe(fnv1aUtf16(`${value}!`));
        expect(harness.native().props.text).toBe(value);
    });

    test('computes spans with the markdown options of props or context', () => {
        const underlineCode = SPAN_TYPE_CODES.underline;
        const types = (spans: number[]): number[] => spans.filter((_, index) => index % 7 === 0);

        expect(types(render({value: 'a ++b++'}).native().props.spans)).not.toContain(underlineCode);
        expect(types(render({underline: true, value: 'a ++b++'}).native().props.spans)).toContain(underlineCode);

        let tree: renderer.ReactTestRenderer | undefined;

        renderer.act(() => {
            tree = renderer.create(
                <MarkdownStyledTextContext.Provider value={{underline: true}}>
                    <MarkdownWysiwygInput onChangeText={jest.fn()} selection={{end: 0, start: 0}} value="a ++b++" />
                </MarkdownStyledTextContext.Provider>,
                {createNodeMock: () => NODE},
            );
        });

        expect(types(tree!.root.find(node => node.type === 'MarkdownProseView').props.spans)).toContain(underlineCode);
    });

    test('reports native edits without echoing them back', () => {
        const harness = render({value: 'a', selection: {end: 1, start: 1}});

        commands.setValue.mockClear();
        commands.setSelection.mockClear();
        fire(harness, 'onMdChange', {eventCount: 3, text: 'ab'});
        fire(harness, 'onMdSelection', {end: 2, start: 2, target: 11});

        expect(harness.onChangeText).toHaveBeenCalledWith('ab');
        expect(harness.onSelectionChange.mock.calls[0][0].nativeEvent).toEqual({selection: {end: 2, start: 2}, target: 11});

        harness.update({selection: {end: 2, start: 2}, value: 'ab'});

        expect(commands.setValue).not.toHaveBeenCalled();
        expect(commands.setSelection).not.toHaveBeenCalled();
    });

    test('reverts a native edit and a native selection that the parent does not commit, as TextInput does', () => {
        const harness = render({selection: {end: 1, start: 1}, value: 'a'}, {commits: false});

        commands.setValue.mockClear();
        commands.setSelection.mockClear();
        fire(harness, 'onMdChange', {eventCount: 1, text: 'ab'});

        expect(harness.onChangeText).toHaveBeenCalledWith('ab');
        expect(commands.setValue.mock.calls).toEqual([[NODE, 'a', 1]]);
        expect(commands.setSelection.mock.calls).toEqual([[NODE, 1, 1]]);
        expect(harness.native().props.spansHash).toBe(fnv1aUtf16('a'));

        commands.setSelection.mockClear();
        fire(harness, 'onMdSelection', {end: 0, start: 0, target: 11});

        expect(commands.setSelection.mock.calls).toEqual([[NODE, 1, 1]]);

        harness.update({});

        expect(commands.setValue).toHaveBeenCalledTimes(1);
        expect(commands.setSelection).toHaveBeenCalledTimes(1);
    });

    test('sends a value the parent changed with the latest native event count, then the selection', () => {
        const harness = render({selection: {end: 3, start: 3}, value: '- a'});

        commands.setSelection.mockClear();
        fire(harness, 'onMdChange', {eventCount: 7, text: '- a\n'});
        harness.update({selection: {end: 6, start: 6}, value: '- a\n- '});

        expect(commands.setValue.mock.calls).toEqual([[NODE, '- a\n- ', 7]]);
        expect(commands.setSelection.mock.calls).toEqual([[NODE, 6, 6]]);
        expect(commands.setValue.mock.invocationCallOrder[0]).toBeLessThan(commands.setSelection.mock.invocationCallOrder[0]!);

        harness.update({selection: {end: 6, start: 6}, value: '- a\n- '});

        expect(commands.setValue).toHaveBeenCalledTimes(1);
    });

    test('sends a value changed before any native edit with event count 0', () => {
        const harness = render({value: 'x'});

        harness.update({selection: {end: 6, start: 2}, value: 'x **bold**'});

        expect(commands.setValue.mock.calls).toEqual([[NODE, 'x **bold**', 0]]);
        expect(commands.setSelection).toHaveBeenLastCalledWith(NODE, 2, 6);
    });

    test('sends the selection at mount and when it differs from the last native selection', () => {
        const harness = render({selection: {end: 1, start: 1}, value: 'abc'});

        expect(commands.setSelection.mock.calls).toEqual([[NODE, 1, 1]]);
        expect(commands.setValue).not.toHaveBeenCalled();

        harness.update({selection: {end: 3, start: 0}});

        expect(commands.setSelection).toHaveBeenLastCalledWith(NODE, 0, 3);
        expect(commands.setSelection).toHaveBeenCalledTimes(2);
    });

    test('does not echo a native selection that the parent only clamped to its older value or ordered', () => {
        // MarkdownEditor clamps the selection to its value, which still lacks a paste whose selection native reported first.
        const editor = renderEditor('abcd');

        fire(editor, 'onMdSelection', {end: 2, start: 2, target: 11});
        commands.setSelection.mockClear();
        commands.setValue.mockClear();
        fire(editor, 'onMdSelection', {end: 7, start: 7, target: 11});
        fire(editor, 'onMdChange', {eventCount: 1, text: 'abxxxxxcd'});

        expect(commands.setSelection).not.toHaveBeenCalled();
        expect(commands.setValue).not.toHaveBeenCalled();

        // A selection dragged backwards keeps its anchor: native reports it as it is, MarkdownEditor orders it.
        fire(editor, 'onMdSelection', {end: 2, start: 5, target: 11});

        expect(commands.setSelection).not.toHaveBeenCalled();

        // A parent that passes the native selection through unordered is not echoed either.
        const harness = render({selection: {end: 1, start: 1}, value: 'abcdef'});

        commands.setSelection.mockClear();
        fire(harness, 'onMdSelection', {end: 2, start: 5, target: 11});

        expect(harness.onSelectionChange.mock.calls[0][0].nativeEvent.selection).toEqual({end: 2, start: 5});
        expect(commands.setSelection).not.toHaveBeenCalled();
    });

    test('sizes the view from native content height, clamped to the style maxHeight', () => {
        const harness = render({style: {fontSize: 17, lineHeight: 22, maxHeight: 80}, value: 'a'});

        expect(StyleSheet.flatten(harness.native().props.style).height).toBeUndefined();
        expect(harness.native().props).toMatchObject({fontSize: 17, lineHeight: 22, maxHeight: 80});

        fire(harness, 'onMdContentSize', {height: 120});
        expect(StyleSheet.flatten(harness.native().props.style).height).toBe(80);

        fire(harness, 'onMdContentSize', {height: 50});
        expect(StyleSheet.flatten(harness.native().props.style).height).toBe(50);

        const unbounded = render({value: 'a'});

        fire(unbounded, 'onMdContentSize', {height: 500});
        expect(StyleSheet.flatten(unbounded.native().props.style).height).toBe(500);
        expect(unbounded.native().props.maxHeight).toBeUndefined();
    });

    test('keeps a height the style sets instead of following the content height', () => {
        const harness = render({style: {height: 300}, value: 'a'});

        fire(harness, 'onMdContentSize', {height: 40});
        expect(StyleSheet.flatten(harness.native().props.style).height).toBe(300);

        fire(harness, 'onMdContentSize', {height: 900});
        expect(StyleSheet.flatten(harness.native().props.style).height).toBe(300);

        const auto = render({style: {height: 'auto'}, value: 'a'});

        fire(auto, 'onMdContentSize', {height: 40});
        expect(StyleSheet.flatten(auto.native().props.style).height).toBe(40);
    });

    test('exposes focus, blur, isFocused and clear on the ref and forwards focus events', () => {
        const onFocus = jest.fn();
        const onBlur = jest.fn();
        const harness = render({onBlur, onFocus, value: 'abc'});

        harness.ref.current!.focus();
        harness.ref.current!.blur();

        expect(commands.focus).toHaveBeenCalledWith(NODE);
        expect(commands.blur).toHaveBeenCalledWith(NODE);
        expect(harness.ref.current!.isFocused()).toBe(false);

        fire(harness, 'onMdFocus', {target: 11});
        expect(harness.ref.current!.isFocused()).toBe(true);
        expect(onFocus.mock.calls[0][0].nativeEvent).toEqual({target: 11});

        fire(harness, 'onMdBlur', {target: 11});
        expect(harness.ref.current!.isFocused()).toBe(false);
        expect(onBlur).toHaveBeenCalledTimes(1);

        harness.ref.current!.clear();
        expect(harness.onChangeText).toHaveBeenCalledWith('');
    });

    test('takes part in TextInputState, so Keyboard.dismiss and ScrollView see the focused view', () => {
        const node = {native: 'focus probe'};
        const harness = render({value: 'abc'}, {node});
        const iosBlur = jest.spyOn(IOSTextInputCommands, 'blur').mockImplementation(() => undefined);

        expect(TextInputState.isTextInput(node)).toBe(true);

        harness.ref.current!.focus();
        expect(TextInput.State.currentlyFocusedInput()).toBe(node);
        expect(harness.ref.current!.isFocused()).toBe(true);

        fire(harness, 'onMdBlur', {target: 11});
        expect(TextInput.State.currentlyFocusedInput()).toBeNull();
        expect(harness.ref.current!.isFocused()).toBe(false);

        fire(harness, 'onMdFocus', {target: 11});
        expect(TextInput.State.currentlyFocusedInput()).toBe(node);

        // Keyboard.dismiss blurs the focused input through the command named 'blur', which the view supports.
        Keyboard.dismiss();
        expect(iosBlur).toHaveBeenCalledWith(node);
        expect(TextInput.State.currentlyFocusedInput()).toBeNull();
        expect(harness.ref.current!.isFocused()).toBe(false);

        // Unmounting a focused view unregisters and blurs it.
        fire(harness, 'onMdFocus', {target: 11});
        commands.blur.mockClear();
        renderer.act(() => harness.tree.unmount());

        expect(TextInputState.isTextInput(node)).toBe(false);
        expect(TextInput.State.currentlyFocusedInput()).toBeNull();
        expect(commands.blur).toHaveBeenCalledWith(node);

        iosBlur.mockRestore();
    });

    test('does not focus an input that is not editable', () => {
        const harness = render({editable: false, value: 'abc'}, {node: {native: 'read-only probe'}});

        harness.ref.current!.focus();

        expect(commands.focus).not.toHaveBeenCalled();
        expect(harness.ref.current!.isFocused()).toBe(false);
    });

    test('resolves the theme from the color scheme, format styles and text style', () => {
        expect(render({value: ''}).native().props).toMatchObject({codeBackgroundColor: '#EFF4F8', linkColor: '#1D6FD6', syntaxColor: '#9AA5B1', textColor: '#1F2933'});
        expect(render({colorScheme: 'dark', value: ''}).native().props).toMatchObject({codeBackgroundColor: '#2A2F36', linkColor: '#6CB4FF', syntaxColor: '#6B7785', textColor: '#E4E7EB'});
        expect(render({formatStyles: {'inline-code': {backgroundColor: 'gold'}, blockquote: {borderLeftColor: 'teal'}, link: {color: 'red'}, syntax: {color: 'gray'}}, style: {color: 'navy'}, value: ''}).native().props).toMatchObject({codeBackgroundColor: 'gold', linkColor: 'red', placeholderTextColor: 'gray', quoteBarColor: 'teal', syntaxColor: 'gray', textColor: 'navy'});
    });

    test('passes the editing props', () => {
        expect(render({value: ''}).native().props).toMatchObject({autoCapitalize: 'sentences', autoCorrect: true, editable: true, placeholder: ''});
        expect(render({autoCapitalize: 'none', autoCorrect: false, editable: false, placeholder: 'Write', placeholderTextColor: 'pink', value: ''}).native().props).toMatchObject({autoCapitalize: 'none', autoCorrect: false, editable: false, placeholder: 'Write', placeholderTextColor: 'pink'});
        expect(render({readOnly: true, value: ''}).native().props.editable).toBe(false);
    });

    test('works as the rich input of MarkdownEditor', async () => {
        const onChangeText = jest.fn();
        const editor = renderEditor('hi', onChangeText);

        expect(editor.native().props.text).toBe('hi');

        commands.setValue.mockClear();
        fire(editor, 'onMdChange', {eventCount: 1, text: 'hi!'});

        expect(onChangeText).toHaveBeenLastCalledWith('hi!');
        expect(commands.setValue).not.toHaveBeenCalled();

        // A toolbar command changes the value in JS; the new value goes to native with the native event count.
        const [bold] = editor.tree.root.findAll(instance => instance.props.accessibilityLabel === 'Bold' && typeof instance.props.onPress === 'function');

        await renderer.act(async () => {
            await bold!.props.onPress();
        });

        const commanded: string = onChangeText.mock.lastCall[0];

        expect(commanded).not.toBe('hi!');
        expect(commanded).toContain('**');
        expect(commands.setValue.mock.calls).toEqual([[NODE, commanded, 1]]);
    });
});
