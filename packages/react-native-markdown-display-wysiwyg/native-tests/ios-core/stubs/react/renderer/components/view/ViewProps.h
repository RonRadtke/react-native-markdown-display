#pragma once
#include <react/renderer/core/Props.h>
#include <react/renderer/core/PropsParserContext.h>
namespace facebook::react {
class ViewProps : public Props {};
using SharedViewProps = std::shared_ptr<const ViewProps>;
}  // namespace facebook::react
