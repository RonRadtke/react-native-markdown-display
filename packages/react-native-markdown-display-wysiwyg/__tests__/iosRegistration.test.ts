import {mkdtempSync, readdirSync, readFileSync, rmSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

const PACKAGE = join(__dirname, '..');
const COMPONENT = 'MarkdownProseView';

interface CodegenConfig {
    name: string;
    type: string;
    jsSrcsDir: string;
}

interface ThirdPartyComponentsGenerator {
    generateRCTThirdPartyComponents: (libraries: ReadonlyArray<{config: CodegenConfig; libraryPath: string}>, outputDir: string) => void;
}

describe('MarkdownProseView iOS registration', () => {
    test('the app codegen maps the component to its Fabric view class (else iOS falls back to MarkdownStyledTextInput)', () => {
        const {generateRCTThirdPartyComponents} = jest.requireActual<ThirdPartyComponentsGenerator>('react-native/scripts/codegen/generate-artifacts-executor/generateRCTThirdPartyComponents');
        const config: CodegenConfig = JSON.parse(readFileSync(join(PACKAGE, 'package.json'), 'utf8')).codegenConfig;
        const output = mkdtempSync(join(tmpdir(), 'mdw-ios-registration-'));
        const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);

        try {
            generateRCTThirdPartyComponents([{config, libraryPath: PACKAGE}], output);
            const provider = readFileSync(join(output, 'RCTThirdPartyComponentsProvider.mm'), 'utf8');
            const className = new RegExp(`@"${COMPONENT}": NSClassFromString\\(@"(\\w+)"\\)`).exec(provider)?.[1];
            const sources = readdirSync(join(PACKAGE, 'ios'))
                .filter(file => file.endsWith('.mm'))
                .map(file => readFileSync(join(PACKAGE, 'ios', file), 'utf8'))
                .join('\n');

            expect(className).toBe('MDWProseComponentView');
            expect(sources).toMatch(new RegExp(`@implementation ${className}\\b`));
        } finally {
            log.mockRestore();
            rmSync(output, {recursive: true, force: true});
        }
    });
});
