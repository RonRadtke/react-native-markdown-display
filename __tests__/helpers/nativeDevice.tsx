import React from 'react';
import {Platform} from 'react-native';
import renderer from 'react-test-renderer';

import {MarkdownEditor, type MarkdownEditorMode, type MarkdownEditorProps, type MarkdownSelection} from '../../src';

/**
 * React Native's real `TextInput` JavaScript on a small model of the native views, for the platform Jest runs as. The
 * model follows `ReactEditText`, `ReactTextInputManager` and `MountItemDispatcher` on Android and
 * `RCTTextInputComponentView` on iOS (0.84 and 0.89):
 *
 * - A typed text and its caret are sent together, so both are handled before React renders the text.
 * - React Native reuses its event objects: one that is read after its handler throws here.
 * - Android runs view commands before it mounts text, and those for a view that is not mounted yet right after it. A
 *   command sets its text without styles and then its selection. An input that gets the focus before its first layout
 *   moves its caret behind the text; the emulator reported that caret before or after the focus. With the focus every
 *   input reports a caret JavaScript was not told about.
 * - iOS mounts first. A text set by JavaScript keeps the caret's distance to the end, a selection outside the text is
 *   ignored, and JavaScript is not told about carets it caused, except for the first one of a new input. A tap on the
 *   place where the caret already is reports the focus only.
 */
interface NativeCommand {
    count: number;
    end: number;
    input: object;
    kind: 'blur' | 'focus' | 'selection';
    start: number;
    text: string | null | undefined;
}

interface NativeView {
    count: number;
    end: number;
    hasLayout: boolean;
    mounted: string | null;
    start: number;
    styled: boolean;
    text: string;
    /** The caret JavaScript was told last. */
    told: MarkdownSelection;
}

type NativeEvent = {kind: 'press'; label: string} | ({input: object} & ({kind: 'blur' | 'focus' | 'submit'} | {count: number; kind: 'change'; text: string} | {kind: 'select'; selection: MarkdownSelection}));

const mockCommands: NativeCommand[] = [];

const mockNativeInput = () => {
    const {Component, createElement} = jest.requireActual('react');

    class NativeInput extends Component {
        blur(): void {
            const {default: state} = jest.requireActual('react-native/Libraries/Components/TextInput/TextInputState');

            if (state.currentlyFocusedInput() === this) {
                state.blurInput(this);
                mockCommands.push({count: 0, end: -1, input: this, kind: 'blur', start: -1, text: null});
            }
        }
        /** As `TextInputState.focusTextInput`: the input counts as focused before the native side answers. */
        focus(): void {
            const {default: state} = jest.requireActual('react-native/Libraries/Components/TextInput/TextInputState');

            if (state.currentlyFocusedInput() === this) {
                return;
            }

            state.focusInput(this);
            mockCommands.push({count: 0, end: -1, input: this, kind: 'focus', start: -1, text: null});
        }
        render(): React.ReactNode {
            return createElement('NativeInput', this.props, this.props.children);
        }
    }

    return {__esModule: true, Commands: {blur: () => undefined, focus: () => undefined, setTextAndSelection: (input: object, count: number, text: string | null | undefined, start: number, end: number) => mockCommands.push({count, end, input, kind: 'selection', start, text})}, default: NativeInput};
};

jest.mock('react-native/Libraries/Components/TextInput/TextInput', () => jest.requireActual('react-native/Libraries/Components/TextInput/TextInput'));
jest.mock('react-native/Libraries/Components/TextInput/AndroidTextInputNativeComponent', () => mockNativeInput());
jest.mock('react-native/Libraries/Components/TextInput/RCTMultilineTextInputNativeComponent', () => mockNativeInput());

const isAndroid = Platform.OS === 'android';

const textOf = (node: renderer.ReactTestInstance | string): string => (typeof node === 'string' ? node : node.children.map(textOf).join(''));

const clamp = (offset: number, text: string): number => Math.min(Math.max(offset, 0), text.length);

/** Calls a handler with an event that cannot be read afterwards. */
const send = (handler: ((event: {nativeEvent: object}) => void) | undefined, nativeEvent: object): void => {
    const event = {nativeEvent};

    handler?.(event);
    Object.defineProperty(event, 'nativeEvent', {
        enumerable: true,
        get: () => {
            throw new Error('An event was read after its handler');
        },
    });
};

export interface DeviceOptions extends Partial<Omit<MarkdownEditorProps, 'mode' | 'onChangeText' | 'value'>> {
    /** When Android reports the caret of an input that gets the focus. */
    caretEvent?: 'after the focus' | 'before the focus';
    /** Text the parent sets in an effect of the first render. */
    draft?: string;
    /** Whether the parent takes a typed text over in a later task. */
    isLateParent?: boolean;
    /** Whether React renders after every event of the native side, a typed text and its caret aside. */
    isSplit?: boolean;
    mode?: MarkdownEditorMode;
    /** Whether the native side ignores that JavaScript gives an input the focus. */
    refusesFocus?: () => boolean;
    /** What the parent makes of a typed text; it keeps the text by default. */
    transform?: (next: string, previous: string) => string;
}

export interface Device {
    /** Runs actions of the user whose events reach JavaScript in one task, before React renders any of them. */
    batch: (actions: () => void) => void;
    /** The user closes the keyboard. */
    blur: () => void;
    isStyled: () => boolean;
    /** The user does `next` after JavaScript has handled `first`, but before the native side has its answer. */
    overtake: (first: () => unknown, next: () => void) => Promise<void>;
    /** What the parent of the editor was told about the caret last. */
    lastReported: () => MarkdownSelection | null;
    /** The parent changes the text on its own. */
    edit: (change: (value: string) => string) => void;
    /** Inserts a text in one step. */
    paste: (text: string) => void;
    press: (label: string) => Promise<void>;
    select: (start: number, end?: number) => void;
    /** The text of the focused input with its native selection in brackets. */
    show: () => string;
    styledPieces: () => number;
    /** Presses the return key of an input that does not take a line break. */
    submit: () => void;
    switchMode: (mode: MarkdownEditorMode) => void;
    /** Taps into the last input that shows `text`, which focuses it. */
    tap: (text: string, offset?: number) => void;
    /** The texts of all native inputs as JavaScript mounts them. */
    texts: () => string[];
    tree: renderer.ReactTestRenderer;
    type: (text: string) => void;
    /** Renders the editor with other props. */
    update: (props: Partial<MarkdownEditorProps>) => void;
    value: () => string;
}

export const createDevice = (initial: string, {caretEvent = 'before the focus', draft, isLateParent = false, isSplit = false, mode: initialMode = 'wysiwyg', onSelectionChange, refusesFocus = () => false, transform = next => next, ...initialProps}: DeviceOptions = {}): Device => {
    let value = initial;
    let isHeld = false;
    let late: (() => void)[] = [];
    let setMode: (mode: MarkdownEditorMode) => void = () => undefined;
    let setProps: (props: typeof initialProps) => void = () => undefined;
    let setText: (change: (value: string) => string) => void = () => undefined;
    let reported: MarkdownSelection | null = null;
    let tree: renderer.ReactTestRenderer | undefined;
    const App = (): React.JSX.Element => {
        const [current, setCurrent] = React.useState(initial);
        const [mode, changeMode] = React.useState(initialMode);
        const [props, changeProps] = React.useState(initialProps);

        value = current;
        setMode = changeMode;
        setProps = changeProps;
        setText = setCurrent;

        React.useEffect(() => {
            if (draft !== undefined) {
                setCurrent(draft);
            }
        }, []);

        return (
            <MarkdownEditor
                {...props}
                mode={mode}
                onChangeText={next => {
                    const commit = (): void => setCurrent(previous => transform(next, previous));

                    if (isLateParent) {
                        late.push(commit);
                    } else {
                        commit();
                    }
                }}
                onSelectionChange={event => {
                    reported = event.nativeEvent.selection;
                    onSelectionChange?.(event);
                }}
                value={current}
            />
        );
    };

    mockCommands.length = 0;
    renderer.act(() => {
        tree = renderer.create(<App />);
    });

    const root = tree!.root;
    const views = new Map<object, NativeView>();
    let events: NativeEvent[] = [];
    let focused: object | null = null;

    const hosts = (): renderer.ReactTestInstance[] => root.findAll(node => (node.type as unknown) === 'NativeInput');
    const inputOf = (host: renderer.ReactTestInstance): object => host.parent!.instance;
    const hostOf = (input: object | null): renderer.ReactTestInstance => {
        const host = hosts().find(candidate => inputOf(candidate) === input);

        if (!host) {
            throw new Error('The input is not mounted');
        }

        return host;
    };
    const mountedText = (host: renderer.ReactTestInstance): string => `${host.props.text ?? ''}${textOf(host)}`;
    const focusedView = (): NativeView => {
        const view = focused && views.get(focused);

        if (!view) {
            throw new Error('No input has the focus');
        }

        return view;
    };

    const moveSelection = (input: object, start: number, end: number, isUser: boolean): void => {
        const view = views.get(input)!;
        const next = {end: clamp(end, view.text), start: clamp(start, view.text)};

        if (!isAndroid && !isUser && Math.max(start, end) > view.text.length) {
            return;
        }

        if (next.start === view.start && next.end === view.end) {
            return;
        }

        view.start = next.start;
        view.end = next.end;

        if (isUser || (isAndroid && focused === input)) {
            view.told = next;
            events.push({input, kind: 'select', selection: next});
        }
    };
    const replaceText = (input: object, text: string): void => {
        const view = views.get(input)!;
        const {end, start, text: previous} = view;
        const fromEnd = previous.length - start;

        view.text = text;

        if (!isAndroid) {
            moveSelection(input, text.length - fromEnd, text.length - fromEnd, false);

            const {selection} = hostOf(input).props;

            if (selection && selection.start !== selection.end) {
                moveSelection(input, selection.start, selection.end, false);
            }

            return;
        }

        // `SpannableStringBuilder.replace` over the whole text: a caret inside it keeps its relative position.
        const move = (offset: number): number => (offset <= 0 ? 0 : offset >= previous.length ? text.length : Math.trunc((offset * text.length) / previous.length));

        moveSelection(input, move(start), move(end), false);
    };
    const giveFocus = (input: object, select: () => void): void => {
        if (focused === input) {
            select();
            return;
        }

        if (focused && views.has(focused)) {
            events.push({input: focused, kind: 'blur'});
        }

        focused = input;

        const isCaretFirst = isAndroid && caretEvent === 'before the focus';

        if (isCaretFirst) {
            select();
        }

        events.push({input, kind: 'focus'});

        if (!isCaretFirst) {
            select();
        }

        const view = views.get(input)!;

        if (isAndroid && (view.told.start !== view.start || view.told.end !== view.end)) {
            view.told = {end: view.end, start: view.start};
            events.push({input, kind: 'select', selection: view.told});
        }
    };
    const focusByCode = (input: object): void => {
        const {hasLayout, text} = views.get(input)!;

        giveFocus(input, () => {
            if (isAndroid && !hasLayout) {
                moveSelection(input, text.length, text.length, false);
            }
        });
    };
    const run = (commands: readonly NativeCommand[]): void => {
        for (const {count, end, input, kind, start, text} of commands) {
            const view = views.get(input);

            if (!view) {
                continue;
            }

            if (kind === 'blur') {
                if (focused === input) {
                    focused = null;
                    events.push({input, kind: 'blur'});
                }
            } else if (kind === 'focus') {
                // A disabled view does not take the focus.
                if (hostOf(input).props.editable !== false && !refusesFocus()) {
                    focusByCode(input);
                }
            } else if (isAndroid ? count >= view.count : count === view.count) {
                if (typeof text === 'string' && (isAndroid || text !== view.text)) {
                    replaceText(input, text);
                    view.styled = false;
                }

                if (start >= 0) {
                    moveSelection(input, start, end, false);
                }
            }
        }
    };
    const mount = (): void => {
        const mounted = hosts();

        for (const input of [...views.keys()]) {
            if (!mounted.some(host => inputOf(host) === input)) {
                views.delete(input);
                focused = focused === input ? null : focused;
            }
        }

        for (const host of mounted) {
            const input = inputOf(host);
            const text = mountedText(host);
            const view = views.get(input);

            if (!view) {
                const caret = isAndroid ? 0 : text.length;

                views.set(input, {count: 0, end: caret, hasLayout: false, mounted: text, start: caret, styled: true, text, told: {end: caret, start: caret}});

                if (!isAndroid && host.props.selection && host.props.selection.end <= text.length) {
                    moveSelection(input, host.props.selection.start, host.props.selection.end, true);
                }

                if (host.props.autoFocus) {
                    focusByCode(input);
                }

                continue;
            }

            const count: number = host.props.mostRecentEventCount;

            if (text === view.mounted || (isAndroid ? count < view.count : count !== view.count)) {
                continue;
            }

            const fromEnd = view.start === view.end ? view.text.length - view.start : null;

            view.mounted = text;
            view.styled = true;
            replaceText(input, text);

            if (isAndroid && fromEnd !== null) {
                moveSelection(input, text.length - fromEnd, text.length - fromEnd, false);
            }
        }
    };
    const pressButton = (label: string): void => {
        root.findAll(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function')[0]!.props.onPress();
    };
    const deliver = (event: NativeEvent): void => {
        if (event.kind === 'press') {
            pressButton(event.label);
            return;
        }

        if (!hosts().some(host => inputOf(host) === event.input)) {
            return;
        }

        const {props: handlers} = hostOf(event.input);

        if (event.kind === 'change') {
            send(handlers.onChange, {eventCount: event.count, text: event.text});
        } else if (event.kind === 'select') {
            send(handlers.onSelectionChange, {selection: event.selection});
        } else if (event.kind === 'focus') {
            send(handlers.onFocus, {});
        } else if (event.kind === 'submit') {
            send(handlers.onSubmitEditing, {});
        } else {
            send(handlers.onBlur, {});
        }
    };
    /** Lets the native side run what JavaScript sent and JavaScript the events of it, until nothing is left. */
    const settle = (): void => {
        if (isHeld) {
            return;
        }

        for (let round = 0; round < 20; round += 1) {
            const commands = mockCommands.splice(0);

            if (isAndroid) {
                const isMounted = commands.map(({input}) => views.has(input));

                run(commands.filter((_, index) => isMounted[index]));
                mount();
                run(commands.filter((_, index) => !isMounted[index]));
            } else {
                mount();
                run(commands);
            }

            views.forEach(view => {
                view.hasLayout = true;
            });

            const sent = events;
            events = [];

            if (sent.length > 0 && isSplit) {
                sent.forEach((event, index) => {
                    if (event.kind === 'change') {
                        renderer.act(() => sent.slice(index, index + 2).forEach(deliver));
                    } else if (sent[index - 1]?.kind !== 'change') {
                        renderer.act(() => deliver(event));
                    }
                });
            } else if (sent.length > 0) {
                renderer.act(() => sent.forEach(deliver));
            } else if (late.length > 0) {
                const commits = late;
                late = [];
                renderer.act(() => commits.forEach(commit => commit()));
            } else if (mockCommands.length === 0) {
                return;
            }
        }

        throw new Error('The inputs never settled');
    };

    settle();

    const insert = (text: string): void => {
        const input = focused!;
        const view = focusedView();
        const caret = view.start + text.length;

        view.text = view.text.slice(0, view.start) + text + view.text.slice(view.end);
        view.start = caret;
        view.end = caret;
        view.told = {end: caret, start: caret};
        view.count += 1;
        events.push({count: view.count, input, kind: 'change', text: view.text}, {input, kind: 'select', selection: {end: caret, start: caret}});
        settle();
    };

    return {
        batch: actions => {
            isHeld = true;
            actions();
            isHeld = false;
            settle();
        },
        blur: () => {
            events.push({input: focused!, kind: 'blur'});
            focused = null;
            settle();
        },
        isStyled: () => focusedView().styled,
        lastReported: () => reported,
        edit: change => {
            renderer.act(() => setText(change));
            settle();
        },
        overtake: async (first, next) => {
            isHeld = true;
            first();

            const sent = events;
            events = [];
            await renderer.act(async () => sent.forEach(deliver));
            next();
            isHeld = false;
            settle();
        },
        paste: insert,
        press: async label => {
            if (isHeld) {
                events.push({kind: 'press', label});
                return;
            }

            await renderer.act(async () => pressButton(label));
            settle();
        },
        select: (start, end = start) => {
            focusedView();
            moveSelection(focused!, start, end, true);
            settle();
        },
        show: () => {
            const {end, start, text} = focusedView();

            return `${text.slice(0, start)}[${text.slice(start, end)}]${text.slice(end)}`;
        },
        styledPieces: () => hosts().reduce((sum, host) => sum + host.findAll(node => (node.type as unknown) === 'Text' && Boolean(node.props.style)).length, 0),
        submit: () => {
            events.push({input: focused!, kind: 'submit'});
            settle();
        },
        switchMode: mode => {
            renderer.act(() => setMode(mode));
            settle();
        },
        tap: (text, offset = text.length) => {
            const input = [...views].reverse().find(([, view]) => view.text === text)?.[0];

            if (!input) {
                throw new Error(`No input shows ${JSON.stringify(text)}`);
            }

            giveFocus(input, () => moveSelection(input, offset, offset, true));
            settle();
        },
        texts: () => hosts().map(mountedText),
        tree: tree!,
        type: text => {
            for (const character of text) {
                insert(character);
            }
        },
        update: props => {
            renderer.act(() => setProps({...initialProps, ...props}));
            settle();
        },
        value: () => value,
    };
};
