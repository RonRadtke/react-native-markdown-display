// Tests of ios/MDWDecorationCore.{h,cpp} against the TypeScript reference.
// Build and run: see run-tests.sh. Corpora come from gen-corpus.js.
#include "MDWDecorationCore.h"

#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <random>
#include <sstream>
#include <string>
#include <vector>

using namespace mdw;

namespace {

int failures = 0;
long checks = 0;

#define CHECK(condition, ...)                                   \
  do {                                                          \
    checks += 1;                                                \
    if (!(condition)) {                                         \
      failures += 1;                                            \
      if (failures <= 25) {                                     \
        std::fprintf(stderr, "FAIL %s:%d: ", __FILE__, __LINE__); \
        std::fprintf(stderr, __VA_ARGS__);                      \
        std::fprintf(stderr, "\n");                             \
      }                                                         \
    }                                                           \
  } while (0)

std::vector<std::string> split(const std::string &line, char separator) {
  std::vector<std::string> parts;
  std::string part;
  std::istringstream stream(line);
  while (std::getline(stream, part, separator)) parts.push_back(part);
  if (!line.empty() && line.back() == separator) parts.push_back("");
  return parts;
}

std::vector<int32_t> ints(const std::string &field) {
  std::vector<int32_t> values;
  if (field.empty()) return values;
  for (const std::string &part : split(field, ',')) values.push_back(static_cast<int32_t>(std::stol(part)));
  return values;
}

std::vector<uint16_t> unitsOf(const std::string &field) {
  std::vector<uint16_t> units;
  for (int32_t value : ints(field)) units.push_back(static_cast<uint16_t>(value));
  return units;
}

Plan expectedPlan(const std::string &hidden, const std::string &bullets, const std::string &revealed) {
  Plan plan;
  const std::vector<int32_t> h = ints(hidden);
  for (size_t index = 0; index + 3 <= h.size(); index += 3) plan.hidden.push_back({h[index], h[index + 1], h[index + 2]});
  plan.bullets = ints(bullets);
  const std::vector<int32_t> r = ints(revealed);
  for (size_t index = 0; index + 2 <= r.size(); index += 2) plan.revealed.push_back({r[index], r[index + 1]});
  return plan;
}

std::string describe(const Plan &plan) {
  std::string text = "hidden[";
  for (const HiddenRun &run : plan.hidden) text += std::to_string(run.start) + "-" + std::to_string(run.end) + "/" + std::to_string(run.collapseLine) + " ";
  text += "] bullets[";
  for (int32_t bullet : plan.bullets) text += std::to_string(bullet) + " ";
  text += "] revealed[";
  for (const Range &range : plan.revealed) text += std::to_string(range.start) + "-" + std::to_string(range.end) + " ";
  return text + "]";
}

// The reveal invariant of the planner contract.
bool invariantHolds(const Plan &plan, int32_t selectionStart, int32_t selectionEnd) {
  const int32_t from = std::min(selectionStart, selectionEnd);
  const int32_t to = std::max(selectionStart, selectionEnd);
  for (const HiddenRun &run : plan.hidden) {
    if (from == to) {
      if ((run.start <= from - 1 && from - 1 < run.end) || (run.start <= from && from < run.end)) return false;
    } else if (run.start <= to && run.end > from) {
      return false;
    }
  }
  return true;
}

// Runs every planner case of a corpus file: exact plan equality, hash parity and the invariant.
void runPlannerCorpus(const char *path, long *count) {
  std::ifstream file(path);
  CHECK(file.good(), "cannot open %s", path);
  std::string line;
  while (std::getline(file, line)) {
    if (line.empty()) continue;
    const std::vector<std::string> fields = split(line, '\t');
    CHECK(fields.size() == 9 && fields[0] == "C", "bad line in %s", path);
    if (fields.size() != 9) continue;
    const std::vector<uint16_t> text = unitsOf(fields[2]);
    const std::vector<int32_t> spans = ints(fields[3]);
    const std::vector<int32_t> selection = ints(fields[4]);
    const Plan expected = expectedPlan(fields[5], fields[6], fields[7]);
    const Plan actual = planDecorations(spans.data(), spans.size(), text.data(), text.size(), selection[0], selection[1]);
    CHECK(actual == expected, "%s: plan differs\n  expected %s\n  actual   %s", fields[1].c_str(), describe(expected).c_str(), describe(actual).c_str());
    CHECK(fnv1aUtf16(text.data(), text.size()) == static_cast<int32_t>(std::stol(fields[8])), "%s: hash differs", fields[1].c_str());
    CHECK(invariantHolds(actual, selection[0], selection[1]), "%s: reveal invariant violated", fields[1].c_str());
    *count += 1;
  }
}

std::vector<int32_t> applyEdit(const std::vector<int32_t> &values, Edit edit, int32_t fill) {
  std::vector<int32_t> result(values.begin(), values.begin() + edit.at);
  result.insert(result.end(), static_cast<size_t>(edit.inserted), fill);
  result.insert(result.end(), values.begin() + edit.at + edit.removed, values.end());
  return result;
}

// Per-character view of a plan: bit 0 hidden, bit 1 collapse, bit 2 revealed, bit 3 bullet.
std::vector<int32_t> planMask(const Plan &plan, size_t length) {
  std::vector<int32_t> mask(length, 0);
  for (const HiddenRun &run : plan.hidden) {
    for (int32_t offset = run.start; offset < run.end; offset += 1) mask[static_cast<size_t>(offset)] |= 1 | (run.collapseLine ? 2 : 0);
  }
  for (const Range &range : plan.revealed) {
    for (int32_t offset = range.start; offset < range.end; offset += 1) mask[static_cast<size_t>(offset)] |= 4;
  }
  for (int32_t offset : plan.bullets) mask[static_cast<size_t>(offset)] |= 8;
  return mask;
}

bool spansOrdered(const std::vector<int32_t> &spans, size_t length) {
  for (size_t index = 0; index + kSpanStride <= spans.size(); index += kSpanStride) {
    if (!(0 <= spans[index + 1] && spans[index + 1] <= spans[index + 2] && spans[index + 2] <= spans[index + 3] && spans[index + 3] <= spans[index + 4] &&
          spans[index + 4] <= static_cast<int32_t>(length))) {
      return false;
    }
  }
  return true;
}

void testShiftSpansCases() {
  // "**b**": bold [0, 2, 3, 5]
  const std::vector<int32_t> bold = {kBold, 0, 2, 3, 5, 0, 0};
  struct Case {
    Edit edit;
    std::vector<int32_t> expected;
  };
  const Case cases[] = {
      {{3, 0, 1}, {kBold, 0, 2, 4, 6, 0, 0}},  // typed before the closer: content grows
      {{2, 0, 1}, {kBold, 0, 2, 4, 6, 0, 0}},  // typed after the opener: content grows
      {{5, 0, 1}, {kBold, 0, 2, 3, 5, 0, 0}},  // typed after the closer: outside
      {{0, 0, 1}, {kBold, 1, 3, 4, 6, 0, 0}},  // typed before the opener: outside
      {{0, 5, 0}, {kBold, 0, 0, 0, 0, 0, 0}},  // the whole span deleted
      {{1, 1, 0}, {kBold, 0, 1, 2, 4, 0, 0}},  // one opener star deleted
      {{2, 1, 2}, {kBold, 0, 2, 4, 6, 0, 0}},  // content replaced
  };
  for (const Case &item : cases) {
    std::vector<int32_t> spans = bold;
    shiftSpans(spans, item.edit);
    CHECK(spans == item.expected, "shiftSpans at %d -%d +%d: got [%d %d %d %d]", item.edit.at, item.edit.removed, item.edit.inserted, spans[1], spans[2], spans[3], spans[4]);
  }
  // A marker-only span (thematic break "---" = [0, 3, 3, 3]) typed at its end keeps its order.
  std::vector<int32_t> rule = {kThematicBreak, 0, 3, 3, 3, 0, 0};
  shiftSpans(rule, {3, 0, 1});
  CHECK(rule[1] <= rule[2] && rule[2] <= rule[3] && rule[3] <= rule[4], "thematic break order after insert");
}

void testMinimalEdit(std::mt19937 &random) {
  const uint16_t alphabet[] = {'a', 'b', '\n', 0xd83d, 0xde00, 0xde01, 0xd83c};
  for (int round = 0; round < 20000; round += 1) {
    std::vector<uint16_t> before(random() % 12);
    std::vector<uint16_t> after(random() % 12);
    for (uint16_t &unit : before) unit = alphabet[random() % 7];
    for (uint16_t &unit : after) unit = alphabet[random() % 7];
    if (round % 3 == 0) after = before, after.insert(after.begin() + static_cast<std::ptrdiff_t>(random() % (after.size() + 1)), alphabet[random() % 7]);
    const Edit edit = minimalEdit(before.data(), before.size(), after.data(), after.size());
    std::vector<uint16_t> rebuilt(before.begin(), before.begin() + edit.at);
    rebuilt.insert(rebuilt.end(), after.begin() + edit.at, after.begin() + edit.at + edit.inserted);
    rebuilt.insert(rebuilt.end(), before.begin() + edit.at + edit.removed, before.end());
    CHECK(rebuilt == after, "minimalEdit does not rebuild the new text");
    // A pair is split when a boundary lies between a high and a low surrogate, in the old or the new text.
    const auto high = [](uint16_t unit) { return unit >= 0xd800 && unit <= 0xdbff; };
    const auto low = [](uint16_t unit) { return unit >= 0xdc00 && unit <= 0xdfff; };
    const auto splitsAt = [&](const std::vector<uint16_t> &units, size_t offset) { return offset > 0 && offset < units.size() && high(units[offset - 1]) && low(units[offset]); };
    const auto at = static_cast<size_t>(edit.at);
    const bool splitsStart = splitsAt(before, at) || splitsAt(after, at);
    const bool splitsEnd = splitsAt(before, at + static_cast<size_t>(edit.removed)) || splitsAt(after, at + static_cast<size_t>(edit.inserted));
    CHECK(!splitsStart && !splitsEnd, "minimalEdit splits a surrogate pair");
  }
  const std::vector<uint16_t> same = {'x', 'y'};
  const Edit none = minimalEdit(same.data(), same.size(), same.data(), same.size());
  CHECK(none.removed == 0 && none.inserted == 0, "minimalEdit of equal texts is empty");
}

void testSnapCaret() {
  const std::vector<HiddenRun> hidden = {{5, 7, 0}, {11, 13, 0}};
  CHECK(snapCaret(hidden, 6, 1) == 7, "snap forward");
  CHECK(snapCaret(hidden, 6, -1) == 5, "snap backward");
  CHECK(snapCaret(hidden, 12, 0) == 11, "snap to nearer (tie goes to start)");
  CHECK(snapCaret(hidden, 5, 1) == 5 && snapCaret(hidden, 7, -1) == 7 && snapCaret(hidden, 9, 0) == 9, "no snap at run edges or outside");
}

struct Document {
  std::vector<uint16_t> text;
  std::vector<int32_t> spans;
  int32_t hash;
};

std::vector<std::vector<Document>> readChains(const char *path) {
  std::vector<std::vector<Document>> chains;
  std::ifstream file(path);
  CHECK(file.good(), "cannot open %s", path);
  std::string line;
  std::string current;
  while (std::getline(file, line)) {
    if (line.empty()) continue;
    const std::vector<std::string> fields = split(line, '\t');
    if (fields.size() != 5) {
      CHECK(false, "bad chain line");
      continue;
    }
    if (chains.empty() || fields[1] != current) chains.emplace_back(), current = fields[1];
    chains.back().push_back({unitsOf(fields[2]), ints(fields[3]), static_cast<int32_t>(std::stol(fields[4]))});
  }
  return chains;
}

void testShiftPlanAndStyleSlices(const std::vector<std::vector<Document>> &chains, std::mt19937 &random) {
  for (const auto &chain : chains) {
    for (const Document &document : chain) {
      const auto length = static_cast<int32_t>(document.text.size());
      const int32_t caret = static_cast<int32_t>(random() % static_cast<uint32_t>(length + 1));
      const Plan plan = planDecorations(document.spans.data(), document.spans.size(), document.text.data(), document.text.size(), caret, caret);

      // Selection -1 (no focus) reveals nothing: every marker a rule could hide is hidden.
      const Plan unfocused = planDecorations(document.spans.data(), document.spans.size(), document.text.data(), document.text.size(), -1, -1);
      CHECK(unfocused.revealed.empty(), "selection -1 reveals markers");
      size_t hiddenUnfocused = 0;
      size_t shownAtCaret = 0;
      for (int32_t mask : planMask(unfocused, document.text.size())) hiddenUnfocused += (mask & 1) != 0;
      for (int32_t mask : planMask(plan, document.text.size())) shownAtCaret += (mask & 5) != 0;
      CHECK(hiddenUnfocused == shownAtCaret, "hidden without focus differs from hidden plus revealed at a caret");

      // shiftPlan moves exactly like per-character attributes.
      const int32_t at = static_cast<int32_t>(random() % static_cast<uint32_t>(length + 1));
      const int32_t removed = static_cast<int32_t>(random() % static_cast<uint32_t>(length - at + 1));
      const Edit edit = {at, removed, static_cast<int32_t>(random() % 4)};
      Plan shifted = plan;
      shiftPlan(shifted, edit);
      const auto newLength = static_cast<size_t>(length - edit.removed + edit.inserted);
      CHECK(planMask(shifted, newLength) == applyEdit(planMask(plan, document.text.size()), edit, 0), "shiftPlan differs from moving attributes");
      bool maximal = true;
      for (size_t index = 1; index < shifted.hidden.size(); index += 1) {
        const HiddenRun &left = shifted.hidden[index - 1];
        const HiddenRun &right = shifted.hidden[index];
        if (left.end > right.start || (left.end == right.start && left.collapseLine == right.collapseLine)) maximal = false;
      }
      CHECK(maximal, "shiftPlan hidden runs not sorted, disjoint and maximal");

      // shiftSpans keeps every span ordered and inside the new text, so the invariant holds with shifted spans.
      std::vector<int32_t> spans = document.spans;
      shiftSpans(spans, edit);
      CHECK(spansOrdered(spans, newLength), "shiftSpans breaks span order");

      // styleRuns of a slice equals the same slice of the whole document.
      const std::vector<StyleRun> whole = styleRuns(document.spans.data(), document.spans.size(), plan, document.text.data(), document.text.size(), 0, length);
      std::vector<Style> perChar;
      for (const StyleRun &run : whole) perChar.insert(perChar.end(), static_cast<size_t>(run.end - run.start), run.style);
      CHECK(perChar.size() == document.text.size(), "styleRuns does not cover the document");
      const int32_t from = static_cast<int32_t>(random() % static_cast<uint32_t>(length + 1));
      const int32_t to = from + static_cast<int32_t>(random() % static_cast<uint32_t>(length - from + 1));
      int32_t expectedStart = from;
      for (const StyleRun &run : styleRuns(document.spans.data(), document.spans.size(), plan, document.text.data(), document.text.size(), from, to)) {
        CHECK(run.start == expectedStart && run.start < run.end, "styleRuns has gaps or empty runs");
        for (int32_t offset = run.start; offset < run.end; offset += 1) CHECK(perChar[static_cast<size_t>(offset)] == run.style, "slice style differs");
        expectedStart = run.end;
      }
      CHECK(expectedStart == to, "styleRuns does not reach the end of the slice");
      // Hidden flags equal the plan.
      for (size_t offset = 0; offset < perChar.size(); offset += 1) {
        const int32_t mask = planMask(plan, document.text.size())[offset];
        CHECK(((perChar[offset].flags & kStyleHidden) != 0) == ((mask & 1) != 0), "hidden flag differs from plan");
        if (failures > 25) return;
      }
    }
  }
}

// Drives Decorator like MDWTextStorage does and checks that the attributes it
// produces always equal a from-scratch decoration of the whole text.
void testDecoratorModel(const std::vector<std::vector<Document>> &chains, std::mt19937 &random, long *updates) {
  const Style unstyled = {0x80000000u, 0, 0};  // attributes of freshly typed text
  for (const auto &chain : chains) {
    Decorator decorator;
    std::vector<uint16_t> text;
    std::vector<Style> attributes;
    int32_t selectionStart = 0;
    int32_t selectionEnd = 0;
    for (const Document &document : chain) {
      // A native edit (typing, IME, setValue): the minimal replace from the old text.
      const Edit edit = minimalEdit(text.data(), text.size(), document.text.data(), document.text.size());
      text = document.text;
      attributes.erase(attributes.begin() + edit.at, attributes.begin() + edit.at + edit.removed);
      attributes.insert(attributes.begin() + edit.at, static_cast<size_t>(edit.inserted), unstyled);
      decorator.replaceText(edit);
      CHECK(spansOrdered(decorator.spans(), text.size()), "shifted spans out of order");
      CHECK(fnv1aUtf16(text.data(), text.size()) == document.hash, "hash differs from wire.ts on an edited text");

      // JS spans arrive for this text, or lag behind (then the shifted spans stay).
      if (random() % 10 < 6) decorator.setSpans(document.spans, text.data(), text.size());
      if (random() % 20 == 0) decorator.markAllDirty(text.size());

      // A composition keeps several edits without an update.
      if (random() % 5 == 0) continue;

      const auto length = static_cast<int32_t>(text.size());
      int32_t caret = static_cast<int32_t>(random() % static_cast<uint32_t>(length + 1));
      if (random() % 10 == 0) {
        selectionStart = selectionEnd = -1;  // the view is not focused
      } else if (random() % 4 == 0) {
        selectionStart = std::min(caret, static_cast<int32_t>(random() % static_cast<uint32_t>(length + 1)));
        selectionEnd = std::max(caret, selectionStart);
      } else {
        caret = snapCaret(decorator.plan().hidden, caret, static_cast<int>(random() % 3) - 1);
        selectionStart = selectionEnd = caret;
      }
      for (const StyleRun &run : decorator.update(text.data(), text.size(), selectionStart, selectionEnd)) {
        for (int32_t offset = run.start; offset < run.end; offset += 1) attributes[static_cast<size_t>(offset)] = run.style;
      }
      *updates += 1;

      const Plan fresh = planDecorations(decorator.spans().data(), decorator.spans().size(), text.data(), text.size(), selectionStart, selectionEnd);
      CHECK(fresh == decorator.plan(), "decorator plan is stale");
      CHECK(invariantHolds(decorator.plan(), selectionStart, selectionEnd), "reveal invariant violated with %s spans", "decorator");
      std::vector<Style> expected;
      for (const StyleRun &run : styleRuns(decorator.spans().data(), decorator.spans().size(), decorator.plan(), text.data(), text.size(), 0, length)) {
        expected.insert(expected.end(), static_cast<size_t>(run.end - run.start), run.style);
      }
      size_t firstDifference = 0;
      while (firstDifference < expected.size() && expected[firstDifference] == attributes[firstDifference]) firstDifference += 1;
      CHECK(firstDifference == expected.size(), "incremental attributes differ from a full decoration at %zu of %zu", firstDifference, expected.size());
      if (failures > 25) return;
    }
  }
}

}  // namespace

int main(int argc, char **argv) {
  if (argc != 2) {
    std::fprintf(stderr, "usage: test_core <corpusDir>\n");
    return 2;
  }
  const std::string dir = argv[1];
  std::mt19937 random(20261215);
  long fixtureCases = 0;
  long randomCases = 0;
  long updates = 0;

  runPlannerCorpus((dir + "/fixtures.txt").c_str(), &fixtureCases);
  runPlannerCorpus((dir + "/random.txt").c_str(), &randomCases);
  testShiftSpansCases();
  testMinimalEdit(random);
  testSnapCaret();
  const auto chains = readChains((dir + "/chains.txt").c_str());
  testShiftPlanAndStyleSlices(chains, random);
  // Several seeds: each run takes other carets, lag and composition patterns over the same chains.
  for (uint32_t seed = 1; seed <= 6; seed += 1) {
    std::mt19937 modelRandom(seed);
    testDecoratorModel(chains, modelRandom, &updates);
  }

  std::printf("planner fixtures: %ld cases, random planner cases: %ld, chains: %zu, decorator updates checked: %ld\n", fixtureCases, randomCases, chains.size(), updates);
  std::printf("%ld checks, %d failures\n", checks, failures);
  return failures == 0 ? 0 : 1;
}
