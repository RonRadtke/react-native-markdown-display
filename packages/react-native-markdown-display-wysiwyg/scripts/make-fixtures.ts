/// <reference types="node" />

import {writeFileSync} from 'fs';

import {buildMarkdownSpans} from '../../../src/lib/editor/utils/markdownSpans';
import {planDecorations} from '../src/planDecorations';
import {encodeSpans, SPAN_STRIDE} from '../src/wire';

import type {DecorationPlan} from '../src/planDecorations';

/**
 * Writes the planner fixtures that both native views test their ports of
 * `planDecorations` against. Run from the package directory:
 *
 *     npm run fixtures
 *
 * The output is deterministic; `__tests__/plannerFixtures.test.ts` fails when
 * the committed file differs from what this script generates.
 */

export interface PlannerFixture {
    expected: DecorationPlan;
    name: string;
    selection: {end: number; start: number};
    spans: number[];
    text: string;
}

/* eslint-disable no-bitwise -- mulberry32 is defined on 32-bit integer arithmetic */

/** Seeded PRNG (mulberry32), so fixtures and fuzz runs are reproducible. */
export const mulberry32 = (seed: number): (() => number) => {
    let state = seed >>> 0;

    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let value = state;

        value = Math.imul(value ^ (value >>> 15), value | 1);
        value ^= value + Math.imul(value ^ (value >>> 7), value | 61);

        return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
};

/* eslint-enable no-bitwise */

const FRAGMENTS = ['**', '*', '_', '__', '~~', '~', '++', '`', '``', '```', '~~~', '\\', '\\*', '\\|', '&amp;', '&#35;', '&nope;', '[', ']', '](u)', '](<a b>)', '![', '<https://a.b>', '<a@b.co>', '<', '>', '|', ' | ', '|---|---|', '#', '# ', '## ', '=', '===', '---', '***', '- ', '* ', '+ ', '1. ', '2) ', '> ', '>', '    ', '  ', ' ', '\t', '\n', '\n', '\n', '\r\n', '\n\n', 'a', 'b', 'word', 'x_y', '2 * 3', 'ö', '😀', '👋🏽', '[r]: http://x\n', '[r]', '<div>', '</div>'];

/** A random markdown-ish document, dense in markers, line starts and edge cases. */
export const randomDocument = (random: () => number, maxFragments = 24): string => {
    const count = 1 + Math.floor(random() * maxFragments);
    let text = '';

    for (let index = 0; index < count; index += 1) {
        text += FRAGMENTS[Math.floor(random() * FRAGMENTS.length)]!;
    }

    return text;
};

export interface FixtureDocument {
    name: string;
    text: string;
    underline?: boolean;
}

export const DOCUMENTS: readonly FixtureDocument[] = [
    {name: 'inline emphasis', text: 'Some **bold** and *italic* and __strong__ and _em_ text'},
    {name: 'underline plugin', text: 'x ++under++ y ++a **b** c++', underline: true},
    {name: 'strikethrough and code', text: '~~strike~~ and `code` and ``co`de`` and ~single~'},
    {name: 'escapes and entities', text: 'An escape \\* and \\\\ and entity &amp; &#35; &copy; &nope;'},
    {name: 'links, images, autolinks', text: 'Link [label](http://x.y "t") and ![alt](img.png) and <https://auto.link> and <a@b.co>'},
    {name: 'atx headings', text: '# Heading one\n## Heading two ##\n###### six\n#\n# '},
    {name: 'setext headings', text: 'Setext\n===\n\nSecond\nline\n---\n'},
    {name: 'nested quotes', text: '> quote\n> > nested **b**\n> back\n>\n> > > deep'},
    {name: 'lists', text: '- item one\n- item *two*\n  - nested\n* star\n+ plus\n\n1. first\n2) second'},
    {name: 'fences', text: '```js\nconst a = 1;\n```\n\n~~~\ntilde\n~~~\n\n````\n```\n````'},
    {name: 'indented code', text: '    indented **code**\n    ```\n\ntext'},
    {name: 'thematic breaks', text: '***\n\n- - -\n\n___\n\ntext\n\n---'},
    {name: 'table', text: '| a | **b** |\n|:--|--:|\n| **x** | `y` \\| z |\n| 1 | 2 | 3 |\nlazy row'},
    {name: 'reference definition', text: '[ref]: http://example.com "Title"\n\n[text][ref] and [ref]'},
    {name: 'crlf', text: '# Title\r\n\r\n> quote **b**\r\n\r\n```\r\ncode\r\n```\r\n- item\r\n'},
    {name: 'emoji and surrogates', text: '😀 **bö😀ld** `🙂` 👋🏽\n# 👋 hi\n- 😀 item\n> 😀 *q*'},
    {name: 'unclosed', text: '**unclosed and *em\n```\nno close\n'},
    {name: 'fence in quote', text: '> ```py\n> x = 1\n> ```\n> after'},
    {name: 'fence in list', text: '- item\n\n  ```\n  code\n  ```\n- next'},
    {name: 'quoted lists', text: '> - a\n>   - b\n> 1. c\n>    > d *e*'},
    {name: 'nested inline', text: '***both*** and **bold _italic_ bold** and [**bl**](u) and *a **b** c*'},
    {name: 'headings in quotes', text: '> # H\n> text\n\n> Setext\n> ==='},
    {name: 'multi-line emphasis', text: '**multi\nline** end\n*a\nb*'},
    {name: 'code with markers', text: '`**not bold**` and ```` ``` ```` and `a\nb`'},
    {name: 'hard breaks', text: 'a  \nb\\\nc'},
    {name: 'table in list', text: '- | a |\n  |---|\n  | *b* |'},
    {name: 'html', text: '<div>\n**x**\n</div>\n\n<span>*y*</span>'},
    {name: 'empty', text: ''},
    {name: 'single character', text: 'a'},
    {name: 'lone markers', text: '- \n> \n# \n`'},
];

/** Up to `count` evenly spaced values of a sorted list. */
const spread = (values: readonly number[], count: number): number[] => {
    if (values.length <= count) {
        return [...values];
    }

    return Array.from({length: count}, (_, index) => values[Math.round((index * (values.length - 1)) / (count - 1))]!);
};

/** Carets at span boundaries and their neighbours, plus seeded range selections and one select-all. */
const selectionsFor = (text: string, spans: readonly number[], random: () => number): {end: number; start: number}[] => {
    const offsets = new Set([0, text.length]);

    for (let index = 0; index < spans.length; index += SPAN_STRIDE) {
        for (const offset of [spans[index + 1]! - 1, spans[index + 1]!, spans[index + 2]!, spans[index + 3]!, spans[index + 4]!, spans[index + 4]! + 1]) {
            if (offset >= 0 && offset <= text.length) {
                offsets.add(offset);
            }
        }
    }

    const carets = spread(
        [...offsets].sort((left, right) => left - right),
        8,
    ).map(offset => ({end: offset, start: offset}));
    const ranges =
        text.length < 2
            ? []
            : [0, 1].map(() => {
                  const first = Math.floor(random() * (text.length + 1));
                  const second = Math.floor(random() * (text.length + 1));

                  return {end: Math.max(first, second), start: Math.min(first, second)};
              });

    return [...carets, ...ranges, {end: text.length, start: 0}];
};

/** All fixtures, in a fixed order. */
export const buildPlannerFixtures = (): PlannerFixture[] => {
    const random = mulberry32(20261215);
    const documents: FixtureDocument[] = [...DOCUMENTS];

    for (let index = 0; index < 6; index += 1) {
        documents.push({name: `random ${index + 1}`, text: randomDocument(random, 40)});
    }

    const fixtures: PlannerFixture[] = [];

    for (const document of documents) {
        const spans = encodeSpans(buildMarkdownSpans(document.text, {underline: document.underline ?? false}));
        const seen = new Set<string>();

        for (const selection of selectionsFor(document.text, spans, random)) {
            const key = `${selection.start}:${selection.end}`;

            if (!seen.has(key)) {
                seen.add(key);
                fixtures.push({name: `${document.name} @ ${key}`, text: document.text, selection, spans, expected: planDecorations(spans, document.text, selection)});
            }
        }
    }

    return fixtures;
};

/** The fixtures as JSON, one fixture per line. */
export const serializeFixtures = (fixtures: readonly PlannerFixture[]): string => `[\n${fixtures.map(fixture => JSON.stringify(fixture)).join(',\n')}\n]\n`;

if (require.main === module) {
    const output = process.argv[2];

    if (!output) {
        throw new Error('Usage: make-fixtures <output.json>');
    }

    const fixtures = buildPlannerFixtures();

    writeFileSync(output, serializeFixtures(fixtures));
    console.log(`Wrote ${fixtures.length} fixtures to ${output}`);
}
