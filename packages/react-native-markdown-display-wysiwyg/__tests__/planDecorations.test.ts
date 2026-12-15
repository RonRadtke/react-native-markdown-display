import {buildMarkdownSpans} from '../../../src/lib/editor/utils/markdownSpans';
import {planDecorations} from '../src/planDecorations';
import {encodeSpans} from '../src/wire';

import type {DecorationPlan} from '../src/planDecorations';

const plan = (text: string, start: number, end = start, underline = false): DecorationPlan => planDecorations(encodeSpans(buildMarkdownSpans(text, {underline})), text, {end, start});

/** The text as drawn: hidden characters removed. */
const visible = (text: string, decorations: DecorationPlan): string => {
    let result = '';
    let from = 0;

    for (const [start, end] of decorations.hidden) {
        result += text.slice(from, start);
        from = end;
    }

    return result + text.slice(from);
};

/** The text of every revealed range. */
const revealedText = (text: string, decorations: DecorationPlan): string[] => decorations.revealed.map(([start, end]) => text.slice(start, end));

describe('planDecorations', () => {
    describe('inline spans', () => {
        test('hide markers while the selection does not touch the span', () => {
            const text = 'a **bold** b';

            expect(plan(text, 0)).toEqual({
                bullets: [],
                hidden: [
                    [2, 4, 0],
                    [8, 10, 0],
                ],
                revealed: [],
            });
            expect(plan(text, 1).hidden).toHaveLength(2);
            expect(plan(text, 11).hidden).toHaveLength(2);
        });

        test.each([2, 3, 6, 9, 10])('reveal markers while the caret %i touches the span', caret => {
            expect(plan('a **bold** b', caret)).toEqual({
                bullets: [],
                hidden: [],
                revealed: [
                    [2, 4],
                    [8, 10],
                ],
            });
        });

        test('reveal markers for a range selection that touches the span', () => {
            expect(plan('a **bold** b', 0, 2).hidden).toEqual([]);
            expect(plan('a **bold** b', 10, 12).hidden).toEqual([]);
            expect(plan('a **bold** b', 0, 1).hidden).toHaveLength(2);
        });

        test.each([
            ['a *it* b', 'a it b'],
            ['a __st__ b', 'a st b'],
            ['a ~~del~~ b', 'a del b'],
            ['a `code` b', 'a code b'],
            ['a ``co`de`` b', 'a co`de b'],
            ['a [label](http://x "t") b', 'a label b'],
            ['a ![alt](img.png) b', 'a alt b'],
            ['a <https://x.y> b', 'a https://x.y b'],
            ['a <me@x.y> b', 'a me@x.y b'],
            ['a [**bl**](u) b', 'a bl b'],
            ['x ***both***', 'x both'],
        ])('hides the markers of %j away from the caret', (text, shown) => {
            expect(visible(text, plan(text, 0))).toBe(shown);
        });

        test('hides underline markers only when the underline plugin is on', () => {
            expect(visible('a ++u++ b', plan('a ++u++ b', 0, 0, true))).toBe('a u b');
            expect(plan('a ++u++ b', 0)).toEqual({bullets: [], hidden: [], revealed: []});
        });

        test('reveals only the elements the caret touches', () => {
            const text = '**a** *b*';

            expect(revealedText(text, plan(text, 9))).toEqual(['*', '*']);
            expect(visible(text, plan(text, 9))).toBe('a *b*');
        });
    });

    describe('escapes and entities', () => {
        test('hide the backslash of an escape away from the caret', () => {
            expect(plan('a \\* b', 0)).toEqual({bullets: [], hidden: [[2, 3, 0]], revealed: []});
            expect(plan('a \\* b', 2)).toEqual({bullets: [], hidden: [], revealed: [[2, 3]]});
            expect(plan('a \\* b', 4).revealed).toEqual([[2, 3]]);
        });

        test('never hide an entity', () => {
            expect(plan('x &amp; &#35; y', 0)).toEqual({bullets: [], hidden: [], revealed: []});
            expect(plan('x &amp; y', 4)).toEqual({bullets: [], hidden: [], revealed: []});
        });
    });

    describe('line markers', () => {
        test('hide heading markers unless the selection touches the heading line', () => {
            const text = '# Title #\nnext';

            expect(plan(text, 12)).toEqual({
                bullets: [],
                hidden: [
                    [0, 2, 0],
                    [7, 9, 0],
                ],
                revealed: [],
            });
            expect(plan(text, 9)).toEqual({
                bullets: [],
                hidden: [],
                revealed: [
                    [0, 2],
                    [7, 9],
                ],
            });
            expect(plan(text, 0)).toEqual({
                bullets: [],
                hidden: [],
                revealed: [
                    [0, 2],
                    [7, 9],
                ],
            });
            expect(plan(text, 10).hidden).toHaveLength(2);
            expect(plan(text, 12, 14).hidden).toHaveLength(2);
            expect(plan(text, 5, 12).hidden).toEqual([]);
        });

        test('collapse a setext underline unless the selection touches any line of the heading', () => {
            const text = 'Title\n===\nnext';

            expect(plan(text, 12)).toEqual({bullets: [], hidden: [[5, 9, 1]], revealed: []});
            expect(visible(text, plan(text, 12))).toBe('Title\nnext');
            expect(plan(text, 0).revealed).toEqual([[5, 9]]);
            expect(plan(text, 9).revealed).toEqual([[5, 9]]);
            expect(plan(text, 6).hidden).toEqual([]);
        });

        test('hide quote markers line by line', () => {
            const text = '> a\n> b';

            expect(plan(text, 7)).toEqual({bullets: [], hidden: [[0, 2, 0]], revealed: [[4, 6]]});
            expect(plan(text, 0)).toEqual({bullets: [], hidden: [[4, 6, 0]], revealed: [[0, 2]]});
            expect(visible('> > a\n> b', plan('> > a\n> b', 9))).toBe('a\n> b');
        });

        test('hide a thematic break whole without collapsing its line', () => {
            const text = 'a\n\n***\n\nb';

            expect(plan(text, 0)).toEqual({bullets: [], hidden: [[3, 6, 0]], revealed: []});
            expect(plan(text, 6)).toEqual({bullets: [], hidden: [], revealed: [[3, 6]]});
            expect(plan(text, 7).hidden).toEqual([[3, 6, 0]]);
        });

        test('use CRLF lines up to their \\n', () => {
            const text = 'a\r\n# b\r\nc';

            expect(plan(text, 0)).toEqual({bullets: [], hidden: [[3, 5, 0]], revealed: []});
            expect(plan(text, 7).revealed).toEqual([[3, 5]]);
            expect(plan(text, 8).hidden).toEqual([[3, 5, 0]]);
        });
    });

    describe('lists', () => {
        test('report unordered markers as bullets and never hide list markers', () => {
            const text = '- a\n* b\n+ c\n1. d\n2) e\n  - f';

            expect(plan(text, 0)).toEqual({bullets: [[0], [4], [8], [24]], hidden: [], revealed: []});
            expect(plan(text, 1).bullets).toEqual([[0], [4], [8], [24]]);
        });
    });

    describe('code blocks', () => {
        test('collapse fence lines unless the selection touches the block', () => {
            const text = '```js\ncode\n```\nafter';

            expect(plan(text, 20)).toEqual({
                bullets: [],
                hidden: [
                    [0, 6, 1],
                    [11, 14, 1],
                ],
                revealed: [],
            });
            expect(visible(text, plan(text, 20))).toBe('code\n\nafter');
            expect(plan(text, 8)).toEqual({
                bullets: [],
                hidden: [],
                revealed: [
                    [0, 6],
                    [11, 14],
                ],
            });
            expect(plan(text, 14).hidden).toEqual([]);
            expect(plan(text, 15).hidden).toHaveLength(2);
        });

        test('handle tilde fences and unclosed fences', () => {
            expect(plan('~~~\nx\n~~~\n\ny', 11).hidden).toEqual([
                [0, 4, 1],
                [6, 9, 1],
            ]);
            expect(plan('x\n\n```\ncode', 0).hidden).toEqual([[3, 7, 1]]);
        });

        test('never hide indented code', () => {
            expect(plan('    ```\n    **x**\n\ny', 19)).toEqual({bullets: [], hidden: [], revealed: []});
        });

        test('do not style markers inside code', () => {
            expect(plan('`**x**` y', 9).hidden).toEqual([
                [0, 1, 0],
                [6, 7, 0],
            ]);
        });
    });

    describe('tables and reference definitions', () => {
        test('never hide anything inside a table', () => {
            const text = '| **a** | b |\n|---|---|\n| \\| | `c` |\n\nx';

            expect(plan(text, text.length)).toEqual({bullets: [], hidden: [], revealed: []});
        });

        test('keep quote markers of a quoted table on their line rule', () => {
            const text = '> | a |\n> |---|\n> | b |\n\nx';

            expect(plan(text, text.length).hidden).toEqual([
                [0, 2, 0],
                [8, 10, 0],
                [16, 18, 0],
            ]);
        });

        test('never hide a reference definition', () => {
            const text = '[r]: http://x\n\n[t][r]';

            expect(plan(text, 0)).toEqual({
                bullets: [],
                hidden: [
                    [15, 16, 0],
                    [17, 21, 0],
                ],
                revealed: [],
            });
        });
    });

    describe('output', () => {
        test('merges a fence closer with the quote marker on its line into one collapsing run', () => {
            const text = '> ```py\n> x = 1\n> ```\n> after';

            expect(plan(text, text.length).hidden).toEqual([
                [0, 2, 0],
                [2, 8, 1],
                [8, 10, 0],
                [16, 21, 1],
            ]);
        });

        test('does not report hidden characters as revealed', () => {
            const text = '> Title\n> ===';

            expect(plan(text, 0)).toEqual({
                bullets: [],
                hidden: [[8, 10, 0]],
                revealed: [
                    [0, 2],
                    [7, 8],
                    [10, 13],
                ],
            });
        });

        test('normalises a reversed selection', () => {
            expect(plan('a **b** c', 8, 3)).toEqual(plan('a **b** c', 3, 8));
        });

        test('keeps UTF-16 offsets around surrogate pairs', () => {
            const text = '😀 **😀** x';

            expect(plan(text, text.length)).toEqual({
                bullets: [],
                hidden: [
                    [3, 5, 0],
                    [7, 9, 0],
                ],
                revealed: [],
            });
            expect(visible(text, plan(text, text.length))).toBe('😀 😀 x');
        });

        test('plans an empty document', () => {
            expect(planDecorations([], '', {end: 0, start: 0})).toEqual({bullets: [], hidden: [], revealed: []});
        });
    });
});
