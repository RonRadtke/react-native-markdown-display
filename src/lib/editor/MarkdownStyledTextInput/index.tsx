import React, {createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {type StyleProp, StyleSheet, Text, TextInput, type TextStyle} from 'react-native';

import {darkPalette, decorations, lightPalette} from './style';
import {buildMarkdownEditorModel, type MarkdownEditorLine, type MarkdownStyleKey} from '../utils/markdownSpans';

import type {MarkdownEditorColorScheme, MarkdownStyledTextInputProps, MarkdownStyledTextOptions, MarkdownStyledTextStyles} from '../types';

/**
 * Default styling options for `MarkdownStyledTextInput`, so a parent such as
 * `MarkdownEditor` can configure the input while passing it as `inputComponent`.
 * Props on the input take precedence.
 */
export const MarkdownStyledTextContext = createContext<MarkdownStyledTextOptions>({});

type StyleResolver = (styleKey: string) => StyleProp<TextStyle>;

/** Assign a forwarded ref and return the cleanup React 19 runs on detach (a callback ref may return its own). */
const attachForwardedRef = (forwardedRef: React.ForwardedRef<TextInput>, value: TextInput): (() => void) => {
    if (typeof forwardedRef === 'function') {
        // React 19 callback refs may return a cleanup function; the forwardRef typing only says void.
        const cleanup = (forwardedRef as (instance: TextInput | null) => void | (() => void))(value);

        return typeof cleanup === 'function' ? cleanup : () => forwardedRef(null);
    }

    if (forwardedRef) {
        forwardedRef.current = value;
    }

    return () => {
        if (forwardedRef) {
            forwardedRef.current = null;
        }
    };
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
    pending: {focused: boolean; previous: string; sent: string} | null;
    restoreFocus: boolean;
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
const MarkdownStyledTextInput = React.forwardRef<TextInput, MarkdownStyledTextInputProps>(function MarkdownStyledTextInput({colorScheme, formatStyles, markdownit, onChangeText, style, underline, value, ...textInputProps}, ref) {
    const context = useContext(MarkdownStyledTextContext);
    const scheme = colorScheme ?? context.colorScheme ?? 'light';
    const overrides = formatStyles ?? context.formatStyles;
    const recognizeUnderline = underline ?? context.underline ?? false;
    const parser = markdownit ?? context.markdownit;
    const model = useMemo(() => buildMarkdownEditorModel(value, {markdownit: parser, underline: recognizeUnderline}), [parser, recognizeUnderline, value]);
    const resolve = useMemo(() => createStyleResolver(scheme, overrides), [overrides, scheme]);
    const inputRef = useRef<TextInput | null>(null);
    const [surface, setSurface] = useState<SurfaceState>({generation: 0, pending: null, restoreFocus: false});

    if (surface.pending) {
        const rejected = value === surface.pending.previous && surface.pending.sent !== value;

        setSurface({generation: surface.generation + (rejected ? 1 : 0), pending: null, restoreFocus: rejected && surface.pending.focused});
    }

    const setInputRef = useCallback(
        (input: TextInput | null): (() => void) | undefined => {
            if (!input) {
                return undefined;
            }

            inputRef.current = input;
            const detach = attachForwardedRef(ref, input);

            return () => {
                inputRef.current = null;
                detach();
            };
        },
        [ref],
    );

    useLayoutEffect(() => {
        if (surface.restoreFocus) {
            inputRef.current?.focus();
        }
    }, [surface.generation, surface.restoreFocus]);

    const handleChangeText = (nextValue: string): void => {
        const focused = inputRef.current?.isFocused() ?? false;

        setSurface(current => ({...current, pending: {focused, previous: value, sent: nextValue}}));
        onChangeText(nextValue);
    };

    return (
        <TextInput {...textInputProps} defaultValue={undefined} key={surface.generation} onChangeText={handleChangeText} ref={setInputRef} style={[(scheme === 'dark' ? darkPalette : lightPalette).base, style]}>
            {value.length > 0 ? model.lines.map(line => <StyledLine key={line.key} line={line} resolve={resolve} />) : null}
        </TextInput>
    );
});

MarkdownStyledTextInput.displayName = 'MarkdownStyledTextInput';

export default MarkdownStyledTextInput;
