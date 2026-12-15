#include "MDWDecorationCore.h"

#include <algorithm>
#include <array>
#include <functional>
#include <tuple>
#include <utility>

namespace mdw {

namespace {

constexpr uint16_t kNewline = 0x0a;

bool isInlineType(int32_t type) {
  return type == kBold || type == kItalic || type == kUnderline || type == kStrikethrough || type == kInlineCode || type == kLink ||
         type == kImage || type == kAutolink;
}

bool isLineType(int32_t type) { return type == kHeading || type == kQuoteMarker || type == kThematicBreak; }

// text.charCodeAt(offset) of JS, with -1 for NaN (out of range).
int32_t charAt(const uint16_t *text, size_t length, int32_t offset) {
  return offset >= 0 && static_cast<size_t>(offset) < length ? text[offset] : -1;
}

bool isBulletChar(int32_t code) { return code == 0x2a || code == 0x2b || code == 0x2d; }

bool isFenceChar(int32_t code) { return code == 0x60 || code == 0x7e; }

// text.indexOf('\n', from) of JS.
int32_t indexOfNewline(const uint16_t *text, size_t length, int32_t from) {
  for (size_t index = from < 0 ? 0 : static_cast<size_t>(from); index < length; index += 1) {
    if (text[index] == kNewline) return static_cast<int32_t>(index);
  }
  return -1;
}

bool isHighSurrogate(uint16_t unit) { return unit >= 0xd800 && unit <= 0xdbff; }

bool isLowSurrogate(uint16_t unit) { return unit >= 0xdc00 && unit <= 0xdfff; }

// Sort ranges and merge the ones that overlap or touch (mergeRanges of the TS planner).
std::vector<Range> mergeRanges(std::vector<Range> ranges) {
  std::sort(ranges.begin(), ranges.end(), [](const Range &left, const Range &right) {
    return left.start < right.start || (left.start == right.start && left.end < right.end);
  });
  std::vector<Range> merged;
  for (const Range &range : ranges) {
    if (!merged.empty() && range.start <= merged.back().end) {
      merged.back().end = std::max(merged.back().end, range.end);
    } else {
      merged.push_back(range);
    }
  }
  return merged;
}

// The parts of sorted disjoint `ranges` that sorted disjoint `cuts` do not cover (subtractRanges of the TS planner).
std::vector<Range> subtractRanges(const std::vector<Range> &ranges, const std::vector<Range> &cuts) {
  std::vector<Range> result;
  size_t first = 0;
  for (const Range &range : ranges) {
    int32_t from = range.start;
    while (first < cuts.size() && cuts[first].end <= from) first += 1;
    for (size_t index = first; index < cuts.size() && cuts[index].start < range.end; index += 1) {
      if (cuts[index].start > from) result.push_back({from, cuts[index].start});
      from = std::max(from, cuts[index].end);
    }
    if (from < range.end) result.push_back({from, range.end});
  }
  return result;
}

// Offset of a character boundary after the edit; `afterInserted` puts an
// offset at the edit point behind the inserted text.
int32_t mapOffset(int32_t offset, Edit edit, bool afterInserted) {
  const int32_t removedEnd = edit.at + edit.removed;
  if (afterInserted ? offset < edit.at : offset <= edit.at) return offset;
  if (offset >= removedEnd) return offset + edit.inserted - edit.removed;
  return afterInserted ? edit.at + edit.inserted : edit.at;
}

// The characters of [start, end) that survive the edit, in new offsets (at most two pieces).
template <typename Push>
void survivingPieces(int32_t start, int32_t end, Edit edit, Push push) {
  const int32_t removedEnd = edit.at + edit.removed;
  const int32_t leftEnd = std::min(end, edit.at);
  if (start < leftEnd) push(start, leftEnd);
  const int32_t rightStart = std::max(start, removedEnd);
  if (rightStart < end) push(rightStart + edit.inserted - edit.removed, end + edit.inserted - edit.removed);
}

using SpanTuple = std::array<int32_t, kSpanStride>;

std::vector<SpanTuple> spanTuples(const std::vector<int32_t> &spans) {
  std::vector<SpanTuple> tuples;
  for (size_t index = 0; index + kSpanStride <= spans.size(); index += kSpanStride) {
    SpanTuple tuple;
    std::copy(spans.begin() + static_cast<std::ptrdiff_t>(index), spans.begin() + static_cast<std::ptrdiff_t>(index + kSpanStride),
              tuple.begin());
    tuples.push_back(tuple);
  }
  std::sort(tuples.begin(), tuples.end());
  return tuples;
}

// Calls `visit` for every element that is in exactly one of the sorted vectors.
template <typename Value, typename Less, typename Visit>
void symmetricDifference(const std::vector<Value> &left, const std::vector<Value> &right, Less less, Visit visit) {
  size_t leftIndex = 0;
  size_t rightIndex = 0;
  while (leftIndex < left.size() || rightIndex < right.size()) {
    if (rightIndex == right.size() || (leftIndex < left.size() && less(left[leftIndex], right[rightIndex]))) {
      visit(left[leftIndex]);
      leftIndex += 1;
    } else if (leftIndex == left.size() || less(right[rightIndex], left[leftIndex])) {
      visit(right[rightIndex]);
      rightIndex += 1;
    } else {
      leftIndex += 1;
      rightIndex += 1;
    }
  }
}

}  // namespace

bool operator==(const Range &left, const Range &right) { return left.start == right.start && left.end == right.end; }

bool operator==(const HiddenRun &left, const HiddenRun &right) {
  return left.start == right.start && left.end == right.end && left.collapseLine == right.collapseLine;
}

bool operator==(const Plan &left, const Plan &right) {
  return left.hidden == right.hidden && left.bullets == right.bullets && left.revealed == right.revealed;
}

bool operator==(const Style &left, const Style &right) {
  return left.flags == right.flags && left.heading == right.heading && left.quoteDepth == right.quoteDepth;
}

uint32_t Style::key() const { return flags | (static_cast<uint32_t>(heading) << 16) | (static_cast<uint32_t>(quoteDepth) << 20); }

int32_t lineStart(const uint16_t *text, size_t length, int32_t offset) {
  // offset === 0 ? 0 : text.lastIndexOf('\n', offset - 1) + 1
  if (offset == 0 || length == 0) return 0;
  int64_t from = static_cast<int64_t>(offset) - 1;
  if (from < 0) from = 0;
  if (from > static_cast<int64_t>(length) - 1) from = static_cast<int64_t>(length) - 1;
  for (int64_t index = from; index >= 0; index -= 1) {
    if (text[index] == kNewline) return static_cast<int32_t>(index + 1);
  }
  return 0;
}

int32_t lineEnd(const uint16_t *text, size_t length, int32_t offset) {
  const int32_t newline = indexOfNewline(text, length, offset);
  return newline == -1 ? static_cast<int32_t>(length) : newline;
}

Plan planDecorations(const int32_t *spans, size_t spanValues, const uint16_t *text, size_t length, int32_t selectionStart,
                     int32_t selectionEnd) {
  const int32_t from = std::min(selectionStart, selectionEnd);
  const int32_t to = std::max(selectionStart, selectionEnd);
  const auto touches = [from, to](int32_t start, int32_t end) { return from <= end && to >= start; };
  std::vector<Range> tables;
  std::vector<Range> hidden;
  std::vector<Range> collapsing;
  std::vector<Range> revealed;
  Plan plan;

  const auto add = [&](int32_t start, int32_t end, bool collapseLine, bool shown) {
    if (start >= end) return;
    if (shown) {
      revealed.push_back({start, end});
    } else {
      hidden.push_back({start, end});
      if (collapseLine) collapsing.push_back({start, end});
    }
  };

  for (size_t index = 0; index + kSpanStride <= spanValues; index += kSpanStride) {
    if (spans[index] == kTable) tables.push_back({spans[index + 1], spans[index + 4]});
  }

  for (size_t index = 0; index + kSpanStride <= spanValues; index += kSpanStride) {
    const int32_t type = spans[index];
    const int32_t start = spans[index + 1];
    const int32_t contentStart = spans[index + 2];
    const int32_t contentEnd = spans[index + 3];
    const int32_t end = spans[index + 4];
    const bool inTable = std::any_of(tables.begin(), tables.end(), [start](const Range &table) { return table.start <= start && start < table.end; });

    if (isInlineType(type) && !inTable) {
      const bool shown = touches(start, end);
      add(start, contentStart, false, shown);
      add(contentEnd, end, false, shown);
    } else if (type == kEscape && !inTable) {
      add(start, contentStart, false, touches(start, end));
    } else if (isLineType(type)) {
      const bool shown = touches(lineStart(text, length, start), lineEnd(text, length, end));
      const int32_t closerBreak = indexOfNewline(text, length, contentEnd);
      add(start, contentStart, false, shown);
      add(contentEnd, end, type == kHeading && closerBreak != -1 && closerBreak < end, shown);
    } else if (type == kListItem) {
      if ((spans[index + 6] & kSpanFlagOrdered) == 0 && isBulletChar(charAt(text, length, start))) plan.bullets.push_back(start);
    } else if (type == kCodeBlock && isFenceChar(charAt(text, length, start))) {
      const bool shown = touches(start, end);
      add(start, contentStart, true, shown);
      add(contentEnd, end, true, shown);
    }
  }

  const std::vector<Range> hiddenRuns = mergeRanges(hidden);
  const std::vector<Range> collapsingRuns = mergeRanges(collapsing);
  for (const Range &run : collapsingRuns) plan.hidden.push_back({run.start, run.end, 1});
  for (const Range &run : subtractRanges(hiddenRuns, collapsingRuns)) plan.hidden.push_back({run.start, run.end, 0});
  std::stable_sort(plan.hidden.begin(), plan.hidden.end(), [](const HiddenRun &left, const HiddenRun &right) { return left.start < right.start; });
  std::stable_sort(plan.bullets.begin(), plan.bullets.end());
  plan.revealed = subtractRanges(mergeRanges(revealed), hiddenRuns);
  return plan;
}

int32_t fnv1aUtf16(const uint16_t *text, size_t length) {
  uint32_t hash = 2166136261u;
  for (size_t index = 0; index < length; index += 1) hash = (hash ^ text[index]) * 16777619u;
  return static_cast<int32_t>(hash);
}

void shiftSpans(std::vector<int32_t> &spans, Edit edit) {
  for (size_t index = 0; index + kSpanStride <= spans.size(); index += kSpanStride) {
    const int32_t start = mapOffset(spans[index + 1], edit, true);
    const int32_t contentStart = std::max(start, mapOffset(spans[index + 2], edit, false));
    const int32_t contentEnd = std::max(contentStart, mapOffset(spans[index + 3], edit, true));
    const int32_t end = std::max(contentEnd, mapOffset(spans[index + 4], edit, false));
    spans[index + 1] = start;
    spans[index + 2] = contentStart;
    spans[index + 3] = contentEnd;
    spans[index + 4] = end;
  }
}

void shiftPlan(Plan &plan, Edit edit) {
  std::vector<HiddenRun> hidden;
  for (const HiddenRun &run : plan.hidden) {
    survivingPieces(run.start, run.end, edit, [&](int32_t start, int32_t end) {
      if (!hidden.empty() && hidden.back().end == start && hidden.back().collapseLine == run.collapseLine) {
        hidden.back().end = end;
      } else {
        hidden.push_back({start, end, run.collapseLine});
      }
    });
  }
  std::vector<Range> revealed;
  for (const Range &range : plan.revealed) {
    survivingPieces(range.start, range.end, edit, [&](int32_t start, int32_t end) {
      if (!revealed.empty() && revealed.back().end == start) {
        revealed.back().end = end;
      } else {
        revealed.push_back({start, end});
      }
    });
  }
  std::vector<int32_t> bullets;
  for (int32_t offset : plan.bullets) {
    survivingPieces(offset, offset + 1, edit, [&](int32_t start, int32_t) { bullets.push_back(start); });
  }
  plan.hidden = std::move(hidden);
  plan.revealed = std::move(revealed);
  plan.bullets = std::move(bullets);
}

Edit minimalEdit(const uint16_t *before, size_t beforeLength, const uint16_t *after, size_t afterLength) {
  size_t prefix = 0;
  while (prefix < beforeLength && prefix < afterLength && before[prefix] == after[prefix]) prefix += 1;
  size_t suffix = 0;
  while (suffix < beforeLength - prefix && suffix < afterLength - prefix && before[beforeLength - 1 - suffix] == after[afterLength - 1 - suffix]) {
    suffix += 1;
  }
  if (prefix > 0 && isHighSurrogate(before[prefix - 1])) prefix -= 1;
  if (suffix > 0 && isLowSurrogate(before[beforeLength - suffix])) suffix -= 1;
  return {static_cast<int32_t>(prefix), static_cast<int32_t>(beforeLength - prefix - suffix), static_cast<int32_t>(afterLength - prefix - suffix)};
}

int32_t snapCaret(const std::vector<HiddenRun> &hidden, int32_t caret, int direction) {
  for (const HiddenRun &run : hidden) {
    if (run.start < caret && caret < run.end) {
      if (direction > 0) return run.end;
      if (direction < 0) return run.start;
      return caret - run.start <= run.end - caret ? run.start : run.end;
    }
  }
  return caret;
}

std::vector<StyleRun> styleRuns(const int32_t *spans, size_t spanValues, const Plan &plan, const uint16_t *text, size_t length,
                                int32_t from, int32_t to) {
  from = std::clamp(from, 0, static_cast<int32_t>(length));
  to = std::clamp(to, from, static_cast<int32_t>(length));
  std::vector<Style> styles(static_cast<size_t>(to - from));
  const auto apply = [&](int32_t start, int32_t end, auto &&change) {
    for (int32_t offset = std::max(start, from); offset < std::min(end, to); offset += 1) change(styles[static_cast<size_t>(offset - from)]);
  };
  const auto flag = [&](int32_t start, int32_t end, uint32_t flags) { apply(start, end, [flags](Style &style) { style.flags |= flags; }); };

  for (size_t index = 0; index + kSpanStride <= spanValues; index += kSpanStride) {
    const int32_t start = spans[index + 1];
    const int32_t contentStart = spans[index + 2];
    const int32_t contentEnd = spans[index + 3];
    const int32_t end = spans[index + 4];
    const int32_t level = spans[index + 5];
    switch (spans[index]) {
      case kBold:
      case kTableHeaderCell:
        flag(start, end, kStyleBold);
        break;
      case kItalic:
        flag(start, end, kStyleItalic);
        break;
      case kUnderline:
        flag(contentStart, contentEnd, kStyleUnderline);
        break;
      case kStrikethrough:
        flag(contentStart, contentEnd, kStyleStrikethrough);
        break;
      case kInlineCode:
        flag(start, end, kStyleMonospace);
        flag(contentStart, contentEnd, kStyleCodeBackground);
        break;
      case kLink:
      case kAutolink:
        flag(contentStart, contentEnd, kStyleLink | kStyleUnderline);
        break;
      case kImage:
        flag(contentStart, contentEnd, kStyleLink | kStyleItalic);
        break;
      case kHeading: {
        const auto heading = static_cast<uint8_t>(std::clamp(level, 1, 6));
        apply(lineStart(text, length, start), lineEnd(text, length, end), [heading](Style &style) { style.heading = heading; });
        break;
      }
      case kListItem:
        flag(start, contentStart, kStyleListMarker);
        break;
      case kBlockquote: {
        const auto depth = static_cast<uint8_t>(std::clamp(level, 0, 255));
        apply(lineStart(text, length, start), lineEnd(text, length, end), [depth](Style &style) { style.quoteDepth = std::max(style.quoteDepth, depth); });
        break;
      }
      case kCodeBlock:
        flag(start, end, kStyleMonospace | kStyleCodeBlock);
        break;
      case kThematicBreak:
        flag(start, end, kStyleRule);
        break;
      case kTable:
        flag(start, end, kStyleMonospace);
        break;
      case kTablePipe:
      case kTableDelimiter:
      case kTableExtraCell:
      case kReferenceDefinition:
        flag(start, end, kStyleSyntax);
        break;
      default:  // escape, entity, quote-marker, table-cell: only the plan decorates them
        break;
    }
  }
  for (const HiddenRun &run : plan.hidden) flag(run.start, run.end, kStyleHidden | (run.collapseLine != 0 ? kStyleCollapseLine : 0u));
  for (const Range &range : plan.revealed) flag(range.start, range.end, kStyleSyntax);
  for (int32_t offset : plan.bullets) flag(offset, offset + 1, kStyleBullet);

  std::vector<StyleRun> runs;
  for (int32_t offset = from; offset < to; offset += 1) {
    const Style &style = styles[static_cast<size_t>(offset - from)];
    if (!runs.empty() && runs.back().style == style) {
      runs.back().end = offset + 1;
    } else {
      runs.push_back({offset, offset + 1, style});
    }
  }
  return runs;
}

void Decorator::replaceText(Edit edit) {
  shiftSpans(spans_, edit);
  shiftPlan(plan_, edit);
  std::vector<Range> dirty;
  for (const Range &range : dirty_) survivingPieces(range.start, range.end, edit, [&](int32_t start, int32_t end) { dirty.push_back({start, end}); });
  // The inserted text, and the character after it so a split line is restyled too.
  dirty.push_back({edit.at, edit.at + edit.inserted + 1});
  dirty_ = std::move(dirty);
}

void Decorator::setSpans(std::vector<int32_t> spans, const uint16_t *text, size_t length) {
  symmetricDifference(spanTuples(spans_), spanTuples(spans), std::less<SpanTuple>(), [&](const SpanTuple &tuple) {
    // Headings and blockquotes style whole lines.
    dirty_.push_back({lineStart(text, length, tuple[1]), lineEnd(text, length, tuple[4]) + 1});
  });
  spans_ = std::move(spans);
}

void Decorator::markAllDirty(size_t length) { dirty_ = {{0, static_cast<int32_t>(length) + 1}}; }

std::vector<StyleRun> Decorator::update(const uint16_t *text, size_t length, int32_t selectionStart, int32_t selectionEnd) {
  Plan next = planDecorations(spans_.data(), spans_.size(), text, length, selectionStart, selectionEnd);
  if (!(next == plan_)) {
    const auto hiddenLess = [](const HiddenRun &left, const HiddenRun &right) {
      return std::tie(left.start, left.end, left.collapseLine) < std::tie(right.start, right.end, right.collapseLine);
    };
    const auto rangeLess = [](const Range &left, const Range &right) { return std::tie(left.start, left.end) < std::tie(right.start, right.end); };
    symmetricDifference(plan_.hidden, next.hidden, hiddenLess, [&](const HiddenRun &run) { dirty_.push_back({run.start, run.end}); });
    symmetricDifference(plan_.revealed, next.revealed, rangeLess, [&](const Range &range) { dirty_.push_back(range); });
    symmetricDifference(plan_.bullets, next.bullets, std::less<int32_t>(), [&](int32_t offset) { dirty_.push_back({offset, offset + 1}); });
    plan_ = std::move(next);
  }

  // Dirty ranges grow to whole lines, newline included.
  const auto size = static_cast<int32_t>(length);
  std::vector<Range> lines;
  for (const Range &range : dirty_) {
    const int32_t start = std::clamp(range.start, 0, size);
    const int32_t end = std::clamp(range.end, start, size);
    const int32_t first = lineStart(text, length, start);
    int32_t last = lineEnd(text, length, end > start ? end - 1 : start);
    if (last < size) last += 1;
    if (first < last) lines.push_back({first, last});
  }
  dirty_.clear();

  std::vector<StyleRun> runs;
  for (const Range &range : mergeRanges(std::move(lines))) {
    std::vector<StyleRun> part = styleRuns(spans_.data(), spans_.size(), plan_, text, length, range.start, range.end);
    runs.insert(runs.end(), part.begin(), part.end());
  }
  return runs;
}

}  // namespace mdw
