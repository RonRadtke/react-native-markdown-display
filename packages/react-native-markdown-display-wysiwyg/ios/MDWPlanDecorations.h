// NSString entry points of the decoration core (MDWDecorationCore.h). All
// offsets are UTF-16 code units: NSString indices, NSRange values and the
// offsets of the `spans` prop are the same unit.
//
// UNVERIFIED: not compiled (no Xcode here). The C++ functions behind these
// wrappers (MDWDecorationCore.cpp) are plain C++; they were compiled with g++
// and clang++ on Linux and tested against test-fixtures/planner-fixtures.json.
#pragma once

#import <Foundation/Foundation.h>

#include <cstdint>
#include <vector>

#include "MDWDecorationCore.h"

/// The UTF-16 code units of `text`.
std::vector<uint16_t> MDWTextUnits(NSString *text);

/// `fnv1aUtf16` of src/wire.ts for `text`: the value the `spansHash` prop carries.
int32_t MDWTextHash(NSString *text);

/// `planDecorations` of src/planDecorations.ts for wire-encoded `spans` of `text` and a selection.
mdw::Plan MDWPlanDecorations(const std::vector<int32_t> &spans, NSString *text, NSRange selection);
