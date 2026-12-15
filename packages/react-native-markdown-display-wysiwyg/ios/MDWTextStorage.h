// UNVERIFIED: not compiled, never run (no Xcode here).
//
// Text storage of the prose view: the exact markdown source, decorated with
// attributes only. Decoration never changes a character.
#pragma once

#import <UIKit/UIKit.h>

#include <cstdint>
#include <vector>

#include "MDWDecorationCore.h"

NS_ASSUME_NONNULL_BEGIN

/// @1 hidden, @2 hidden and its line collapses. Read by MDWLayoutManager.
extern NSAttributedStringKey const MDWHiddenAttributeName;
/// @YES on a `-`, `*` or `+` list marker that is drawn as U+2022.
extern NSAttributedStringKey const MDWBulletAttributeName;
/// @YES on code block lines: a box is drawn behind them.
extern NSAttributedStringKey const MDWCodeBlockAttributeName;
/// @YES on a thematic break: a line is drawn while it is hidden.
extern NSAttributedStringKey const MDWRuleAttributeName;
/// NSNumber quote depth on quote lines: one bar per level.
extern NSAttributedStringKey const MDWQuoteDepthAttributeName;

/// Indent per quote level; the bars sit inside it.
static const CGFloat MDWQuoteIndent = 12;

/// Colors and metrics from the component's props. Not changed after it is assigned to a storage.
@interface MDWTheme : NSObject
@property (nonatomic, strong) UIColor *textColor;
@property (nonatomic, strong) UIColor *syntaxColor;
@property (nonatomic, strong) UIColor *linkColor;
@property (nonatomic, strong) UIColor *codeBackgroundColor;
@property (nonatomic, strong) UIColor *quoteBarColor;
@property (nonatomic) CGFloat fontSize;
/// 0: the font's own line height.
@property (nonatomic) CGFloat lineHeight;
/// Font and color of undecorated text.
- (NSDictionary<NSAttributedStringKey, id> *)baseAttributes;
@end

/// NSTextStorage backed by an NSMutableAttributedString. Character edits shift
/// the last spans and plan (mdw::Decorator); `updateForSelection:` re-plans
/// and rewrites the attributes of the lines that changed.
@interface MDWTextStorage : NSTextStorage
/// Assigning restyles everything at the next update.
@property (nonatomic, strong) MDWTheme *theme;
/// The plan the attributes currently show, in offsets of the current text.
- (const mdw::Plan &)plan;
/// Spans for the current text; the caller checked spansHash. Applied at the next update.
- (void)setSpans:(std::vector<int32_t>)spans;
/// Re-plans for `selection` and applies the changed attributes. NSNotFound
/// (no caret, the view is not focused) reveals nothing.
- (void)updateForSelection:(NSRange)selection;
@end

NS_ASSUME_NONNULL_END
