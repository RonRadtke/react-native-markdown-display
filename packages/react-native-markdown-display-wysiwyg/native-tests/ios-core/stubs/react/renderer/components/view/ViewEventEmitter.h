#pragma once
#include <memory>
#include <react/renderer/core/Props.h>
namespace facebook::react {
class ViewEventEmitter {
 public:
  explicit ViewEventEmitter(int tag) : tag_(tag) {}
  virtual ~ViewEventEmitter() = default;
 private:
  int tag_;
};
using SharedViewEventEmitter = std::shared_ptr<const ViewEventEmitter>;
}  // namespace facebook::react
