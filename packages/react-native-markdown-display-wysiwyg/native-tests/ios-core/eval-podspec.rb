# Evaluates the add-on podspec with cocoapods-core and React Native's own min_ios_version_supported /
# install_modules_dependencies (from the repository's node_modules), then lints it.
# Usage: ruby eval-podspec.rb ../../RNMarkdownWysiwyg.podspec (needs the cocoapods gem)
require 'cocoapods'
ENV['RCT_NEW_ARCH_ENABLED'] = '1'
require File.expand_path('../../../../node_modules/react-native/scripts/react_native_pods.rb', __dir__)
spec = Pod::Specification.from_file(ARGV[0])
puts spec.to_pretty_json
linter = Pod::Specification::Linter.new(spec)
linter.lint
linter.results.each { |r| puts "LINT #{r.type}: #{r.message}" }
puts "lint results: #{linter.results.count}"
