import type MarkdownIt from 'markdown-it';
import type {ComponentPropsWithRef, ForwardRefExoticComponent, PropsWithoutRef, ReactNode, Ref, RefAttributes} from 'react';
import type {StyleProp, TextInput, TextInputProps, TextStyle, ViewStyle} from 'react-native';
import type AstRenderer from '../view/AstRenderer';
import type {MarkdownStyleKey} from './utils/markdownSpans';
import type {MarkdownParser, MarkdownStyleMap, OnLinkPress, RenderRules, TextComponent} from '../view/types';

export interface MarkdownSelection {
    start: number;
    end: number;
}

export interface MarkdownCommandResult {
    selection: MarkdownSelection;
    value: string;
}

/** Event of `onSelectionChange`, derived because React Native 0.87 no longer exports the event data types. */
export type MarkdownSelectionChangeEvent = Parameters<NonNullable<TextInputProps['onSelectionChange']>>[0];

/** The native input behind a ref. Since React Native 0.87 the type `TextInput` is the component, not the instance. */
export type MarkdownInputInstance = ComponentPropsWithRef<typeof TextInput>['ref'] extends Ref<infer Instance> | undefined ? Instance : never;

export interface MarkdownManagedTextInputProps extends Omit<TextInputProps, 'onChangeText' | 'onSelectionChange' | 'selection' | 'value'> {
    onChangeText: (value: string) => void;
    onSelectionChange?: (event: MarkdownSelectionChangeEvent) => void;
    /** The format to show although it ends with a space while the user types it: `MarkdownSpanOptions.openFormat`. */
    openFormat?: number | undefined;
    selection: MarkdownSelection;
    value: string;
}

export type MarkdownInputComponent = ForwardRefExoticComponent<MarkdownManagedTextInputProps & RefAttributes<MarkdownInputInstance>>;

/**
 * Type of the exported inputs and editors. Written out on each of them, because the inferred type names React Native's
 * `TextInput`, which is the instance type only up to React Native 0.86.
 */
export type MarkdownRefComponent<Props> = ForwardRefExoticComponent<PropsWithoutRef<Props> & RefAttributes<MarkdownInputInstance>>;

export type MarkdownInlineFormat = 'bold' | 'italic' | 'underline' | 'strikethrough' | 'inline-code';

export type MarkdownBlockFormat = 'heading-one' | 'heading-two' | 'heading-three' | 'blockquote' | 'bullet-list' | 'ordered-list' | 'code-block';

export type MarkdownCommand = MarkdownInlineFormat | MarkdownBlockFormat | 'link' | 'table';

export interface MarkdownLinkPayload {
    title?: string;
    url?: string;
}

export interface MarkdownTablePayload {
    columns?: number;
    rows?: number;
}

export interface MarkdownTextInputCommandPayload {
    command: MarkdownCommand;
    link?: MarkdownLinkPayload;
    table?: MarkdownTablePayload;
}

/** Resolved commands use the editor's current value and selection when they finish. */
export type MarkdownCommandPayloadResolver = (command: MarkdownCommand) => MarkdownTextInputCommandPayload | Promise<MarkdownTextInputCommandPayload | null> | null;

interface MarkdownToolbarBaseItem {
    accessibilityLabel?: string;
    label: ReactNode;
}

export interface MarkdownToolbarCommandItem extends MarkdownToolbarBaseItem {
    command: MarkdownCommand;
}

export interface MarkdownToolbarInsertAction {
    markdown: string;
    selectionEndOffset?: number;
    selectionStartOffset?: number;
    type: 'insert';
}

export interface MarkdownToolbarWrapAction {
    placeholder?: string;
    prefix: string;
    suffix?: string;
    type: 'wrap';
}

export type MarkdownToolbarAction = MarkdownToolbarInsertAction | MarkdownToolbarWrapAction;

export interface MarkdownToolbarActionItem extends MarkdownToolbarBaseItem {
    action: MarkdownToolbarAction;
}

export type MarkdownToolbarButtonItem = MarkdownToolbarActionItem | MarkdownToolbarCommandItem;

export interface MarkdownToolbarMenuItem extends MarkdownToolbarBaseItem {
    items: readonly MarkdownToolbarButtonItem[];
}

export type MarkdownToolbarItem = MarkdownToolbarButtonItem | MarkdownToolbarMenuItem;

export interface MarkdownRenderOptions {
    allowedImageHandlers?: string[];
    debugPrintTree?: boolean;
    defaultImageHandler?: string | null;
    markdownit?: MarkdownParser;
    maxTopLevelChildren?: number | null;
    mergeStyle?: boolean;
    onLinkPress?: OnLinkPress;
    renderer?: AstRenderer | null;
    rules?: RenderRules | null;
    style?: MarkdownStyleMap | null;
    textcomponent?: TextComponent;
    topLevelMaxExceededItem?: ReactNode;
}

export interface MarkdownTextInputProps extends Omit<TextInputProps, 'onChangeText' | 'onSelectionChange' | 'value'> {
    compactMaxHeight?: number;
    enableShortcuts?: boolean;
    inputComponent?: MarkdownInputComponent;
    onChangeText: (value: string) => void;
    onCommand?: (payload: MarkdownTextInputCommandPayload, result: MarkdownCommandResult) => void;
    onSelectionChange?: (event: MarkdownSelectionChangeEvent) => void;
    resolveCommandPayload?: MarkdownCommandPayloadResolver;
    /** The format to keep open while the user types a space at its end (`MarkdownSpanOptions.openFormat`), null for none. By default the input finds it itself. */
    openFormat?: number | null | undefined;
    selection?: MarkdownSelection;
    toolbarItems?: readonly MarkdownToolbarItem[];
    value: string;
}

export type MarkdownComposerMode = 'compact' | 'expanded';

export interface MarkdownComposerProps extends Omit<MarkdownTextInputProps, 'multiline' | 'numberOfLines' | 'toolbarItems'> {
    compactToolbarItems?: readonly MarkdownToolbarItem[];
    composerStyle?: StyleProp<ViewStyle>;
    expandedToolbarItems?: readonly MarkdownToolbarItem[];
    initialMode?: MarkdownComposerMode;
    minimizedToolbarItems?: readonly MarkdownToolbarItem[];
    onModeChange?: (mode: MarkdownComposerMode) => void;
    previewEnabled?: boolean;
    previewEmptyState?: string;
    previewLabel?: ReactNode;
    previewProps?: Omit<MarkdownPreviewProps, 'value'>;
    previewToggleLabels?: {hide: ReactNode; show: ReactNode};
    renderExpandButtonLabel?: (mode: MarkdownComposerMode) => ReactNode;
    textInputStyle?: StyleProp<TextStyle>;
}

export type MarkdownEditorColorScheme = 'light' | 'dark';

/** Per style key text styles for the styled markdown input, applied after the defaults of that key. */
export type MarkdownStyledTextStyles = Partial<Record<MarkdownStyleKey, StyleProp<TextStyle>>>;

export interface MarkdownStyledTextOptions {
    /** Default palette for the styled markdown. Defaults to `'light'`. */
    colorScheme?: MarkdownEditorColorScheme | undefined;
    /** Overrides per style key, for example `{syntax: {color: '#999'}, bold: {color: 'black'}}`. */
    formatStyles?: MarkdownStyledTextStyles | undefined;
    /** markdown-it instance whose block rules decide the structure, e.g. the renderer's instance with container plugins. */
    markdownit?: MarkdownIt | undefined;
    /** Style `++underline++` like the opt-in underline plugin. Defaults to false, like `createMarkdownIt()`. */
    underline?: boolean | undefined;
}

export type MarkdownStyledTextInputProps = MarkdownManagedTextInputProps & MarkdownStyledTextOptions;

export type MarkdownEditorMode = 'plaintext' | 'wysiwyg';

export type MarkdownEditorTableEditing = 'source' | 'grid';

/** Where the user leaves a table grid: before it (above) or after it (below). */
export type MarkdownTableExitDirection = 'before' | 'after';

export interface MarkdownTableEditorProps extends MarkdownStyledTextOptions {
    /** Allows editing the cells and the table structure. Defaults to true. */
    editable?: boolean | undefined;
    /** Called when the cell input loses focus. */
    onBlur?: TextInputProps['onBlur'];
    /** Called with the whole markdown value after an edit; everything outside the edited rows is unchanged. */
    onChangeText: (value: string) => void;
    /** Renders an "Edit as markdown" button; called with a source offset inside the table (the selected cell). */
    onEditAsMarkdown?: ((offset: number) => void) | undefined;
    /** Called when Tab leaves the last cell. */
    onExit?: ((direction: MarkdownTableExitDirection) => void) | undefined;
    /** Called when the cell input gets focus. */
    onFocus?: TextInputProps['onFocus'];
    /** Selection changes of the cell input, in offsets of the whole value. */
    onSelectionChange?: ((event: MarkdownSelectionChangeEvent) => void) | undefined;
    /** Controlled selection in offsets of the whole value, for example after a toolbar command; applied to the live cell when it lies inside that cell. */
    selection?: MarkdownSelection | undefined;
    style?: StyleProp<ViewStyle> | undefined;
    /** Index of the table among `findTables(value)`. */
    tableIndex: number;
    /** Text style of the cells. */
    textStyle?: StyleProp<TextStyle> | undefined;
    value: string;
}

export interface MarkdownEditorProps extends Omit<TextInputProps, 'children' | 'onChangeText' | 'onSelectionChange' | 'selection' | 'style' | 'value'>, MarkdownStyledTextOptions {
    /** Called with every caret move or selection the native input reports, also after a command. */
    onSelectionChange?: (event: MarkdownSelectionChangeEvent) => void;
    containerStyle?: StyleProp<ViewStyle>;
    editorStyle?: StyleProp<TextStyle>;
    /** Continue lists and quotes on Enter and exit them on an empty item. Defaults to true. */
    enableShortcuts?: boolean;
    /** Controlled editing mode. The selection is kept when the mode changes. */
    mode?: MarkdownEditorMode;
    onChangeText: (value: string) => void;
    onModeChange?: (mode: MarkdownEditorMode) => void;
    resolveCommandPayload?: MarkdownCommandPayloadResolver;
    /** Input used in rich mode. Defaults to `MarkdownStyledTextInput`; native add-ons plug in here. */
    richInputComponent?: MarkdownInputComponent;
    /**
     * How rich mode edits tables: `'source'` (default) styles them in place, `'grid'` edits them as grids (`MarkdownIslandInput`). Ignored when `richInputComponent` is given.
     *
     * @experimental `'grid'` is not validated on devices yet; its behaviour may change in any release.
     */
    tableEditing?: MarkdownEditorTableEditing;
    /** Render a built-in plain-text/rich mode toggle. Defaults to true. */
    showModeToggle?: boolean;
    textStyle?: StyleProp<TextStyle>;
    toolbarItems?: readonly MarkdownToolbarItem[];
    value: string;
}

export interface MarkdownPreviewProps extends MarkdownRenderOptions {
    emptyState?: string;
    label?: ReactNode;
    previewContainerStyle?: StyleProp<ViewStyle>;
    value: string;
}
