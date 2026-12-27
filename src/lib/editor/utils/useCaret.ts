import {useMemo, useRef, useState} from 'react';

import {normalizeSelection} from './selection';

import type {MarkdownCommandResult, MarkdownSelection} from '../types';

interface TextState {
    selection: MarkdownSelection;
    value: string;
}

interface PendingCaret {
    /** Caret event the native input still sends for the old text: ignored until the parent replaces `value`. */
    echo: MarkdownSelection;
    /** The echo is the caret of the raw Enter a shortcut replaced; it comes once, before or after the new text. */
    isRawEnter: boolean;
    value: string;
}

interface Caret {
    /** Takes a caret event of the native input over; false when it only belongs to a replaced Enter. */
    acceptCaret: (next: MarkdownSelection) => boolean;
    /** Moves the caret to the result of a command or shortcut as soon as the parent has committed its text. */
    moveCaret: (result: MarkdownCommandResult, before: TextState, rawEnter?: MarkdownSelection) => void;
    selection: MarkdownSelection;
    /** To be called when the user has typed: carets of an earlier text are no longer expected. */
    settleCaret: () => void;
}

/** The selection of an editor: `controlled`, or else what the native input or a command set last. */
export const useCaret = (value: string, controlled?: MarkdownSelection): Caret => {
    // `before` is the text a command replaced. It applies until the parent commits the new one, and again when it never does.
    const [caret, setCaret] = useState<{before?: TextState; selection: MarkdownSelection}>(() => ({selection: normalizeSelection(value, controlled)}));
    const pendingRef = useRef<PendingCaret | null>(null);
    const selection = useMemo(() => normalizeSelection(value, controlled ?? (caret.before?.value === value ? caret.before.selection : caret.selection)), [caret, controlled, value]);

    return {
        acceptCaret: next => {
            const pending = pendingRef.current;
            const isEcho = pending?.echo.start === next.start && pending.echo.end === next.end;

            if (isEcho && pending?.value === value) {
                // An Enter has one echo: a later event at the same place is the user's.
                if (pending.isRawEnter) {
                    pendingRef.current = null;
                }

                return true;
            }

            pendingRef.current = null;

            if (isEcho && pending?.isRawEnter) {
                return false;
            }

            setCaret({selection: next});

            return true;
        },
        moveCaret: (result, before, rawEnter) => {
            pendingRef.current = {echo: rawEnter ?? before.selection, isRawEnter: rawEnter !== undefined, value: before.value};
            setCaret({before, selection: result.selection});
        },
        selection,
        settleCaret: () => {
            pendingRef.current = null;
        },
    };
};
