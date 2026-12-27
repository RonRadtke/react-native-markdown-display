import React, {useContext, useMemo, useRef, useState} from 'react';
import {type NativeSyntheticEvent, Pressable, Text, TextInput, type TextInputSelectionChangeEventData, View} from 'react-native';

import EditorToolbar from '../EditorToolbar';
import {applyToolbarAction} from '../commands/formatMarkdown';
import {executeCommand} from '../commands/executeCommand';
import {DEFAULT_EXPANDED_TOOLBAR_ITEMS} from '../defaultToolbarItems';
import MarkdownIslandInput from '../MarkdownIslandInput';
import MarkdownStyledTextInput, {MarkdownStyledTextContext} from '../MarkdownStyledTextInput';
import MarkdownTextInput from '../MarkdownTextInput';
import styles from './style';
import {buildMarkdownEditorModel, getActiveCommandsAt} from '../utils/markdownSpans';
import {normalizeSelection} from '../utils/selection';
import {applyMarkdownShortcut} from '../utils/shortcuts';
import {useCommittedValue} from '../utils/useCommittedValue';

import type {MarkdownCommand, MarkdownCommandResult, MarkdownEditorMode, MarkdownEditorProps, MarkdownSelection, MarkdownStyledTextOptions, MarkdownToolbarAction} from '../types';

const MODE_LABELS: Record<MarkdownEditorMode, string> = {plaintext: 'Plain text', wysiwyg: 'Rich text'};

const MODE_ORDER: readonly MarkdownEditorMode[] = ['plaintext', 'wysiwyg'];

/**
 * Markdown editor with a toolbar and two modes on the same markdown value:
 * `plaintext` shows the raw source, `wysiwyg` shows it styled in place
 * (`MarkdownStyledTextInput`, or `richInputComponent`). Both modes edit the
 * same text, so the selection, shortcuts and commands are shared. With
 * `tableEditing="grid"` rich mode edits tables as grids (`MarkdownIslandInput`).
 */
const MarkdownEditor = React.forwardRef<TextInput, MarkdownEditorProps>(function MarkdownEditor({colorScheme, containerStyle, editorStyle, enableShortcuts = true, formatStyles, markdownit, mode: controlledMode, onChangeText, onModeChange, resolveCommandPayload, richInputComponent, showModeToggle = true, tableEditing = 'source', textStyle, toolbarItems = DEFAULT_EXPANDED_TOOLBAR_ITEMS, underline, value, ...textInputProps}, ref) {
    const richInput = richInputComponent ?? (tableEditing === 'grid' ? MarkdownIslandInput : MarkdownStyledTextInput);
    const [internalMode, setInternalMode] = useState<MarkdownEditorMode>('plaintext');
    const mode = controlledMode ?? internalMode;
    const [selection, setSelection] = useState<MarkdownSelection>(() => normalizeSelection(value, undefined));
    // A shortcut replaces the raw Enter keystroke; a late native caret event for that keystroke is ignored once.
    const staleSelectionRef = useRef<MarkdownSelection | null>(null);
    const normalizedSelection = useMemo(() => normalizeSelection(value, selection), [selection, value]);
    const disabled = textInputProps.editable === false || textInputProps.readOnly === true;
    const latest = useCommittedValue({disabled, onChangeText, resolveCommandPayload, selection: normalizedSelection, value});
    const outerStyleOptions = useContext(MarkdownStyledTextContext);
    const styleOptions = useMemo<MarkdownStyledTextOptions>(() => ({colorScheme: colorScheme ?? outerStyleOptions.colorScheme, formatStyles: formatStyles ?? outerStyleOptions.formatStyles, markdownit: markdownit ?? outerStyleOptions.markdownit, underline: underline ?? outerStyleOptions.underline}), [colorScheme, formatStyles, markdownit, outerStyleOptions, underline]);
    const activeCommands = useMemo(() => getActiveCommandsAt(buildMarkdownEditorModel(value, {markdownit: styleOptions.markdownit, underline: styleOptions.underline}), normalizedSelection.start), [normalizedSelection.start, styleOptions.markdownit, styleOptions.underline, value]);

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

    const handleSelectionChange = (event: NativeSyntheticEvent<TextInputSelectionChangeEventData>): void => {
        const stale = staleSelectionRef.current;
        const next = event.nativeEvent.selection;

        staleSelectionRef.current = null;

        if (stale && stale.start === next.start && stale.end === next.end) {
            return;
        }

        setSelection(next);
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

        commit(executeCommand(current.value, current.selection, resolvedPayload ?? {command}), current.onChangeText);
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
                <MarkdownTextInput {...textInputProps} {...(mode === 'wysiwyg' ? {inputComponent: richInput} : {})} enableShortcuts={false} onChangeText={handleChangeText} onSelectionChange={handleSelectionChange} ref={ref} selection={normalizedSelection} style={[styles.surface, styleOptions.colorScheme === 'dark' ? styles.surfaceDark : null, editorStyle, textStyle]} toolbarItems={[]} value={value} />
            </MarkdownStyledTextContext.Provider>
        </View>
    );
});

MarkdownEditor.displayName = 'MarkdownEditor';

export default MarkdownEditor;
