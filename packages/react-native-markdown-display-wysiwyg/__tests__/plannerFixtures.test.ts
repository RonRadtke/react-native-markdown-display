import {readFileSync} from 'fs';
import {join} from 'path';

import {buildPlannerFixtures, serializeFixtures} from '../scripts/make-fixtures';
import {planDecorations} from '../src/planDecorations';
import {SPAN_STRIDE, SPAN_TYPE_CODES} from '../src/wire';

import type {PlannerFixture} from '../scripts/make-fixtures';

const FIXTURE_PATH = join(__dirname, '../test-fixtures/planner-fixtures.json');
const committed = readFileSync(FIXTURE_PATH, 'utf8');
const fixtures: PlannerFixture[] = JSON.parse(committed);

/** Types whose opening marker the planner can hide. */
const HIDEABLE: readonly (keyof typeof SPAN_TYPE_CODES)[] = ['autolink', 'bold', 'code-block', 'escape', 'heading', 'image', 'inline-code', 'italic', 'link', 'quote-marker', 'strikethrough', 'thematic-break', 'underline'];

const covers = (ranges: readonly (readonly number[])[], start: number, end: number): boolean => ranges.some(range => range[0]! <= start && end <= range[1]!);

describe('planner fixtures', () => {
    test('the committed file is what scripts/make-fixtures.ts generates (run `npm run fixtures` after a planner change)', () => {
        expect(committed).toBe(serializeFixtures(buildPlannerFixtures()));
    });

    test('there are about 300 cases with CRLF, surrogate pairs, multi-line documents and range selections', () => {
        expect(fixtures.length).toBeGreaterThanOrEqual(280);
        expect(fixtures.length).toBeLessThanOrEqual(400);
        expect(fixtures.some(fixture => fixture.text.includes('\r\n'))).toBe(true);
        expect(fixtures.some(fixture => /[\uD800-\uDBFF][\uDC00-\uDFFF]/.test(fixture.text))).toBe(true);
        expect(fixtures.some(fixture => fixture.text.split('\n').length > 4)).toBe(true);
        expect(fixtures.some(fixture => fixture.selection.start < fixture.selection.end)).toBe(true);
        expect(fixtures.some(fixture => fixture.expected.bullets.length > 0)).toBe(true);
        expect(fixtures.some(fixture => fixture.expected.hidden.some(range => range[2] === 1))).toBe(true);
    });

    test('every expected output is the reference planner applied to the encoded spans', () => {
        for (const fixture of fixtures) {
            expect(planDecorations(fixture.spans, fixture.text, fixture.selection)).toEqual(fixture.expected);
        }
    });

    test('every span type occurs, and every hideable type is both hidden and revealed somewhere', () => {
        const seen = new Set<number>();
        const hidden = new Set<number>();
        const revealed = new Set<number>();

        for (const fixture of fixtures) {
            for (let index = 0; index < fixture.spans.length; index += SPAN_STRIDE) {
                const [type, start, contentStart] = fixture.spans.slice(index, index + 3);

                seen.add(type);

                if (start < contentStart && covers(fixture.expected.hidden, start, contentStart)) {
                    hidden.add(type);
                }

                if (start < contentStart && covers(fixture.expected.revealed, start, contentStart)) {
                    revealed.add(type);
                }
            }
        }

        expect([...seen].sort((left, right) => left - right)).toEqual(Object.values(SPAN_TYPE_CODES));

        for (const type of HIDEABLE) {
            expect({hidden: hidden.has(SPAN_TYPE_CODES[type]), revealed: revealed.has(SPAN_TYPE_CODES[type]), type}).toEqual({hidden: true, revealed: true, type});
        }
    });
});
