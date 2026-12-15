// UNVERIFIED: not compiled, never run (no Xcode here).
//
// TextKit 1 layout manager of the prose view and its own delegate. It reads
// the attributes MDWTextStorage writes and hides markers by layout only:
// hidden characters get null glyphs, a bullet marker gets the U+2022 glyph
// one for one, newlines of collapsed lines get zero advancement, and lines
// left with only collapsed characters get zero height. It draws code boxes,
// quote bars and thematic breaks behind the text.
#pragma once

#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface MDWLayoutManager : NSLayoutManager <NSLayoutManagerDelegate>
@end

NS_ASSUME_NONNULL_END
