#!/bin/sh
# Compiles the iOS decoration core (../../ios/MDWDecorationCore.cpp) with test_core.cpp and runs it against the corpus
# of ../gen-corpora.sh: g++ with ASan/UBSan, clang++ plain (the clang this was set up with has no sanitizer runtime).
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
IOS=$(cd "$HERE/../../ios" && pwd)
CORPUS="$HERE/../build/corpus/ios-core"
OUT="$HERE/../build/ios-core"
[ -f "$CORPUS/fixtures.txt" ] || { echo "No corpus in $CORPUS: run sh gen-corpora.sh in native-tests first." >&2; exit 1; }
mkdir -p "$OUT"
WARN="-std=c++20 -Wall -Wextra -Wpedantic -Werror"
g++ $WARN -O1 -g -fsanitize=address,undefined -fno-sanitize-recover=undefined -I"$IOS" "$IOS/MDWDecorationCore.cpp" "$HERE/test_core.cpp" -o "$OUT/test_core_gcc"
clang++ $WARN -Wconversion -Wshadow -O2 -I"$IOS" "$IOS/MDWDecorationCore.cpp" "$HERE/test_core.cpp" -o "$OUT/test_core_clang"
for BIN in test_core_gcc test_core_clang; do
  echo "== $BIN"
  "$OUT/$BIN" "$CORPUS"
done
