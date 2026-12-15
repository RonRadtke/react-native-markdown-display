// MINIMAL STUB (Linux syntax check only).
#pragma once
#include <memory>
#include <string>
namespace facebook::react {
using Float = double;  // CGFloat on Apple platforms
using ComponentName = const char *;
class RawProps {};
class Props {
 public:
  using Shared = std::shared_ptr<const Props>;
  virtual ~Props() = default;
};
struct ComponentDescriptorProvider {
  const void *handle;
  ComponentName name;
};
template <typename DescriptorT>
ComponentDescriptorProvider concreteComponentDescriptorProvider() { return {nullptr, nullptr}; }
}  // namespace facebook::react
