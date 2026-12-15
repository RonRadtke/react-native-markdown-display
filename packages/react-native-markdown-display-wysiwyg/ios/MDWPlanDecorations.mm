// UNVERIFIED: not compiled (no Xcode here).
#import "MDWPlanDecorations.h"

static_assert(sizeof(unichar) == sizeof(uint16_t), "NSString code units are UTF-16");

std::vector<uint16_t> MDWTextUnits(NSString *text)
{
  std::vector<uint16_t> units(text.length);
  if (!units.empty()) {
    [text getCharacters:reinterpret_cast<unichar *>(units.data()) range:NSMakeRange(0, text.length)];
  }
  return units;
}

int32_t MDWTextHash(NSString *text)
{
  const std::vector<uint16_t> units = MDWTextUnits(text);
  return mdw::fnv1aUtf16(units.data(), units.size());
}

mdw::Plan MDWPlanDecorations(const std::vector<int32_t> &spans, NSString *text, NSRange selection)
{
  const std::vector<uint16_t> units = MDWTextUnits(text);
  return mdw::planDecorations(
      spans.data(),
      spans.size(),
      units.data(),
      units.size(),
      static_cast<int32_t>(selection.location),
      static_cast<int32_t>(NSMaxRange(selection)));
}
