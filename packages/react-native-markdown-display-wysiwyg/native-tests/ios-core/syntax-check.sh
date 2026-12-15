#!/bin/sh
# Syntax and semantic check of the iOS ObjC++ sources (../../ios/*.mm) with clang on Linux, against the codegen
# headers of RNMarkdownWysiwygSpec (generated from the current component spec by codegen-headers.js with the
# repository's @react-native/codegen) and hand-written MINIMAL STUBS of Foundation/UIKit/CoreText/React in stubs/.
# Proves the sources parse and type-check against those declarations; it does not prove they match the iOS SDK or
# React Native.
HERE=$(cd "$(dirname "$0")" && pwd)
IOS=$(cd "$HERE/../../ios" && pwd)
CODEGEN="$HERE/../build/ios-core/codegen"
node "$HERE/codegen-headers.js" "$CODEGEN" || exit 1
status=0
for f in "$IOS"/*.mm; do
  if clang++ -x objective-c++ -std=c++20 -fobjc-arc -fblocks -fobjc-runtime=macosx-13.0 -fsyntax-only \
      -Wall -Wextra -Wno-unused-parameter -Wobjc-designated-initializers -Wno-sign-compare \
      -isystem "$CODEGEN" -isystem "$HERE/stubs" -I"$IOS" "$f"; then
    echo "OK   $(basename "$f")"
  else
    echo "FAIL $(basename "$f")"; status=1
  fi
done
exit $status
