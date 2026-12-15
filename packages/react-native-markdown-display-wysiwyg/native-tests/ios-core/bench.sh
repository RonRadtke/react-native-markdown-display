#!/bin/sh
# Per-keystroke cost of the decoration core on this machine (not a phone), on bench.txt of ../gen-corpora.sh.
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
IOS=$(cd "$HERE/../../ios" && pwd)
CORPUS="$HERE/../build/corpus/ios-core"
OUT="$HERE/../build/ios-core"
[ -f "$CORPUS/bench.txt" ] || { echo "No corpus in $CORPUS: run sh gen-corpora.sh in native-tests first." >&2; exit 1; }
mkdir -p "$OUT"
g++ -std=c++20 -O2 -I"$IOS" "$IOS/MDWDecorationCore.cpp" "$HERE/bench_core.cpp" -o "$OUT/bench_core"
"$OUT/bench_core" "$CORPUS/bench.txt"
