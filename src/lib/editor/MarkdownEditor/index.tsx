import React, {useContext, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Pressable, Text, View} from 'react-native';

import EditorToolbar from '../EditorToolbar';
import {applyToolbarAction, removeInlineFormat} from '../commands/formatMarkdown';
import {executeCommand, isInlineCommand} from '../commands/executeCommand';
import {DEFAULT_EXPANDED_TOOLBAR_ITEMS} from '../defaultToolbarItems';
import MarkdownIslandInput from '../MarkdownIslandInput';
import MarkdownStyledTextInput, {MarkdownStyledTextContext} from '../MarkdownStyledTextInput';
import MarkdownTextInput from '../MarkdownTextInput';
import styles from './style';
import {buildMarkdownEditorModel, buildMarkdownSpans, getActiveCommandsAt} from '../utils/markdownSpans';
import {normalizeSelection} from '../utils/selection';
import {applyMarkdownShortcut} from '../utils/shortcuts';
import {useCommittedValue} from '../utils/useCommittedValue';
import {useForwardedInputRef} from '../utils/useForwardedInputRef';

import type {MarkdownCommand, MarkdownCommandResult, MarkdownEditorMode, MarkdownEditorProps, MarkdownInputInstance, MarkdownSelection, MarkdownSelectionChangeEvent, MarkdownStyledTextOptions, MarkdownToolbarAction} from '../types';

const MODE_LABELS: Record<MarkdownEditorMode, string> = {plaintext: 'Plain text', wysiwyg: 'Rich text'};

const MODE_ORDER: readonly MarkdownEditorMode[] = ['plaintext', 'wysiwyg'];

/**
 * Markdown editor with a toolbar and two modes on the same markdown value:
 * `plaintext` shows the raw source, `wysiwyg` shows it styled in place
 * (`MarkdownStyledTextInput`, or `richInputComponent`). Both modes edit the
 * same text, so the selection, shortcuts and commands are shared. With
 * `tableEditing="grid"` rich mode edits tables as grids (`MarkdownIslandInput`).
 */
const MarkdownEditor = React.forwardRef<MarkdownInputInstance, MarkdownEditorProps>(function MarkdownEditor({colorScheme, containerStyle, editorStyle, enableShortcuts = true, formatStyles, markdownit, mode: controlledMode, onBlur, onChangeText, onFocus, onModeChange, onSelectionChange, resolveCommandPayload, richInputComponent, showModeToggle = true, tableEditing = 'source', textStyle, toolbarItems = DEFAULT_EXPANDED_TOOLBAR_ITEMS, underline, value, ...textInputProps}, ref) {
    const richInput = richInputComponent ?? (tableEditing === 'grid' ? MarkdownIslandInput : MarkdownStyledTextInput);
    const [internalMode, setInternalMode] = useState<MarkdownEditorMode>('plaintext');
    const mode = controlledMode ?? internalMode;
    const [selection, setSelection] = useState<MarkdownSelection>(() => normalizeSelection(value, undefined));
    // A shortcut replaces the raw Enter keystroke; a late native caret event for that keystroke is ignored once.
    const staleSelectionRef = useRef<MarkdownSelection | null>(null);
    const inputRef = useRef<MarkdownInputInstance | null>(null);
    const setInputRef = useForwardedInputRef(ref, inputRef);
    const isFocusedRef = useRef(false);
    const normalizedSelection = useMemo(() => normalizeSelection(value, selection), [selection, value]);
    const disabled = textInputProps.editable === false || textInputProps.readOnly === true;
    const latest = useCommittedValue({disabled, onChangeText, resolveCommandPayload, selection: normalizedSelection, value});
    const outerStyleOptions = useContext(MarkdownStyledTextContext);
    const styleOptions = useMemo<MarkdownStyledTextOptions>(() => ({colorScheme: colorScheme ?? outerStyleOptions.colorScheme, formatStyles: formatStyles ?? outerStyleOptions.formatStyles, markdownit: markdownit ?? outerStyleOptions.markdownit, underline: underline ?? outerStyleOptions.underline}), [colorScheme, formatStyles, markdownit, outerStyleOptions, underline]);
    const activeCommands = useMemo(() => getActiveCommandsAt(buildMarkdownEditorModel(value, {markdownit: styleOptions.markdownit, underline: styleOptions.underline}), normalizedSelection.start), [normalizedSelection.start, styleOptions.markdownit, styleOptions.underline, value]);

    // Each mode has its own native input: keep the keyboard open when the mode changes while typing.
    useLayoutEffect(() => {
        if (isFocusedRef.current) {
            inputRef.current?.focus();
        }
    }, [mode]);

    const commit = (result: MarkdownCommandResult, commitValue: (next: string) => void): void => {
        setSelection(result.selection);
        commitValue(result.value);
    };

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
        const shortcut = enableShortcuts ? applyMarkdownShortcut({nextValue, previousSelection: normalizedSelection, previousValue: value}) : null;

        if (shortcut) {
            const rawCaret = normalizedSelection.start + 1;

            staleSelectionRef.current = {end: rawCaret, start: rawCaret};
            commit(shortcut, onChangeText);
            return;
        }

        staleSelectionRef.current = null;
        onChangeText(nextValue);
    };

    const handleSelectionChange = (event: MarkdownSelectionChangeEvent): void => {
        const stale = staleSelectionRef.current;
        const next = event.nativeEvent.selection;

        staleSelectionRef.current = null;

        if (stale && stale.start === next.start && stale.end === next.end) {
            return;
        }

        setSelection(next);
        onSelectionChange?.(event);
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
        // A highlighted format button takes the format off again; the innermost span comes last.
        const span =
            isInlineCommand(payload.command) &&
            buildMarkdownSpans(current.value, {markdownit: styleOptions.markdownit, underline: styleOptions.underline})
                .filter(({contentEnd, contentStart, type}) => type === payload.command && contentStart <= current.selection.start && current.selection.end <= contentEnd)
                .pop();

        commit(span ? removeInlineFormat(current.value, current.selection, span) : executeCommand(current.value, current.selection, payload), current.onChangeText);
    };

    const applyAction = (action: MarkdownToolbarAction): void => {
        const current = latest.current;

        if (!current || current.disabled) {
            return;
        }

        commit(applyToolbarAction(current.value, current.selection, action), current.onChangeText);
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
                    selection={normalizedSelection}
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
