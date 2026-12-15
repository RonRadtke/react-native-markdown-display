// MINIMAL STUB (Linux syntax check only).
#pragma once
#import <UIKit/UIKit.h>
#include <react/renderer/core/Props.h>
@protocol RCTComponentViewProtocol <NSObject>
+ (facebook::react::ComponentDescriptorProvider)componentDescriptorProvider;
@end
