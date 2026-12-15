// UNVERIFIED: not compiled, never run (no Xcode here). The Fabric glue follows
// react-native-pager-view 10.0.3 (RNCPagerViewComponentView.mm) and
// react-native-enriched-html 1.3.0 (EnrichedTextInputView.mm); the generated
// headers are the app codegen's output for RNMarkdownWysiwygSpec, checked
// against @react-native/codegen 0.84.1 output.
#import "MDWProseComponentView.h"

#import <React/RCTConversions.h>
#import <react/renderer/components/RNMarkdownWysiwygSpec/ComponentDescriptors.h>
#import <react/renderer/components/RNMarkdownWysiwygSpec/EventEmitters.h>
#import <react/renderer/components/RNMarkdownWysiwygSpec/Props.h>
#import <react/renderer/components/RNMarkdownWysiwygSpec/RCTComponentViewHelpers.h>

#include <string>
#include <vector>

#import "MDWPlanDecorations.h"
#import "MDWTextStorage.h"
#import "MDWTextView.h"

using namespace facebook::react;

/// UTF-8 for an event; lone surrogates are replaced instead of dropping the whole text.
static std::string MDWStdString(NSString *string)
{
  NSData *data = [string dataUsingEncoding:NSUTF8StringEncoding allowLossyConversion:YES];
  return data.length == 0 ? std::string() : std::string(static_cast<const char *>(data.bytes), data.length);
}

/// The whole UTF-8 string: RCTNSStringFromString reads a C string and stops at the first U+0000.
static NSString *MDWNSString(const std::string &string)
{
  return [[NSString alloc] initWithBytes:string.data() length:string.size() encoding:NSUTF8StringEncoding] ?: @"";
}

static UIColor *MDWColor(const SharedColor &color, UIColor *fallback)
{
  return color ? (RCTUIColorFromSharedColor(color) ?: fallback) : fallback;
}

@interface MDWProseComponentView () <RCTMarkdownProseViewViewProtocol, MDWTextViewEvents>
@end

@implementation MDWProseComponentView {
  MDWTextView *_textView;
  BOOL _mounted;
  /// The text JS has: the last one reported, or the last one set by setValue.
  NSString *_lastText;
  /// Increases with every native text change reported to JS.
  int _eventCount;
  BOOL _applyingValue;
  /// The latest `spans` prop; applied once the text's hash equals `spansHash`.
  std::vector<int32_t> _pendingSpans;
  int32_t _pendingSpansHash;
  BOOL _hasPendingSpans;
  /// Commands that arrived while marked text was pending.
  NSString *_deferredValue;
  NSInteger _deferredValueEventCount;
  BOOL _hasDeferredSelection;
  NSInteger _deferredSelectionStart;
  NSInteger _deferredSelectionEnd;
  int _deferredSelectionEventCount;
  NSRange _reportedSelection;
  CGFloat _textHeight;
  CGFloat _reportedHeight;
}

+ (ComponentDescriptorProvider)componentDescriptorProvider
{
  return concreteComponentDescriptorProvider<MarkdownProseViewComponentDescriptor>();
}

+ (BOOL)shouldBeRecycled
{
  return NO;
}

- (instancetype)initWithFrame:(CGRect)frame
{
  if (self = [super initWithFrame:frame]) {
    static const auto defaultProps = std::make_shared<const MarkdownProseViewProps>();
    _props = defaultProps;
    _lastText = @"";
    _reportedSelection = NSMakeRange(NSNotFound, 0);
    _reportedHeight = -1;
    _textView = [MDWTextView new];
    _textView.events = self;
    self.contentView = _textView;
  }
  return self;
}

#pragma mark - Props

- (void)updateProps:(const Props::Shared &)props oldProps:(const Props::Shared &)oldProps
{
  const auto &oldViewProps = *std::static_pointer_cast<const MarkdownProseViewProps>(_props);
  const auto &newViewProps = *std::static_pointer_cast<const MarkdownProseViewProps>(props);
  const BOOL firstMount = !_mounted;
  _mounted = YES;

  if (firstMount || newViewProps.textColor != oldViewProps.textColor || newViewProps.syntaxColor != oldViewProps.syntaxColor ||
      newViewProps.linkColor != oldViewProps.linkColor || newViewProps.codeBackgroundColor != oldViewProps.codeBackgroundColor ||
      newViewProps.quoteBarColor != oldViewProps.quoteBarColor || newViewProps.fontSize != oldViewProps.fontSize ||
      newViewProps.lineHeight != oldViewProps.lineHeight) {
    MDWTheme *theme = [MDWTheme new];
    theme.textColor = MDWColor(newViewProps.textColor, theme.textColor);
    theme.syntaxColor = MDWColor(newViewProps.syntaxColor, theme.syntaxColor);
    theme.linkColor = MDWColor(newViewProps.linkColor, theme.linkColor);
    theme.codeBackgroundColor = MDWColor(newViewProps.codeBackgroundColor, theme.codeBackgroundColor);
    theme.quoteBarColor = MDWColor(newViewProps.quoteBarColor, theme.quoteBarColor);
    if (newViewProps.fontSize > 0) {
      theme.fontSize = newViewProps.fontSize;
    }
    theme.lineHeight = MAX(newViewProps.lineHeight, 0);
    [_textView setMarkdownTheme:theme];
  }

  // `text` is the initial text only; later values arrive through setValue.
  if (firstMount) {
    _lastText = MDWNSString(newViewProps.text);
    [_textView setInitialText:_lastText];
  }

  if (firstMount || newViewProps.spans != oldViewProps.spans || newViewProps.spansHash != oldViewProps.spansHash) {
    _pendingSpans.assign(newViewProps.spans.begin(), newViewProps.spans.end());
    _pendingSpansHash = newViewProps.spansHash;
    _hasPendingSpans = YES;
    [self applyPendingSpans];
  }

  if (firstMount || newViewProps.placeholder != oldViewProps.placeholder) {
    _textView.placeholder = RCTNSStringFromString(newViewProps.placeholder);
  }
  if (firstMount || newViewProps.placeholderTextColor != oldViewProps.placeholderTextColor) {
    _textView.placeholderColor = newViewProps.placeholderTextColor ? RCTUIColorFromSharedColor(newViewProps.placeholderTextColor) : nil;
  }
  if (firstMount || newViewProps.editable != oldViewProps.editable) {
    _textView.editable = newViewProps.editable;
  }

  BOOL traitsChanged = NO;
  if (firstMount || newViewProps.autoCorrect != oldViewProps.autoCorrect) {
    _textView.autocorrectionType = newViewProps.autoCorrect ? UITextAutocorrectionTypeDefault : UITextAutocorrectionTypeNo;
    traitsChanged = YES;
  }
  if (firstMount || newViewProps.autoCapitalize != oldViewProps.autoCapitalize) {
    const std::string &value = newViewProps.autoCapitalize;
    _textView.autocapitalizationType = value == "none" ? UITextAutocapitalizationTypeNone
        : value == "words"                             ? UITextAutocapitalizationTypeWords
        : value == "characters"                        ? UITextAutocapitalizationTypeAllCharacters
                                                       : UITextAutocapitalizationTypeSentences;
    traitsChanged = YES;
  }
  if (traitsChanged && _textView.isFirstResponder) {
    // UNVERIFIED that the keyboard picks up changed traits without refocusing.
    [_textView reloadInputViews];
  }

  // maxHeight is not read here: JS sets the frame height and UITextView scrolls past it.
  [super updateProps:props oldProps:oldProps];
}

- (void)updateLayoutMetrics:(const LayoutMetrics &)layoutMetrics oldLayoutMetrics:(const LayoutMetrics &)oldLayoutMetrics
{
  [super updateLayoutMetrics:layoutMetrics oldLayoutMetrics:oldLayoutMetrics];
  // Padding and border may have changed; a width change reaches the text view's layoutSubviews.
  [self emitContentHeight];
}

- (void)applyPendingSpans
{
  if (!_hasPendingSpans || _textView.markedTextRange != nil || MDWTextHash(_textView.markdownStorage.string) != _pendingSpansHash) {
    return;
  }
  _hasPendingSpans = NO;
  [_textView setMarkdownSpans:std::move(_pendingSpans)];
  _pendingSpans.clear();
}

#pragma mark - Commands

- (void)handleCommand:(const NSString *)commandName args:(const NSArray *)args
{
  RCTMarkdownProseViewHandleCommand(self, commandName, args);
}

- (void)setValue:(NSString *)text eventCount:(NSInteger)eventCount
{
  if (eventCount < _eventCount) {
    // JS has not seen a newer native edit yet; it gets that text through onMdChange.
    return;
  }
  if (_textView.markedTextRange != nil) {
    _deferredValue = [text copy];
    _deferredValueEventCount = eventCount;
    return;
  }
  // A value held back during a composition is older than this one; so is its
  // selection. JS follows this value with its own setSelection.
  _deferredValue = nil;
  _hasDeferredSelection = NO;
  [self applyValue:text];
}

- (void)applyValue:(NSString *)text
{
  _lastText = [text copy];
  // The replace moves the caret; JS follows a setValue with setSelection, so
  // that intermediate selection is not reported.
  _applyingValue = YES;
  [_textView replaceWithText:text];
  _applyingValue = NO;
  _reportedSelection = _textView.selectedRange;
  [self applyPendingSpans];
  [_textView refreshDecorations];
}

- (void)setSelection:(NSInteger)start end:(NSInteger)end
{
  if (_textView.markedTextRange != nil || _deferredValue != nil) {
    _hasDeferredSelection = YES;
    _deferredSelectionStart = start;
    _deferredSelectionEnd = end;
    _deferredSelectionEventCount = _eventCount;
    return;
  }
  _hasDeferredSelection = NO;
  [self applySelectionStart:start end:end];
}

- (void)applySelectionStart:(NSInteger)start end:(NSInteger)end
{
  const auto length = static_cast<NSInteger>(_textView.markdownStorage.length);
  const NSInteger from = MIN(MAX(MIN(start, end), 0), length);
  const NSInteger to = MIN(MAX(MAX(start, end), 0), length);
  const NSRange range = NSMakeRange(static_cast<NSUInteger>(from), static_cast<NSUInteger>(to - from));
  // Only a selection that snapping moved is reported back.
  _reportedSelection = range;
  [_textView selectRange:range];
}

- (void)focus
{
  [_textView becomeFirstResponder];
}

- (void)blur
{
  [_textView resignFirstResponder];
}

// Commands deferred during a composition run after it ends, unless a native edit made them stale.
- (void)scheduleDeferredCommands
{
  if (_deferredValue == nil && !_hasDeferredSelection) {
    return;
  }
  __weak MDWProseComponentView *weakSelf = self;
  dispatch_async(dispatch_get_main_queue(), ^{
    [weakSelf flushDeferredCommands];
  });
}

- (void)flushDeferredCommands
{
  if (_textView.markedTextRange != nil) {
    return;
  }
  if (_deferredValue != nil) {
    NSString *value = _deferredValue;
    _deferredValue = nil;
    if (_deferredValueEventCount >= _eventCount) {
      [self applyValue:value];
    } else {
      _hasDeferredSelection = NO;
    }
  }
  if (_hasDeferredSelection) {
    _hasDeferredSelection = NO;
    if (_deferredSelectionEventCount == _eventCount) {
      [self applySelectionStart:_deferredSelectionStart end:_deferredSelectionEnd];
    }
  }
}

#pragma mark - Events

- (std::shared_ptr<const MarkdownProseViewEventEmitter>)proseEventEmitter
{
  return std::static_pointer_cast<const MarkdownProseViewEventEmitter>(_eventEmitter);
}

- (void)emitTextIfChanged
{
  NSString *text = _textView.markdownStorage.string;
  if ([text isEqualToString:_lastText]) {
    return;
  }
  _lastText = [text copy];
  _eventCount += 1;
  if (const auto emitter = [self proseEventEmitter]) {
    MarkdownProseViewEventEmitter::OnMdChange event{};
    event.eventCount = _eventCount;
    event.text = MDWStdString(_lastText);
    emitter->onMdChange(event);
  }
}

- (void)emitContentHeight
{
  const CGFloat height = _textHeight + _layoutMetrics.contentInsets.top + _layoutMetrics.contentInsets.bottom;
  if (_textHeight <= 0 || height == _reportedHeight) {
    return;
  }
  _reportedHeight = height;
  if (const auto emitter = [self proseEventEmitter]) {
    MarkdownProseViewEventEmitter::OnMdContentSize event{};
    event.height = height;
    emitter->onMdContentSize(event);
  }
}

- (void)textViewDidChangeMarkdown:(MDWTextView *)textView
{
  [self emitTextIfChanged];
  [self applyPendingSpans];
  [self scheduleDeferredCommands];
}

- (void)textViewDidChangeMarkdownSelection:(MDWTextView *)textView
{
  // A text change reaches JS before the selection it produced, as with TextInput.
  [self emitTextIfChanged];
  [self scheduleDeferredCommands];
  const NSRange selection = textView.selectedRange;
  if (_applyingValue || NSEqualRanges(selection, _reportedSelection)) {
    return;
  }
  _reportedSelection = selection;
  if (const auto emitter = [self proseEventEmitter]) {
    MarkdownProseViewEventEmitter::OnMdSelection event{};
    event.start = static_cast<int>(selection.location);
    event.end = static_cast<int>(NSMaxRange(selection));
    event.target = static_cast<int>(self.tag);
    emitter->onMdSelection(event);
  }
}

- (void)textViewDidFocus:(MDWTextView *)textView
{
  if (const auto emitter = [self proseEventEmitter]) {
    MarkdownProseViewEventEmitter::OnMdFocus event{};
    event.target = static_cast<int>(self.tag);
    emitter->onMdFocus(event);
  }
}

- (void)textViewDidBlur:(MDWTextView *)textView
{
  if (const auto emitter = [self proseEventEmitter]) {
    MarkdownProseViewEventEmitter::OnMdBlur event{};
    event.target = static_cast<int>(self.tag);
    emitter->onMdBlur(event);
  }
}

- (void)textViewDidBackspaceAtStart:(MDWTextView *)textView
{
  if (const auto emitter = [self proseEventEmitter]) {
    MarkdownProseViewEventEmitter::OnMdBoundaryKey event{};
    event.key = "backspaceAtStart";
    emitter->onMdBoundaryKey(event);
  }
}

- (void)textView:(MDWTextView *)textView didChangeContentHeight:(CGFloat)height
{
  _textHeight = height;
  [self emitContentHeight];
}

@end

Class<RCTComponentViewProtocol> MarkdownProseViewCls(void)
{
  return MDWProseComponentView.class;
}
