import {codegenNativeCommands, codegenNativeComponent} from 'react-native';

import type * as React from 'react';
import type {CodegenTypes, ColorValue, HostComponent, ViewProps} from 'react-native';

/** Text after a user edit; `eventCount` increases with every native text change. */
export type MdChangeEvent = Readonly<{eventCount: CodegenTypes.Int32; text: string}>;

/** Selection in UTF-16 offsets of the text, after native caret snapping. `target` is the view's tag. */
export type MdSelectionEvent = Readonly<{end: CodegenTypes.Int32; start: CodegenTypes.Int32; target: CodegenTypes.Int32}>;

/** Height the view needs for its whole content, padding included. */
export type MdContentSizeEvent = Readonly<{height: CodegenTypes.Float}>;

/** Focus or blur; `target` is the view's tag, as in React Native's `TargetedEvent`. */
export type MdFocusEvent = Readonly<{target: CodegenTypes.Int32}>;

/** `backspaceAtStart`, `arrowUpAtFirstLine` or `arrowDownAtLastLine`. */
export type MdBoundaryKeyEvent = Readonly<{key: string}>;

export interface NativeProps extends ViewProps {
    /** Initial text only; later changes go through the `setValue` command. */
    text?: string;
    /** Flattened 7-tuples, see `src/wire.ts`. */
    spans?: ReadonlyArray<CodegenTypes.Int32>;
    /** `fnv1aUtf16` of the text the spans were computed for. */
    spansHash?: CodegenTypes.Int32;
    textColor?: ColorValue;
    syntaxColor?: ColorValue;
    linkColor?: ColorValue;
    codeBackgroundColor?: ColorValue;
    quoteBarColor?: ColorValue;
    /** 0 means the platform default. */
    fontSize?: CodegenTypes.Float;
    /** 0 means the platform default. */
    lineHeight?: CodegenTypes.Float;
    placeholder?: string;
    placeholderTextColor?: ColorValue;
    editable?: CodegenTypes.WithDefault<boolean, true>;
    autoCorrect?: CodegenTypes.WithDefault<boolean, true>;
    autoCapitalize?: string;
    /** 0 means none. Fabric parses this prop and the Yoga style `maxHeight` from the same raw key, so JS only sends the style's value. */
    maxHeight?: CodegenTypes.Float;
    onMdChange?: CodegenTypes.DirectEventHandler<MdChangeEvent>;
    onMdSelection?: CodegenTypes.DirectEventHandler<MdSelectionEvent>;
    onMdContentSize?: CodegenTypes.DirectEventHandler<MdContentSizeEvent>;
    onMdFocus?: CodegenTypes.DirectEventHandler<MdFocusEvent>;
    onMdBlur?: CodegenTypes.DirectEventHandler<MdFocusEvent>;
    onMdBoundaryKey?: CodegenTypes.DirectEventHandler<MdBoundaryKeyEvent>;
}

type MarkdownProseViewType = HostComponent<NativeProps>;

interface NativeCommands {
    /** Apply `text` as one minimal replace, unless native has seen a text change newer than `eventCount`. */
    setValue: (viewRef: React.ComponentRef<MarkdownProseViewType>, text: string, eventCount: CodegenTypes.Int32) => void;
    setSelection: (viewRef: React.ComponentRef<MarkdownProseViewType>, start: CodegenTypes.Int32, end: CodegenTypes.Int32) => void;
    focus: (viewRef: React.ComponentRef<MarkdownProseViewType>) => void;
    blur: (viewRef: React.ComponentRef<MarkdownProseViewType>) => void;
}

export const Commands: NativeCommands = codegenNativeCommands<NativeCommands>({supportedCommands: ['setValue', 'setSelection', 'focus', 'blur']});

export default codegenNativeComponent<NativeProps>('MarkdownProseView') as MarkdownProseViewType;
