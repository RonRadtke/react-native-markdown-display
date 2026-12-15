// MINIMAL STUB for a Linux syntax check only. Declarations written by hand after
// Apple's UIKit/CoreGraphics headers and documentation; only what the add-on
// uses, NOT the SDK.
#pragma once
#import <Foundation/Foundation.h>
typedef struct CGPoint { CGFloat x, y; } CGPoint;
typedef struct CGSize { CGFloat width, height; } CGSize;
typedef struct CGRect { CGPoint origin; CGSize size; } CGRect;
typedef uint16_t CGGlyph;
typedef struct CGContext *CGContextRef;
extern const CGRect CGRectNull;
extern const CGRect CGRectZero;
#define CGFLOAT_MAX 1.79769313486231570e+308
CGRect CGRectMake(CGFloat x, CGFloat y, CGFloat w, CGFloat h);
CGSize CGSizeMake(CGFloat w, CGFloat h);
CGRect CGRectUnion(CGRect a, CGRect b);
bool CGRectIsNull(CGRect r);
bool CGRectIsEmpty(CGRect r);
CGFloat CGRectGetMaxY(CGRect r);
CGFloat CGRectGetMidY(CGRect r);
typedef struct UIEdgeInsets { CGFloat top, left, bottom, right; } UIEdgeInsets;
extern const UIEdgeInsets UIEdgeInsetsZero;
void UIRectFill(CGRect rect);

@interface UIColor : NSObject <NSCopying>
@property (class, readonly) UIColor *labelColor;
@property (class, readonly) UIColor *secondaryLabelColor;
@property (class, readonly) UIColor *linkColor;
@property (class, readonly) UIColor *secondarySystemBackgroundColor;
@property (class, readonly) UIColor *separatorColor;
@property (class, readonly) UIColor *clearColor;
- (void)setFill;
@end

typedef uint32_t UIFontDescriptorSymbolicTraits;
static const UIFontDescriptorSymbolicTraits UIFontDescriptorTraitItalic = 1u << 0;
static const UIFontDescriptorSymbolicTraits UIFontDescriptorTraitBold = 1u << 1;
@interface UIFontDescriptor : NSObject <NSCopying>
@property (readonly) UIFontDescriptorSymbolicTraits symbolicTraits;
- (nullable UIFontDescriptor *)fontDescriptorWithSymbolicTraits:(UIFontDescriptorSymbolicTraits)symbolicTraits;
@end
typedef CGFloat UIFontWeight;
extern const UIFontWeight UIFontWeightRegular;
@interface UIFont : NSObject <NSCopying>
+ (UIFont *)systemFontOfSize:(CGFloat)fontSize;
+ (nullable UIFont *)fontWithName:(NSString *)fontName size:(CGFloat)fontSize;
+ (UIFont *)monospacedSystemFontOfSize:(CGFloat)fontSize weight:(UIFontWeight)weight;
+ (UIFont *)fontWithDescriptor:(UIFontDescriptor *)descriptor size:(CGFloat)pointSize;
@property (nonatomic, readonly) UIFontDescriptor *fontDescriptor;
@property (nonatomic, readonly) CGFloat lineHeight;
@end

extern const NSAttributedStringKey NSFontAttributeName;
extern const NSAttributedStringKey NSParagraphStyleAttributeName;
extern const NSAttributedStringKey NSForegroundColorAttributeName;
extern const NSAttributedStringKey NSBackgroundColorAttributeName;
extern const NSAttributedStringKey NSUnderlineStyleAttributeName;
extern const NSAttributedStringKey NSStrikethroughStyleAttributeName;
typedef NS_OPTIONS(NSInteger, NSUnderlineStyle) { NSUnderlineStyleNone = 0x00, NSUnderlineStyleSingle = 0x01 };

@interface NSParagraphStyle : NSObject <NSCopying>
@end
@interface NSMutableParagraphStyle : NSParagraphStyle
@property (nonatomic) CGFloat firstLineHeadIndent;
@property (nonatomic) CGFloat headIndent;
@property (nonatomic) CGFloat minimumLineHeight;
@property (nonatomic) CGFloat maximumLineHeight;
@end

@class NSLayoutManager, NSTextContainer;
typedef NS_OPTIONS(NSUInteger, NSTextStorageEditActions) { NSTextStorageEditedAttributes = (1 << 0), NSTextStorageEditedCharacters = (1 << 1) };
@interface NSTextStorage : NSMutableAttributedString
@property (readonly) NSTextStorageEditActions editedMask;
@property (readonly) NSRange editedRange;
- (void)addLayoutManager:(NSLayoutManager *)aLayoutManager;
- (void)edited:(NSTextStorageEditActions)editedMask range:(NSRange)editedRange changeInLength:(NSInteger)delta;
- (void)processEditing;
@end

@interface NSTextContainer : NSObject
- (instancetype)initWithSize:(CGSize)size;
@property (nonatomic) CGSize size;
@property (nonatomic) BOOL widthTracksTextView;
@property (nonatomic) CGFloat lineFragmentPadding;
@end

typedef NS_OPTIONS(NSInteger, NSGlyphProperty) {
  NSGlyphPropertyNull = (1 << 0),
  NSGlyphPropertyControlCharacter = (1 << 1),
  NSGlyphPropertyElastic = (1 << 2),
  NSGlyphPropertyNonBaseCharacter = (1 << 3)
};
typedef NS_OPTIONS(NSInteger, NSControlCharacterAction) {
  NSControlCharacterActionZeroAdvancement = (1 << 0),
  NSControlCharacterActionWhitespace = (1 << 1),
  NSControlCharacterActionHorizontalTab = (1 << 2),
  NSControlCharacterActionLineBreak = (1 << 3),
  NSControlCharacterActionParagraphBreak = (1 << 4),
  NSControlCharacterActionContainerBreak = (1 << 5)
};
@protocol NSLayoutManagerDelegate <NSObject>
@optional
- (NSUInteger)layoutManager:(NSLayoutManager *)layoutManager shouldGenerateGlyphs:(const CGGlyph *)glyphs properties:(const NSGlyphProperty *)props characterIndexes:(const NSUInteger *)charIndexes font:(UIFont *)aFont forGlyphRange:(NSRange)glyphRange;
- (NSControlCharacterAction)layoutManager:(NSLayoutManager *)layoutManager shouldUseAction:(NSControlCharacterAction)action forControlCharacterAtIndex:(NSUInteger)charIndex;
- (BOOL)layoutManager:(NSLayoutManager *)layoutManager shouldSetLineFragmentRect:(inout CGRect *)lineFragmentRect lineFragmentUsedRect:(inout CGRect *)lineFragmentUsedRect baselineOffset:(inout CGFloat *)baselineOffset inTextContainer:(NSTextContainer *)textContainer forGlyphRange:(NSRange)glyphRange;
@end
@interface NSLayoutManager : NSObject
@property (nullable, weak) id<NSLayoutManagerDelegate> delegate;
@property (nullable, assign, readonly) NSTextStorage *textStorage;
@property (readonly, copy) NSArray<NSTextContainer *> *textContainers;
@property (readonly) CGRect extraLineFragmentRect;
- (void)addTextContainer:(NSTextContainer *)container;
- (void)setGlyphs:(const CGGlyph *)glyphs properties:(const NSGlyphProperty *)props characterIndexes:(const NSUInteger *)charIndexes font:(UIFont *)aFont forGlyphRange:(NSRange)glyphRange;
- (NSRange)characterRangeForGlyphRange:(NSRange)glyphRange actualGlyphRange:(nullable NSRangePointer)actualGlyphRange;
- (NSRange)glyphRangeForCharacterRange:(NSRange)charRange actualCharacterRange:(nullable NSRangePointer)actualCharRange;
- (void)enumerateLineFragmentsForGlyphRange:(NSRange)glyphRange usingBlock:(void (^)(CGRect rect, CGRect usedRect, NSTextContainer *textContainer, NSRange glyphRange, BOOL *stop))block;
- (void)ensureLayoutForTextContainer:(NSTextContainer *)container;
- (CGRect)usedRectForTextContainer:(NSTextContainer *)container;
- (void)drawBackgroundForGlyphRange:(NSRange)glyphsToShow atPoint:(CGPoint)origin;
@end

@interface UIBezierPath : NSObject
+ (instancetype)bezierPathWithRoundedRect:(CGRect)rect cornerRadius:(CGFloat)cornerRadius;
- (void)fill;
@end

@interface UIResponder : NSObject
- (BOOL)becomeFirstResponder;
- (BOOL)resignFirstResponder;
@property (nonatomic, readonly) BOOL isFirstResponder;
- (void)reloadInputViews;
@end
@interface UIView : UIResponder
- (instancetype)initWithFrame:(CGRect)frame;
- (nullable instancetype)initWithCoder:(NSCoder *)coder;
@property (nonatomic) CGRect frame;
@property (nonatomic) CGRect bounds;
@property (nonatomic) NSInteger tag;
@property (nonatomic, getter=isHidden) BOOL hidden;
@property (nullable, nonatomic, copy) UIColor *backgroundColor;
- (void)addSubview:(UIView *)view;
- (void)setNeedsLayout;
- (void)layoutSubviews;
- (CGSize)sizeThatFits:(CGSize)size;
@end
@interface UILabel : UIView
@property (nullable, nonatomic, copy) NSString *text;
@property (null_resettable, nonatomic, strong) UIFont *font;
@property (null_resettable, nonatomic, strong) UIColor *textColor;
@property (nonatomic) NSInteger numberOfLines;
@end
@interface UIScrollView : UIView
@property (nonatomic) BOOL scrollsToTop;
@end

@interface UITextPosition : NSObject
@end
@interface UITextRange : NSObject
@end
typedef NS_ENUM(NSInteger, UITextAutocapitalizationType) { UITextAutocapitalizationTypeNone, UITextAutocapitalizationTypeWords, UITextAutocapitalizationTypeSentences, UITextAutocapitalizationTypeAllCharacters };
typedef NS_ENUM(NSInteger, UITextAutocorrectionType) { UITextAutocorrectionTypeDefault, UITextAutocorrectionTypeNo, UITextAutocorrectionTypeYes };
typedef NS_ENUM(NSInteger, UITextSmartQuotesType) { UITextSmartQuotesTypeDefault, UITextSmartQuotesTypeNo, UITextSmartQuotesTypeYes };
typedef NS_ENUM(NSInteger, UITextSmartDashesType) { UITextSmartDashesTypeDefault, UITextSmartDashesTypeNo, UITextSmartDashesTypeYes };
typedef NS_ENUM(NSInteger, UITextSmartInsertDeleteType) { UITextSmartInsertDeleteTypeDefault, UITextSmartInsertDeleteTypeNo, UITextSmartInsertDeleteTypeYes };
@protocol UITextViewDelegate;
@interface UITextView : UIScrollView
- (instancetype)initWithFrame:(CGRect)frame textContainer:(nullable NSTextContainer *)textContainer NS_DESIGNATED_INITIALIZER;
- (nullable instancetype)initWithCoder:(NSCoder *)coder NS_DESIGNATED_INITIALIZER;
@property (nullable, nonatomic, weak) id<UITextViewDelegate> delegate;
- (void)dictationRecordingDidEnd;
- (void)removeDictationResultPlaceholder:(id)placeholder willInsertResult:(BOOL)willInsertResult;
@property (nonatomic) NSRange selectedRange;
@property (nonatomic, getter=isEditable) BOOL editable;
@property (nonatomic) BOOL allowsEditingTextAttributes;
@property (nonatomic, copy) NSDictionary<NSAttributedStringKey, id> *typingAttributes;
@property (nonatomic) UIEdgeInsets textContainerInset;
@property (nonatomic, readonly) NSTextContainer *textContainer;
@property (nonatomic, readonly) NSLayoutManager *layoutManager;
@property (nonatomic, readonly, strong) NSTextStorage *textStorage;
@property (nonatomic) UITextAutocapitalizationType autocapitalizationType;
@property (nonatomic) UITextAutocorrectionType autocorrectionType;
@property (nonatomic) UITextSmartQuotesType smartQuotesType;
@property (nonatomic) UITextSmartDashesType smartDashesType;
@property (nonatomic) UITextSmartInsertDeleteType smartInsertDeleteType;
@property (nullable, readwrite, copy) UITextRange *selectedTextRange;
@property (nullable, nonatomic, readonly) UITextRange *markedTextRange;
@property (nonatomic, readonly) UITextPosition *beginningOfDocument;
- (nullable UITextPosition *)positionFromPosition:(UITextPosition *)position offset:(NSInteger)offset;
- (nullable UITextRange *)textRangeFromPosition:(UITextPosition *)fromPosition toPosition:(UITextPosition *)toPosition;
- (void)replaceRange:(UITextRange *)range withText:(NSString *)text;
- (void)unmarkText;
- (void)deleteBackward;
- (void)paste:(nullable id)sender;
@end
@protocol UITextViewDelegate <NSObject>
@optional
- (void)textViewDidBeginEditing:(UITextView *)textView;
- (void)textViewDidEndEditing:(UITextView *)textView;
- (void)textViewDidChange:(UITextView *)textView;
- (void)textViewDidChangeSelection:(UITextView *)textView;
@end
@interface UIPasteboard : NSObject
@property (class, nonatomic, readonly) UIPasteboard *generalPasteboard;
@property (nullable, nonatomic, copy) NSString *string;
@end
