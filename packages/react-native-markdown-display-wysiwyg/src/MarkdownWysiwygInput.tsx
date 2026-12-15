// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- brings the declaration along when an app type-checks this source from node_modules
/// <reference path="./types/react-native-text-input-state.d.ts" />
import React, {useContext, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {type ColorValue, type NativeSyntheticEvent, StyleSheet, type TextInput, UIManager} from 'react-native';
// eslint-disable-next-line @react-native/no-deep-imports -- the focus registry of Keyboard.dismiss and ScrollView has no public entry point
import TextInputState from 'react-native/Libraries/Components/TextInput/TextInputState';
// eslint-disable-next-line import/no-unresolved -- peer dependency, resolved by the app (tsconfig and the tests alias it to ../../src)
import {buildMarkdownSpans, MarkdownStyledTextContext, MarkdownStyledTextInput, normalizeSelection} from '@ronradtke/react-native-markdown-display';

import MarkdownProseView, {Commands, type MdChangeEvent, type MdContentSizeEvent, type MdFocusEvent, type MdSelectionEvent} from './native/MarkdownProseViewNativeComponent';
import {encodeSpans, fnv1aUtf16} from './wire';

import type {MarkdownEditorColorScheme, MarkdownSelection, MarkdownStyledTextInputProps} from '@ronradtke/react-native-markdown-display';

const COMPONENT_NAME = 'MarkdownProseView';

interface ProseTheme {
    codeBackgroundColor: ColorValue;
    linkColor: ColorValue;
    quoteBarColor: ColorValue;
    syntaxColor: ColorValue;
    textColor: ColorValue;
}

/** The colors of the core's styled input palettes, which the core does not export; the quote bar uses the syntax color. */
const THEMES: Record<MarkdownEditorColorScheme, ProseTheme> = {dark: {codeBackgroundColor: '#2A2F36', linkColor: '#6CB4FF', quoteBarColor: '#6B7785', syntaxColor: '#6B7785', textColor: '#E4E7EB'}, light: {codeBackgroundColor: '#EFF4F8', linkColor: '#1D6FD6', quoteBarColor: '#9AA5B1', syntaxColor: '#9AA5B1', textColor: '#1F2933'}};

/** The `TextInput` methods the native view supports. */
interface ProseInputHandle {
    blur(): void;
    /** Asks the parent for an empty value through `onChangeText('')`; the value then reaches native like any other. */
    clear(): void;
    focus(): void;
    isFocused(): boolean;
}

interface NativeSync {
    eventCount: number;
    /** Last selection native reported or was sent. */
    selection: MarkdownSelection | null;
    /** Last text native reported or was sent. */
    text: string;
}

let warnedMissingNative = false;

/** Whether the app binary contains the native view; false in Expo Go or before a native rebuild. */
const isNativeViewAvailable = (): boolean => {
    let available: boolean;

    try {
        available = UIManager.hasViewManagerConfig(COMPONENT_NAME);
    } catch {
        available = false;
    }

    if (!available && __DEV__ && !warnedMissingNative) {
        warnedMissingNative = true;
        console.warn(`MarkdownWysiwygInput: the native view ${COMPONENT_NAME} is not in this app binary (Expo Go, or no native rebuild after installing). Falling back to MarkdownStyledTextInput.`);
    }

    return available;
};

/** A synthetic event that carries `nativeEvent` and delegates everything else to `event`. */
const withNativeEvent = <Source, Target>(event: NativeSyntheticEvent<Source>, nativeEvent: Target): NativeSyntheticEvent<Target> => ({bubbles: event.bubbles, cancelable: event.cancelable, currentTarget: event.currentTarget, defaultPrevented: event.defaultPrevented, eventPhase: event.eventPhase, isDefaultPrevented: () => event.isDefaultPrevented(), isPropagationStopped: () => event.isPropagationStopped(), isTrusted: event.isTrusted, nativeEvent, persist: () => event.persist(), preventDefault: () => event.preventDefault(), stopPropagation: () => event.stopPropagation(), target: event.target, timeStamp: event.timeStamp, type: event.type});

/**
 * The native prose view behind the `MarkdownInputComponent` contract, a
 * controlled input like `TextInput`: `onMdChange` carries the text and native's
 * event count, and after every native event and every prop change a `value`
 * that differs from the last native text (a command, a shortcut, a parent
 * transform, a rejected edit) is sent with `setValue(value, eventCount)`, which
 * native ignores when it has seen a newer edit. The view registers with React
 * Native's `TextInputState`, so `Keyboard.dismiss` and `ScrollView` see it.
 */
const MarkdownProseInput = React.forwardRef<TextInput, MarkdownStyledTextInputProps>(function MarkdownProseInput({autoCapitalize, autoCorrect, colorScheme, editable, formatStyles, markdownit, onBlur, onChangeText, onFocus, onSelectionChange, placeholder, placeholderTextColor, readOnly, selection, style, underline, value}, ref) {
    const context = useContext(MarkdownStyledTextContext);
    const scheme = colorScheme ?? context.colorScheme ?? 'light';
    const overrides = formatStyles ?? context.formatStyles;
    const parser = markdownit ?? context.markdownit;
    const recognizeUnderline = underline ?? context.underline ?? false;
    const spans = useMemo(() => encodeSpans(buildMarkdownSpans(value, {markdownit: parser, underline: recognizeUnderline})), [parser, recognizeUnderline, value]);
    const spansHash = useMemo(() => fnv1aUtf16(value), [value]);
    const [initialText] = useState(value);
    const [contentHeight, setContentHeight] = useState<number | null>(null);
    // Re-runs the sync effect after a native event, so a value or selection the parent did not commit is sent back.
    const [nativeEvents, setNativeEvents] = useState(0);
    const nativeRef = useRef<React.ComponentRef<typeof MarkdownProseView> | null>(null);
    const sync = useRef<NativeSync>({eventCount: 0, selection: null, text: value});
    const isEditable = editable !== false && readOnly !== true;

    const textStyle = useMemo(() => StyleSheet.flatten(style), [style]);
    // Only sent with a numeric style maxHeight: Fabric parses this prop and Yoga's maxHeight from the same raw key.
    const maxHeight = typeof textStyle?.maxHeight === 'number' ? textStyle.maxHeight : undefined;
    // A height the style sets stays, as in TextInput; only an unset or 'auto' height follows the content.
    const followsContent = textStyle?.height === undefined || textStyle.height === 'auto';
    const theme = useMemo((): ProseTheme => {
        const defaults = THEMES[scheme];

        return {codeBackgroundColor: StyleSheet.flatten(overrides?.['inline-code'])?.backgroundColor ?? defaults.codeBackgroundColor, linkColor: StyleSheet.flatten(overrides?.link)?.color ?? defaults.linkColor, quoteBarColor: StyleSheet.flatten(overrides?.blockquote)?.borderLeftColor ?? defaults.quoteBarColor, syntaxColor: StyleSheet.flatten(overrides?.syntax)?.color ?? defaults.syntaxColor, textColor: textStyle?.color ?? defaults.textColor};
    }, [overrides, scheme, textStyle]);

    // As TextInput: the registry tells Keyboard.dismiss and ScrollView which text input is focused.
    useLayoutEffect(() => {
        const view = nativeRef.current;

        if (!view) {
            return undefined;
        }

        TextInputState.registerInput(view);

        return () => {
            TextInputState.unregisterInput(view);

            if (TextInputState.currentlyFocusedInput() === view) {
                TextInputState.blurInput(view);
                Commands.blur(view);
            }
        };
    }, []);

    // The ref is typed `TextInput` by the input contract; only the methods of ProseInputHandle exist on it.
    useImperativeHandle<ProseInputHandle, ProseInputHandle>(
        ref,
        () => ({
            blur: () => {
                if (nativeRef.current) {
                    TextInputState.blurInput(nativeRef.current);
                    Commands.blur(nativeRef.current);
                }
            },
            clear: () => onChangeText(''),
            focus: () => {
                if (nativeRef.current && isEditable) {
                    TextInputState.focusInput(nativeRef.current);
                    Commands.focus(nativeRef.current);
                }
            },
            isFocused: () => nativeRef.current !== null && TextInputState.currentlyFocusedInput() === nativeRef.current,
        }),
        [isEditable, onChangeText],
    );

    // Send what native does not have: a value, then the selection. The selection is compared ordered and clamped to
    // `value` on both sides, so a native selection the parent only ordered or clamped to an older value is not echoed.
    useLayoutEffect(() => {
        const view = nativeRef.current;
        const state = sync.current;

        if (!view) {
            return;
        }

        const valueChanged = value !== state.text;

        if (valueChanged) {
            Commands.setValue(view, value, state.eventCount);
            state.text = value;
        }

        const wanted = normalizeSelection(value, selection);
        const current = state.selection && normalizeSelection(value, state.selection);

        if (valueChanged || current?.start !== wanted.start || current.end !== wanted.end) {
            Commands.setSelection(view, selection.start, selection.end);
            state.selection = {end: selection.end, start: selection.start};
        }
    }, [nativeEvents, selection, value]);

    const handleChange = (event: NativeSyntheticEvent<MdChangeEvent>): void => {
        const {eventCount, text} = event.nativeEvent;

        sync.current.eventCount = eventCount;
        sync.current.text = text;
        setNativeEvents(count => count + 1);
        onChangeText(text);
    };

    const handleSelection = (event: NativeSyntheticEvent<MdSelectionEvent>): void => {
        const {end, start, target} = event.nativeEvent;

        sync.current.selection = {end, start};
        setNativeEvents(count => count + 1);
        onSelectionChange?.(withNativeEvent(event, {selection: {end, start}, target}));
    };

    const handleContentSize = (event: NativeSyntheticEvent<MdContentSizeEvent>): void => setContentHeight(event.nativeEvent.height);

    const handleFocus = (event: NativeSyntheticEvent<MdFocusEvent>): void => {
        TextInputState.focusInput(nativeRef.current);
        onFocus?.(event);
    };

    const handleBlur = (event: NativeSyntheticEvent<MdFocusEvent>): void => {
        TextInputState.blurInput(nativeRef.current);
        onBlur?.(event);
    };

    return <MarkdownProseView autoCapitalize={autoCapitalize ?? 'sentences'} autoCorrect={autoCorrect ?? true} codeBackgroundColor={theme.codeBackgroundColor} editable={isEditable} fontSize={textStyle?.fontSize ?? 0} lineHeight={textStyle?.lineHeight ?? 0} linkColor={theme.linkColor} {...(maxHeight === undefined ? {} : {maxHeight})} onMdBlur={handleBlur} onMdChange={handleChange} onMdContentSize={handleContentSize} onMdFocus={handleFocus} onMdSelection={handleSelection} placeholder={placeholder ?? ''} placeholderTextColor={placeholderTextColor ?? theme.syntaxColor} quoteBarColor={theme.quoteBarColor} ref={nativeRef} spans={spans} spansHash={spansHash} style={[style, contentHeight === null || !followsContent ? null : {height: maxHeight === undefined ? contentHeight : Math.min(contentHeight, maxHeight)}]} syntaxColor={theme.syntaxColor} text={initialText} textColor={theme.textColor} />;
});

MarkdownProseInput.displayName = 'MarkdownProseInput';

/**
 * A `MarkdownInputComponent` that edits markdown in a native prose view
 * (`MarkdownProseView`): the text is the markdown source, byte for byte, and
 * markers are hidden by layout except next to the caret. Pass it as
 * `richInputComponent` to `MarkdownEditor` or as `inputComponent` to
 * `MarkdownTextInput`.
 *
 * Without the native view in the app binary (Expo Go, no rebuild) it renders
 * the core's `MarkdownStyledTextInput` instead and warns once in development.
 *
 * The ref supports `focus`, `blur`, `isFocused` and `clear` (which calls
 * `onChangeText('')`). Other `TextInput` methods (`setNativeProps`,
 * `setSelection`, `measure`, ...) do not exist on it. Of the `TextInput` props
 * it reads `value`, `selection`, `onChangeText`, `onSelectionChange`,
 * `onFocus`, `onBlur`, `style` (text color, font size, line height, max
 * height), `placeholder`, `placeholderTextColor`, `editable`, `readOnly`,
 * `autoCorrect` and `autoCapitalize`; it ignores the others, including
 * `onContentSizeChange`.
 */
const MarkdownWysiwygInput = React.forwardRef<TextInput, MarkdownStyledTextInputProps>(function MarkdownWysiwygInput(props, ref) {
    const [nativeAvailable] = useState(isNativeViewAvailable);

    return nativeAvailable ? <MarkdownProseInput {...props} ref={ref} /> : <MarkdownStyledTextInput {...props} ref={ref} />;
});

MarkdownWysiwygInput.displayName = 'MarkdownWysiwygInput';

export default MarkdownWysiwygInput;
