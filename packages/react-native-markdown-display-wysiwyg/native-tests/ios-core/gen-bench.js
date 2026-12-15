// Writes bench.txt: documents of about 2k, 5k and 10k UTF-16 units built from the
// fixture documents, with buildMarkdownSpans of each (same line format as chains.txt).
// Usage: node gen-bench.js <tsc build dir> <outDir>
'use strict';
const fs = require('fs');
const path = require('path');
const [build, out] = process.argv.slice(2);
const {encodeSpans, fnv1aUtf16} = require(path.join(build, 'packages/react-native-markdown-display-wysiwyg/src/wire.js'));
const {DOCUMENTS} = require(path.join(build, 'packages/react-native-markdown-display-wysiwyg/scripts/make-fixtures.js'));
const {buildMarkdownSpans} = require(path.join(build, 'src/lib/editor/utils/markdownSpans.js'));
const units = text => Array.from({length: text.length}, (_, index) => text.charCodeAt(index)).join(',');
const lines = [];
for (const size of [2000, 5000, 10000]) {
    let text = '';
    for (let index = 0; text.length < size; index += 1) text += DOCUMENTS[index % DOCUMENTS.length].text + '\n\n';
    lines.push(['D', String(size), units(text), encodeSpans(buildMarkdownSpans(text)).join(','), String(fnv1aUtf16(text))].join('\t'));
}
fs.writeFileSync(path.join(out, 'bench.txt'), lines.join('\n') + '\n');
