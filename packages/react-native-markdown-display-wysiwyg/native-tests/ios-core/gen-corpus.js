// Writes the test corpora for the C++ decoration core from the TypeScript
// reference (compiled by tsc into <tsc build dir>, see ../gen-corpora.sh):
//   fixtures.txt  every case of test-fixtures/planner-fixtures.json (+ fnv1aUtf16 of the text)
//   random.txt    extra random documents, every caret plus random ranges, expected from planDecorations.ts
//   chains.txt    chains of documents that differ by small edits, with buildMarkdownSpans of each
// Usage: node gen-corpus.js <tsc build dir> <outDir>
'use strict';
const fs = require('fs');
const path = require('path');

const [build, out] = process.argv.slice(2);
const pkg = path.join(build, 'packages/react-native-markdown-display-wysiwyg');
const {planDecorations} = require(path.join(pkg, 'src/planDecorations.js'));
const {encodeSpans, fnv1aUtf16} = require(path.join(pkg, 'src/wire.js'));
const {mulberry32, randomDocument, DOCUMENTS} = require(path.join(pkg, 'scripts/make-fixtures.js'));
const {buildMarkdownSpans} = require(path.join(build, 'src/lib/editor/utils/markdownSpans.js'));

const repoFixtures = path.join(__dirname, '../../test-fixtures/planner-fixtures.json');

const units = text => Array.from({length: text.length}, (_, index) => text.charCodeAt(index)).join(',');
const flat = list => list.flat().join(',');
const caseLine = (name, text, spans, selection, expected) =>
    ['C', name.replace(/\t/g, ' '), units(text), spans.join(','), `${selection.start},${selection.end}`, flat(expected.hidden), flat(expected.bullets), flat(expected.revealed), String(fnv1aUtf16(text))].join('\t');

// 1. The committed fixtures, unchanged; also check the TS planner still reproduces them.
const fixtures = JSON.parse(fs.readFileSync(repoFixtures, 'utf8'));
let mismatches = 0;
const fixtureLines = fixtures.map(fixture => {
    const again = planDecorations(fixture.spans, fixture.text, fixture.selection);
    if (JSON.stringify(again) !== JSON.stringify(fixture.expected)) mismatches += 1;
    return caseLine(fixture.name, fixture.text, fixture.spans, fixture.selection, fixture.expected);
});
fs.writeFileSync(path.join(out, 'fixtures.txt'), fixtureLines.join('\n') + '\n');
console.log(`fixtures.txt: ${fixtureLines.length} cases (TS re-run mismatches: ${mismatches})`);

// 2. Random documents: every caret and 8 random ranges each.
const random = mulberry32(424242);
const randomLines = [];
const documents = [...DOCUMENTS.map(document => ({text: document.text, underline: document.underline === true}))];
for (let index = 0; index < 1500; index += 1) documents.push({text: randomDocument(random, 40), underline: random() < 0.3});
documents.forEach((document, docIndex) => {
    const spans = encodeSpans(buildMarkdownSpans(document.text, {underline: document.underline}));
    const selections = [];
    for (let caret = 0; caret <= document.text.length; caret += 1) selections.push({start: caret, end: caret});
    for (let index = 0; index < 8 && document.text.length > 1; index += 1) {
        const first = Math.floor(random() * (document.text.length + 1));
        const second = Math.floor(random() * (document.text.length + 1));
        // Also reversed selections: the planner normalises them.
        selections.push(index % 4 === 3 ? {start: Math.max(first, second), end: Math.min(first, second)} : {start: Math.min(first, second), end: Math.max(first, second)});
    }
    for (const selection of selections) randomLines.push(caseLine(`doc ${docIndex} @ ${selection.start}:${selection.end}`, document.text, spans, selection, planDecorations(spans, document.text, selection)));
});
fs.writeFileSync(path.join(out, 'random.txt'), randomLines.join('\n') + '\n');
console.log(`random.txt: ${randomLines.length} cases from ${documents.length} documents`);

// 3. Edit chains: each step inserts a fragment, deletes a range or replaces one.
const FRAGMENTS = ['a', 'b', ' ', '\n', '*', '**', '_', '`', '```', '~~~', '#', '# ', '> ', '- ', '1. ', '[', '](u)', '|', '---', '\\', '&amp;', 'ö', '😀', '===', '\n\n', 'word'];
const chainLines = [];
for (let chain = 0; chain < 400; chain += 1) {
    let text = chain < DOCUMENTS.length ? DOCUMENTS[chain].text : randomDocument(random, 30);
    const underline = random() < 0.3;
    for (let step = 0; step < 25; step += 1) {
        chainLines.push(['D', String(chain), units(text), encodeSpans(buildMarkdownSpans(text, {underline})).join(','), String(fnv1aUtf16(text))].join('\t'));
        const at = Math.floor(random() * (text.length + 1));
        const kind = random();
        if (kind < 0.5 || text.length === 0) {
            text = text.slice(0, at) + FRAGMENTS[Math.floor(random() * FRAGMENTS.length)] + text.slice(at);
        } else {
            const end = Math.min(text.length, at + 1 + Math.floor(random() * 4));
            text = text.slice(0, at) + (kind < 0.8 ? '' : FRAGMENTS[Math.floor(random() * FRAGMENTS.length)]) + text.slice(end);
        }
    }
}
fs.writeFileSync(path.join(out, 'chains.txt'), chainLines.join('\n') + '\n');
console.log(`chains.txt: ${chainLines.length} documents in 400 chains`);
