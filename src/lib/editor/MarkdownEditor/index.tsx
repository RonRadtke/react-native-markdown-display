import React, {useContext, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Pressable, Text, View} from 'react-native';

import EditorToolbar from '../EditorToolbar';
import {applyToolbarAction} from '../commands/formatMarkdown';
import {executeCommand, isInlineCommand} from '../commands/executeCommand';
import {getInlineFormats} from '../commands/toggleInlineFormat';
import {DEFAULT_EXPANDED_TOOLBAR_ITEMS} from '../defaultToolbarItems';
import MarkdownIslandInput from '../MarkdownIslandInput';
import MarkdownStyledTextInput, {MarkdownStyledTextContext} from '../MarkdownStyledTextInput';
import MarkdownTextInput from '../MarkdownTextInput';
import styles from './style';
import {closeFormat} from '../utils/formatEdges';
import {buildMarkdownEditorModel, getActiveCommandsAt} from '../utils/markdownSpans';
import {applyMarkdownShortcut} from '../utils/shortcuts';
import {useCaret} from '../utils/useCaret';
import {useCommittedValue} from '../utils/useCommittedValue';
import {useForwardedInputRef} from '../utils/useForwardedInputRef';
import {useOpenFormat} from '../utils/useOpenFormat';
import {refocus} from '../utils/useRefocus';

import type {MarkdownCommand, MarkdownCommandResult, MarkdownEditorMode, MarkdownEditorProps, MarkdownInputInstance, MarkdownRefComponent, MarkdownSelection, MarkdownSelectionChangeEvent, MarkdownStyledTextOptions, MarkdownTextInputCommandPayload, MarkdownToolbarAction} from '../types';

const MODE_LABELS: Record<MarkdownEditorMode, string> = {plaintext: 'Plain text', wysiwyg: 'Rich text'};

const MODE_ORDER: readonly MarkdownEditorMode[] = ['plaintext', 'wysiwyg'];

/**
 * Markdown editor with a toolbar and two modes on the same markdown value:
 * `plaintext` shows the raw source, `wysiwyg` shows it styled in place
 * (`MarkdownStyledTextInput`, or `richInputComponent`). Both modes edit the
 * same text, so the selection, shortcuts and commands are shared. With
 * `tableEditing="grid"` rich mode edits tables as grids (`MarkdownIslandInput`).
 */
const MarkdownEditor: MarkdownRefComponent<MarkdownEditorProps> = React.forwardRef<MarkdownInputInstance, MarkdownEditorProps>(function MarkdownEditor({autoFocus, colorScheme, containerStyle, editorStyle, enableShortcuts = true, formatStyles, markdownit, mode: controlledMode, onBlur, onChangeText, onFocus, onModeChange, onSelectionChange, resolveCommandPayload, richInputComponent, showModeToggle = true, tableEditing = 'source', textStyle, toolbarItems = DEFAULT_EXPANDED_TOOLBAR_ITEMS, underline, value, ...textInputProps}, ref) {
    const richInput = richInputComponent ?? (tableEditing === 'grid' ? MarkdownIslandInput : MarkdownStyledTextInput);
    const [internalMode, setInternalMode] = useState<MarkdownEditorMode>('plaintext');
    const mode = controlledMode ?? internalMode;
    // `autoFocus` counts until an input had the focus. After that the input of another mode takes over the focus and the caret below, or stays without them.
    const [hadFocus, setHadFocus] = useState(false);
    const {acceptCaret, moveCaret, selection, settleCaret} = useCaret(value);
    const inputRef = useRef<MarkdownInputInstance | null>(null);
    const setInputRef = useForwardedInputRef(ref, inputRef);
    const isFocusedRef = useRef(false);
    const [isBlurred, setIsBlurred] = useState(false);
    const [openPrompts, setOpenPrompts] = useState(0);
    const disabled = textInputProps.editable === false || textInputProps.readOnly === true;
    const outerStyleOptions = useContext(MarkdownStyledTextContext);
    const styleOptions = useMemo<MarkdownStyledTextOptions>(() => ({colorScheme: colorScheme ?? outerStyleOptions.colorScheme, formatStyles: formatStyles ?? outerStyleOptions.formatStyles, markdownit: markdownit ?? outerStyleOptions.markdownit, underline: underline ?? outerStyleOptions.underline}), [colorScheme, formatStyles, markdownit, outerStyleOptions, underline]);
    const {findBefore, findOrigin, isPending, openFormat, trackCaret, trackText} = useOpenFormat(value, styleOptions);
    const latest = useCommittedValue({disabled, onChangeText, openFormat, resolveCommandPayload, selection, value});
    const activeCommands = useMemo(() => {
        const options = {markdownit: styleOptions.markdownit, openFormat, underline: styleOptions.underline};
        const active = getActiveCommandsAt(buildMarkdownEditorModel(value, options), selection.start);

        if (selection.start === selection.end) {
            return active;
        }

        // A button is highlighted for a selection only when it takes the format off all of it.
        return new Set([...[...active].filter(command => !isInlineCommand(command)), ...getInlineFormats(value, selection, options)]);
    }, [openFormat, selection, styleOptions.markdownit, styleOptions.underline, value]);

    // Each mode and input component has its own native input: keep the keyboard open when they change while typing.
    useLayoutEffect(() => {
        if (isFocusedRef.current) {
            refocus(inputRef.current);
        }
    }, [mode, richInput]);

    const changeMode = (nextMode: MarkdownEditorMode): void => {
        if (nextMode === mode) {
            return;
        }

        if (controlledMode === undefined) {
            setInternalMode(nextMode);
        }

        onModeChange?.(nextMode);
    };

    const handleChangeText = (nextValue: string): void => {
        const before = findBefore(nextValue, {openFormat, selection, value});
        const shortcut = enableShortcuts ? applyMarkdownShortcut({caretOrigin: findOrigin(before.selection), nextValue, previousSelection: before.selection, previousValue: before.value}, {...styleOptions, openFormat: before.openFormat}) : null;

        if (shortcut) {
            const rawCaret = before.selection.start + 1;

            moveCaret(shortcut, {selection, value}, {start: rawCaret, end: rawCaret});
            trackText(shortcut, before);
            onChangeText(shortcut.value);
            return;
        }

        settleCaret();
        trackText(nextValue, before);
        onChangeText(nextValue);
    };

    const commit = (result: MarkdownCommandResult, before: {onChangeText: (value: string) => void; openFormat: number | undefined; selection: MarkdownSelection; value: string}): void => {
        moveCaret(result, {selection: before.selection, value: before.value});
        trackText(result, before);
        before.onChangeText(result.value);
    };

    /** The user has left a format with a space at its end: rich mode moves the space behind the markers, which only count without it. */
    const closeOpenFormat = (next: MarkdownSelection): void => {
        const closed = mode === 'wysiwyg' && !disabled && openFormat !== undefined && !isPending() ? closeFormat(value, next, openFormat, styleOptions) : null;

        if (closed) {
            commit(closed, {onChangeText, openFormat, selection: next, value});
        }
    };

    // The prompt of a command takes the focus only for a while: its text goes into the format. A blur during one, together with typed text or in plain mode closes the format here.
    const isLeft = isBlurred && openPrompts === 0;

    useEffect(() => {
        if (isLeft) {
            closeOpenFormat(selection);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- closes with the values of this render, once for each open format
    }, [isLeft, mode, openFormat]);

    const handleSelectionChange = (event: MarkdownSelectionChangeEvent): void => {
        const next = event.nativeEvent.selection;

        if (!acceptCaret(next)) {
            return;
        }

        onSelectionChange?.(event);

        if (trackCaret(next)) {
            closeOpenFormat(next);
        }
    };

    const prompt = async (command: MarkdownCommand, resolve: MarkdownEditorProps['resolveCommandPayload']): Promise<MarkdownTextInputCommandPayload | null | undefined> => {
        if (!resolve) {
            return undefined;
        }

        setOpenPrompts(count => count + 1);

        try {
            return await resolve(command);
        } finally {
            setOpenPrompts(count => count - 1);
        }
    };

    const applyCommand = async (command: MarkdownCommand): Promise<void> => {
        const initial = latest.current;

        if (!initial || initial.disabled) {
            return;
        }

        const resolvedPayload = await prompt(command, initial.resolveCommandPayload);
        const current = latest.current;

        if (resolvedPayload === null || !current || current.disabled) {
            return;
        }

        commit(executeCommand(current.value, current.selection, resolvedPayload ?? {command}, {...styleOptions, openFormat: current.openFormat}), current);
    };

    const applyAction = (action: MarkdownToolbarAction): void => {
        const current = latest.current;

        if (!current || current.disabled) {
            return;
        }

        commit(applyToolbarAction(current.value, current.selection, action), current);
    };

    return (
        <View style={[styles.container, containerStyle]}>
            {showModeToggle ? (
                <View accessibilityRole="tablist" style={styles.modeToggle}>
                    {MODE_ORDER.map(modeOption => {
                        const isActive = mode === modeOption;

                        return (
                            <Pressable accessibilityLabel={MODE_LABELS[modeOption]} accessibilityRole="tab" accessibilityState={{selected: isActive}} key={modeOption} onPress={() => changeMode(modeOption)} style={[styles.modeButton, isActive ? styles.modeButtonActive : null]}>
                                <Text style={[styles.modeButtonText, isActive ? styles.modeButtonTextActive : null]}>{MODE_LABELS[modeOption]}</Text>
                            </Pressable>
                        );
                    })}
                </View>
            ) : null}
            <EditorToolbar activeCommands={activeCommands} disabled={disabled} items={toolbarItems} onAction={applyAction} onCommand={applyCommand} />
            <MarkdownStyledTextContext.Provider value={styleOptions}>
                <MarkdownTextInput
                    {...textInputProps}
                    {...(mode === 'wysiwyg' ? {inputComponent: richInput} : {})}
                    autoFocus={!hadFocus && autoFocus}
                    enableShortcuts={false}
                    onBlur={event => {
                        isFocusedRef.current = false;
                        setIsBlurred(true);

                        if (openPrompts === 0) {
                            closeOpenFormat(selection);
                        }

                        onBlur?.(event);
                    }}
                    onChangeText={handleChangeText}
                    onFocus={event => {
                        isFocusedRef.current = true;
                        setIsBlurred(false);
                        setHadFocus(true);
                        onFocus?.(event);
                    }}
                    onSelectionChange={handleSelectionChange}
                    openFormat={openFormat ?? null}
                    ref={setInputRef}
                    selection={selection}
                    style={[styles.surface, styleOptions.colorScheme === 'dark' ? styles.surfaceDark : null, editorStyle, textStyle]}
                    toolbarItems={[]}
                    value={value}
                />
            </MarkdownStyledTextContext.Provider>
        </View>
    );
});

MarkdownEditor.displayName = 'MarkdownEditor';

export default MarkdownEditor;
