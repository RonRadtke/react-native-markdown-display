import MarkdownIt from 'markdown-it';
import ins from 'markdown-it-ins';

import {buildMarkdownEditorModel, buildMarkdownSpans, getActiveCommandsAt} from '../src';
import type {MarkdownSpan, MarkdownSpanType} from '../src';
import {keepLineKeys, type MarkdownKeyedLines} from '../src/lib/editor/utils/markdownSpans';

/** Deterministic pseudo random numbers so failures reproduce. */
const createRandom = (seed: number): (() => number) => {
    let state = seed;

    return () => {
        state = (state * 1664525 + 1013904223) >>> 0;
        return state / 0x100000000;
    };
};

const FORMAT_BY_TAG: Record<string, string> = {a: 'link', em: 'italic', ins: 'underline', s: 'strikethrough', strong: 'bold'};

/** Visible characters of an inline string and their formats, as markdown-it renders it. */
const renderedChars = (md: MarkdownIt, source: string): {formats: string[]; text: string} => {
    const tokens = md.parseInline(source, {})[0]?.children ?? [];
    const active: string[] = [];
    const formats: string[] = [];
    let text = '';
    const push = (content: string, extra: string[]): void => {
        for (let index = 0; index < content.length; index += 1) {
            formats.push([...active, ...extra].sort().join('|'));
        }

        text += content;
    };

    for (const token of tokens) {
        const format = FORMAT_BY_TAG[token.tag];

        if (token.type === 'text') {
            push(token.content, []);
        } else if (token.type === 'code_inline') {
            push(token.content, ['inline-code']);
        } else if (token.type === 'image') {
            push((token.children ?? []).map(child => (child.type === 'text' || child.type === 'code_inline' ? child.content : '')).join(''), ['image']);
        } else if (format && token.nesting === 1) {
            active.push(format);
        } else if (format && token.nesting === -1) {
            active.splice(active.lastIndexOf(format), 1);
        }
    }

    return {formats, text};
};

const CONTENT_FORMATS: Partial<Record<MarkdownSpanType, string>> = {autolink: 'link', bold: 'bold', image: 'image', 'inline-code': 'inline-code', italic: 'italic', link: 'link', strikethrough: 'strikethrough', underline: 'underline'};

/** Visible characters and formats according to the spans: everything outside markers, formatted by enclosing content ranges. */
const spannedChars = (source: string, spans: readonly MarkdownSpan[]): {formats: string[]; text: string} => {
    const hidden = new Uint8Array(source.length);
    const formats: string[][] = Array.from({length: source.length}, () => []);

    for (const span of spans) {
        hidden.fill(1, span.start, span.contentStart);
        hidden.fill(1, span.contentEnd, span.end);

        const format = CONTENT_FORMATS[span.type];

        if (format) {
            for (let index = span.contentStart; index < span.contentEnd; index += 1) {
                formats[index]!.push(format);
            }
        }
    }

    let text = '';
    const visibleFormats: string[] = [];

    for (let index = 0; index < source.length; index += 1) {
        if (!hidden[index]) {
            text += source[index];
            // markdown-it renders an image's alt text without the enclosing link or emphasis of its label.
            const own = formats[index]!.includes('image') ? ['image'] : formats[index]!;
            visibleFormats.push([...own].sort().join('|'));
        }
    }

    return {formats: visibleFormats, text};
};

const BLOCK_START_RE = /^(\s*#{1,6}( |$)|\s*[-*+]( |$)|\s*\d+[.)]( |$)|\s*>|\s*`{3}|\s*~{3}|\s*={1,}\s*$|\s*-{1,}\s*$|(\s*[*_-]\s*){3,}$|\s{4})/;

describe('inline parity with markdown-it', () => {
    const alphabet = ['a', 'b', ' ', ' ', '*', '*', '_', '_', '~', '~', '+', '+', '`', '`', '\\', '.', ',', '(', ')', '-', '😀', 'é', '“', '1', '[', ']', '(', ')', '!', '<', '>', 'http://x.y/', ':'];

    test.each([
        {md: new MarkdownIt(), name: 'default renderer', underline: false},
        {md: new MarkdownIt().use(ins), name: 'underline plugin', underline: true},
    ])('random lines match the $name', ({md, underline}) => {
        const random = createRandom(underline ? 7 : 3);
        const failures: string[] = [];

        for (let run = 0; run < 4000; run += 1) {
            const length = 1 + Math.floor(random() * 24);
            let line = '';

            for (let index = 0; index < length; index += 1) {
                line += alphabet[Math.floor(random() * alphabet.length)];
            }

            line = line.trim();

            // Block syntax, reference definitions and hard breaks change what markdown-it treats as inline content.
            const blockTokens = md.parse(line, {});

            if (line.length === 0 || BLOCK_START_RE.test(line) || /\\$/.test(line) || line.includes('|') || blockTokens.length !== 3 || blockTokens[1]!.type !== 'inline') {
                continue;
            }

            const expected = renderedChars(md, line);
            const actual = spannedChars(line, buildMarkdownSpans(line, {underline}));

            if (actual.text !== expected.text || actual.formats.join(',') !== expected.formats.join(',')) {
                failures.push(`${JSON.stringify(line)}: editor ${JSON.stringify(actual.text)} ${actual.formats.join(',')} | renderer ${JSON.stringify(expected.text)} ${expected.formats.join(',')}`);
            }
        }

        expect(failures.slice(0, 10)).toEqual([]);
    });

    test.each([
        'snake_case_name and other_var_name',
        '2 * 3 * 4 = 24',
        'use __init__ and __main__',
        'C++ and a*b*c',
        'x = a ** b ** c',
        'regex `a*b*` vs a*b*',
        '**bold**, then plain',
        '[docs_page](https://x.io/_a_/b_c) and ![alt *x*](i_m.png)',
        '<https://x.io/_a_> and <me_x@y.io>',
        '[a](javascript:alert(1)) is not a link',
        '*[emph link](u)* and [**bold label**](u)',
        '`[not](a link)` and \\*not emphasis\\*',
    ])('%s matches the renderer', (line) => {
        const md = new MarkdownIt();

        expect(spannedChars(line, buildMarkdownSpans(line))).toEqual(renderedChars(md, line));
    });
});

describe('inline rules of markdown-it 14.4', () => {
    const inlineOf = (source: string): string[] =>
        buildMarkdownSpans(source)
            .filter(span => span.type !== 'reference-definition')
            .map(span => `${span.type}:${source.slice(span.start, span.end)}`);

    // A pair of surrogates is one character: an emoji is a symbol, so it counts as punctuation next to a delimiter, and so does U+FFFD, which stands for a lone surrogate.
    test.each<[string, string[]]>([
        ['_done_🎉', ['italic:_done_']],
        ['__done__🎉 x', ['bold:__done__']],
        ['🎉_done_', ['italic:_done_']],
        ['a**🎉**b', []],
        ['*(a)*🎉', ['italic:*(a)*']],
        ['~~(a)~~🎉', ['strikethrough:~~(a)~~']],
        ['_a_𝒜', []],
        ['_a_\ud83d', ['italic:_a_']],
        ['\ude00_a_', ['italic:_a_']],
    ])('emphasis next to characters outside the BMP: %s', (source, expected) => {
        expect(inlineOf(source)).toEqual(expected);
    });

    test.each<[string, string, string[]]>([
        ['paragraphs keep Unicode whitespace', '\ufeff*(a)*', []],
        ['headings keep Unicode whitespace', '# \ufeff*(a)*', ['heading:# \ufeff*(a)*']],
        ['a character reference needs its whole name', 'a &notit; &copyx; &copy; &semi;', ['entity:&copy;', 'entity:&semi;']],
        ['a reference label ends at its first bracket', '[a][b`]`]\n\n[b`]: /u', ['link:[a][b`]']],
        ['a shortcut reference may stand before brackets', '[a][[b]]\n\n[a]: /u', ['link:[a]']],
        ['a shortcut reference is limited to 999 characters', `[a${' '.repeat(1000)}b]\n\n[a b]: /u`, []],
        ['an unclosed bracket does not hide a later code span', '[`a` `b', ['inline-code:`a`']],
        ['the alt text follows a bracket, not a line start', '![*(a** b*](u)', ['image:![*(a** b*](u)', 'italic:*(a** b*']],
    ])('%s', (_name, source, expected) => {
        expect(inlineOf(source)).toEqual(expected);
    });

    test('an image with a broken destination does not fall back to a reference', () => {
        expect(inlineOf('![a](b c)\n\n[a]: /u')).toEqual(['link:[a]']);
    });
});

describe('document invariants', () => {
    test('runs rebuild the source and spans stay in bounds for random documents', () => {
        const random = createRandom(11);
        const alphabet = ['a', 'b', ' ', '*', '_', '`', '~', '+', '\\', '[', ']', '(', ')', '<', '>', '|', '#', '-', '=', '>', '1.', '\n', '\n', '\r\n', '```', '~~~', '- ', '# ', '> ', '    ', '\t', ':', '😀'];

        for (let run = 0; run < 3000; run += 1) {
            const length = Math.floor(random() * 50);
            let source = '';

            for (let index = 0; index < length; index += 1) {
                source += alphabet[Math.floor(random() * alphabet.length)];
            }

            const model = buildMarkdownEditorModel(source, {underline: run % 2 === 0});
            const rebuilt = model.lines.map(line => line.parsed.runs.map(styledRun => styledRun.text).join('') + line.terminator).join('');
            const keys = new Set(model.lines.map(line => line.key));

            expect(rebuilt).toBe(source);
            expect(keys.size).toBe(model.lines.length);

            for (const span of buildMarkdownSpans(source, {underline: run % 2 === 0})) {
                expect(0 <= span.start && span.start <= span.contentStart && span.contentStart <= span.contentEnd && span.contentEnd <= span.end && span.end <= source.length).toBe(true);
            }
        }
    });
});

const spansOf = (source: string): string[] => buildMarkdownSpans(source).map(span => `${span.type}:${JSON.stringify(source.slice(span.contentStart, span.contentEnd))}${span.level === undefined ? '' : `@${span.level}`}`);

const kindsOf = (source: string): string[] => buildMarkdownEditorModel(source).lines.map(line => line.kind);

describe('block structure', () => {
    test('ATX and setext headings, including multi-line setext content', () => {
        expect(spansOf('# One #\n## Two *x*\nThree\n=====\nFour\n---')).toEqual(['heading:"One"@1', 'heading:"Two *x*"@2', 'italic:"x"', 'heading:"Three"@1', 'heading:"Four"@2']);
        expect(kindsOf('#NoHeading\n####### seven')).toEqual(['paragraph', 'paragraph']);
        expect(kindsOf('Line one\nline two\n---')).toEqual(['setext-text', 'setext-text', 'setext-underline']);
        expect(spansOf('Line one\nline two\n---')).toEqual(['heading:"Line one\\nline two"@2']);
    });

    test('thematic breaks versus setext underlines and lists', () => {
        expect(kindsOf('text\n---\n\n---\n- - -\n* * *')).toEqual(['setext-text', 'setext-underline', 'blank', 'thematic-break', 'thematic-break', 'thematic-break']);
    });

    test('lists are containers with their marker, column and order', () => {
        const items = buildMarkdownSpans('- a\n  1. b\n3) c').filter(span => span.type === 'list-item');

        expect(items.map(span => [span.level, span.ordered])).toEqual([
            [0, false],
            [2, true],
            [0, true],
        ]);
        expect(buildMarkdownEditorModel('- a\n  continued\n1. b').lines.map(line => line.listType)).toEqual(['bullet', 'bullet', 'ordered']);
    });

    test('a list cannot interrupt a paragraph unless markdown-it allows it', () => {
        expect(buildMarkdownEditorModel('para\n2. two *x*').lines.map(line => line.listType)).toEqual([null, null]);
        expect(buildMarkdownEditorModel('para\n1. one').lines.map(line => line.listType)).toEqual([null, 'ordered']);
    });

    test('blockquotes nest, keep inner blocks and lazy lines', () => {
        const model = buildMarkdownEditorModel('> a\n> > - b\n> # c\nlazy');

        expect(model.lines.map(line => [line.kind, line.quoteDepth, line.listType])).toEqual([
            ['paragraph', 1, null],
            ['paragraph', 2, 'bullet'],
            ['heading', 1, null],
            ['paragraph', 0, null],
        ]);
        expect(spansOf('> a\n> > b').filter(span => span.startsWith('quote-marker'))).toHaveLength(3);
    });

    test('fences inside blockquotes and list items stay code', () => {
        expect(kindsOf('> ```\n> # not a heading\n> *not em*\n> ```\nafter')).toEqual(['fence-open', 'fence-body', 'fence-body', 'fence-close', 'paragraph']);
        expect(kindsOf('- a\n  - b\n    ```\n    code *x*\n    ```')).toEqual(['paragraph', 'paragraph', 'fence-open', 'fence-body', 'fence-close']);
        expect(kindsOf('- item\n  ```js\n  code\n- next *x*\n\nafter *y*')).toEqual(['paragraph', 'fence-open', 'fence-body', 'paragraph', 'blank', 'paragraph']);
    });

    test('fenced code stays literal, including CRLF, lone CR and unclosed fences', () => {
        expect(kindsOf('```js\na *b*\n```\nafter')).toEqual(['fence-open', 'fence-body', 'fence-close', 'paragraph']);
        expect(kindsOf('~~~\r\n**x**\r\n~~~\r\n')).toEqual(['fence-open', 'fence-body', 'fence-close', 'blank']);
        expect(kindsOf('# a\rb *c*')).toEqual(['heading', 'paragraph']);
        expect(kindsOf('````\n```\nstill code')).toEqual(['fence-open', 'fence-body', 'fence-body']);
        expect(spansOf('```\na_b\n```')).toEqual(['code-block:"a_b\\n"']);
    });

    test('indented code follows markdown-it, also after headings and inside quotes', () => {
        expect(kindsOf('para\n    not code\n\n    code *x*')).toEqual(['paragraph', 'paragraph', 'blank', 'indented-code']);
        expect(kindsOf('# Title\n    code *x*')).toEqual(['heading', 'indented-code']);
        expect(kindsOf('> q\n>\n>     code *x*')).toEqual(['paragraph', 'blank', 'indented-code']);
        expect(kindsOf('- item\n\n    continuation')).toEqual(['paragraph', 'blank', 'paragraph']);
    });

    test('emphasis spans soft line breaks like the renderer', () => {
        expect(spansOf('*a\nb*')).toEqual(['italic:"a\\nb"']);
        expect(buildMarkdownEditorModel('*a\nb*').lines.map(line => line.parsed.runs.map(run => [run.text, run.styleKey]))).toEqual([
            [
                ['*', 'syntax'],
                ['a', 'italic'],
            ],
            [
                ['b', 'italic'],
                ['*', 'syntax'],
            ],
        ]);
    });

    test('tables follow markdown-it: column counts, escaped pipes, dropped cells, termination', () => {
        expect(kindsOf('| a | b |\n|---|:-:|\n| 1 | 2 |\nmore\n\nafter')).toEqual(['table-header', 'table-delimiter', 'table-row', 'table-row', 'blank', 'paragraph']);
        expect(kindsOf('a | b\n--- | ---\n1 | 2\n# heading')).toEqual(['table-header', 'table-delimiter', 'table-row', 'heading']);
        expect(kindsOf('| a | b |\n|---|\n')).toEqual(['paragraph', 'paragraph', 'blank']);
        expect(kindsOf('- item\n| a | b |\n|---|---|')).toEqual(['paragraph', 'paragraph', 'paragraph']);
        expect(spansOf('| `x\\|y` | a\\\\|*b* |\n|---|---|').filter(span => /^(inline-code|italic|escape)/.test(span))).toEqual(['inline-code:"x\\\\|y"', 'escape:"|"', 'escape:"\\\\|"', 'escape:"|"', 'italic:"b"']);
        expect(spansOf('| a |\n|---|\n| 1 | dropped |').filter(span => span.startsWith('table-extra-cell'))).toEqual(['table-extra-cell:""']);
    });

    test('reference links resolve against definitions in the document', () => {
        expect(spansOf('see [docs] and [x][d]\n\n[docs]: https://a.io\n[d]: /x').filter(span => /^(link|reference)/.test(span))).toEqual(['link:"docs"', 'link:"x"', 'reference-definition:""', 'reference-definition:""']);
        expect(spansOf('see [docs]').filter(span => span.startsWith('link'))).toEqual([]);
    });

    test('entities report the text the renderer shows', () => {
        expect(buildMarkdownSpans('a &amp; b &#35; c').map(span => [span.type, span.replacement])).toEqual([
            ['entity', '&'],
            ['entity', '#'],
        ]);
    });

    test('a markdown-it instance with block plugins decides the structure', () => {
        const container = (md: MarkdownIt): void => {
            md.block.ruler.before('fence', 'note', (state, startLine, endLine, silent) => {
                const line = state.src.slice(state.bMarks[startLine]! + state.tShift[startLine]!, state.eMarks[startLine]);

                if (line !== ':::') {
                    return false;
                }

                if (silent) {
                    return true;
                }

                let next = startLine + 1;

                while (next < endLine && state.src.slice(state.bMarks[next]! + state.tShift[next]!, state.eMarks[next]) !== ':::') {
                    next += 1;
                }

                const open = state.push('note_open', 'div', 1);

                open.map = [startLine, next + 1];
                state.md.block.tokenize(state, startLine + 1, next);
                state.push('note_close', 'div', -1);
                state.line = next + 1;

                return true;
            });
        };

        expect(buildMarkdownEditorModel(':::\n**x**\n:::', {markdownit: new MarkdownIt().use(container)}).lines.map(line => line.kind)).toEqual(['container-marker', 'paragraph', 'container-marker']);
    });

    test('an inline plugin the span parser does not model stays raw source', () => {
        const mark = (md: MarkdownIt): void => {
            md.inline.ruler.before('emphasis', 'mark', (state, silent) => {
                if (state.src.slice(state.pos, state.pos + 2) !== '==') {
                    return false;
                }

                const end = state.src.indexOf('==', state.pos + 2);

                if (end < 0) {
                    return false;
                }

                if (!silent) {
                    state.push('mark_open', 'mark', 1);
                    state.push('text', '', 0).content = state.src.slice(state.pos + 2, end);
                    state.push('mark_close', 'mark', -1);
                }

                state.pos = end + 2;

                return true;
            });
        };
        const md = new MarkdownIt().use(mark);
        const source = 'a ==b== **c**';

        // The renderer uses the plugin; the editor shows its markers and text as source, styling the rest as usual.
        expect(md.render(source)).toContain('<mark>b</mark>');
        expect(buildMarkdownSpans(source, {markdownit: md}).map(span => `${span.type}:${source.slice(span.start, span.end)}`)).toEqual(['bold:**c**']);
    });

    test('deep or unclosed nesting does not exhaust the stack', () => {
        for (const source of ['['.repeat(20000) + ' x', '!['.repeat(20000), '[a'.repeat(20000), '> '.repeat(5000) + 'x', '- '.repeat(2000) + 'x']) {
            expect(() => buildMarkdownSpans(source)).not.toThrow();
        }
    });

    test('long lines stay linear', () => {
        const line = '*a* '.repeat(10000);
        const started = Date.now();

        buildMarkdownEditorModel(line);

        expect(Date.now() - started).toBeLessThan(2000);
    });

    // CPU time, because other processes change the wall time. Sixteen times the document costs about 25 times as much, quadratic work at least 70 times as much.
    test.each<[string, number, (size: number) => string]>([
        ['a table', 500, size => `| date | id | qty |\n|---|---|---|\n${'| 2026-01-01 | A-42 | 17 |\n'.repeat(size)}`],
        ['a paragraph', 500, size => '12:00 **WARN** service `api` failed *again*\n'.repeat(size)],
        ['a document with many reference definitions', 150, size => Array.from({length: size}, (_, index) => `See [the source][ref-${index}].\n\n[ref-${index}]: https://a.io/${index}\n\n`).join('')],
    ])('a keystroke in %s costs time in proportion to its size', (_name, size, document) => {
        const fastestKeystroke = (source: string, runs: number): number => {
            const middle = source.indexOf('\n', source.length / 2) - 1;

            return Math.min(
                ...Array.from({length: runs}, (_, run) => {
                    const edited = `${source.slice(0, middle)}${run}${source.slice(middle)}`;
                    const started = process.cpuUsage();

                    buildMarkdownEditorModel(edited);
                    buildMarkdownSpans(edited);

                    const {system, user} = process.cpuUsage(started);

                    return system + user;
                }),
            );
        };
        const small = document(size);

        // The first runs are slower, because the engine has not compiled the parser yet.
        fastestKeystroke(small, 10);

        expect(fastestKeystroke(document(size * 16), 3) / fastestKeystroke(small, 20)).toBeLessThan(50);
    });

    test('a definition added or removed elsewhere restyles a block that did not change', () => {
        const isLink = (names: readonly string[]): boolean => buildMarkdownSpans(`see [a]\n\n${names.map(name => `[${name}]: /u\n`).join('')}`).some(span => span.type === 'link');

        expect(isLink([])).toBe(false);
        expect(isLink(['a'])).toBe(true);
        expect(isLink(['b'])).toBe(false);

        // More sets of names than are remembered, and back to the first ones.
        for (let index = 0; index < 20; index += 1) {
            expect(isLink([`b${index}`])).toBe(false);
            expect(isLink([`b${index}`, 'a'])).toBe(true);
        }

        expect(isLink(['b'])).toBe(false);
        expect(isLink(['a'])).toBe(true);
        expect(isLink([])).toBe(false);
    });

    test('a span that ends with the first character of a line is styled there', () => {
        const [first, second] = buildMarkdownEditorModel('`a\n` b').lines;

        expect(first!.parsed.runs).toEqual([
            {styleKey: 'syntax', text: '`'},
            {styleKey: 'inline-code', text: 'a'},
        ]);
        expect(second!.parsed.runs).toEqual([
            {styleKey: 'syntax', text: '`'},
            {styleKey: '', text: ' b'},
        ]);
    });

    test('multi-line blocks are reported once', () => {
        const source = 'x\n\n| a |\n|---|\n| 1 |\n\n    c1\n    c2';
        const types = buildMarkdownSpans(source).map(span => span.type);

        expect(types.filter(type => type === 'table')).toHaveLength(1);
        expect(types.filter(type => type === 'code-block')).toHaveLength(1);
    });
});

/** Visible non-whitespace characters with inline and block formats, as markdown-it renders a document. */
const renderedDocument = (md: MarkdownIt, source: string): string[] => {
    const out: string[] = [];
    const block: string[] = [];
    const emit = (text: string, formats: readonly string[]): void => {
        for (const character of text) {
            if (!/\s/.test(character)) {
                out.push(`${character}:${[...formats].sort().join('|')}`);
            }
        }
    };

    for (const token of md.parse(source, {})) {
        if (token.type === 'heading_open') {
            block.push(token.tag);
        } else if (token.type === 'blockquote_open') {
            block.push('quote');
        } else if (token.type === 'list_item_open') {
            block.push('item');
        } else if (token.type === 'th_open' || token.type === 'td_open') {
            block.push(token.type.slice(0, 2));
        } else if (token.type === 'heading_close' || token.type === 'blockquote_close' || token.type === 'list_item_close' || token.type === 'th_close' || token.type === 'td_close') {
            block.pop();
        } else if (token.type === 'fence' || token.type === 'code_block') {
            emit(token.content, [...block, 'code-block']);
        } else if (token.type === 'inline') {
            const active: string[] = [];

            for (const child of token.children ?? []) {
                const format = FORMAT_BY_TAG[child.tag];

                if (child.type === 'text') {
                    emit(child.content, [...block, ...active]);
                } else if (child.type === 'code_inline') {
                    emit(child.content, [...block, ...active, 'inline-code']);
                } else if (child.type === 'image') {
                    emit((child.children ?? []).map(alt => (alt.type === 'text' || alt.type === 'code_inline' ? alt.content : '')).join(''), [...block, ...active, 'image']);
                } else if (format && child.nesting === 1) {
                    active.push(format);
                } else if (format && child.nesting === -1) {
                    active.splice(active.lastIndexOf(format), 1);
                }
            }
        }
    }

    return out;
};

const BLOCK_FORMATS: Partial<Record<MarkdownSpanType, string>> = {blockquote: 'quote', 'code-block': 'code-block', 'list-item': 'item', 'table-cell': 'td', 'table-header-cell': 'th'};

/** The same view built from the editor's spans: everything outside markers, with the formats of enclosing spans. */
const spannedDocument = (source: string): string[] => {
    const spans = buildMarkdownSpans(source);
    const hidden = new Uint8Array(source.length);
    const formats: string[][] = Array.from({length: source.length}, () => []);
    const replacements = new Map<number, string>();

    const images = spans.filter(span => span.type === 'image');
    const insideAlt = (span: MarkdownSpan): boolean => span.type !== 'image' && images.some(image => span.start >= image.contentStart && span.end <= image.contentEnd);

    for (const span of spans) {
        hidden.fill(1, span.start, span.contentStart);
        hidden.fill(1, span.contentEnd, span.end);

        if (insideAlt(span)) {
            // markdown-it shows an image's alt text without the formatting inside it.
            continue;
        }

        if (span.type === 'entity') {
            hidden.fill(1, span.start, span.end);
            replacements.set(span.start, span.replacement ?? '');
        }

        const format = span.type === 'heading' ? `h${span.level}` : (CONTENT_FORMATS[span.type] ?? BLOCK_FORMATS[span.type]);

        if (format) {
            for (let index = span.contentStart; index < span.contentEnd; index += 1) {
                formats[index]!.push(format);
            }
        }
    }

    const out: string[] = [];

    for (let index = 0; index < source.length; index += 1) {
        const code = source.charCodeAt(index);
        const pair = code >= 0xd800 && code <= 0xdbff && index + 1 < source.length;
        const character = pair ? source.slice(index, index + 2) : source[index]!;
        const key = [...formats[index]!].sort().join('|');

        if (replacements.has(index)) {
            for (const character of replacements.get(index)!) {
                if (!/\s/.test(character)) {
                    out.push(`${character}:${key}`);
                }
            }
        }

        if (!hidden[index] && !/\s/.test(character)) {
            out.push(`${character}:${key}`);
        }

        if (pair) {
            index += 1;
        }
    }

    return out;
};


describe('document parity with markdown-it', () => {
    test('random documents show the same characters with the same inline and block formats', () => {
        const random = createRandom(2026);
        const pick = <T,>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
        const words = ['a', 'b', 'my_var', '2 * 3', '*x*', '**y**', '_z_', '`c`', '~~s~~', '[l](u)', '![i](p)', '<https://a.b>', '\\*', '&amp;', 'é', '😀', '*', '_', '`', '[', ']'];
        const inline = (): string => Array.from({length: 1 + Math.floor(random() * 5)}, () => pick(words)).join(pick([' ', ' ', '']));
        const leaf = (): string[] => {
            switch (Math.floor(random() * 9)) {
                case 0:
                    return [`${'#'.repeat(1 + Math.floor(random() * 3))} ${inline()}`];
                case 1:
                    return [inline(), pick(['===', '---'])];
                case 2:
                    return ['```', inline(), inline(), '```'];
                case 3:
                    return ['| h1 | h2 |', '|---|---|', `| ${inline().replace(/\|/g, '')} | ${inline().replace(/\|/g, '')} |`];
                case 4:
                    return ['', `    ${inline()}`];
                case 5:
                    return ['[ref]: https://x.y', `see [ref] ${inline()}`];
                default:
                    return Array.from({length: 1 + Math.floor(random() * 3)}, inline);
            }
        };
        const wrap = (lines: string[], depth: number): string[] => {
            if (depth > 2 || random() < 0.4) {
                return lines;
            }

            const container = Math.floor(random() * 3);

            if (container === 0) {
                return wrap(lines, depth + 1).map(line => (random() < 0.9 || line === '' ? `> ${line}` : line));
            }

            const marker = container === 1 ? pick(['-', '*', '+']) : `${1 + Math.floor(random() * 3)}.`;
            const inner = wrap(lines, depth + 1);

            return inner.map((line, index) => (index === 0 ? `${marker} ${line}` : line === '' ? '' : `${' '.repeat(marker.length + 1)}${line}`));
        };
        const md = new MarkdownIt();
        const failures: string[] = [];

        for (let run = 0; run < 1500; run += 1) {
            const blocks = Array.from({length: 1 + Math.floor(random() * 4)}, () => wrap(leaf(), 0).join('\n'));
            const source = blocks.join(pick(['\n\n', '\n']));

            if (source.includes('[ref]') && !source.includes('[ref]:')) {
                continue;
            }

            const expected = renderedDocument(md, source);
            const actual = spannedDocument(source);

            if (expected.join(' ') !== actual.join(' ')) {
                const index = expected.findIndex((value, position) => value !== actual[position]);

                failures.push(`${JSON.stringify(source)}\n  first difference at ${index}: renderer ${expected[index]} editor ${actual[index]}`);
            }
        }

        expect(failures.slice(0, 5)).toEqual([]);
    });
});

describe('getActiveCommandsAt', () => {
    const at = (source: string, offset: number): string[] => [...getActiveCommandsAt(buildMarkdownEditorModel(source), offset)].sort();

    test('inline formats around the caret', () => {
        expect(at('a **bold** b', 5)).toEqual(['bold']);
        expect(at('a **bold** b', 4)).toEqual(['bold']);
        expect(at('a **bold** b', 10)).toEqual([]);
        expect(at('`x` _y_', 6)).toEqual(['italic']);
    });

    test('block formats of the caret line', () => {
        expect(at('# h\n- a\n1. b\n> q\n```\nc\n```', 2)).toEqual(['heading-one']);
        expect(at('# h\n- a\n1. b\n> q\n```\nc\n```', 7)).toEqual(['bullet-list']);
        expect(at('# h\n- a\n1. b\n> q\n```\nc\n```', 12)).toEqual(['ordered-list']);
        expect(at('# h\n- a\n1. b\n> q\n```\nc\n```', 16)).toEqual(['blockquote']);
        expect(at('# h\n- a\n1. b\n> q\n```\nc\n```', 21)).toEqual(['code-block']);
    });
});

describe('keepLineKeys', () => {
    const start = (source: string): MarkdownKeyedLines => keepLineKeys(null, buildMarkdownEditorModel(source));
    const edit = (previous: MarkdownKeyedLines, source: string): MarkdownKeyedLines => keepLineKeys(previous, buildMarkdownEditorModel(source));
    const keysOf = (keyed: MarkdownKeyedLines): string[] => keyed.lines.map(line => line.key);
    const FENCE = `\`\`\`js\n${Array.from({length: 500}, (_, index) => `const value${index % 7} = ${index % 5};\n`).join('')}\`\`\``;

    test.each<[string, string, number]>([
        ['a heading', 'intro\n\n# head\n\ntext', 2],
        ['a paragraph of several lines', 'one\ntwo **bold**\nthree\nfour\n\ntail', 1],
        ['a fence', `before\n\n${FENCE}\n\nafter`, 250],
        ['a table', `| a | b |\n|---|---|\n${'| 1 | 2 |\n'.repeat(20)}`, 9],
        ['one of several equal lines', 'same\n\nsame\n\nsame\n\nsame', 4],
    ])('typing in %s keeps every key and every other parsed line', (_name, source, index) => {
        let keyed = start(source);
        const first = keyed;

        for (const character of 'typed') {
            const line = keyed.lines[index]!;
            const at = line.start + Math.min(2, line.text.length);
            const next = edit(keyed, `${keyed.model.source.slice(0, at)}${character}${keyed.model.source.slice(at)}`);

            expect(keysOf(next)).toEqual(keysOf(first));
            expect(next.lines.flatMap((current, position) => (current.parsed === keyed.lines[position]!.parsed ? [] : [position]))).toEqual([index]);
            keyed = next;
        }
    });

    test('a line whose styling changes with its text unchanged gets the new parse', () => {
        const before = start('plain *text\nend');
        const after = edit(before, 'plain *text\nend*');

        expect(keysOf(after)).toEqual(keysOf(before));
        expect(after.lines[0]!.parsed).toBe(after.model.lines[0]!.parsed);
        expect(after.lines[0]!.parsed).not.toEqual(before.lines[0]!.parsed);
    });

    test('keys follow their line when lines are inserted or removed', () => {
        const before = start('a\n\nb\n\nb\nc');
        const [a, gap, b, secondGap, secondB, c] = keysOf(before);
        const inserted = edit(before, 'a\n\nnew\nlines\n\nb\n\nb\nc');

        expect(keysOf(inserted)).toEqual([a, gap, expect.any(String), expect.any(String), expect.any(String), b, secondGap, secondB, c]);
        expect(keysOf(edit(inserted, 'a\n\nb\n\nb\nc'))).toEqual([a, gap, b, secondGap, secondB, c]);
        expect(keysOf(edit(before, 'b\n\nb\nc'))).toEqual([b, secondGap, secondB, c]);
    });

    test('a line break keeps the key of the line it splits, or of the text it moves down', () => {
        const before = start('one\nmiddle\ntwo');
        const [one, middle, two] = keysOf(before);

        expect(keysOf(edit(before, 'one\nmid\ndle\ntwo'))).toEqual([one, middle, expect.any(String), two]);
        expect(keysOf(edit(before, 'one\nmiddle\n\ntwo'))).toEqual([one, middle, expect.any(String), two]);
        expect(keysOf(edit(before, 'one\n\nmiddle\ntwo'))).toEqual([one, expect.any(String), middle, two]);
    });

    test('keys stay unique under random edits, also when an earlier text returns', () => {
        const random = createRandom(77);
        const pieces = ['\n', '\n\n', 'a', '*', '`', '# ', '- ', '> ', '```\n', '| a |\n|---|\n', 'same\n', '\r\n'];
        let keyed = start('');
        const sources = [''];

        for (let round = 0; round < 600; round += 1) {
            const {source} = keyed.model;
            const from = Math.floor(random() * (source.length + 1));
            const to = Math.min(source.length, from + (random() < 0.4 ? Math.floor(random() * 12) : 0));
            const next = random() < 0.1 ? sources[Math.floor(random() * sources.length)]! : `${source.slice(0, from)}${pieces[Math.floor(random() * pieces.length)]!}${source.slice(to)}`;

            keyed = edit(keyed, next);
            sources.push(next);
            expect(new Set(keysOf(keyed)).size).toBe(keyed.lines.length);
            // Apart from the key, the lines are those of the model.
            expect(keyed.lines.map(({key: _key, ...line}) => line)).toEqual(keyed.model.lines.map(({key: _key, ...line}) => line));
        }
    });
});
