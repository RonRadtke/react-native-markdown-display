import {Platform} from 'react-native';
import {type RefObject, useLayoutEffect} from 'react';

import type {TextInputProps} from 'react-native';
import type {MarkdownInputInstance, MarkdownSelection, MarkdownSelectionChangeEvent} from '../types';

/** The selection event for a caret no input reports, made from the event that showed it. React Native reuses its events, so an event that is kept has to be a copy. */
export const toSelectionEvent = (event: MarkdownSelectionChangeEvent | Parameters<NonNullable<TextInputProps['onFocus']>>[0], selection: MarkdownSelection): MarkdownSelectionChangeEvent => ({...event, nativeEvent: {...event.nativeEvent, selection}});

/** A focus that takes longer never comes; the next one is the user's. */
const FOCUS_TIMEOUT = 2000;

/** When the editor gave the focus to an input that has not reported it yet. */
const refocused = new WeakMap<MarkdownInputInstance, number>();

const isPending = (input: MarkdownInputInstance | null): input is MarkdownInputInstance => input !== null && Date.now() - (refocused.get(input) ?? -Infinity) < FOCUS_TIMEOUT;

/** Whether an input has the focus; the handle of a custom input may not tell. */
export const hasFocus = (input: MarkdownInputInstance): boolean => (input as Partial<MarkdownInputInstance>).isFocused?.() ?? false;

/** Sets the caret of the native input; older versions of React Native and its Jest mock do not have the method. */
export const setNativeSelection = (input: MarkdownInputInstance | null, {end, start}: NonNullable<TextInputProps['selection']>): void => (input as Partial<MarkdownInputInstance> | null)?.setSelection?.(start, end ?? start);

/**
 * Gives the focus to an input that was just mounted. Android moves the caret of such an input behind the text and may
 * report that before or after the focus; the input sets its caret again with `useRefocusedCaret`.
 */
export const refocus = (input: MarkdownInputInstance | null): void => {
    if (input && !hasFocus(input)) {
        if (Platform.OS === 'android') {
            refocused.set(input, Date.now());
        }

        input.focus();
    }
};

interface RefocusedCaret {
    /** Whether a caret the input reports comes from Android and not from the user. */
    isRefocusing: () => boolean;
    /** To be called when the input reports the focus: sets the caret Android moved in the meantime. */
    restoreCaret: () => void;
}

/** Keeps the controlled `selection` of an input that gets the focus by `refocus`. */
export const useRefocusedCaret = (inputRef: RefObject<MarkdownInputInstance | null>, {editable, readOnly, selection}: Pick<TextInputProps, 'editable' | 'readOnly' | 'selection'>): RefocusedCaret => {
    // An input that is not editable never reports the focus; once it is editable again, the next focus is the user's.
    useLayoutEffect(() => {
        if (inputRef.current) {
            refocused.delete(inputRef.current);
        }
    }, [editable, inputRef, readOnly]);

    return {
        isRefocusing: () => selection !== undefined && isPending(inputRef.current),
        restoreCaret: () => {
            const input = inputRef.current;

            if (isPending(input) && selection) {
                setNativeSelection(input, selection);
            }

            if (input) {
                refocused.delete(input);
            }
        },
    };
};
