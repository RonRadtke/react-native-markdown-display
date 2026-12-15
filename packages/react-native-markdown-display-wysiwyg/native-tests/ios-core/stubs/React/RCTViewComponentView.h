// MINIMAL STUB (Linux syntax check only), after React Native 0.84.1
// React/Fabric/Mounting/ComponentViews/View/RCTViewComponentView.h.
#pragma once
#import <UIKit/UIKit.h>
#import <React/RCTComponentViewProtocol.h>
#include <react/renderer/components/view/ViewEventEmitter.h>
#include <react/renderer/components/view/ViewProps.h>
#include <react/renderer/core/LayoutMetrics.h>
#include <react/renderer/core/Props.h>
NS_ASSUME_NONNULL_BEGIN
@interface RCTViewComponentView : UIView <RCTComponentViewProtocol> {
 @protected
  facebook::react::LayoutMetrics _layoutMetrics;
  facebook::react::SharedViewProps _props;
  facebook::react::SharedViewEventEmitter _eventEmitter;
}
@property (nonatomic, strong, nullable) UIView *contentView;
- (void)updateProps:(const facebook::react::Props::Shared &)props oldProps:(const facebook::react::Props::Shared &)oldProps NS_REQUIRES_SUPER;
- (void)updateLayoutMetrics:(const facebook::react::LayoutMetrics &)layoutMetrics oldLayoutMetrics:(const facebook::react::LayoutMetrics &)oldLayoutMetrics NS_REQUIRES_SUPER;
- (void)handleCommand:(const NSString *)commandName args:(const NSArray *)args;
@end
NS_ASSUME_NONNULL_END
