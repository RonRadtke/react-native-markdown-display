import React from 'react';
import {TextInput, UIManager} from 'react-native';
import renderer from 'react-test-renderer';

import {MarkdownStyledTextInput} from '../../../src';
import MarkdownWysiwygInput from '../src/MarkdownWysiwygInput';

jest.mock('@ronradtke/react-native-markdown-display', () => jest.requireActual('../../../src'), {virtual: true});

jest.mock('../src/native/MarkdownProseViewNativeComponent', () => ({__esModule: true, Commands: {blur: jest.fn(), focus: jest.fn(), setSelection: jest.fn(), setValue: jest.fn()}, default: 'MarkdownProseView'}));

const render = (value: string, ref?: React.RefObject<TextInput | null>): renderer.ReactTestRenderer => {
    let tree: renderer.ReactTestRenderer | undefined;

    renderer.act(() => {
        tree = renderer.create(<MarkdownWysiwygInput onChangeText={jest.fn()} ref={ref} selection={{end: 0, start: 0}} value={value} />);
    });

    return tree!;
};

beforeEach(() => {
    jest.clearAllMocks();
});

describe('MarkdownWysiwygInput without the native view', () => {
    test('renders MarkdownStyledTextInput and warns once in development', () => {
        const hasViewManagerConfig = jest.spyOn(UIManager, 'hasViewManagerConfig').mockReturnValue(false);
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        const ref = React.createRef<TextInput>();
        const tree = render('**a**', ref);

        render('b');

        expect(hasViewManagerConfig).toHaveBeenCalledWith('MarkdownProseView');
        expect(tree.root.findByType(MarkdownStyledTextInput).props.value).toBe('**a**');
        expect(tree.root.findAll(node => node.type === 'MarkdownProseView')).toHaveLength(0);
        expect(ref.current).toBeInstanceOf(TextInput);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0]![0]).toContain('MarkdownProseView');

        warn.mockRestore();
    });

    test('falls back when the registry check throws', () => {
        jest.spyOn(UIManager, 'hasViewManagerConfig').mockImplementation(() => {
            throw new Error('unstable_hasComponent: Global function is not registered');
        });

        expect(render('x').root.findByType(MarkdownStyledTextInput).props.value).toBe('x');
    });

    test('keeps its choice for the lifetime of a mounted input', () => {
        const hasViewManagerConfig = jest.spyOn(UIManager, 'hasViewManagerConfig').mockReturnValue(true);
        let tree: renderer.ReactTestRenderer | undefined;

        renderer.act(() => {
            tree = renderer.create(<MarkdownWysiwygInput onChangeText={jest.fn()} selection={{end: 0, start: 0}} value="a" />, {createNodeMock: () => ({})});
        });

        hasViewManagerConfig.mockReturnValue(false);
        renderer.act(() => tree!.update(<MarkdownWysiwygInput onChangeText={jest.fn()} selection={{end: 0, start: 0}} value="ab" />));

        expect(tree!.root.findAll(node => node.type === 'MarkdownProseView')).toHaveLength(1);
        expect(hasViewManagerConfig).toHaveBeenCalledTimes(1);
    });
});
