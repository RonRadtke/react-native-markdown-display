#!/bin/sh
# Generates the corpora of both harnesses from the TypeScript reference: compiles the package (with the core modules
# of ../../../src it imports) by the repository's tsc into build/ts, then writes
#   build/corpus/android    fuzz-corpus.json, perf-corpus.json, hash-samples.json (android/gen-corpus.js)
#   build/corpus/ios-core   fixtures.txt, random.txt, chains.txt (ios-core/gen-corpus.js), bench.txt (ios-core/gen-bench.js)
# Deterministic (fixed mulberry32 seeds). Needs `npm install` in the repository root. Run it again after a change of
# the TypeScript sources or of test-fixtures/planner-fixtures.json.
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
BUILD="$HERE/build"
node -e "for (const dir of process.argv.slice(1)) require('fs').rmSync(dir, {recursive: true, force: true})" "$BUILD/ts" "$BUILD/corpus"
(cd "$HERE/.." && npx --no -- tsc -p tsconfig.json --noEmit false --outDir "$BUILD/ts")
mkdir -p "$BUILD/corpus/android" "$BUILD/corpus/ios-core"
node "$HERE/android/gen-corpus.js" "$BUILD/ts" "$BUILD/corpus/android"
node "$HERE/ios-core/gen-corpus.js" "$BUILD/ts" "$BUILD/corpus/ios-core"
node "$HERE/ios-core/gen-bench.js" "$BUILD/ts" "$BUILD/corpus/ios-core"
