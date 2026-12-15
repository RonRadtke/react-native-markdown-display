// Writes the JVM test corpus: fuzzed documents and perf documents with the core's spans (wire format) and FNV-1a hashes.
// Usage: node gen-corpus.js <tsc build dir> <out dir> (run by ../gen-corpora.sh; the build dir lies inside the repository,
// so its requires of markdown-it and the like resolve to the repository's node_modules).
const fs = require('fs');
const path = require('path');
const [build, out] = process.argv.slice(2);
const pkg = path.join(build, 'packages/react-native-markdown-display-wysiwyg');
const {buildMarkdownSpans} = require(path.join(build, 'src/lib/editor/utils/markdownSpans.js'));
const {encodeSpans, fnv1aUtf16} = require(path.join(pkg, 'src/wire.js'));
const {DOCUMENTS, mulberry32, randomDocument} = require(path.join(pkg, 'scripts/make-fixtures.js'));

const entry = (name, text, underline = false) => ({name, text, underline, hash: fnv1aUtf16(text), spans: encodeSpans(buildMarkdownSpans(text, {underline}))});

// Fuzz corpus: the fixture documents plus seeded random documents.
const random = mulberry32(424242);
const fuzz = DOCUMENTS.map(d => entry(d.name, d.text, d.underline ?? false));
for (let i = 0; i < 300; i += 1) fuzz.push(entry(`random ${i}`, randomDocument(random, 30)));
// Rendering sample (not part of the fuzz loop's random part, but harmless there).
fuzz.push(entry('sample', ['# Heading', 'Some **bold**, *italic*, ~~strike~~ and `code` with a [link](https://x.y).', '- first item that is long enough to wrap onto a second line in the view', '- second item', '1. ordered', '> a quote line with **bold**', '```js', 'val x = 2 * 3', '```', '***', '| a | b |', '|---|---|', '| 1 | 2 |', '', 'Caret here: **revealed** markers'].join('\n')));
fs.mkdirSync(out, {recursive: true});
fs.writeFileSync(path.join(out, 'fuzz-corpus.json'), JSON.stringify(fuzz));

// Perf corpus: a mixed block repeated to ~2k, ~10k and ~35k chars; keystrokes insert 'y' in the middle of a prose line.
const block = ['## Section', 'Some **bold** text, _italic_, `code` and snake_case words in a longer sentence that wraps.', '- list item with **bold** inside', '> quote with *em*', '```', 'val x = 2 * 3', '```', '| a | b |', '|---|---|', '| 1 | 2 |', ''].join('\n');
const KEYS = 21;
const perf = [];
for (const target of [2000, 5000, 10000, 35000]) {
    const repeat = Math.max(1, Math.round(target / (block.length + 1)));
    const base = Array.from({length: repeat}, () => block).join('\n');
    // Offset just before the '.' that ends the prose line of the middle block.
    const middle = base.indexOf('wraps.', Math.floor(base.length / 2)) + 'wraps'.length;
    const steps = [];
    for (let k = 0; k <= KEYS; k += 1) {
        const text = base.slice(0, middle) + 'y'.repeat(k) + base.slice(middle);
        steps.push({hash: fnv1aUtf16(text), spans: encodeSpans(buildMarkdownSpans(text, {}))});
    }
    perf.push({name: `perf ${base.length}`, text: base, offset: middle, steps});
}
fs.writeFileSync(path.join(out, 'perf-corpus.json'), JSON.stringify(perf));

// Hash parity samples (JS values the Kotlin port must reproduce).
const samples = ['', 'a', '**bold**', '😀 **bö😀ld**', '```js\nconst a = 1;\n```\nafter', 'x'.repeat(1000)];
fs.writeFileSync(path.join(out, 'hash-samples.json'), JSON.stringify(samples.map(text => ({text, hash: fnv1aUtf16(text)}))));
console.log(`fuzz ${fuzz.length} docs (${fuzz.reduce((n, d) => n + d.text.length, 0)} chars), perf ${perf.map(p => p.text.length + ' chars/' + p.steps[0].spans.length / 7 + ' spans').join(', ')}`);
