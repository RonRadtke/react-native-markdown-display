import {useCallback} from 'react';

import type {ForwardedRef, RefObject} from 'react';
import type {MarkdownInputInstance} from '../types';

type InputRefCallback = (input: MarkdownInputInstance | null) => void | (() => void);

const setObjectRef = (target: RefObject<MarkdownInputInstance | null>, input: MarkdownInputInstance | null): void => {
    target.current = input;
};

/**
 * Callback ref that keeps the input in `inputRef` and hands it to a forwarded ref. React 19 detaches by the returned
 * cleanup, older versions by calling the ref with `null`; a forwarded callback ref is detached the way it asks for.
 */
export const useForwardedInputRef = (forwardedRef: ForwardedRef<MarkdownInputInstance>, inputRef: RefObject<MarkdownInputInstance | null>): InputRefCallback =>
    useCallback(
        (input: MarkdownInputInstance | null) => {
            setObjectRef(inputRef, input);

            // The forwardRef typing only says void, but a React 19 callback ref may return a cleanup.
            const cleanup = typeof forwardedRef === 'function' ? (forwardedRef as InputRefCallback)(input) : undefined;

            if (forwardedRef && typeof forwardedRef !== 'function') {
                setObjectRef(forwardedRef, input);
            }

            if (typeof cleanup !== 'function') {
                return undefined;
            }

            return () => {
                setObjectRef(inputRef, null);
                cleanup();
            };
        },
        [forwardedRef, inputRef],
    );
