import {isBlank} from '../utils/lines';

import type {MarkdownCommandResult, MarkdownSelection} from '../types';
import type {MarkdownSpan} from '../utils/markdownSpans';

/** Takes a format off the selection: off its whole span for a caret, otherwise only off the selected part. */
export const removeInlineFormat = (value: string, selection: MarkdownSelection, span: Pick<MarkdownSpan, 'contentEnd' | 'contentStart' | 'end' | 'start'>): MarkdownCommandResult => {
    const isCaret = selection.start === selection.end;
    const from = isCaret ? span.contentStart : selection.start;
    const to = isCaret ? span.contentEnd : selection.end;
    const wrap = (text: string): string => (isBlank(text) ? text : text.replace(/^(\s*)([\s\S]*?)(\s*)$/, (_match, leading: string, content: string, trailing: string) => leading + value.slice(span.start, span.contentStart) + content + value.slice(span.contentEnd, span.end) + trailing));
    const before = value.slice(0, span.start) + wrap(value.slice(span.contentStart, from));
    const shift = before.length - from;

    return {selection: {start: selection.start + shift, end: selection.end + shift}, value: before + value.slice(from, to) + wrap(value.slice(to, span.contentEnd)) + value.slice(span.end)};
};
