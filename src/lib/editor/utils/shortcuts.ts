import {findFenceAt} from './blocks';
import {findLeadingSpace, leaveFormat, removePlaceholder} from './formatEdges';
import {getLineEnd, getLineStart, isBlank, parseLinePrefix} from './lines';

import type {MarkdownSpanOptions} from './markdownSpans';
import type {MarkdownCommandResult, MarkdownSelection} from '../types';

/** What has put the caret where it is: a format button that inserted its selected placeholder, typing, or the user. */
export type MarkdownCaretOrigin = 'placeholder' | 'typing' | 'user';

interface ShortcutContext {
    /** Needed for the shortcuts that move text or the caret out of a format. Without it only lists and quotes are continued. */
    caretOrigin?: MarkdownCaretOrigin | undefined;
    nextValue: string;
    previousSelection: MarkdownSelection;
    previousValue: string;
}

const createResult = (value: string, selection: MarkdownSelection): MarkdownCommandResult => ({selection, value});

/** Whether the change typed `character` over the selection. */
const isTyped = ({nextValue, previousSelection: {end, start}, previousValue}: ShortcutContext, character: string): boolean => nextValue === previousValue.slice(0, start) + character + previousValue.slice(end);

const isSingleNewlineInsertion = ({nextValue, previousSelection, previousValue}: ShortcutContext): boolean => {
    if (previousSelection.start !== previousSelection.end) {
        return false;
    }

    const cursor = previousSelection.start;

    return nextValue.length === previousValue.length + 1 && nextValue.slice(0, cursor) === previousValue.slice(0, cursor) && nextValue[cursor] === '\n' && nextValue.slice(cursor + 1) === previousValue.slice(cursor);
};

/** Starts the line after the inserted line break with `prefix`. */
const continueLine = (nextValue: string, cursor: number, prefix: string): MarkdownCommandResult => {
    const caret = cursor + 1 + prefix.length;

    return createResult(nextValue.slice(0, cursor + 1) + prefix + nextValue.slice(cursor + 1), {start: caret, end: caret});
};

/** What Enter does in a list item or a quote; null for any other line. */
const continueBlock = (context: ShortcutContext): MarkdownCommandResult | null => {
    const {previousValue} = context;
    const cursor = context.previousSelection.start;
    const lineStart = getLineStart(previousValue, cursor);
    const line = previousValue.slice(lineStart, cursor);
    const {indent, kind, marker, quote, text} = parseLinePrefix(line);
    const isItem = kind === 'bullet' || kind === 'ordered';

    if (!isItem && quote === '') {
        return null;
    }

    // Only the text before the caret decides whether the caret is in code.
    const fence = findFenceAt(previousValue.slice(0, cursor), cursor);

    if (fence && cursor >= fence.content.start && cursor <= fence.content.end) {
        const fenceQuote = fence.quoteDepth > 0 ? new RegExp(`^(?:[ \\t]*>[ \\t]?){${fence.quoteDepth}}`).exec(line)?.[0] : undefined;

        return fenceQuote === undefined ? null : continueLine(context.nextValue, cursor, `${fenceQuote.trimEnd()} `);
    }

    if (isItem && !/[ \t]$/.test(marker)) {
        return null;
    }

    const task = isItem ? (/^\[[ xX]\][ \t]+/.exec(text)?.[0] ?? '') : '';
    const isEmpty = isBlank(text.slice(task.length)) && isBlank(previousValue.slice(cursor, getLineEnd(previousValue, cursor)));

    if (isEmpty) {
        // An empty item ends its list: at the top level the line is cleared, in a quote the caret stays there.
        const keptQuote = isItem ? quote : '';
        const rest = keptQuote === '' ? context.nextValue.slice(cursor) : previousValue.slice(cursor);
        const caret = lineStart + (keptQuote === '' ? 1 : keptQuote.length);

        return createResult(previousValue.slice(0, lineStart) + keptQuote + rest, {start: caret, end: caret});
    }

    const nextMarker = kind === 'ordered' ? marker.replace(/^\d+/, number => String(Number(number) + 1)) : marker;
    const continuation = isItem ? `${quote}${indent}${nextMarker}${task && '[ ] '}` : `${quote.trimEnd()} `;

    return continueLine(context.nextValue, cursor, continuation);
};

/** The space typed over the placeholder of a format button goes in front of the markers; the placeholder stays selected for the text that follows. */
const moveLeadingSpace = ({previousSelection: {end, start}, previousValue}: ShortcutContext, options: MarkdownSpanOptions): MarkdownCommandResult | null => {
    const front = findLeadingSpace(previousValue, start, options);

    return front === null ? null : createResult(`${previousValue.slice(0, front)} ${previousValue.slice(front)}`, {end: end + 1, start: start + 1});
};

/** Enter at `caret`, continued in lists and quotes. */
const breakLine = ({selection: {start: caret}, value}: MarkdownCommandResult): MarkdownCommandResult => {
    const nextValue = `${value.slice(0, caret)}\n${value.slice(caret)}`;

    return continueBlock({nextValue, previousSelection: {end: caret, start: caret}, previousValue: value}) ?? createResult(nextValue, {start: caret + 1, end: caret + 1});
};

/**
 * Handles Enter and the space bar where the plain character would break the
 * markdown: Enter continues or ends lists and quotes, goes outside the markers
 * of a formatted text it is pressed at the edge of and takes the unused
 * placeholder of a format button away; a space typed over that placeholder goes
 * in front of its markers. `options` name the parser of the text. Null for any
 * other change.
 */
export const applyMarkdownShortcut = (context: ShortcutContext, options: MarkdownSpanOptions = {}): MarkdownCommandResult | null => {
    const {caretOrigin, previousSelection, previousValue} = context;

    if (caretOrigin === 'placeholder' && isTyped(context, ' ')) {
        return moveLeadingSpace(context, options);
    }

    if (caretOrigin === 'placeholder' && isTyped(context, '\n')) {
        const removed = removePlaceholder(previousValue, previousSelection, options);

        if (!removed) {
            return null;
        }

        // It can have been the end of another format, whose text then ends with the space in front of it.
        const caret = removed.selection.start;
        const openFormat = removed.value.charAt(caret - 1) === ' ' ? caret : undefined;

        return breakLine(leaveFormat(removed.value, caret, true, {...options, openFormat}) ?? removed);
    }

    if (!isSingleNewlineInsertion(context)) {
        return null;
    }

    const left = caretOrigin && leaveFormat(previousValue, previousSelection.start, caretOrigin === 'typing', options);

    return left ? breakLine(left) : continueBlock(context);
};
