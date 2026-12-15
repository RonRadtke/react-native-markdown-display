// MINIMAL STUB (Linux syntax check only), after React Native 0.84.1 React/Fabric/RCTConversions.h.
#pragma once
#import <UIKit/UIKit.h>
#include <string>
#include <react/renderer/graphics/Color.h>
inline NSString *RCTNSStringFromString(const std::string &string, const NSStringEncoding &encoding = NSUTF8StringEncoding)
{
  return [NSString stringWithCString:string.c_str() encoding:encoding];
}
UIColor *_Nullable RCTUIColorFromSharedColor(const facebook::react::SharedColor &sharedColor);
