import {applyBlockFormat, applyInlineFormat, applyLinkFormat, applyTableFormat} from './formatMarkdown';
import {toggleInlineFormat} from './toggleInlineFormat';
import {normalizeSelection} from '../utils/selection';

import type {MarkdownCommandResult, MarkdownSelection, MarkdownTextInputCommandPayload} from '../types';
import type {MarkdownSpanOptions} from '../utils/markdownSpans';

/**
 * Runs a markdown command on a value and its selection. `MarkdownTextInput`,
 * `MarkdownComposer` and `MarkdownEditor` all run their buttons through it, so
 * a button does the same in each of them and in both editing modes. The inline
 * formats read the structure of the text; `options` name the parser for that.
 */
export const executeCommand = (value: string, selection: MarkdownSelection | undefined, payload: MarkdownTextInputCommandPayload, options?: MarkdownSpanOptions): MarkdownCommandResult => {
    switch (payload.command) {
        case 'bold':
        case 'italic':
        case 'underline':
        case 'strikethrough':
        case 'inline-code':
            return toggleInlineFormat(value, normalizeSelection(value, selection), payload.command, options) ?? applyInlineFormat(value, selection, payload.command);
        case 'heading-one':
        case 'heading-two':
        case 'heading-three':
        case 'blockquote':
        case 'bullet-list':
        case 'ordered-list':
        case 'code-block':
            return applyBlockFormat(value, selection, payload.command);
        case 'link':
            return applyLinkFormat(value, selection, payload.link);
        case 'table':
            return applyTableFormat(value, selection, payload.table);
        default: {
            const exhaustiveCheck: never = payload.command;
            throw new Error(`Unsupported markdown command: ${String(exhaustiveCheck)}`);
        }
    }
};

const INLINE_COMMANDS: ReadonlySet<MarkdownTextInputCommandPayload['command']> = new Set(['bold', 'italic', 'underline', 'strikethrough', 'inline-code']);

/** Whether a command maps to an inline (character-level) markdown format. */
export const isInlineCommand = (command: MarkdownTextInputCommandPayload['command']): command is import('../types').MarkdownInlineFormat => INLINE_COMMANDS.has(command);
