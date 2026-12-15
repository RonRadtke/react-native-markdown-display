// MINIMAL STUB (Linux syntax check only), after React Native 0.84.1 graphics/Color.h.
#pragma once
#include <cstdint>
namespace facebook::react {
class SharedColor {
 public:
  bool operator==(const SharedColor &other) const { return value_ == other.value_; }
  bool operator!=(const SharedColor &other) const { return value_ != other.value_; }
  operator bool() const { return value_ != 0; }
 private:
  int32_t value_{0};
};
}  // namespace facebook::react
