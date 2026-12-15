// UNVERIFIED: not compiled, never run (no Xcode here). API names and
// signatures follow Apple's UIKit documentation for NSLayoutManager and
// NSLayoutManagerDelegate (iOS 7+, shouldSetLineFragmentRect iOS 9+). How
// UITextView places the caret, handles and marked text next to null glyphs and
// collapsed lines has not been observed.
#import "MDWLayoutManager.h"

#import <CoreText/CoreText.h>

#include <vector>

#import "MDWTextStorage.h"

static BOOL MDWIsLineBreak(unichar character)
{
  return character == '\n' || character == '\r';
}

@implementation MDWLayoutManager

- (instancetype)init
{
  if (self = [super init]) {
    self.delegate = self;
  }
  return self;
}

#pragma mark - Hiding by layout

// Hidden characters get null glyphs: no space, not drawn, still in the string.
// A bullet marker keeps its character and gets the glyph of U+2022 instead,
// one glyph for one character. Control characters keep their glyph; their
// action decides below.
- (NSUInteger)layoutManager:(NSLayoutManager *)layoutManager
       shouldGenerateGlyphs:(const CGGlyph *)glyphs
                 properties:(const NSGlyphProperty *)properties
           characterIndexes:(const NSUInteger *)characterIndexes
                       font:(UIFont *)font
              forGlyphRange:(NSRange)glyphRange
{
  NSTextStorage *storage = layoutManager.textStorage;
  std::vector<CGGlyph> newGlyphs(glyphs, glyphs + glyphRange.length);
  std::vector<NSGlyphProperty> newProperties(properties, properties + glyphRange.length);
  NSDictionary<NSAttributedStringKey, id> *attributes = nil;
  NSRange attributesRange = NSMakeRange(0, 0);
  CGGlyph bulletGlyph = 0;
  BOOL bulletLooked = NO;
  BOOL changed = NO;

  for (NSUInteger index = 0; index < glyphRange.length; index += 1) {
    const NSUInteger character = characterIndexes[index];
    if (attributes == nil || !NSLocationInRange(character, attributesRange)) {
      attributes = [storage attributesAtIndex:character effectiveRange:&attributesRange];
    }
    if (attributes[MDWHiddenAttributeName] != nil) {
      if ((newProperties[index] & NSGlyphPropertyControlCharacter) == 0) {
        newProperties[index] = NSGlyphPropertyNull;
        changed = YES;
      }
    } else if (attributes[MDWBulletAttributeName] != nil) {
      if (!bulletLooked) {
        bulletLooked = YES;
        const UniChar bullet = 0x2022;
        // UNVERIFIED: a font without U+2022 keeps the marker character.
        if (!CTFontGetGlyphsForCharacters((__bridge CTFontRef)font, &bullet, &bulletGlyph, 1)) {
          bulletGlyph = 0;
        }
      }
      if (bulletGlyph != 0) {
        newGlyphs[index] = bulletGlyph;
        changed = YES;
      }
    }
  }
  if (!changed) {
    return 0;
  }
  [layoutManager setGlyphs:newGlyphs.data()
                properties:newProperties.data()
          characterIndexes:characterIndexes
                      font:font
             forGlyphRange:glyphRange];
  return glyphRange.length;
}

// A hidden newline of a collapsing range (fence opener, setext underline) is
// filtered out of layout. UNVERIFIED that the typesetter then continues the
// next line on the same line fragment; the line fragment hook below collapses
// the line in either case.
- (NSControlCharacterAction)layoutManager:(NSLayoutManager *)layoutManager
                          shouldUseAction:(NSControlCharacterAction)action
               forControlCharacterAtIndex:(NSUInteger)characterIndex
{
  NSNumber *hidden = [layoutManager.textStorage attribute:MDWHiddenAttributeName atIndex:characterIndex effectiveRange:NULL];
  return hidden.integerValue == 2 ? NSControlCharacterActionZeroAdvancement : action;
}

// A line fragment whose characters are all hidden with collapse (a closing
// fence, or an opening fence whose newline still broke the line) takes no
// height. A visible line break at its end does not count.
- (BOOL)layoutManager:(NSLayoutManager *)layoutManager
    shouldSetLineFragmentRect:(inout CGRect *)lineFragmentRect
         lineFragmentUsedRect:(inout CGRect *)lineFragmentUsedRect
               baselineOffset:(inout CGFloat *)baselineOffset
              inTextContainer:(NSTextContainer *)textContainer
                forGlyphRange:(NSRange)glyphRange
{
  NSTextStorage *storage = layoutManager.textStorage;
  NSString *string = storage.string;
  const NSRange characters = [layoutManager characterRangeForGlyphRange:glyphRange actualGlyphRange:NULL];
  NSUInteger end = NSMaxRange(characters);
  while (end > characters.location && MDWIsLineBreak([string characterAtIndex:end - 1]) &&
         [[storage attribute:MDWHiddenAttributeName atIndex:end - 1 effectiveRange:NULL] integerValue] != 2) {
    end -= 1;
  }
  if (end == characters.location) {
    return NO;
  }
  NSRange collapsed;
  NSNumber *hidden = [storage attribute:MDWHiddenAttributeName
                                atIndex:characters.location
                  longestEffectiveRange:&collapsed
                                inRange:NSMakeRange(characters.location, end - characters.location)];
  if (hidden.integerValue != 2 || NSMaxRange(collapsed) < end) {
    return NO;
  }
  lineFragmentRect->size.height = 0;
  lineFragmentUsedRect->size.height = 0;
  *baselineOffset = 0;
  return YES;
}

#pragma mark - Block decorations

- (CGRect)mdw_lineFragmentsOfCharacterRange:(NSRange)range
{
  const NSRange glyphs = [self glyphRangeForCharacterRange:range actualCharacterRange:NULL];
  __block CGRect area = CGRectNull;
  [self enumerateLineFragmentsForGlyphRange:glyphs
                                 usingBlock:^(CGRect rect, CGRect usedRect, NSTextContainer *container, NSRange lineGlyphs, BOOL *stop) {
                                   if (rect.size.height > 0) {
                                     area = CGRectUnion(area, rect);
                                   }
                                 }];
  return area;
}

- (void)drawBackgroundForGlyphRange:(NSRange)glyphsToShow atPoint:(CGPoint)origin
{
  MDWTheme *theme = ((MDWTextStorage *)self.textStorage).theme;
  NSTextStorage *storage = self.textStorage;
  const NSRange characters = [self characterRangeForGlyphRange:glyphsToShow actualGlyphRange:NULL];
  const CGFloat width = self.textContainers.firstObject.size.width;

  // Code blocks: one rounded box over the lines of each block.
  [storage enumerateAttribute:MDWCodeBlockAttributeName
                      inRange:characters
                      options:0
                   usingBlock:^(id value, NSRange range, BOOL *stop) {
                     CGRect box = value != nil ? [self mdw_lineFragmentsOfCharacterRange:range] : CGRectNull;
                     if (CGRectIsNull(box)) {
                       return;
                     }
                     box = CGRectMake(origin.x, origin.y + box.origin.y, width, box.size.height);
                     [theme.codeBackgroundColor setFill];
                     [[UIBezierPath bezierPathWithRoundedRect:box cornerRadius:4] fill];
                   }];

  // Quotes: one bar per level, inside the paragraph indent.
  [storage enumerateAttribute:MDWQuoteDepthAttributeName
                      inRange:characters
                      options:0
                   usingBlock:^(NSNumber *depth, NSRange range, BOOL *stop) {
                     const CGRect lines = depth != nil ? [self mdw_lineFragmentsOfCharacterRange:range] : CGRectNull;
                     if (CGRectIsNull(lines)) {
                       return;
                     }
                     [theme.quoteBarColor setFill];
                     for (NSInteger level = 0; level < depth.integerValue; level += 1) {
                       UIRectFill(CGRectMake(origin.x + level * MDWQuoteIndent + 2, origin.y + lines.origin.y, 3, lines.size.height));
                     }
                   }];

  // Thematic breaks: a hairline while the source is hidden.
  [storage enumerateAttribute:MDWRuleAttributeName
                      inRange:characters
                      options:0
                   usingBlock:^(id value, NSRange range, BOOL *stop) {
                     if (value == nil || [storage attribute:MDWHiddenAttributeName atIndex:range.location effectiveRange:NULL] == nil) {
                       return;
                     }
                     const CGRect line = [self mdw_lineFragmentsOfCharacterRange:range];
                     if (CGRectIsNull(line)) {
                       return;
                     }
                     [theme.syntaxColor setFill];
                     UIRectFill(CGRectMake(origin.x, origin.y + CGRectGetMidY(line) - 0.5, width, 1));
                   }];

  // Attribute backgrounds (inline code) on top of the boxes.
  [super drawBackgroundForGlyphRange:glyphsToShow atPoint:origin];
}

@end
