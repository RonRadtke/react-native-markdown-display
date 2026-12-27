import {type RefObject, useLayoutEffect} from 'react';

import type {TextInputProps} from 'react-native';
import type {MarkdownInputInstance} from '../types';

/** Inputs the editor gave the focus to that have not reported it yet. */
const refocused = new WeakSet<MarkdownInputInstance>();

/**
 * Gives the focus to an input that was just mounted. Android moves the caret of such an input behind the text and may
 * report that before or after the focus; the input sets its caret again with `useRefocusedCaret`.
 */
export const refocus = (input: MarkdownInputInstance | null): void => {
    if (input && !input.isFocused()) {
        refocused.add(input);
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
        isRefocusing: () => selection !== undefined && inputRef.current !== null && refocused.has(inputRef.current),
        restoreCaret: () => {
            const input = inputRef.current;

            if (input && refocused.delete(input) && selection) {
                // Older versions of React Native and its Jest mock do not have the method.
                (input as Partial<MarkdownInputInstance>).setSelection?.(selection.start, selection.end ?? selection.start);
            }
        },
    };
};
