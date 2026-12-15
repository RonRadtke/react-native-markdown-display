#!/bin/bash
# Mutation check: each mutant of the core must make test_core fail (corpus of ../gen-corpora.sh).
HERE=$(cd "$(dirname "$0")" && pwd)
SRC=$(cd "$HERE/../../ios" && pwd)/MDWDecorationCore.cpp
CORPUS="$HERE/../build/corpus/ios-core"
MUT="$HERE/../build/ios-core/mut"
[ -f "$CORPUS/fixtures.txt" ] || { echo "No corpus in $CORPUS: run sh gen-corpora.sh in native-tests first." >&2; exit 1; }
mkdir -p "$MUT"
run() {
  local name="$1" from="$2" to="$3"
  python3 - "$SRC" "$MUT/MDWDecorationCore.cpp" "$from" "$to" <<'PY'
import sys
src, dst, old, new = sys.argv[1:5]
s = open(src).read()
assert s.count(old) == 1, ('pattern count', s.count(old), old)
open(dst, 'w').write(s.replace(old, new))
PY
  [ $? -eq 0 ] || { echo "$name: PATTERN NOT FOUND"; return; }
  g++ -std=c++20 -O2 -I"$(dirname "$SRC")" "$MUT/MDWDecorationCore.cpp" "$HERE/test_core.cpp" -o "$MUT/test" 2>/dev/null || { echo "$name: does not compile"; return; }
  out=$("$MUT/test" "$CORPUS" 2>/dev/null | tail -1)
  echo "$name: $out"
}
run "touches strict" 'return from <= end && to >= start;' 'return from < end && to > start;'
run "fnv prime" '* 16777619u' '* 16777613u'
run "no table exemption" 'if (isInlineType(type) && !inTable)' 'if (isInlineType(type))'
run "setext collapse off" 'type == kHeading && closerBreak != -1' 'false && closerBreak != -1'
run "edit dirty without next char" 'edit.at + edit.inserted + 1}' 'edit.at + edit.inserted}'
run "no plan diff" 'if (!(next == plan_)) {' 'if (false) {'
run "no span diff" 'dirty_.push_back({lineStart(text, length, tuple[1]), lineEnd(text, length, tuple[4]) + 1});' '(void)tuple;'
run "span diff without line" 'dirty_.push_back({lineStart(text, length, tuple[1]), lineEnd(text, length, tuple[4]) + 1});' 'dirty_.push_back({tuple[1], tuple[4]});'
run "shiftPlan no merge" 'hidden.back().end == start && hidden.back().collapseLine == run.collapseLine' 'false'
run "end after-bias" 'const int32_t end = std::max(contentEnd, mapOffset(spans[index + 4], edit, false));' 'const int32_t end = std::max(contentEnd, mapOffset(spans[index + 4], edit, true));'
run "no order fix" 'const int32_t contentStart = std::max(start, mapOffset(spans[index + 2], edit, false));' 'const int32_t contentStart = mapOffset(spans[index + 2], edit, false);'
run "lineStart off by one" 'if (text[index] == kNewline) return static_cast<int32_t>(index + 1);' 'if (text[index] == kNewline) return static_cast<int32_t>(index);'
