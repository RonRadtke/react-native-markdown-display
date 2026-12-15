// Decoration logic of the iOS prose view in plain C++ (no UIKit, no React
// Native), so it compiles and is tested on any platform. Offsets are UTF-16
// code units, the unit of NSString and of JS strings.
//
// - planDecorations: port of src/planDecorations.ts (reveal planner).
// - fnv1aUtf16: port of fnv1aUtf16 in src/wire.ts (the spansHash prop).
// - shiftSpans / shiftPlan: map the last spans and plan through a local edit
//   until spans for the new text arrive from JS.
// - styleRuns: the character styles a range gets from spans and plan.
// - Decorator: the incremental state MDWTextStorage keeps (spans, plan, dirty
//   lines) and the style runs it has to apply after a change.
#pragma once

#include <cstddef>
#include <cstdint>
#include <vector>

namespace mdw {

// Wire format, see src/wire.ts: flattened 7-tuples
// [typeCode, start, contentStart, contentEnd, end, level, flags].
constexpr size_t kSpanStride = 7;
constexpr int32_t kSpanFlagOrdered = 1;

// Type codes of src/wire.ts SPAN_TYPE_CODES. Never renumber.
enum SpanType : int32_t {
  kBold = 0,
  kItalic = 1,
  kUnderline = 2,
  kStrikethrough = 3,
  kInlineCode = 4,
  kEscape = 5,
  kEntity = 6,
  kLink = 7,
  kImage = 8,
  kAutolink = 9,
  kHeading = 10,
  kListItem = 11,
  kBlockquote = 12,
  kQuoteMarker = 13,
  kCodeBlock = 14,
  kThematicBreak = 15,
  kTable = 16,
  kTableHeaderCell = 17,
  kTableCell = 18,
  kTablePipe = 19,
  kTableDelimiter = 20,
  kTableExtraCell = 21,
  kReferenceDefinition = 22,
};

struct Range {
  int32_t start;
  int32_t end;
};

// Hidden characters [start, end); collapseLine 1 asks the view to give lines
// left without visible characters zero height.
struct HiddenRun {
  int32_t start;
  int32_t end;
  int32_t collapseLine;
};

// Result of planDecorations, in the shape of DecorationPlan in src/planDecorations.ts.
struct Plan {
  std::vector<HiddenRun> hidden;
  std::vector<int32_t> bullets;
  std::vector<Range> revealed;
};

bool operator==(const Range &left, const Range &right);
bool operator==(const HiddenRun &left, const HiddenRun &right);
bool operator==(const Plan &left, const Plan &right);

// Exact port of planDecorations(spans, text, selection) of src/planDecorations.ts.
// `spans` holds `spanValues` Int32 values; a trailing partial tuple is ignored.
Plan planDecorations(const int32_t *spans, size_t spanValues, const uint16_t *text, size_t length, int32_t selectionStart,
                     int32_t selectionEnd);

// fnv1aUtf16 of src/wire.ts: 32-bit FNV-1a over UTF-16 code units, as a signed int32.
int32_t fnv1aUtf16(const uint16_t *text, size_t length);

// Start of the line containing `offset` (index after the previous '\n').
int32_t lineStart(const uint16_t *text, size_t length, int32_t offset);
// End of the line containing `offset` (index of the next '\n', or the length).
int32_t lineEnd(const uint16_t *text, size_t length, int32_t offset);

// A local edit: `removed` code units at `at` were replaced by `inserted` ones.
struct Edit {
  int32_t at;
  int32_t removed;
  int32_t inserted;
};

// Maps spans through an edit so that inserted text never joins a marker:
// start and contentEnd move behind text inserted at their offset, contentStart
// and end stay before it. Afterwards start <= contentStart <= contentEnd <= end
// holds again, so the planner's reveal invariant holds for the shifted spans.
void shiftSpans(std::vector<int32_t> &spans, Edit edit);

// Maps a plan through an edit the way attributes follow characters: removed
// characters drop out, inserted characters are neither hidden, revealed nor
// bullets. Touching runs with equal collapseLine are merged again.
void shiftPlan(Plan &plan, Edit edit);

// The smallest edit that turns `before` into `after` (common prefix and
// suffix), never splitting a surrogate pair at its boundaries.
Edit minimalEdit(const uint16_t *before, size_t beforeLength, const uint16_t *after, size_t afterLength);

// Caret snapping: a collapsed caret strictly inside a hidden run moves to the
// run's end when moving forward (direction > 0), to its start when moving
// backward (direction < 0), and to the nearer end otherwise.
int32_t snapCaret(const std::vector<HiddenRun> &hidden, int32_t caret, int direction);

// Character style flags a decorated range carries.
enum StyleFlag : uint32_t {
  kStyleBold = 1u << 0,
  kStyleItalic = 1u << 1,
  kStyleUnderline = 1u << 2,
  kStyleStrikethrough = 1u << 3,
  kStyleMonospace = 1u << 4,
  kStyleCodeBackground = 1u << 5,  // inline code
  kStyleLink = 1u << 6,
  kStyleSyntax = 1u << 7,  // revealed markers, table pipes: dimmed
  kStyleHidden = 1u << 8,
  kStyleCollapseLine = 1u << 9,
  kStyleBullet = 1u << 10,  // drawn as U+2022
  kStyleCodeBlock = 1u << 11,  // box behind the lines
  kStyleRule = 1u << 12,  // thematic break, drawn as a line while hidden
  kStyleListMarker = 1u << 13,
};

struct Style {
  uint32_t flags = 0;
  uint8_t heading = 0;  // 1-6, 0 for none; applies to whole lines
  uint8_t quoteDepth = 0;  // applies to whole lines
  // Unique key of the style, for attribute caches.
  uint32_t key() const;
};

bool operator==(const Style &left, const Style &right);

struct StyleRun {
  int32_t start;
  int32_t end;
  Style style;
};

// The styles of [from, to) as maximal runs that cover it without gaps.
std::vector<StyleRun> styleRuns(const int32_t *spans, size_t spanValues, const Plan &plan, const uint16_t *text, size_t length,
                                int32_t from, int32_t to);

// Incremental decoration state of one text storage. The storage applies the
// runs `update` returns as attributes; between updates the attributes of every
// character outside the dirty lines equal styleRuns(spans(), plan()).
class Decorator {
 public:
  const std::vector<int32_t> &spans() const { return spans_; }
  const Plan &plan() const { return plan_; }

  // Characters changed (any time, also while text is being composed).
  void replaceText(Edit edit);
  // New spans for the current text (the caller checked spansHash).
  void setSpans(std::vector<int32_t> spans, const uint16_t *text, size_t length);
  // Restyle everything on the next update (theme change, new text).
  void markAllDirty(size_t length);
  // Re-plans for the selection and returns the runs of every dirty line.
  std::vector<StyleRun> update(const uint16_t *text, size_t length, int32_t selectionStart, int32_t selectionEnd);

 private:
  std::vector<int32_t> spans_;
  Plan plan_;
  std::vector<Range> dirty_;
};

}  // namespace mdw
