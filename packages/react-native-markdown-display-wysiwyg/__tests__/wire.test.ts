import {buildMarkdownSpans} from '../../../src/lib/editor/utils/markdownSpans';
import {encodeSpans, fnv1aUtf16, SPAN_STRIDE, SPAN_TYPE_CODES} from '../src/wire';

describe('wire format', () => {
    test('type codes are the contract numbering', () => {
        expect(SPAN_TYPE_CODES).toEqual({bold: 0, italic: 1, underline: 2, strikethrough: 3, 'inline-code': 4, escape: 5, entity: 6, link: 7, image: 8, autolink: 9, heading: 10, 'list-item': 11, blockquote: 12, 'quote-marker': 13, 'code-block': 14, 'thematic-break': 15, table: 16, 'table-header-cell': 17, 'table-cell': 18, 'table-pipe': 19, 'table-delimiter': 20, 'table-extra-cell': 21, 'reference-definition': 22});
    });

    test('encodes spans as 7-tuples with level and the ordered flag', () => {
        const text = '## **a**\n- b\n  1. c';
        const spans = buildMarkdownSpans(text);
        const encoded = encodeSpans(spans);

        expect(encoded).toHaveLength(spans.length * SPAN_STRIDE);
        expect(encoded).toEqual([10, 0, 3, 8, 8, 2, 0, 0, 3, 5, 6, 8, 0, 0, 11, 9, 11, 19, 19, 0, 0, 11, 15, 18, 19, 19, 2, 1]);
    });

    test.each([
        ['', -2128831035],
        ['a', -468965076],
        ['foobar', -1080231576],
        ['😀', -885930824],
        ['# Title\r\n- **bö😀ld**', -951528821],
    ])('fnv1aUtf16(%j) matches an independent implementation over UTF-16 code units', (text, hash) => {
        expect(fnv1aUtf16(text)).toBe(hash);
    });

    test('hashes are signed int32 and change with a one-unit edit', () => {
        for (const text of ['x', 'markdown **source**', '😀😀', 'a'.repeat(10000)]) {
            const hash = fnv1aUtf16(text);

            // eslint-disable-next-line no-bitwise -- checks the int32 range
            expect(hash).toBe(hash | 0);
            expect(fnv1aUtf16(`${text}!`)).not.toBe(hash);
        }
    });
});
