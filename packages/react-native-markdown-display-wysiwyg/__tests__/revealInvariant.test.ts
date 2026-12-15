import {buildMarkdownSpans} from '../../../src/lib/editor/utils/markdownSpans';
import {DOCUMENTS, mulberry32, randomDocument} from '../scripts/make-fixtures';
import {planDecorations} from '../src/planDecorations';
import {encodeSpans} from '../src/wire';

import type {DecorationPlan} from '../src/planDecorations';

interface Violation {
    plan: DecorationPlan;
    selection: {end: number; start: number};
    text: string;
}

/** Shape rules of the planner output: sorted, disjoint, non-empty, maximal hidden runs; revealed apart from hidden; bullets on markers. */
const shapeError = (text: string, plan: DecorationPlan): string | null => {
    let previousEnd = -1;
    let previousCollapse = -1;

    for (const [start, end, collapse] of plan.hidden) {
        if (start >= end || start < previousEnd || (start === previousEnd && collapse === previousCollapse) || end > text.length) {
            return `bad hidden run ${start}-${end}`;
        }

        previousEnd = end;
        previousCollapse = collapse;
    }

    previousEnd = -1;

    for (const [start, end] of plan.revealed) {
        if (start >= end || start <= previousEnd || plan.hidden.some(([hiddenStart, hiddenEnd]) => hiddenStart < end && hiddenEnd > start)) {
            return `bad revealed range ${start}-${end}`;
        }

        previousEnd = end;
    }

    const badBullet = plan.bullets.find(([offset]) => !'-*+'.includes(text.charAt(offset)));

    return badBullet ? `bad bullet ${badBullet[0]}` : null;
};

/** Checks the reveal invariant at every caret and at `ranges` random range selections; returns the first violation. */
const checkDocument = (text: string, underline: boolean, random: () => number, ranges: number): Violation | null => {
    const spans = encodeSpans(buildMarkdownSpans(text, {underline}));

    for (let caret = 0; caret <= text.length; caret += 1) {
        const selection = {end: caret, start: caret};
        const plan = planDecorations(spans, text, selection);

        if (plan.hidden.some(([start, end]) => (start <= caret - 1 && caret - 1 < end) || (start <= caret && caret < end)) || shapeError(text, plan)) {
            return {plan, selection, text};
        }
    }

    for (let index = 0; index < ranges && text.length > 1; index += 1) {
        const first = Math.floor(random() * (text.length + 1));
        const second = Math.floor(random() * (text.length + 1));
        const selection = {end: Math.max(first, second), start: Math.min(first, second)};
        const plan = planDecorations(spans, text, selection);

        if (plan.hidden.some(([start, end]) => start <= selection.end && end > selection.start) || shapeError(text, plan)) {
            return {plan, selection, text};
        }
    }

    return null;
};

describe('reveal invariant', () => {
    test('holds for the fixture documents at every caret and for random ranges', () => {
        const random = mulberry32(1);

        for (const document of DOCUMENTS) {
            expect(checkDocument(document.text, document.underline ?? false, random, 50)).toBeNull();
        }
    });

    test.each([1, 2, 3, 4])('holds for 500 random documents at every caret and for random ranges (seed %i)', seed => {
        const random = mulberry32(seed);
        let hiddenPlans = 0;

        for (let index = 0; index < 500; index += 1) {
            const text = randomDocument(random, 48);
            const underline = index % 2 === 1;

            expect(checkDocument(text, underline, random, 20)).toBeNull();

            if (planDecorations(encodeSpans(buildMarkdownSpans(text, {underline})), text, {end: 0, start: 0}).hidden.length > 0) {
                hiddenPlans += 1;
            }
        }

        // The fuzz is only meaningful if documents actually hide markers.
        expect(hiddenPlans).toBeGreaterThan(200);
    });
});
