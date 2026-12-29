import {useLayoutEffect, useRef, useState} from 'react';

import {PLACEHOLDER} from '../commands/formatMarkdown';
import {findOpenFormat, findPlainMarkers, isInOpenFormat} from './formatEdges';
import {textChange} from './textChange';

import type {MarkdownSpanOptions} from './markdownSpans';
import type {MarkdownCaretOrigin} from './shortcuts';
import type {MarkdownCommandResult, MarkdownSelection} from '../types';

interface OpenFormat {
    /** Offset of the closing markers. */
    end: number;
    value: string;
}

interface OpenFormats {
    /** Of the text before, until the parent has committed the new one: it applies again when the parent never does. */
    before: OpenFormat | null;
    now: OpenFormat | null;
}

interface TextBefore {
    openFormat: number | undefined;
    selection: MarkdownSelection;
    value: string;
}

interface TextChange {
    origin: MarkdownCaretOrigin;
    /** Markers the user typed in front of that end no format. */
    plainMarkers: number | undefined;
    /** What a command or shortcut has replaced; the native input holds it until it gets the new text. Kept while keys come that were typed on it. */
    replaced: TextBefore | null;
    selection: MarkdownSelection;
    value: string;
}

interface OpenFormatState {
    /** What the user typed `next` on: `current`, or the text before a command when the key came before the native input had the new one. The native input then keeps its own text, with the format that was open in it. */
    findBefore: (next: string, current: TextBefore) => TextBefore;
    /** What has put the selection where it is; undefined in front of markers that end no format, which Enter must not pass. */
    findOrigin: (selection: MarkdownSelection) => MarkdownCaretOrigin | undefined;
    /** Whether the text has changed and React has not rendered that yet: a caret event or blur can come together with the text typed before it. */
    isPending: () => boolean;
    /** The format that ends with a space the user typed, for `MarkdownSpanOptions.openFormat`. */
    openFormat: number | undefined;
    /** Takes a caret event; true when the caret has left the open format, which ends it. */
    trackCaret: (next: MarkdownSelection) => boolean;
    /** Takes every change of the text, typed or made by a command or shortcut, with what it was before. */
    trackText: (next: MarkdownCommandResult | string, before: TextBefore) => void;
}

const NONE: OpenFormats = {before: null, now: null};

const getChangeSize = (previous: string, next: string): number => {
    const {inserted, removed} = textChange(previous, next);

    return inserted.length + removed;
};

const isSameSelection = (one: MarkdownSelection | undefined, other: MarkdownSelection): boolean => one?.start === other.start && one.end === other.end;

/** Keeps a format open while the user types a space at its end. `controlled` is the one of a parent that does so itself, null for none. */
export const useOpenFormat = (value: string, {markdownit, underline}: MarkdownSpanOptions, controlled?: number | null): OpenFormatState => {
    const [{before: openBefore, now: openNow}, setOpen] = useState(NONE);
    const lastChange = useRef<TextChange | null>(null);
    const isPending = useRef(false);
    const isControlled = controlled !== undefined;
    const openFormat = isControlled ? (controlled ?? undefined) : [openNow, openBefore].find(entry => entry?.value === value)?.end;
    const findOrigin = (selection: MarkdownSelection): MarkdownCaretOrigin | undefined => {
        const last = lastChange.current;

        if (last?.value !== value) {
            return 'user';
        }

        if (last.plainMarkers === selection.start) {
            return undefined;
        }

        return isSameSelection(last.selection, selection) ? last.origin : 'user';
    };

    // From here on the text before only comes back as another change, such as the undo of an app.
    if (openBefore && openBefore.value !== value) {
        setOpen({before: null, now: openNow});
    }

    useLayoutEffect(() => {
        isPending.current = false;
    });

    return {
        findBefore: (next, current) => {
            const last = lastChange.current;
            const replaced = last && (isPending.current || last.value === value) ? last.replaced : null;

            // Exactly the text before is an undo of the native input, which must stay. A key changes the text it was typed on the least.
            if (!replaced || next === replaced.value || getChangeSize(replaced.value, next) >= getChangeSize(current.value, next)) {
                return current;
            }

            return findOpenFormat(replaced.value, next, {markdownit, openFormat: replaced.openFormat, underline}) === undefined ? current : replaced;
        },
        findOrigin,
        isPending: () => isPending.current,
        openFormat,
        trackCaret: next => {
            const last = lastChange.current;
            // The native input also reports the caret of the text it has just typed.
            const isMoved = !(last?.origin === 'typing' && isSameSelection(last.selection, next));

            // A selection can be on its way to a caret, and a text that changes under it would close its menu.
            if (isControlled || openFormat === undefined || isPending.current || !isMoved || next.start !== next.end || isInOpenFormat(value, next.end, openFormat, {markdownit, underline})) {
                return false;
            }

            setOpen(NONE);

            return true;
        },
        trackText: (next, before) => {
            const isTyped = typeof next === 'string';
            const text = isTyped ? next : next.value;
            const typed = text.length - (before.value.length - before.selection.end);
            const selection = isTyped ? {end: typed, start: typed} : next.selection;
            const isPlaceholder = !isTyped && next.value.slice(selection.start, selection.end) === PLACEHOLDER && (before.selection.start === before.selection.end || findOrigin(before.selection) === 'placeholder');

            const last = lastChange.current;
            const plainMarkers = isTyped ? findPlainMarkers(before.value, text, {openFormat: before.openFormat, plainMarkers: last?.value === before.value ? last.plainMarkers : undefined}) : undefined;

            lastChange.current = {origin: isTyped ? 'typing' : isPlaceholder ? 'placeholder' : 'user', plainMarkers, replaced: !isTyped || before === last?.replaced ? before : null, selection, value: text};
            isPending.current = true;

            if (!isControlled) {
                const end = findOpenFormat(before.value, text, {markdownit, openFormat: before.openFormat, underline}, plainMarkers);
                const now = end === undefined ? null : {end, value: text};
                const openBeforeText = before.openFormat === undefined || before.value === text ? null : {end: before.openFormat, value: before.value};

                setOpen(now || openBeforeText ? {before: openBeforeText, now} : NONE);
            }
        },
    };
};
