import React, {useContext, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Pressable, Text, View} from 'react-native';

import EditorToolbar from '../EditorToolbar';
import {applyToolbarAction} from '../commands/formatMarkdown';
import {executeCommand, isInlineCommand} from '../commands/executeCommand';
import {hasInlineFormat, toggleInlineFormat} from '../commands/toggleInlineFormat';
import {DEFAULT_EXPANDED_TOOLBAR_ITEMS} from '../defaultToolbarItems';
import MarkdownIslandInput from '../MarkdownIslandInput';
import MarkdownStyledTextInput, {MarkdownStyledTextContext} from '../MarkdownStyledTextInput';
import MarkdownTextInput from '../MarkdownTextInput';
import styles from './style';
import {buildMarkdownEditorModel, buildMarkdownSpans, getActiveCommandsAt} from '../utils/markdownSpans';
import {applyMarkdownShortcut} from '../utils/shortcuts';
import {useCaret} from '../utils/useCaret';
import {useCommittedValue} from '../utils/useCommittedValue';
import {useForwardedInputRef} from '../utils/useForwardedInputRef';
import {refocus} from '../utils/useRefocus';

import type {MarkdownCommand, MarkdownCommandResult, MarkdownEditorMode, MarkdownEditorProps, MarkdownInlineFormat, MarkdownInputInstance, MarkdownRefComponent, MarkdownSelection, MarkdownSelectionChangeEvent, MarkdownStyledTextOptions, MarkdownToolbarAction} from '../types';

const MODE_LABELS: Record<MarkdownEditorMode, string> = {plaintext: 'Plain text', wysiwyg: 'Rich text'};

const INLINE_FORMATS: readonly MarkdownInlineFormat[] = ['bold', 'italic', 'underline', 'strikethrough', 'inline-code'];

const MODE_ORDER: readonly MarkdownEditorMode[] = ['plaintext', 'wysiwyg'];

/**
 * Markdown editor with a toolbar and two modes on the same markdown value:
 * `plaintext` shows the raw source, `wysiwyg` shows it styled in place
 * (`MarkdownStyledTextInput`, or `richInputComponent`). Both modes edit the
 * same text, so the selection, shortcuts and commands are shared. With
 * `tableEditing="grid"` rich mode edits tables as grids (`MarkdownIslandInput`).
 */
const MarkdownEditor: MarkdownRefComponent<MarkdownEditorProps> = React.forwardRef<MarkdownInputInstance, MarkdownEditorProps>(function MarkdownEditor({colorScheme, containerStyle, editorStyle, enableShortcuts = true, formatStyles, markdownit, mode: controlledMode, onBlur, onChangeText, onFocus, onModeChange, onSelectionChange, resolveCommandPayload, richInputComponent, showModeToggle = true, tableEditing = 'source', textStyle, toolbarItems = DEFAULT_EXPANDED_TOOLBAR_ITEMS, underline, value, ...textInputProps}, ref) {
    const richInput = richInputComponent ?? (tableEditing === 'grid' ? MarkdownIslandInput : MarkdownStyledTextInput);
    const [internalMode, setInternalMode] = useState<MarkdownEditorMode>('plaintext');
    const mode = controlledMode ?? internalMode;
    const {acceptCaret, moveCaret, selection, settleCaret} = useCaret(value);
    const inputRef = useRef<MarkdownInputInstance | null>(null);
    const setInputRef = useForwardedInputRef(ref, inputRef);
    const isFocusedRef = useRef(false);
    const disabled = textInputProps.editable === false || textInputProps.readOnly === true;
    const latest = useCommittedValue({disabled, onChangeText, resolveCommandPayload, selection, value});
    const outerStyleOptions = useContext(MarkdownStyledTextContext);
    const styleOptions = useMemo<MarkdownStyledTextOptions>(() => ({colorScheme: colorScheme ?? outerStyleOptions.colorScheme, formatStyles: formatStyles ?? outerStyleOptions.formatStyles, markdownit: markdownit ?? outerStyleOptions.markdownit, underline: underline ?? outerStyleOptions.underline}), [colorScheme, formatStyles, markdownit, outerStyleOptions, underline]);
    const activeCommands = useMemo(() => {
        const options = {markdownit: styleOptions.markdownit, underline: styleOptions.underline};
        const active = getActiveCommandsAt(buildMarkdownEditorModel(value, options), selection.start);

        if (selection.start === selection.end) {
            return active;
        }

        // A button is highlighted for a selection only when it takes the format off all of it.
        const spans = buildMarkdownSpans(value, options);

        return new Set([...[...active].filter(command => !isInlineCommand(command)), ...INLINE_FORMATS.filter(format => hasInlineFormat(value, spans, selection, format))]);
    }, [selection, styleOptions.markdownit, styleOptions.underline, value]);

    // Each mode has its own native input: keep the keyboard open when the mode changes while typing.
    useLayoutEffect(() => {
        if (isFocusedRef.current) {
            refocus(inputRef.current);
        }
    }, [mode]);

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
        const shortcut = enableShortcuts ? applyMarkdownShortcut({nextValue, previousSelection: selection, previousValue: value}) : null;

        if (shortcut) {
            const rawCaret = selection.start + 1;

            moveCaret(shortcut, {selection, value}, {start: rawCaret, end: rawCaret});
            onChangeText(shortcut.value);
            return;
        }

        settleCaret();
        onChangeText(nextValue);
    };

    const handleSelectionChange = (event: MarkdownSelectionChangeEvent): void => {
        if (acceptCaret(event.nativeEvent.selection)) {
            onSelectionChange?.(event);
        }
    };

    const commit = (result: MarkdownCommandResult, before: {onChangeText: (value: string) => void; selection: MarkdownSelection; value: string}): void => {
        moveCaret(result, {selection: before.selection, value: before.value});
        before.onChangeText(result.value);
    };

    const applyCommand = async (command: MarkdownCommand): Promise<void> => {
        const initial = latest.current;

        if (!initial || initial.disabled) {
            return;
        }

        const resolvedPayload = await initial.resolveCommandPayload?.(command);
        const current = latest.current;

        if (resolvedPayload === null || !current || current.disabled) {
            return;
        }

        const payload = resolvedPayload ?? {command};
        const toggled = isInlineCommand(payload.command) ? toggleInlineFormat(current.value, current.selection, payload.command, text => buildMarkdownSpans(text, {markdownit: styleOptions.markdownit, underline: styleOptions.underline})) : null;

        commit(toggled ?? executeCommand(current.value, current.selection, payload), current);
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
                    enableShortcuts={false}
                    onBlur={event => {
                        isFocusedRef.current = false;
                        onBlur?.(event);
                    }}
                    onChangeText={handleChangeText}
                    onFocus={event => {
                        isFocusedRef.current = true;
                        onFocus?.(event);
                    }}
                    onSelectionChange={handleSelectionChange}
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
