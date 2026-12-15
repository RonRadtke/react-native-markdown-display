// Per-keystroke cost of the decoration core on this machine (not a phone):
// typing one character in the middle, then the update with the caret after it,
// then the arrival of spans for the text (setSpans + update), as MDWTextStorage does.
#include "MDWDecorationCore.h"
#include <chrono>
#include <cstdio>
#include <fstream>
#include <sstream>
#include <string>
#include <vector>
using namespace mdw;
static std::vector<int32_t> ints(const std::string &field) {
  std::vector<int32_t> values; std::stringstream stream(field); std::string part;
  while (std::getline(stream, part, ',')) if (!part.empty()) values.push_back(std::stoi(part));
  return values;
}
int main(int, char **argv) {
  std::ifstream file(argv[1]); std::string line;
  while (std::getline(file, line)) {
    std::vector<std::string> fields; std::stringstream stream(line); std::string field;
    while (std::getline(stream, field, '\t')) fields.push_back(field);
    std::vector<uint16_t> text; for (int32_t unit : ints(fields[2])) text.push_back(static_cast<uint16_t>(unit));
    const std::vector<int32_t> spans = ints(fields[3]);
    Decorator decorator;
    decorator.replaceText({0, 0, static_cast<int32_t>(text.size())});
    decorator.setSpans(spans, text.data(), text.size());
    decorator.update(text.data(), text.size(), 0, 0);
    const int rounds = 2000;
    double typing = 0, spansArrive = 0;
    for (int round = 0; round < rounds; round += 1) {
      const auto at = static_cast<int32_t>(text.size() / 2);
      auto start = std::chrono::steady_clock::now();
      text.insert(text.begin() + at, 'a');
      decorator.replaceText({at, 0, 1});
      fnv1aUtf16(text.data(), text.size());
      decorator.update(text.data(), text.size(), at + 1, at + 1);
      auto middle = std::chrono::steady_clock::now();
      text.erase(text.begin() + at);
      decorator.replaceText({at, 1, 0});
      decorator.setSpans(spans, text.data(), text.size());
      decorator.update(text.data(), text.size(), at, at);
      auto end = std::chrono::steady_clock::now();
      typing += std::chrono::duration<double, std::milli>(middle - start).count();
      spansArrive += std::chrono::duration<double, std::milli>(end - middle).count();
    }
    std::printf("%zu units, %zu spans: keystroke (shift + hash + update) %.4f ms, delete + spans arrive + update %.4f ms\n", text.size(), spans.size() / kSpanStride, typing / rounds, spansArrive / rounds);
  }
}
