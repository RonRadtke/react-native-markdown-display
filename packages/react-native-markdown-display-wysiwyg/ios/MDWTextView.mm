// UNVERIFIED: not compiled, never run (no Xcode here). Unobserved UIKit
// behaviour this file relies on is marked UNVERIFIED where it is used.
#import "MDWTextView.h"

#import "MDWLayoutManager.h"
#import "MDWPlanDecorations.h"
#import "MDWTextStorage.h"

@interface MDWTextView () <UITextViewDelegate>
@end

@implementation MDWTextView {
  // UITextView does not retain a text storage it gets through its container.
  MDWTextStorage *_storage;
  MDWLayoutManager *_layout;
  UILabel *_placeholderLabel;
  NSRange _previousSelection;
  BOOL _snapping;
  CGFloat _reportedHeight;
  /// Between the end of a dictation recording and the insertion of its result.
  BOOL _dictationRecognizing;
}

- (instancetype)init
{
  MDWTextStorage *storage = [MDWTextStorage new];
  MDWLayoutManager *layout = [MDWLayoutManager new];
  NSTextContainer *container = [[NSTextContainer alloc] initWithSize:CGSizeMake(0, CGFLOAT_MAX)];
  container.widthTracksTextView = YES;
  container.lineFragmentPadding = 0;
  [layout addTextContainer:container];
  [storage addLayoutManager:layout];
  // A container with an NSLayoutManager makes this a TextKit 1 view; nothing
  // here touches textLayoutManager, which would not switch it back.
  if (self = [super initWithFrame:CGRectZero textContainer:container]) {
    _storage = storage;
    _layout = layout;
    _reportedHeight = -1;
    self.delegate = self;
    self.backgroundColor = UIColor.clearColor;
    self.textContainerInset = UIEdgeInsetsZero;
    self.scrollsToTop = NO;
    self.allowsEditingTextAttributes = NO;
    // What the user types must reach the value unchanged.
    self.smartQuotesType = UITextSmartQuotesTypeNo;
    self.smartDashesType = UITextSmartDashesTypeNo;
    self.smartInsertDeleteType = UITextSmartInsertDeleteTypeNo;
    _placeholderLabel = [UILabel new];
    _placeholderLabel.numberOfLines = 0;
    _placeholderLabel.hidden = YES;
    [self addSubview:_placeholderLabel];
    self.typingAttributes = _storage.theme.baseAttributes;
  }
  return self;
}

- (MDWTextStorage *)markdownStorage
{
  return _storage;
}

#pragma mark - Content from the component

- (void)setInitialText:(NSString *)text
{
  [_storage replaceCharactersInRange:NSMakeRange(0, _storage.length) withString:text];
  [self updatePlaceholder];
  [self refreshDecorations];
}

- (void)replaceWithText:(NSString *)text
{
  const std::vector<uint16_t> before = MDWTextUnits(_storage.string);
  const std::vector<uint16_t> after = MDWTextUnits(text);
  const mdw::Edit edit = mdw::minimalEdit(before.data(), before.size(), after.data(), after.size());
  if (edit.removed == 0 && edit.inserted == 0) {
    return;
  }
  NSString *middle = [text substringWithRange:NSMakeRange(static_cast<NSUInteger>(edit.at), static_cast<NSUInteger>(edit.inserted))];
  // Through UITextInput, so the keyboard and the undo stack see the change.
  // UNVERIFIED that replaceRange:withText: registers undo and that positions
  // count UTF-16 units (they do for NSRange-based selection on UITextView).
  UITextPosition *start = [self positionFromPosition:self.beginningOfDocument offset:edit.at];
  UITextPosition *end = start != nil ? [self positionFromPosition:start offset:edit.removed] : nil;
  UITextRange *range = end != nil ? [self textRangeFromPosition:start toPosition:end] : nil;
  if (range != nil) {
    [self replaceRange:range withText:middle];
  } else {
    [_storage replaceCharactersInRange:NSMakeRange(static_cast<NSUInteger>(edit.at), static_cast<NSUInteger>(edit.removed)) withString:middle];
    if (NSMaxRange(self.selectedRange) > _storage.length) {
      self.selectedRange = NSMakeRange(_storage.length, 0);
    }
  }
  [self updatePlaceholder];
}

- (void)setMarkdownSpans:(std::vector<int32_t>)spans
{
  [_storage setSpans:std::move(spans)];
  [self refreshDecorations];
}

- (void)setMarkdownTheme:(MDWTheme *)theme
{
  _storage.theme = theme;
  self.typingAttributes = theme.baseAttributes;
  [self updatePlaceholderStyle];
  [self refreshDecorations];
}

- (void)selectRange:(NSRange)range
{
  // UNVERIFIED whether UIKit calls textViewDidChangeSelection for a
  // programmatic change; the explicit call below is idempotent.
  self.selectedRange = range;
  [self selectionDidChange];
}

#pragma mark - Decoration

- (void)refreshDecorations
{
  // While marked text is pending the decoration keeps its last state, so the
  // composition is never restyled (UNVERIFIED that restyling would disturb it).
  // The same holds while a dictation is being recognized: React Native's
  // TextInput does not restyle then either (RCTBaseTextInputView.mm, "setting
  // the attributed string will kill the dictation"). This view only changes
  // attributes, which may be harmless; UNVERIFIED, so it is not risked.
  if (self.markedTextRange != nil || _dictationRecognizing) {
    return;
  }
  // Without focus there is no caret to keep visible: every marker is hidden.
  [_storage updateForSelection:self.isFirstResponder ? self.selectedRange : NSMakeRange(NSNotFound, 0)];
  [self reportContentHeight];
}

- (void)textDidChange
{
  [self updatePlaceholder];
  if (self.markedTextRange != nil) {
    return;
  }
  [self.events textViewDidChangeMarkdown:self];
  [self refreshDecorations];
}

// The caret must not rest inside hidden markers; after snapping, the markers
// the selection touches are revealed by the re-plan, so the characters next
// to the caret are always visible. A range selection is not snapped (handle
// drags), the re-plan reveals what it touches.
- (void)selectionDidChange
{
  if (_snapping || self.markedTextRange != nil || _dictationRecognizing) {
    return;
  }
  NSRange selection = self.selectedRange;
  if (selection.location != NSNotFound && selection.length == 0) {
    const int direction = selection.location > _previousSelection.location ? 1 : (selection.location < _previousSelection.location ? -1 : 0);
    const auto snapped = static_cast<NSUInteger>(mdw::snapCaret([_storage plan].hidden, static_cast<int32_t>(selection.location), direction));
    if (snapped != selection.location) {
      // UNVERIFIED: moving the caret during a drag may make the loupe jump.
      _snapping = YES;
      self.selectedRange = NSMakeRange(snapped, 0);
      _snapping = NO;
      selection = self.selectedRange;
    }
  }
  _previousSelection = selection;
  [self refreshDecorations];
  [self.events textViewDidChangeMarkdownSelection:self];
}

- (void)reportContentHeight
{
  if (self.bounds.size.width <= 0) {
    return;
  }
  [_layout ensureLayoutForTextContainer:self.textContainer];
  CGFloat height = CGRectGetMaxY([_layout usedRectForTextContainer:self.textContainer]);
  const CGRect extra = _layout.extraLineFragmentRect;
  if (!CGRectIsEmpty(extra)) {
    height = MAX(height, CGRectGetMaxY(extra));
  }
  // An empty view is as tall as its placeholder, as React Native's TextInput.
  if (!_placeholderLabel.hidden) {
    const CGFloat width = MAX(0, self.bounds.size.width - self.textContainerInset.left - self.textContainerInset.right);
    height = MAX(height, [_placeholderLabel sizeThatFits:CGSizeMake(width, CGFLOAT_MAX)].height);
  }
  height = ceil(height + self.textContainerInset.top + self.textContainerInset.bottom);
  if (height != _reportedHeight) {
    _reportedHeight = height;
    [self.events textView:self didChangeContentHeight:height];
  }
}

#pragma mark - Placeholder

- (void)setPlaceholder:(NSString *)placeholder
{
  _placeholder = [placeholder copy];
  [self updatePlaceholderStyle];
}

- (void)setPlaceholderColor:(UIColor *)placeholderColor
{
  _placeholderColor = placeholderColor;
  [self updatePlaceholderStyle];
}

- (void)updatePlaceholderStyle
{
  _placeholderLabel.text = _placeholder;
  _placeholderLabel.font = [UIFont systemFontOfSize:_storage.theme.fontSize];
  _placeholderLabel.textColor = _placeholderColor ?: _storage.theme.syntaxColor;
  [self updatePlaceholder];
  [self setNeedsLayout];
}

- (void)updatePlaceholder
{
  _placeholderLabel.hidden = _storage.length > 0 || _placeholder.length == 0;
}

- (void)layoutSubviews
{
  [super layoutSubviews];
  const UIEdgeInsets inset = self.textContainerInset;
  const CGFloat width = MAX(0, self.bounds.size.width - inset.left - inset.right);
  const CGSize size = [_placeholderLabel sizeThatFits:CGSizeMake(width, CGFLOAT_MAX)];
  _placeholderLabel.frame = CGRectMake(inset.left, inset.top, width, size.height);
  [self reportContentHeight];
}

#pragma mark - Input

// UNVERIFIED that the software keyboard calls deleteBackward with the caret at 0.
- (void)deleteBackward
{
  const NSRange selection = self.selectedRange;
  if (self.markedTextRange == nil && selection.location == 0 && selection.length == 0) {
    [self.events textViewDidBackspaceAtStart:self];
  }
  [super deleteBackward];
}

// Plain text only: rich pasteboard content would bring fonts and colors into
// a storage that holds markdown. The string itself is inserted unchanged.
- (void)paste:(id)sender
{
  NSString *plain = UIPasteboard.generalPasteboard.string;
  UITextRange *range = self.selectedTextRange;
  if (plain.length == 0 || range == nil) {
    return;
  }
  [self replaceRange:range withText:plain];
  // UNVERIFIED whether replaceRange:withText: reaches textViewDidChange; this call is idempotent.
  [self textDidChange];
}

- (void)unmarkText
{
  [super unmarkText];
  // Committed marked text: report and decorate once UIKit has finished the commit.
  __weak MDWTextView *weakSelf = self;
  dispatch_async(dispatch_get_main_queue(), ^{
    [weakSelf textDidChange];
    [weakSelf selectionDidChange];
  });
}

#pragma mark - Dictation

// The same two UITextInput hooks React Native's RCTUITextView uses to track a
// dictation in progress.
- (void)dictationRecordingDidEnd
{
  _dictationRecognizing = YES;
}

- (void)removeDictationResultPlaceholder:(id)placeholder willInsertResult:(BOOL)willInsertResult
{
  [super removeDictationResultPlaceholder:placeholder willInsertResult:willInsertResult];
  _dictationRecognizing = NO;
  // The result reaches textViewDidChange; without one, decorate the text as it is.
  if (!willInsertResult) {
    [self refreshDecorations];
  }
}

#pragma mark - UITextViewDelegate

- (void)textViewDidChange:(UITextView *)textView
{
  [self textDidChange];
}

- (void)textViewDidChangeSelection:(UITextView *)textView
{
  [self selectionDidChange];
}

- (void)textViewDidBeginEditing:(UITextView *)textView
{
  [self refreshDecorations];
  [self.events textViewDidFocus:self];
}

- (void)textViewDidEndEditing:(UITextView *)textView
{
  // A dictation that ended without its placeholder being removed must not keep the decoration frozen.
  _dictationRecognizing = NO;
  [self refreshDecorations];
  [self.events textViewDidBlur:self];
}

@end
