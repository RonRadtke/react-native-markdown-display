// MINIMAL STUB for a Linux syntax check only (not the SDK).
#pragma once
#import <UIKit/UIKit.h>
typedef const struct __CTFont *CTFontRef;
bool CTFontGetGlyphsForCharacters(CTFontRef font, const UniChar characters[], CGGlyph glyphs[], long count);
