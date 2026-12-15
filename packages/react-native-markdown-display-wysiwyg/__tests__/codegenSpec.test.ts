import {transformFileSync} from '@babel/core';
import {join} from 'path';

const SPEC = join(__dirname, '../src/native/MarkdownProseViewNativeComponent.ts');
const PROPS = ['text', 'spans', 'spansHash', 'textColor', 'syntaxColor', 'linkColor', 'codeBackgroundColor', 'quoteBarColor', 'fontSize', 'lineHeight', 'placeholder', 'placeholderTextColor', 'editable', 'autoCorrect', 'autoCapitalize', 'maxHeight'];
const EVENTS = ['onMdChange', 'onMdSelection', 'onMdContentSize', 'onMdFocus', 'onMdBlur', 'onMdBoundaryKey'];
const COMMANDS = ['setValue', 'setSelection', 'focus', 'blur'];

interface NamedShape {
    name: string;
}

interface ComponentSchema {
    commands: NamedShape[];
    events: NamedShape[];
    props: NamedShape[];
}

describe('MarkdownProseView codegen spec', () => {
    test('the codegen TypeScript parser (what the app build runs) reads the component', () => {
        const {combineSchemas} = jest.requireActual('@react-native/codegen/lib/cli/combine/combine-js-to-schema');
        const component: ComponentSchema = combineSchemas([SPEC], 'RNMarkdownWysiwygSpec').modules.MarkdownProseView.components.MarkdownProseView;

        expect(component.props.map(prop => prop.name)).toEqual(PROPS);
        expect(component.events.map(event => event.name)).toEqual(EVENTS);
        expect(component.commands.map(command => command.name)).toEqual(COMMANDS);
    });

    test('the React Native babel preset turns it into a static view config and commands (what Metro runs)', () => {
        const code = transformFileSync(SPEC, {babelrc: false, configFile: join(__dirname, '../../../babel.config.js')})?.code ?? '';

        expect(code).toMatch(/uiViewClassName:\s*"MarkdownProseView"/);

        for (const prop of PROPS) {
            expect(code).toMatch(new RegExp(`[{,]\\s*${prop}:`));
        }

        for (const event of EVENTS) {
            expect(code).toMatch(new RegExp(`registrationName:\\s*"${event}"`));
        }

        for (const command of COMMANDS) {
            expect(code).toMatch(new RegExp(`dispatchCommand\\(ref,\\s*"${command}"`));
        }
    });
});
