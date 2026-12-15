// UNVERIFIED: not compiled, never run (no Xcode here). The decoration logic it
// calls (mdw::Decorator, MDWDecorationCore.cpp) is compiled and tested on Linux.
#import "MDWTextStorage.h"

#import "MDWPlanDecorations.h"

NSAttributedStringKey const MDWHiddenAttributeName = @"MDWHidden";
NSAttributedStringKey const MDWBulletAttributeName = @"MDWBullet";
NSAttributedStringKey const MDWCodeBlockAttributeName = @"MDWCodeBlock";
NSAttributedStringKey const MDWRuleAttributeName = @"MDWRule";
NSAttributedStringKey const MDWQuoteDepthAttributeName = @"MDWQuoteDepth";

// Heading sizes of the core's styled input (MarkdownStyledTextInput/style.ts), whose base size is 14.
static const CGFloat MDWHeadingSizes[7] = {0, 26, 22, 19, 17, 16, 15};
static const CGFloat MDWStyledInputBaseSize = 14;

@implementation MDWTheme

- (instancetype)init
{
  if (self = [super init]) {
    _textColor = UIColor.labelColor;
    _syntaxColor = UIColor.secondaryLabelColor;
    _linkColor = UIColor.linkColor;
    _codeBackgroundColor = UIColor.secondarySystemBackgroundColor;
    _quoteBarColor = UIColor.separatorColor;
    // React Native's default text size.
    _fontSize = 14;
  }
  return self;
}

- (NSDictionary<NSAttributedStringKey, id> *)baseAttributes
{
  return @{NSFontAttributeName : [UIFont systemFontOfSize:_fontSize], NSForegroundColorAttributeName : _textColor};
}

@end

@implementation MDWTextStorage {
  NSMutableAttributedString *_backing;
  mdw::Decorator _decorator;
  NSMutableDictionary<NSNumber *, NSDictionary<NSAttributedStringKey, id> *> *_attributeCache;
}

- (instancetype)init
{
  if (self = [super init]) {
    _backing = [NSMutableAttributedString new];
    _attributeCache = [NSMutableDictionary new];
    _theme = [MDWTheme new];
  }
  return self;
}

#pragma mark - NSTextStorage primitives

- (NSString *)string
{
  return _backing.string;
}

- (NSDictionary<NSAttributedStringKey, id> *)attributesAtIndex:(NSUInteger)location effectiveRange:(NSRangePointer)range
{
  return [_backing attributesAtIndex:location effectiveRange:range];
}

- (void)replaceCharactersInRange:(NSRange)range withString:(NSString *)string
{
  [self beginEditing];
  [_backing replaceCharactersInRange:range withString:string];
  _decorator.replaceText(
      {static_cast<int32_t>(range.location), static_cast<int32_t>(range.length), static_cast<int32_t>(string.length)});
  [self edited:NSTextStorageEditedCharacters | NSTextStorageEditedAttributes
               range:range
      changeInLength:static_cast<NSInteger>(string.length) - static_cast<NSInteger>(range.length)];
  [self endEditing];
}

- (void)setAttributes:(NSDictionary<NSAttributedStringKey, id> *)attributes range:(NSRange)range
{
  [self beginEditing];
  [_backing setAttributes:attributes range:range];
  [self edited:NSTextStorageEditedAttributes range:range changeInLength:0];
  [self endEditing];
}

- (void)processEditing
{
  if ((self.editedMask & NSTextStorageEditedCharacters) != 0) {
    // New characters copy attributes from their neighbour (typing attributes);
    // they must never start hidden or as a bullet. The next update styles them.
    const NSRange edited = NSIntersectionRange(self.editedRange, NSMakeRange(0, _backing.length));
    if (edited.length > 0) {
      [_backing removeAttribute:MDWHiddenAttributeName range:edited];
      [_backing removeAttribute:MDWBulletAttributeName range:edited];
      [_backing removeAttribute:MDWRuleAttributeName range:edited];
    }
  }
  [super processEditing];
}

#pragma mark - Decoration

- (const mdw::Plan &)plan
{
  return _decorator.plan();
}

- (void)setTheme:(MDWTheme *)theme
{
  _theme = theme;
  [_attributeCache removeAllObjects];
  _decorator.markAllDirty(_backing.length);
}

- (void)setSpans:(std::vector<int32_t>)spans
{
  const std::vector<uint16_t> units = MDWTextUnits(_backing.string);
  _decorator.setSpans(std::move(spans), units.data(), units.size());
}

- (void)updateForSelection:(NSRange)selection
{
  // No selection (NSNotFound): -1 touches no element, so every marker is hidden.
  const BOOL none = selection.location == NSNotFound;
  const std::vector<uint16_t> units = MDWTextUnits(_backing.string);
  const std::vector<mdw::StyleRun> runs = _decorator.update(
      units.data(),
      units.size(),
      none ? -1 : static_cast<int32_t>(selection.location),
      none ? -1 : static_cast<int32_t>(NSMaxRange(selection)));
  if (runs.empty()) {
    return;
  }
  [self beginEditing];
  for (const mdw::StyleRun &run : runs) {
    [self setAttributes:[self attributesForStyle:run.style]
                  range:NSMakeRange(static_cast<NSUInteger>(run.start), static_cast<NSUInteger>(run.end - run.start))];
  }
  [self endEditing];
}

- (UIFont *)fontForStyle:(const mdw::Style &)style
{
  const CGFloat size = style.heading > 0 ? _theme.fontSize * MDWHeadingSizes[style.heading] / MDWStyledInputBaseSize : _theme.fontSize;
  UIFont *font = (style.flags & mdw::kStyleMonospace) != 0
      ? ([UIFont fontWithName:@"Menlo" size:size] ?: [UIFont monospacedSystemFontOfSize:size weight:UIFontWeightRegular])
      : [UIFont systemFontOfSize:size];
  UIFontDescriptorSymbolicTraits traits = 0;
  if ((style.flags & (mdw::kStyleBold | mdw::kStyleListMarker)) != 0 || style.heading > 0) {
    traits |= UIFontDescriptorTraitBold;
  }
  if ((style.flags & mdw::kStyleItalic) != 0) {
    traits |= UIFontDescriptorTraitItalic;
  }
  if (traits != 0) {
    UIFontDescriptor *descriptor = [font.fontDescriptor fontDescriptorWithSymbolicTraits:font.fontDescriptor.symbolicTraits | traits];
    if (descriptor != nil) {
      font = [UIFont fontWithDescriptor:descriptor size:size];
    }
  }
  return font;
}

- (NSDictionary<NSAttributedStringKey, id> *)attributesForStyle:(const mdw::Style &)style
{
  NSNumber *key = @(style.key());
  NSDictionary<NSAttributedStringKey, id> *cached = _attributeCache[key];
  if (cached != nil) {
    return cached;
  }
  const uint32_t flags = style.flags;
  NSMutableDictionary<NSAttributedStringKey, id> *attributes = [NSMutableDictionary new];
  attributes[NSFontAttributeName] = [self fontForStyle:style];

  UIColor *color = _theme.textColor;
  if ((flags & (mdw::kStyleLink | mdw::kStyleListMarker)) != 0) {
    color = _theme.linkColor;
  }
  if ((flags & mdw::kStyleSyntax) != 0) {
    color = _theme.syntaxColor;
  }
  attributes[NSForegroundColorAttributeName] = color;
  if ((flags & mdw::kStyleUnderline) != 0) {
    attributes[NSUnderlineStyleAttributeName] = @(NSUnderlineStyleSingle);
  }
  if ((flags & mdw::kStyleStrikethrough) != 0) {
    attributes[NSStrikethroughStyleAttributeName] = @(NSUnderlineStyleSingle);
  }
  if ((flags & mdw::kStyleCodeBackground) != 0) {
    attributes[NSBackgroundColorAttributeName] = _theme.codeBackgroundColor;
  }
  if ((flags & mdw::kStyleHidden) != 0) {
    attributes[MDWHiddenAttributeName] = (flags & mdw::kStyleCollapseLine) != 0 ? @2 : @1;
  }
  if ((flags & mdw::kStyleBullet) != 0) {
    attributes[MDWBulletAttributeName] = @YES;
  }
  if ((flags & mdw::kStyleCodeBlock) != 0) {
    attributes[MDWCodeBlockAttributeName] = @YES;
  }
  if ((flags & mdw::kStyleRule) != 0) {
    attributes[MDWRuleAttributeName] = @YES;
  }
  if (style.quoteDepth > 0) {
    attributes[MDWQuoteDepthAttributeName] = @(style.quoteDepth);
  }

  // Quote and heading styles cover whole lines, so the paragraph style is uniform per line.
  NSMutableParagraphStyle *paragraph = [NSMutableParagraphStyle new];
  paragraph.firstLineHeadIndent = style.quoteDepth * MDWQuoteIndent;
  paragraph.headIndent = style.quoteDepth * MDWQuoteIndent;
  if (_theme.lineHeight > 0) {
    const CGFloat scale = style.heading > 0 ? MDWHeadingSizes[style.heading] / MDWStyledInputBaseSize : 1;
    paragraph.minimumLineHeight = _theme.lineHeight * scale;
    paragraph.maximumLineHeight = _theme.lineHeight * scale;
  }
  attributes[NSParagraphStyleAttributeName] = paragraph;

  NSDictionary<NSAttributedStringKey, id> *result = [attributes copy];
  _attributeCache[key] = result;
  return result;
}

@end
