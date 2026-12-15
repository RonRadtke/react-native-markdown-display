// Writes the RNMarkdownWysiwygSpec headers that an app's codegen generates for the add-on (Props.h, EventEmitters.h,
// ComponentDescriptors.h, RCTComponentViewHelpers.h), with the repository's @react-native/codegen from the component
// spec ../../src/native/MarkdownProseViewNativeComponent.ts, so syntax-check.sh checks against the current spec.
// ShadowNodes.h stays a minimal stub in stubs/: the generated one pulls in the whole Fabric renderer.
// Usage: node codegen-headers.js <outDir> (writes <outDir>/react/renderer/components/RNMarkdownWysiwygSpec/*.h)
'use strict';
const fs = require('fs');
const path = require('path');
const {combineSchemas} = require('@react-native/codegen/lib/cli/combine/combine-js-to-schema');

const LIBRARY = 'RNMarkdownWysiwygSpec';
const PREFIX = `react/renderer/components/${LIBRARY}/`;
const schema = combineSchemas([path.join(__dirname, '../../src/native/MarkdownProseViewNativeComponent.ts')], LIBRARY);
const out = path.join(process.argv[2], PREFIX);
fs.mkdirSync(out, {recursive: true});
for (const generator of ['GeneratePropsH', 'GenerateEventEmitterH', 'GenerateComponentDescriptorH', 'GenerateComponentHObjCpp']) {
    const {generate} = require(`@react-native/codegen/lib/generators/components/${generator}`);
    for (const [name, content] of generate(LIBRARY, schema, '', false, PREFIX)) fs.writeFileSync(path.join(out, name), content);
}
