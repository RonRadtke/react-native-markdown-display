// MINIMAL STUB (Linux syntax check only), after React Native 0.84.1 LayoutMetrics.h.
#pragma once
#include <react/renderer/core/Props.h>
namespace facebook::react {
struct EdgeInsets { Float left{0}; Float top{0}; Float right{0}; Float bottom{0}; };
struct LayoutMetrics { EdgeInsets contentInsets{}; EdgeInsets borderWidth{}; };
}  // namespace facebook::react
