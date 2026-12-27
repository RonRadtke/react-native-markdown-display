import React from 'react';
import renderer from 'react-test-renderer';
import {Platform} from 'react-native';

import {MarkdownEditor, type MarkdownEditorMode} from '../src';

/**
 * React Native's real Android `TextInput` JavaScript on a small model of the native view. The model follows
 * `ReactEditText` and `ReactTextInputManager` (0.84 and 0.89): view commands run before the mounted text, a command
 * sets its text and then its selection, and a mounted text moves the selection it finds. A command for a view that is
 * not mounted yet runs after the first mount, and a text set by a command has no styles.
 */
interface Command {
    count: number;
    end: number;
    start: number;
    text: string | null | undefined;
}

const mockCommands: Command[] = [];

jest.mock('react-native/Libraries/Components/TextInput/TextInput', () => jest.requireActual('react-native/Libraries/Components/TextInput/TextInput'));
jest.mock('react-native/Libraries/Components/TextInput/AndroidTextInputNativeComponent', () => {
    const {Component, createElement} = jest.requireActual('react');

    class AndroidTextInput extends Component {
        blur(): void {}
        focus(): void {}
        render(): React.ReactNode {
            return createElement('AndroidTextInput', this.props, this.props.children);
        }
    }

    return {
        __esModule: true,
        Commands: {
            blur: () => undefined,
            focus: () => undefined,
            setTextAndSelection: (_view: unknown, count: number, text: string | null | undefined, start: number, end: number) => mockCommands.push({count, end, start, text}),
        },
        default: AndroidTextInput,
    };
});

type Json = renderer.ReactTestRendererJSON | string | (renderer.ReactTestRendererJSON | string)[] | null;

const findInput = (node: Json): renderer.ReactTestRendererJSON | null => {
    if (node === null || typeof node === 'string') {
        return null;
    }

    if (Array.isArray(node)) {
        return node.map(findInput).find(found => found !== null) ?? null;
    }

    return node.type === 'AndroidTextInput' ? node : findInput(node.children);
};

const textOf = (node: Json): string => (node === null ? '' : typeof node === 'string' ? node : Array.isArray(node) ? node.map(textOf).join('') : textOf(node.children));

const createDevice = (initial: string, mode: MarkdownEditorMode, draft?: string) => {
    let value = initial;
    let tree: renderer.ReactTestRenderer | undefined;
    const App = (): React.JSX.Element => {
        const [current, setCurrent] = React.useState(initial);
        value = current;

        React.useEffect(() => {
            if (draft !== undefined) {
                setCurrent(draft);
            }
        }, []);

        return <MarkdownEditor mode={mode} onChangeText={setCurrent} value={current} />;
    };

    mockCommands.length = 0;
    renderer.act(() => {
        tree = renderer.create(<App />);
    });

    const host = () => tree!.root.find(node => (node.type as unknown) === 'AndroidTextInput');
    const mountedText = (): string => {
        const input = findInput(tree!.toJSON())!;

        return `${(input.props as {text?: string}).text ?? ''}${textOf(input.children)}`;
    };
    const view = {count: 0, end: 0, mounted: '', start: 0, styled: true, text: ''};
    let events: {end: number; start: number}[] = [];

    const select = (start: number, end: number): void => {
        const clamp = (offset: number): number => Math.min(Math.max(offset, 0), view.text.length);

        if (clamp(start) !== view.start || clamp(end) !== view.end) {
            view.start = clamp(start);
            view.end = clamp(end);
            events.push({end: view.end, start: view.start});
        }
    };
    /** `SpannableStringBuilder.replace` over the whole text: a caret inside it keeps its relative position. */
    const replaceText = (text: string): void => {
        const previousLength = view.text.length;
        const move = (offset: number): number => (offset <= 0 ? 0 : offset >= previousLength ? text.length : Math.trunc((offset * text.length) / previousLength));
        const [start, end] = [move(view.start), move(view.end)];

        view.text = text;
        select(start, end);
    };
    const runCommands = (): void => {
        for (const command of mockCommands.splice(0)) {
            if (command.count >= view.count) {
                if (typeof command.text === 'string') {
                    replaceText(command.text);
                    view.styled = false;
                }

                if (command.start >= 0) {
                    select(command.start, command.end);
                }
            }
        }
    };
    const mountText = (): void => {
        const text = mountedText();

        if (text !== view.mounted) {
            const fromEnd = view.start === view.end ? view.text.length - view.start : null;

            view.mounted = text;
            view.styled = true;
            replaceText(text);

            if (fromEnd !== null) {
                select(text.length - fromEnd, text.length - fromEnd);
            }
        }
    };
    const settle = (): void => {
        for (let round = 0; round < 10; round += 1) {
            runCommands();
            mountText();
            const sent = events;
            events = [];

            if (sent.length === 0 && mockCommands.length === 0) {
                return;
            }

            renderer.act(() => {
                for (const selection of sent) {
                    host().props.onSelectionChange({nativeEvent: {selection}});
                }
            });
        }

        throw new Error('The selection never settled');
    };

    mountText();
    events = [];
    settle();

    return {
        focus: (): void => {
            renderer.act(() => {
                host().props.onFocus({nativeEvent: {target: 1}});
            });
            settle();
        },
        isStyled: (): boolean => view.styled,
        press: async (label: string): Promise<void> => {
            await renderer.act(async () => {
                tree!.root.findAll(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function')[0]!.props.onPress();
            });
            settle();
        },
        select: (start: number, end = start): void => {
            select(start, end);
            settle();
        },
        show: (): string => `${view.text.slice(0, view.start)}[${view.text.slice(view.start, view.end)}]${view.text.slice(view.end)}`,
        styledPieces: (): number => {
            const count = (node: Json): number => (node === null || typeof node === 'string' ? 0 : Array.isArray(node) ? node.reduce((sum, child) => sum + count(child), 0) : (node.type === 'Text' && node.props['style'] ? 1 : 0) + count(node.children));

            return count(findInput(tree!.toJSON())!.children);
        },
        type: (text: string): void => {
            for (const character of text) {
                view.text = view.text.slice(0, view.start) + character + view.text.slice(view.end);
                view.start += 1;
                view.end = view.start;
                view.count += 1;
                view.mounted = '';
                renderer.act(() => {
                    host().props.onChange({nativeEvent: {eventCount: view.count, text: view.text}});
                    host().props.onSelectionChange({nativeEvent: {selection: {end: view.end, start: view.start}}});
                });
                settle();
            }
        },
        value: (): string => value,
        mountedText,
    };
};

test('runs React Native as Android', () => {
    expect(Platform.OS).toBe('android');
});

describe.each(['plaintext', 'wysiwyg'] as const)('the native caret in %s mode', mode => {
    test('a command keeps the selected word selected', async () => {
        const device = createDevice('hello world foo', mode);

        device.focus();
        device.select(6, 11);
        await device.press('Bold');
        expect(device.show()).toBe('hello **[world]** foo');

        device.type('X');
        expect(device.value()).toBe('hello **X** foo');
    });

    test('Enter in the middle of a list puts the caret into the new item', () => {
        const device = createDevice('- a\n- b\n- c', mode);

        device.focus();
        device.select(3);
        device.type('\nNEW');

        expect(device.value()).toBe('- a\n- NEW\n- b\n- c');
        expect(device.show()).toBe('- a\n- NEW[]\n- b\n- c');
    });

    test('a block command above other text keeps the caret', async () => {
        const device = createDevice('intro\n\nlast paragraph', mode);

        device.focus();
        device.select(6);
        await device.press('Bullet list');
        device.type('milk');

        expect(device.value()).toBe('intro\n- milk\nlast paragraph');
    });

    test('typing leaves the caret behind the text', () => {
        const device = createDevice('plain **text** here', mode);

        device.focus();
        device.select(5);
        device.type('s!');

        expect(device.show()).toBe('plains![] **text** here');
    });
});

describe('the rich input', () => {
    test('is styled again right after a command', async () => {
        const device = createDevice('hello world', 'wysiwyg');

        device.focus();
        device.select(0, 5);
        await device.press('Bold');

        expect(device.isStyled()).toBe(true);
        expect(device.styledPieces()).toBeGreaterThan(0);
        expect(device.mountedText()).toBe('**hello** world');
    });

    test('is styled when its text is set before the native view exists', () => {
        const device = createDevice('', 'wysiwyg', 'A **draft**');

        expect(device.mountedText()).toBe('A **draft**');
        expect(device.isStyled()).toBe(true);

        device.focus();
        device.select(11);
        device.type('!');
        expect(device.show()).toBe('A **draft**![]');
        expect(device.isStyled()).toBe(true);
    });

    test('shows the end of a very heavily formatted text as plain source', () => {
        const source = Array.from({length: 600}, (_, index) => `**a${index}** _b_`).join('\n');
        const device = createDevice(source, 'wysiwyg');

        expect(device.mountedText()).toBe(source);
        expect(device.styledPieces()).toBeGreaterThan(500);
        expect(device.styledPieces()).toBeLessThanOrEqual(1000);
    });

    test('styles all of a long ordinary text', () => {
        const source = 'A sentence as people write it, with one **strong** word, and then it goes on for a while.\n'.repeat(200);
        const device = createDevice(source, 'wysiwyg');

        expect(device.mountedText()).toBe(source);
        expect(device.styledPieces()).toBe(600);
    });
});
