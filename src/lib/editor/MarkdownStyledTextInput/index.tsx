import React, {createContext, useContext, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Platform, type StyleProp, StyleSheet, Text, TextInput, type TextInputProps, type TextStyle} from 'react-native';

import {darkPalette, decorations, lightPalette} from './style';
import {buildMarkdownEditorModel, keepLineKeys, type MarkdownEditorLine, type MarkdownStyleKey} from '../utils/markdownSpans';
import {useForwardedInputRef} from '../utils/useForwardedInputRef';
import {refocus, setNativeSelection, useRefocusedCaret} from '../utils/useRefocus';

import type {MarkdownEditorColorScheme, MarkdownInputInstance, MarkdownRefComponent, MarkdownStyledTextInputProps, MarkdownStyledTextOptions, MarkdownStyledTextStyles} from '../types';

/**
 * Default styling options for `MarkdownStyledTextInput`, so a parent such as
 * `MarkdownEditor` can configure the input while passing it as `inputComponent`.
 * Props on the input take precedence.
 */
export const MarkdownStyledTextContext = createContext<MarkdownStyledTextOptions>({});

type StyleResolver = (styleKey: string) => StyleProp<TextStyle>;

/**
 * Most text pieces styled at once. On every text change Android removes all old spans one by one, and each removal
 * takes longer the more there are, so typing slows down with the square of the number of pieces.
 */
const MAX_STYLED_PIECES = Platform.OS === 'android' ? 1000 : Infinity;

/** Number of lines from the start that stay within the limit; the text after them is shown as plain source. */
const countStyledLines = (lines: readonly MarkdownEditorLine[]): number => {
    let pieces = 0;
    const index = lines.findIndex(line => {
        pieces += line.parsed.runs.length;

        return pieces > MAX_STYLED_PIECES;
    });

    return index === -1 ? lines.length : index;
};

const DECORATED_KEYS: readonly MarkdownStyleKey[] = ['underline', 'link', 'strikethrough'];

/** Turn a run's style key into a cached style array: defaults, then overrides, per key. */
const createStyleResolver = (colorScheme: MarkdownEditorColorScheme, overrides: MarkdownStyledTextStyles | undefined): StyleResolver => {
    const palette = colorScheme === 'dark' ? darkPalette : lightPalette;
    const cache = new Map<string, StyleProp<TextStyle>>();

    return (styleKey: string): StyleProp<TextStyle> => {
        const cached = cache.get(styleKey);

        if (cached !== undefined) {
            return cached;
        }

        const keys = styleKey.split('|') as MarkdownStyleKey[];
        const styles: StyleProp<TextStyle>[] = [];

        for (const key of keys) {
            styles.push(palette[key], overrides?.[key] ?? null);
        }

        // React Native merges decorations by replacement, so combine them explicitly unless an override sets its own.
        const overridden = DECORATED_KEYS.some(key => keys.includes(key) && StyleSheet.flatten(overrides?.[key])?.textDecorationLine !== undefined);

        if (!overridden && keys.includes('strikethrough') && (keys.includes('underline') || keys.includes('link'))) {
            styles.push(decorations.underlineStrikethrough);
        }

        cache.set(styleKey, styles);

        return styles;
    };
};

interface StyledLineProps {
    line: MarkdownEditorLine;
    resolve: StyleResolver;
}

const StyledLine = React.memo(
    function StyledLine({line, resolve}: StyledLineProps): React.JSX.Element {
        return (
            <Text>
                {line.parsed.runs.map((run, index) =>
                    run.styleKey ? (
                        <Text key={index} style={resolve(run.styleKey)}>
                            {run.text}
                        </Text>
                    ) : (
                        run.text
                    ),
                )}
                {line.terminator}
            </Text>
        );
    },
    (previous, next) => previous.line.parsed === next.line.parsed && previous.line.terminator === next.line.terminator && previous.resolve === next.resolve,
);

interface SurfaceState {
    generation: number;
    /** Text the native input holds: what was typed last, or the last committed value. */
    nativeText: string;
    pending: {focused: boolean; previous: string; sent: string} | null;
    restoreFocus: boolean;
    /** The native input has had the focus, so it is mounted and has a caret to keep. */
    wasFocused: boolean;
}

/**
 * A React Native `TextInput` that shows markdown source with its structure
 * styled in place: bold text is bold, headings are large, and markers such as
 * `**` or `# ` stay visible in a muted color. The text in the input is always
 * exactly `value`, so typing and pasting never rewrite the markdown.
 *
 * It implements `MarkdownInputComponent`, so it can be passed as
 * `inputComponent` to `MarkdownTextInput` or `MarkdownComposer`.
 *
 * Like any controlled input it expects the parent to commit `value`
 * synchronously; `defaultValue` is ignored. Because the styled text is passed as children (React Native
 * does not allow children together with `value`), a rejected edit cannot be
 * reverted in place: the input is recreated with the previous text instead.
 */
const MarkdownStyledTextInput: MarkdownRefComponent<MarkdownStyledTextInputProps> = React.forwardRef<MarkdownInputInstance, MarkdownStyledTextInputProps>(function MarkdownStyledTextInput({colorScheme, formatStyles, markdownit, onChangeText, onFocus, onSelectionChange, openFormat, style, underline, value, ...textInputProps}, ref) {
    const context = useContext(MarkdownStyledTextContext);
    const scheme = colorScheme ?? context.colorScheme ?? 'light';
    const overrides = formatStyles ?? context.formatStyles;
    const recognizeUnderline = underline ?? context.underline ?? false;
    const parser = markdownit ?? context.markdownit;
    const model = useMemo(() => buildMarkdownEditorModel(value, {markdownit: parser, openFormat, underline: recognizeUnderline}), [openFormat, parser, recognizeUnderline, value]);
    const [keyed, setKeyed] = useState(() => keepLineKeys(null, model));
    const nextKeyed = keepLineKeys(keyed, model);
    const resolve = useMemo(() => createStyleResolver(scheme, overrides), [overrides, scheme]);
    const inputRef = useRef<MarkdownInputInstance | null>(null);
    const setInputRef = useForwardedInputRef(ref, inputRef);
    const {isRefocusing, restoreCaret} = useRefocusedCaret(inputRef, textInputProps);
    const [surface, setSurface] = useState<SurfaceState>({generation: 0, nativeText: value, pending: null, restoreFocus: false, wasFocused: false});

    // A line keeps its key while it is edited, so React updates its text instead of mounting it anew.
    if (nextKeyed !== keyed) {
        setKeyed(nextKeyed);
    }

    if (surface.pending) {
        const rejected = value === surface.pending.previous && surface.pending.sent !== value;

        setSurface({generation: surface.generation + (rejected ? 1 : 0), nativeText: rejected ? value : surface.pending.sent, pending: null, restoreFocus: rejected && surface.pending.focused, wasFocused: surface.wasFocused && !rejected});
    }

    // The text was changed by something else than typing. Before the first focus there is no caret to keep.
    const isReplaced = surface.wasFocused && surface.nativeText !== value;
    // Android runs view commands before it mounts text, so a selection sent for a text the native input does not have
    // yet lands in the old one. React Native sends text and selection together only for `value`; a changed text
    // therefore goes out as `value` first and is styled by the commit that follows in the same task. Before the first
    // focus the input may not be mounted yet: the text would then arrive after the styling.
    const isReplacingText = isReplaced && Platform.OS === 'android';
    const {selection} = textInputProps;

    useLayoutEffect(() => {
        if (isReplaced) {
            // iOS mounts the text first and moves the caret with the end of the text; React Native does not send a `selection` that stayed the same.
            if (!isReplacingText && selection) {
                setNativeSelection(inputRef.current, selection);
            }

            // eslint-disable-next-line react-hooks/set-state-in-effect -- on Android the second commit is the point: TextInput sends its command from an effect of the first
            setSurface(current => ({...current, nativeText: value}));
        }
    }, [isReplaced, isReplacingText, selection, value]);

    useLayoutEffect(() => {
        if (surface.restoreFocus) {
            refocus(inputRef.current);
        }
    }, [surface.generation, surface.restoreFocus]);

    const handleChangeText = (nextValue: string): void => {
        const focused = inputRef.current?.isFocused() ?? false;

        setSurface(current => ({...current, pending: {focused, previous: value, sent: nextValue}}));
        onChangeText(nextValue);
    };

    const handleFocus: TextInputProps['onFocus'] = event => {
        restoreCaret();
        setSurface(current => (current.wasFocused ? current : {...current, nativeText: value, wasFocused: true}));
        onFocus?.(event);
    };

    const handleSelectionChange: TextInputProps['onSelectionChange'] = event => {
        if (!isRefocusing()) {
            onSelectionChange?.(event);
        }
    };

    const inputProps = {...textInputProps, defaultValue: undefined, onChangeText: handleChangeText, onFocus: handleFocus, onSelectionChange: handleSelectionChange, ref: setInputRef, style: [(scheme === 'dark' ? darkPalette : lightPalette).base, style]};

    if (isReplacingText) {
        return <TextInput {...inputProps} key={surface.generation} value={value} />;
    }

    const styledLineCount = countStyledLines(nextKeyed.lines);
    const plainStart = nextKeyed.lines[styledLineCount]?.start ?? value.length;

    return (
        <TextInput {...inputProps} key={surface.generation}>
            {value.length > 0 ? nextKeyed.lines.slice(0, styledLineCount).map(line => <StyledLine key={line.key} line={line} resolve={resolve} />) : null}
            {plainStart < value.length ? <Text key="plain">{value.slice(plainStart)}</Text> : null}
        </TextInput>
    );
});

MarkdownStyledTextInput.displayName = 'MarkdownStyledTextInput';

export default MarkdownStyledTextInput;
