import {findFenceAt} from './blocks';
import {getLineEnd, getLineStart, isBlank, parseLinePrefix} from './lines';

import type {MarkdownCommandResult, MarkdownSelection} from '../types';

interface ShortcutContext {
    nextValue: string;
    previousSelection: MarkdownSelection;
    previousValue: string;
}

const createResult = (value: string, selection: MarkdownSelection): MarkdownCommandResult => ({selection, value});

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

export const applyMarkdownShortcut = (context: ShortcutContext): MarkdownCommandResult | null => {
    if (!isSingleNewlineInsertion(context)) {
        return null;
    }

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
