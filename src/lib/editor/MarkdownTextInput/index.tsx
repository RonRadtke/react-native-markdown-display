import React, {useContext, useMemo, useRef, useState} from 'react';
import {Pressable, Text, TextInput, type TextInputProps, View} from 'react-native';

import {applyToolbarAction} from '../commands/formatMarkdown';
import {executeCommand} from '../commands/executeCommand';
import {DEFAULT_TEXT_INPUT_TOOLBAR_ITEMS} from '../defaultToolbarItems';
import {MarkdownStyledTextContext} from '../MarkdownStyledTextInput';
import styles from './style';
import {applyMarkdownShortcut} from '../utils/shortcuts';
import {useCaret} from '../utils/useCaret';
import {useCommittedValue} from '../utils/useCommittedValue';
import {useForwardedInputRef} from '../utils/useForwardedInputRef';
import {useOpenFormat} from '../utils/useOpenFormat';
import {useRefocusedCaret} from '../utils/useRefocus';

import type {MarkdownCommand, MarkdownCommandResult, MarkdownInputInstance, MarkdownManagedTextInputProps, MarkdownRefComponent, MarkdownSelection, MarkdownSelectionChangeEvent, MarkdownTextInputProps, MarkdownToolbarButtonItem, MarkdownToolbarCommandItem, MarkdownToolbarItem, MarkdownToolbarMenuItem} from '../types';

const DEFAULT_TOOLBAR_ACCESSIBILITY_LABELS: Record<MarkdownCommand, string> = {bold: 'Bold', italic: 'Italic', underline: 'Underline', strikethrough: 'Strikethrough', 'inline-code': 'Inline code', 'heading-one': 'Heading one', 'heading-two': 'Heading two', 'heading-three': 'Heading three', blockquote: 'Block quote', 'bullet-list': 'Bullet list', 'ordered-list': 'Ordered list', 'code-block': 'Code block', link: 'Insert link', table: 'Insert table'};

const isToolbarMenuItem = (item: MarkdownToolbarItem): item is MarkdownToolbarMenuItem => 'items' in item;

const isToolbarCommandItem = (item: MarkdownToolbarButtonItem): item is MarkdownToolbarCommandItem => 'command' in item;

const getToolbarMenuAccessibilityLabel = (item: MarkdownToolbarMenuItem): string => item.accessibilityLabel ?? (typeof item.label === 'string' || typeof item.label === 'number' ? `${item.label} menu` : 'Toolbar menu');

const getToolbarButtonAccessibilityLabel = (item: MarkdownToolbarButtonItem): string => {
    if (item.accessibilityLabel) {
        return item.accessibilityLabel;
    }

    if (isToolbarCommandItem(item)) {
        return DEFAULT_TOOLBAR_ACCESSIBILITY_LABELS[item.command];
    }

    if (typeof item.label === 'string' || typeof item.label === 'number') {
        return String(item.label);
    }

    return 'Toolbar action';
};

const getToolbarButtonKey = (item: MarkdownToolbarButtonItem, index: number): string => (isToolbarCommandItem(item) ? `command:${item.command}:${index}` : `action:${index}`);

const renderToolbarLabel = (label: MarkdownToolbarItem['label']): React.ReactNode => (typeof label === 'string' || typeof label === 'number' ? <Text style={styles.toolbarButtonText}>{label}</Text> : <View style={styles.toolbarButtonContent}>{label}</View>);

const MarkdownTextInput: MarkdownRefComponent<MarkdownTextInputProps> = React.forwardRef<MarkdownInputInstance, MarkdownTextInputProps>(function MarkdownTextInput({onChangeText, onCommand, onSelectionChange, inputComponent: InputComponent, openFormat: controlledOpenFormat, selection, style, toolbarItems = DEFAULT_TEXT_INPUT_TOOLBAR_ITEMS, compactMaxHeight, enableShortcuts = true, multiline = true, numberOfLines, resolveCommandPayload, value, ...textInputProps}, ref) {
    const [contentHeight, setContentHeight] = useState<number | null>(null);
    const [openMenuIndex, setOpenMenuIndex] = useState<number | null>(null);

    const {acceptCaret, moveCaret, selection: normalizedSelection, settleCaret} = useCaret(value, selection);
    const ownRef = useRef<MarkdownInputInstance | null>(null);
    const setInputRef = useForwardedInputRef(ref, ownRef);
    // A custom `inputComponent` gets an object ref as it is.
    const inputRef = ref && typeof ref !== 'function' ? ref : ownRef;
    const forwardedRef = typeof ref === 'function' ? setInputRef : inputRef;
    const {isRefocusing, restoreCaret} = useRefocusedCaret(inputRef, {...textInputProps, selection: normalizedSelection});
    const disabled = textInputProps.editable === false || textInputProps.readOnly === true;
    const spanOptions = useContext(MarkdownStyledTextContext);
    const {findOrigin, openFormat, trackCaret, trackText} = useOpenFormat(value, spanOptions, controlledOpenFormat);
    const latest = useCommittedValue({disabled, normalizedSelection, onChangeText, onCommand, openFormat, resolveCommandPayload, spanOptions, value});

    const handleSelectionChange = (event: MarkdownSelectionChangeEvent): void => {
        const next = event.nativeEvent.selection;

        if (!isRefocusing() && acceptCaret(next)) {
            onSelectionChange?.(event);
            trackCaret(next);
        }
    };

    const commit = (result: MarkdownCommandResult, before: {normalizedSelection: MarkdownSelection; onChangeText: (value: string) => void; openFormat: number | undefined; value: string}): void => {
        moveCaret(result, {selection: before.normalizedSelection, value: before.value});
        trackText(result, {openFormat: before.openFormat, selection: before.normalizedSelection, value: before.value});
        before.onChangeText(result.value);
    };

    const handleCommandPress = async (command: MarkdownCommand): Promise<void> => {
        const initial = latest.current;

        if (!initial || initial.disabled) {
            return;
        }

        setOpenMenuIndex(null);

        const resolvedPayload = await initial.resolveCommandPayload?.(command);
        // The text can have changed while a prompt was open.
        const current = latest.current;

        if (resolvedPayload === null || !current || current.disabled) {
            return;
        }

        const payload = resolvedPayload ?? {command};
        const result = executeCommand(current.value, current.normalizedSelection, payload, {...current.spanOptions, openFormat: current.openFormat});

        commit(result, current);
        current.onCommand?.(payload, result);
    };

    const handleToolbarButtonPress = async (item: MarkdownToolbarButtonItem): Promise<void> => {
        const current = latest.current;

        if (!current || current.disabled) {
            return;
        }

        if (isToolbarCommandItem(item)) {
            await handleCommandPress(item.command);
            return;
        }

        setOpenMenuIndex(null);

        commit(applyToolbarAction(current.value, current.normalizedSelection, item.action), current);
    };

    const handleFocus: TextInputProps['onFocus'] = event => {
        restoreCaret();
        textInputProps.onFocus?.(event);
    };

    const handleContentSizeChange = (event: Parameters<NonNullable<TextInputProps['onContentSizeChange']>>[0]): void => {
        setContentHeight(event.nativeEvent.contentSize.height);
        textInputProps.onContentSizeChange?.(event);
    };

    const computedInputStyle = useMemo(() => [styles.input, compactMaxHeight !== undefined && contentHeight !== null ? {height: Math.min(Math.max(contentHeight, 44), compactMaxHeight), maxHeight: compactMaxHeight} : null, style], [compactMaxHeight, contentHeight, style]);

    const handleChangeText = (nextValue: string): void => {
        if (enableShortcuts) {
            // A parent that controls the selection puts the caret where the plain character leaves it.
            const shortcutResult = applyMarkdownShortcut({caretOrigin: selection ? undefined : findOrigin(normalizedSelection), nextValue, previousSelection: normalizedSelection, previousValue: value}, {...spanOptions, openFormat});

            if (shortcutResult) {
                const rawCaret = normalizedSelection.start + 1;

                moveCaret(shortcutResult, {selection: normalizedSelection, value}, {start: rawCaret, end: rawCaret});
                trackText(shortcutResult, {openFormat, selection: normalizedSelection, value});
                onChangeText(shortcutResult.value);
                return;
            }
        }

        settleCaret();
        trackText(nextValue, {openFormat, selection: normalizedSelection, value});
        onChangeText(nextValue);
    };

    const inputProps: MarkdownManagedTextInputProps = {...textInputProps, multiline, numberOfLines, onChangeText: handleChangeText, onContentSizeChange: handleContentSizeChange, onFocus: handleFocus, onSelectionChange: handleSelectionChange, selection: normalizedSelection, style: computedInputStyle, value};

    return (
        <View style={styles.container}>
            {toolbarItems.length > 0 ? (
                <View style={styles.toolbar}>
                    {toolbarItems.map((item, index) => {
                        if (isToolbarMenuItem(item)) {
                            const isMenuOpen = openMenuIndex === index;

                            return (
                                <View key={`menu:${index}`} style={styles.toolbarMenuContainer}>
                                    <Pressable accessibilityLabel={getToolbarMenuAccessibilityLabel(item)} accessibilityRole="button" accessibilityState={{disabled, expanded: isMenuOpen}} disabled={disabled} onPress={() => setOpenMenuIndex(currentIndex => (currentIndex === index ? null : index))} style={[styles.toolbarButton, isMenuOpen ? styles.toolbarButtonActive : null]}>
                                        {renderToolbarLabel(item.label)}
                                    </Pressable>
                                    {isMenuOpen ? (
                                        <View style={styles.toolbarMenu}>
                                            {item.items.map((menuItem, menuItemIndex) => (
                                                <Pressable
                                                    accessibilityLabel={getToolbarButtonAccessibilityLabel(menuItem)}
                                                    accessibilityRole="button"
                                                    accessibilityState={{disabled}}
                                                    disabled={disabled}
                                                    key={getToolbarButtonKey(menuItem, menuItemIndex)}
                                                    onPress={() => {
                                                        handleToolbarButtonPress(menuItem);
                                                    }}
                                                    style={styles.toolbarMenuButton}>
                                                    {renderToolbarLabel(menuItem.label)}
                                                </Pressable>
                                            ))}
                                        </View>
                                    ) : null}
                                </View>
                            );
                        }

                        return (
                            <Pressable
                                accessibilityLabel={getToolbarButtonAccessibilityLabel(item)}
                                accessibilityRole="button"
                                accessibilityState={{disabled}}
                                disabled={disabled}
                                key={getToolbarButtonKey(item, index)}
                                onPress={() => {
                                    handleToolbarButtonPress(item);
                                }}
                                style={styles.toolbarButton}>
                                {renderToolbarLabel(item.label)}
                            </Pressable>
                        );
                    })}
                </View>
            ) : null}
            {InputComponent ? <InputComponent {...inputProps} openFormat={openFormat} ref={forwardedRef} /> : <TextInput {...inputProps} ref={forwardedRef} />}
        </View>
    );
});

MarkdownTextInput.displayName = 'MarkdownTextInput';

export default MarkdownTextInput;
