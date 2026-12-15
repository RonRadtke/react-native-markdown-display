// MINIMAL STUB (Linux syntax check only), after React Native 0.84.1 RCTLog.h / RCTUtils.h.
#pragma once
#import <React/RCTDefines.h>
RCT_EXTERN void RCTLogErrorStub(NSString *format, ...);
#define RCTLogError(...) RCTLogErrorStub(__VA_ARGS__)
RCT_EXTERN BOOL RCTValidateTypeOfViewCommandArgument(NSObject *obj, id expectedClass, const NSString *expectedType, const NSString *componentName, const NSString *commandName, const NSString *argPos);
