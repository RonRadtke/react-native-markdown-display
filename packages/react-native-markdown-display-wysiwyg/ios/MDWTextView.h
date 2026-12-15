// UNVERIFIED: not compiled, never run (no Xcode here).
//
// UITextView on its own TextKit 1 stack (MDWTextStorage, MDWLayoutManager).
// The text is the markdown source; the view keeps the reveal invariant by
// re-planning the decoration on every selection change, snaps a caret out of
// hidden markers, keeps input traits that would rewrite the text off and
// pastes plain text only.
#pragma once

#import <UIKit/UIKit.h>

#include <cstdint>
#include <vector>

@class MDWTextView;
@class MDWTheme;
@class MDWTextStorage;

NS_ASSUME_NONNULL_BEGIN

/// What the view reports to its React Native component view.
@protocol MDWTextViewEvents <NSObject>
/// Committed text changed (never while marked text is pending).
- (void)textViewDidChangeMarkdown:(MDWTextView *)textView;
/// Selection changed, after snapping (never while marked text is pending).
- (void)textViewDidChangeMarkdownSelection:(MDWTextView *)textView;
- (void)textViewDidFocus:(MDWTextView *)textView;
- (void)textViewDidBlur:(MDWTextView *)textView;
/// Backspace with a collapsed caret at offset 0.
- (void)textViewDidBackspaceAtStart:(MDWTextView *)textView;
/// Height of the laid-out text, insets included, padding of the component excluded.
- (void)textView:(MDWTextView *)textView didChangeContentHeight:(CGFloat)height;
@end

@interface MDWTextView : UITextView
@property (nonatomic, weak, nullable) id<MDWTextViewEvents> events;
@property (nonatomic, readonly) MDWTextStorage *markdownStorage;
@property (nonatomic, copy, nullable) NSString *placeholder;
@property (nonatomic, strong, nullable) UIColor *placeholderColor;

- (instancetype)init NS_DESIGNATED_INITIALIZER;
- (instancetype)initWithFrame:(CGRect)frame textContainer:(nullable NSTextContainer *)textContainer NS_UNAVAILABLE;
- (nullable instancetype)initWithCoder:(NSCoder *)coder NS_UNAVAILABLE;

/// Sets the first text without an undo entry.
- (void)setInitialText:(NSString *)text;
/// Applies `text` as one replace of the differing middle, through UITextInput.
- (void)replaceWithText:(NSString *)text;
/// Spans for the current text (the caller checked spansHash).
- (void)setMarkdownSpans:(std::vector<int32_t>)spans;
- (void)setMarkdownTheme:(MDWTheme *)theme;
/// Selects `range` (clamped by the caller) and reports the snapped selection.
- (void)selectRange:(NSRange)range;
/// Re-plans the decoration for the current selection and reports the height.
- (void)refreshDecorations;
@end

NS_ASSUME_NONNULL_END
