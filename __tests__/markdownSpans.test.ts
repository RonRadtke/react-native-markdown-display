import MarkdownIt from 'markdown-it';
import ins from 'markdown-it-ins';

import {buildMarkdownEditorModel, buildMarkdownSpans, getActiveCommandsAt} from '../src';
import type {MarkdownSpan, MarkdownSpanType} from '../src';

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

            // Block syntax and hard breaks change what markdown-it treats as inline content.
            if (line.length === 0 || BLOCK_START_RE.test(line) || /\\$/.test(line) || line.includes('|')) {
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
    test('ATX and setext headings', () => {
        expect(spansOf('# One #\n## Two *x*\nThree\n=====\nFour\n---')).toEqual(['heading:"One"@1', 'heading:"Two *x*"@2', 'italic:"x"', 'heading:"Three"@1', 'heading:"Four"@2']);
        expect(kindsOf('#NoHeading\n####### seven')).toEqual(['paragraph', 'paragraph']);
    });

    test('thematic breaks versus setext underlines and lists', () => {
        expect(kindsOf('text\n---\n\n---\n- - -\n* * *')).toEqual(['setext-text', 'setext-underline', 'blank', 'thematic-break', 'thematic-break', 'thematic-break']);
    });

    test('lists keep their marker, indentation and order', () => {
        expect(buildMarkdownSpans('- a\n  1. b\n3) c').filter(span => span.type === 'list-item').map(span => [span.level, span.ordered])).toEqual([
            [0, false],
            [2, true],
            [0, true],
        ]);
    });

    test('blockquotes nest and keep inner blocks', () => {
        const model = buildMarkdownEditorModel('> a\n> > - b\n> # c');

        expect(model.lines.map(line => [line.kind, line.quoteDepth])).toEqual([
            ['paragraph', 1],
            ['list-item', 2],
            ['heading', 1],
        ]);
    });

    test('fenced code stays literal, including CRLF and unclosed fences', () => {
        expect(kindsOf('```js\na *b*\n```\nafter')).toEqual(['fence-open', 'fence-body', 'fence-close', 'paragraph']);
        expect(kindsOf('~~~\r\n**x**\r\n~~~\r\n')).toEqual(['fence-open', 'fence-body', 'fence-close', 'blank']);
        expect(kindsOf('````\n```\nstill code')).toEqual(['fence-open', 'fence-body', 'fence-body']);
        expect(spansOf('```\na_b\n```')).toEqual(['code-block:"a_b\\n"']);
    });

    test('indented code needs a blank line before it and is not a list continuation', () => {
        expect(kindsOf('para\n    not code\n\n    code *x*')).toEqual(['paragraph', 'paragraph', 'blank', 'indented-code']);
        expect(kindsOf('- item\n\n    continuation')).toEqual(['list-item', 'blank', 'paragraph']);
    });

    test('tables follow markdown-it: header and delimiter column counts, escaped pipes, termination', () => {
        expect(kindsOf('| a | b |\n|---|:-:|\n| 1 | 2 |\nmore\n\nafter')).toEqual(['table-header', 'table-delimiter', 'table-row', 'table-row', 'blank', 'paragraph']);
        expect(kindsOf('a | b\n--- | ---\n1 | 2\n# heading')).toEqual(['table-header', 'table-delimiter', 'table-row', 'heading']);
        expect(kindsOf('| a | b |\n|---|\n')).toEqual(['paragraph', 'paragraph', 'blank']);
        expect(kindsOf('|\n---')).toEqual(['setext-text', 'setext-underline']);
        expect(spansOf('| x \\| y | `c` |\n|---|---|').filter(span => span.startsWith('table-'))).toEqual(['table-pipe:""', 'table-header-cell:"x \\\\| y"', 'table-pipe:""', 'table-header-cell:"`c`"', 'table-pipe:""', 'table-delimiter:""']);
    });

    test('multi-line blocks are reported once', () => {
        const source = 'x\n\n| a |\n|---|\n| 1 |\n\n    c1\n    c2';
        const types = buildMarkdownSpans(source).map(span => span.type);

        expect(types.filter(type => type === 'table')).toHaveLength(1);
        expect(types.filter(type => type === 'code-block')).toHaveLength(1);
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
