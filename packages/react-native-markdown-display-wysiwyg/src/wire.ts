import type {MarkdownSpan, MarkdownSpanType} from '@ronradtke/react-native-markdown-display';

/**
 * Wire format between this package's JS layer and the native prose views.
 *
 * The native prop `spans` is a flat Int32 array of 7-tuples
 * `[typeCode, start, contentStart, contentEnd, end, level, flags]`, one per
 * `MarkdownSpan` in the order `buildMarkdownSpans` returns them. Offsets are
 * UTF-16 code units. `level` is `span.level ?? 0`; `flags` bit 0 is set for an
 * ordered list item.
 *
 * The native prop `spansHash` is `fnv1aUtf16(text)` of the text the spans were
 * computed for. Native applies a `spans` prop only while the hash of its current
 * text matches; otherwise it keeps its previous spans shifted through its local
 * edits (insert/delete offset mapping). It keeps the latest `spans` prop and
 * applies it as soon as its text matches, for example after a `setValue`
 * command that arrives after the props.
 *
 * The order of `onMdChange` and `onMdSelection` for one edit is not specified.
 * JS does not rely on it: it sends `setSelection` only when the `selection`
 * prop differs from native's last selection, both ordered and clamped to
 * `value`, so a selection that arrives before its text and is clamped by the
 * parent is not sent back.
 */

/** Type codes of the wire format. Never renumber: both native views decode these values. */
export const SPAN_TYPE_CODES: Readonly<Record<MarkdownSpanType, number>> = {bold: 0, italic: 1, underline: 2, strikethrough: 3, 'inline-code': 4, escape: 5, entity: 6, link: 7, image: 8, autolink: 9, heading: 10, 'list-item': 11, blockquote: 12, 'quote-marker': 13, 'code-block': 14, 'thematic-break': 15, table: 16, 'table-header-cell': 17, 'table-cell': 18, 'table-pipe': 19, 'table-delimiter': 20, 'table-extra-cell': 21, 'reference-definition': 22};

/** Number of Int32 values per span in the `spans` prop. */
export const SPAN_STRIDE = 7;

/** `flags` bit of an ordered list item. */
export const SPAN_FLAG_ORDERED = 1;

/** Flatten spans into the `spans` prop. */
export const encodeSpans = (spans: readonly MarkdownSpan[]): number[] => {
    const encoded: number[] = [];

    for (const span of spans) {
        encoded.push(SPAN_TYPE_CODES[span.type], span.start, span.contentStart, span.contentEnd, span.end, span.level ?? 0, span.ordered ? SPAN_FLAG_ORDERED : 0);
    }

    return encoded;
};

/* eslint-disable no-bitwise -- FNV-1a is defined on 32-bit integer arithmetic */

/** 32-bit FNV-1a over the UTF-16 code units of `text`, as a signed int32 (the `spansHash` prop). */
export const fnv1aUtf16 = (text: string): number => {
    let hash = 2166136261;

    for (let index = 0; index < text.length; index += 1) {
        hash = Math.imul(hash ^ text.charCodeAt(index), 16777619) >>> 0;
    }

    return hash | 0;
};
