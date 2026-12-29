# Input Guide

This guide covers the editing side of the library:

- `MarkdownTextInput`
- `MarkdownComposer`
- `MarkdownPreview`
- markdown command utilities such as `applyInlineFormat`

There was no dedicated user-facing input guide before this file. The only editor note in the repo was the internal architecture document in [doc/markdown-editor-architecture.md](doc/markdown-editor-architecture.md).

## Overview

The editor surface in this package is intentionally plain-text based:

- markdown is the source of truth
- the input uses native React Native `TextInput`
- formatting commands transform markdown text plus selection
- preview uses the same renderer as `<Markdown>`

This means the editor supports standard markdown patterns already understood by the library. It does not use a rich-text or attributed-text editing model.

## Available Components

### `MarkdownTextInput`

Low-level editing primitive:

- wraps native `TextInput`
- supports toolbar commands
- keeps selection in sync
- exposes formatting events
- supports a custom input component

### `MarkdownComposer`

Higher-level editor wrapper:

- compact and expanded modes
- minimized and expanded toolbar presets
- built-in link and table prompts
- optional preview toggle in expanded mode

### `MarkdownPreview`

Standalone preview component for a markdown string using the same renderer pipeline as `<Markdown>`.

## Supported Commands

Inline commands:

- `bold`
- `italic`
- `underline`
- `strikethrough`
- `inline-code`

Block commands:

- `heading-one`
- `heading-two`
- `heading-three`
- `blockquote`
- `bullet-list`
- `ordered-list`
- `code-block`

Other commands:

- `link`
- `table`

## Basic `MarkdownTextInput`

```tsx
import React from 'react';
import {SafeAreaView} from 'react-native';
import {MarkdownTextInput} from '@ronradtke/react-native-markdown-display';

export default function Example(): React.JSX.Element {
    const [value, setValue] = React.useState('Write **markdown** here');

    return (
        <SafeAreaView>
            <MarkdownTextInput
                onChangeText={setValue}
                placeholder="Write markdown"
                value={value}
            />
        </SafeAreaView>
    );
}
```

The default `MarkdownTextInput` toolbar contains:

- bold
- italic
- inline code

These built-in buttons use Material Design Icons from `@react-native-vector-icons/material-design-icons` by default, not visible text labels.

Underline is available as a shipped opt-in plugin and command, but it is not shown in the default toolbar.

## Basic `MarkdownComposer`

```tsx
import React from 'react';
import {SafeAreaView} from 'react-native';
import {MarkdownComposer} from '@ronradtke/react-native-markdown-display';

export default function Example(): React.JSX.Element {
    const [value, setValue] = React.useState('## Draft');

    return (
        <SafeAreaView>
            <MarkdownComposer
                onChangeText={setValue}
                previewEnabled
                value={value}
            />
        </SafeAreaView>
    );
}
```

Important composer behavior:

- compact mode is the default
- expanded mode uses a taller input
- if `previewEnabled` is `true`, the preview toggle is shown in every composer mode
- preview is hidden by default until the user taps the preview icon
- underline uses `++text++` syntax when you activate the shipped underline plugin
- the built-in minimized and expanded toolbar presets use Material Design icons by default

## Toolbar Items

Toolbar items accept either:

- a command button
- a custom action button
- a single-level menu containing command and custom action buttons

The shared type is `MarkdownToolbarItem`.

Command item shape:

```tsx
{
    accessibilityLabel: 'Bold',
    command: 'bold',
    label: 'B',
}
```

Menu item shape:

```tsx
{
    accessibilityLabel: 'Insert heading',
    label: 'H',
    items: [
        {command: 'heading-one', label: 'H1'},
        {command: 'heading-two', label: 'H2'},
        {command: 'heading-three', label: 'H3'},
    ],
}
```

Custom action item shape:

```tsx
{
    accessibilityLabel: 'Insert warning block',
    action: {
        type: 'wrap',
        prefix: '::: warning\n',
        suffix: '\n:::',
        placeholder: 'Warning text',
    },
    label: 'Warn',
}
```

Custom actions are declarative and support two forms:

- `type: 'wrap'` to wrap the current selection or insert a placeholder between `prefix` and `suffix`
- `type: 'insert'` to insert a markdown snippet directly, with optional caret offsets

Example warning button:

```tsx
import React from 'react';
import {
    MarkdownComposer,
    type MarkdownToolbarItem,
} from '@ronradtke/react-native-markdown-display';

const expandedToolbarItems: readonly MarkdownToolbarItem[] = [
    {command: 'bold', label: 'B'},
    {
        accessibilityLabel: 'Insert warning block',
        action: {
            type: 'wrap',
            prefix: '::: warning\n',
            suffix: '\n:::',
            placeholder: 'Warning text',
        },
        label: 'Warn',
    },
];
```

### Icon Labels

Toolbar labels can be plain text or any `ReactNode`, so icon components are supported directly.

```tsx
import React from 'react';
import {Text} from 'react-native';
import {
    MarkdownComposer,
    type MarkdownToolbarItem,
} from '@ronradtke/react-native-markdown-display';

const minimizedToolbarItems: readonly MarkdownToolbarItem[] = [
    {
        accessibilityLabel: 'Bold',
        command: 'bold',
        label: <Text style={{fontWeight: '700'}}>B</Text>,
    },
    {
        accessibilityLabel: 'Insert heading',
        label: <Text>H</Text>,
        items: [
            {accessibilityLabel: 'Heading one', command: 'heading-one', label: <Text>H1</Text>},
            {accessibilityLabel: 'Heading two', command: 'heading-two', label: <Text>H2</Text>},
            {accessibilityLabel: 'Heading three', command: 'heading-three', label: <Text>H3</Text>},
        ],
    },
];

export default function Example(): React.JSX.Element {
    const [value, setValue] = React.useState('');

    return (
        <MarkdownComposer
            minimizedToolbarItems={minimizedToolbarItems}
            onChangeText={setValue}
            value={value}
        />
    );
}
```

For icon-only buttons, always set `accessibilityLabel`.

## Minimized vs Expanded Toolbars

`MarkdownComposer` supports two toolbar configurations:

- `minimizedToolbarItems` for compact mode
- `expandedToolbarItems` for expanded mode

If the active toolbar item list is empty, the toolbar row is hidden.

```tsx
<MarkdownComposer
    minimizedToolbarItems={[]}
    onChangeText={setValue}
    value={value}
/>
```

`compactToolbarItems` still exists as a compatibility alias, but new code should prefer `minimizedToolbarItems`.

## Plugins In Composer Preview

Viewer plugin support already works through `<Markdown markdownit={...} />`.
For input, composer preview can now use the same parser and renderer configuration through `previewProps`.

## Built-In Underline Plugin

Underline support is shipped with the package, but it is opt-in.

To activate it:

1. Create a parser with `createMarkdownIt({underline: true})`
2. Pass that parser into `previewProps.markdownit`
3. Add an underline toolbar item yourself if you want an editor button

Example:

```tsx
import React from 'react';
import {
    createMarkdownIt,
    MarkdownComposer,
    type MarkdownToolbarItem,
} from '@ronradtke/react-native-markdown-display';

const markdownit = createMarkdownIt({underline: true});

const expandedToolbarItems: readonly MarkdownToolbarItem[] = [
    {command: 'bold', label: 'B'},
    {command: 'underline', label: 'U'},
];

export default function Example(): React.JSX.Element {
    const [value, setValue] = React.useState('++underlined++');

    return (
        <MarkdownComposer
            expandedToolbarItems={expandedToolbarItems}
            onChangeText={setValue}
            previewEnabled
            previewProps={{markdownit}}
            value={value}
        />
    );
}
```

Example with an emoji plugin:

### 1. Install the plugin

```sh
npm install markdown-it-emoji
```

or

```sh
yarn add markdown-it-emoji
```

### 2. Create a configured `MarkdownIt` instance

```tsx
import markdownItEmoji from 'markdown-it-emoji';
import {createMarkdownIt} from '@ronradtke/react-native-markdown-display';

const markdownit = createMarkdownIt().use(markdownItEmoji);
```

### 3. Pass it into composer preview

```tsx
import React from 'react';
import markdownItEmoji from 'markdown-it-emoji';
import {
    createMarkdownIt,
    MarkdownComposer,
} from '@ronradtke/react-native-markdown-display';

const markdownit = createMarkdownIt().use(markdownItEmoji);

export default function Example(): React.JSX.Element {
    const [value, setValue] = React.useState('Hello :wave:');

    return (
        <MarkdownComposer
            onChangeText={setValue}
            previewEnabled
            previewProps={{markdownit}}
            value={value}
        />
    );
}
```

### 4. Native linking

No React Native linking step is required for normal `markdown-it` plugins.
They are JavaScript parser extensions, so activation happens through `.use(plugin)`.

### 5. If the plugin adds custom render nodes

Pass the same viewer-side configuration through `previewProps`, for example:

- `previewProps.markdownit`
- `previewProps.rules`
- `previewProps.style`
- `previewProps.onLinkPress`

That keeps the composer preview aligned with your main `<Markdown>` renderer.

## Built-in Link and Table Prompts

`MarkdownComposer` adds built-in prompts for `link` and `table` commands when you do not fully override them yourself.

- `link` prompts for title and URL
- `table` prompts for column and row counts

If you provide `resolveCommandPayload`, the behavior is:

- return a payload object to fully control the command
- return `null` to cancel the command

If you want the built-in composer prompt behavior for links and tables, omit `resolveCommandPayload`.

Example:

```tsx
<MarkdownComposer
    onChangeText={setValue}
    resolveCommandPayload={(command) =>
        command === 'link'
            ? {
                  command: 'link',
                  link: {
                      title: 'Docs',
                      url: 'https://example.com',
                  },
              }
            : null
    }
    value={value}
/>
```

## Custom Input Components

Use `inputComponent` when you want to swap the native `TextInput` for a wrapper around another input implementation, such as a Material-style field.

Your component must:

- forward a `TextInput` ref
- accept the managed props from `MarkdownManagedTextInputProps`
- pass through `value`, `selection`, `onChangeText`, and `onSelectionChange`

```tsx
import React from 'react';
import {TextInput, View} from 'react-native';
import {
    MarkdownTextInput,
    type MarkdownManagedTextInputProps,
} from '@ronradtke/react-native-markdown-display';

const MaterialLikeInput = React.forwardRef<TextInput, MarkdownManagedTextInputProps>(
    function MaterialLikeInput(props, ref) {
        return (
            <View style={{borderWidth: 1, borderRadius: 8, paddingHorizontal: 12}}>
                <TextInput {...props} ref={ref} style={[{paddingVertical: 12}, props.style]}/>
            </View>
        );
    },
);

export default function Example(): React.JSX.Element {
    const [value, setValue] = React.useState('');

    return (
        <MarkdownTextInput
            inputComponent={MaterialLikeInput}
            onChangeText={setValue}
            value={value}
        />
    );
}
```

## Shortcuts

When `enableShortcuts` is `true`:

- pressing Enter after a blockquote line continues with `> `
- pressing Enter after a bullet list item continues with the same bullet marker
- pressing Enter after an ordered list item (`1.` or `1)`) increments the number and places the caret after the new marker
- nested items and lists inside quotes continue at the same level, task items continue with an open box
- pressing Enter in the middle of an item splits it into two items
- pressing Enter on an empty blockquote/list marker exits that marker
- pressing Enter at the end of bold or other formatted text goes behind its markers, and at its start in front of them, because a format cannot span two items: `- **one|**` becomes `- **one**` and a new item; pressed over the unused placeholder of a format button, it takes the placeholder away
- a space typed over the placeholder a format button has just inserted goes in front of the markers, because `Hello** world**` is not bold: Bold behind `Hello` and then ` world` give `Hello **world**`
- Enter is left alone inside fenced code blocks and after a rule such as `* * *`; in a code block inside a quote the `> ` continues

These are plain markdown text transforms, not rich-text behaviors.

## Utility Exports

The package root also exports pure formatting helpers:

- `applyInlineFormat`
- `applyBlockFormat`
- `applyLinkFormat`
- `applyTableFormat`
- `createMarkdownTable`
- `applyMarkdownShortcut`
- `executeCommand`
- `normalizeSelection`
- `getSelectedText`

These are useful if you want to build your own toolbar or command UI.

`executeCommand(value, selection, payload, options?)` is what the buttons of `MarkdownTextInput`, `MarkdownComposer` and `MarkdownEditor` run. For an inline format it reads the structure of the text, as described in [Format buttons](#format-buttons); `options` takes the `markdownit` instance and the `underline` switch of the renderer. `applyInlineFormat` only writes or removes the markers directly around the selection.

`applyMarkdownShortcut({previousValue, previousSelection, nextValue, caretOrigin}, options?)` returns the text and selection after a shortcut, or `null` when the typed text stays as it is. `caretOrigin` says what has put the caret there: `'placeholder'` for the selected placeholder a format button has just inserted, `'typing'`, or `'user'`. Without it only lists and quotes are continued.

### Format buttons

Bold, italic, strikethrough, underline and inline code work the same in `MarkdownTextInput`, `MarkdownComposer` and both modes of `MarkdownEditor`. For selected text:

- When all of it has the format, the button takes the format off, also when it is nested in or part of a longer format. Otherwise all of it gets the format, joined with text of the same format that it touches. Spaces at the ends stay outside the markers.
- Block markers (`#`, `-`, `1.`, `- [ ]`, `>`, table pipes, fences) stay in front of the format. Several paragraphs, list items or table cells are formatted one by one; a paragraph with soft line breaks keeps one pair of markers.
- Where the selection starts or ends inside a link or another format, each side gets its own markers: `Hello **world** foo` with `world** foo` selected becomes `Hello **_world_** _foo_`.
- URLs and code blocks are never changed. A code span, an image or an autolink that is selected only in part gets the format as a whole. Inline code keeps markers inside it as literal text.
- Markdown cannot format everything: `Hello**!**` is not bold, for example. Punctuation at the ends of the selection that cannot take the markers is left out. When no other text is left, the value stays as it is.
- Where the text has a `*` or `_` that would pair up with the markers, the other marker is used: `exports.* bits` becomes `__exports.* bits__`.
- The buttons do not know the bare URLs that a parser with `linkify: true` turns into links. A format given to such a URL, or to a part of it, can end up in the link.
- Text that would turn into a block marker without its format gets a backslash: `**1. Title**` becomes `1\. Title`.

Without selected text, the button removes the format around the caret or inserts a placeholder. Directly beside text that has the format the placeholder becomes a part of it, because `**one****two**` does not read as two bold words. Pressing the button again before typing takes the format off the placeholder; punctuation, code or a link directly in front of it loses the format as well, because `**Note:**text` does not read as bold.

In front of a table with outer pipes, behind its last row or on the empty line directly below it, the placeholder goes onto a line of its own with a blank line between, because the table would take it in otherwise; links and wrap actions do the same. In a last row that still has fewer cells than the header it starts the next cell. In a quote, or with the table on the line of a list marker, only the end of the table is recognised.

## `MarkdownTextInput` Props

`MarkdownTextInput` accepts normal React Native `TextInput` props except the controlled value/selection props managed by the component itself.

Editor-specific props:

| Prop | Default | Description |
| --- | --- | --- |
| `value` | required | Markdown string |
| `onChangeText` | required | Called with the updated markdown |
| `toolbarItems` | built-in bold/italic/inline-code items | Toolbar items for this input |
| `selection` | internal selection state | Controlled selection. The new caret of a shortcut is not reported, so only lists and quotes are continued; use `enableShortcuts={false}` to turn that off, too |
| `openFormat` | kept by the input | Offset of the closing markers of a format that ends with a typed space (`MarkdownSpanOptions.openFormat`), for a parent that keeps it itself; `null` for none |
| `enableShortcuts` | `true` | Enables the markdown shortcuts for Enter and the space bar |
| `resolveCommandPayload` | `undefined` | Async or sync payload resolver used before applying a command |
| `onCommand` | `undefined` | Receives the payload plus the resulting markdown/selection |
| `inputComponent` | native `TextInput` | Custom ref-forwarding input wrapper |
| `compactMaxHeight` | `undefined` | Caps height when the input is used in auto-grow compact mode |

## `MarkdownComposer` Props

`MarkdownComposer` extends `MarkdownTextInput` and owns the compact/expanded editor behavior.

Composer-specific props:

| Prop | Default | Description |
| --- | --- | --- |
| `initialMode` | `'compact'` | Initial composer mode |
| `minimizedToolbarItems` | built-in compact toolbar | Toolbar items for compact mode |
| `compactToolbarItems` | compatibility alias | Legacy compact toolbar prop |
| `expandedToolbarItems` | built-in expanded toolbar | Toolbar items for expanded mode |
| `composerStyle` | `undefined` | Style applied to the outer composer container |
| `textInputStyle` | `undefined` | Style applied to the managed text input |
| `onModeChange` | `undefined` | Called when the composer toggles between compact and expanded |
| `previewEnabled` | `false` | Enables the preview toggle in expanded mode |
| `previewProps` | `undefined` | Additional preview configuration such as `markdownit`, `rules`, `style`, and other viewer render options |
| `previewLabel` | `'Preview'` | Label rendered above preview content |
| `previewEmptyState` | `'Nothing to preview yet.'` | Empty preview copy |
| `previewToggleLabels` | built-in show/hide preview icons | Toggle content |
| `renderExpandButtonLabel` | built-in expand/collapse icons | Custom expand/collapse control content |

## `MarkdownPreview` Props

| Prop | Default | Description |
| --- | --- | --- |
| `value` | required | Markdown string to preview |
| `label` | `'Preview'` | Preview heading |
| `emptyState` | `'Nothing to preview yet.'` | Empty preview copy |
| `style` | `null` | Viewer style overrides for the preview content |
| `previewContainerStyle` | `undefined` | Style for the preview card container |
| `markdownit` | `createMarkdownIt()` | Custom parser instance used for preview rendering; opt-in features like underline must be enabled on that instance |
| `rules` | default viewer rules | Custom render rules for preview |
| `renderer` | internal renderer | Custom renderer instance for preview |
| `mergeStyle` | `true` | Merge preview styles with defaults instead of replacing them |
| `onLinkPress` | default link opener | Override link handling in preview |

## Rich Text Mode (`MarkdownEditor`)

`MarkdownEditor` combines a toolbar, a plain/rich mode toggle and one input. Both modes edit the same markdown text. Rich mode shows that text styled in place: bold text is bold, headings are large, code is monospace, links are colored, and the markers (`**`, `# `, `](url)`, table pipes) stay visible in a muted color. Nothing is hidden, so what the user types or pastes is exactly the value.

```tsx
import React, {useState} from 'react';
import {MarkdownEditor, type MarkdownEditorMode} from '@ronradtke/react-native-markdown-display';

export function Composer() {
    const [value, setValue] = useState('');
    const [mode, setMode] = useState<MarkdownEditorMode>('wysiwyg');

    return (
        <MarkdownEditor
            mode={mode}
            onChangeText={setValue}
            onModeChange={setMode}
            placeholder="Message..."
            value={value}
        />
    );
}
```

| Prop | Default | Description |
| --- | --- | --- |
| `value` | required | Markdown string; commit it synchronously, like a controlled `TextInput` |
| `onChangeText` | required | Called with the updated markdown |
| `mode` | internal, starts in `'plaintext'` | Controlled mode: `'plaintext'` or `'wysiwyg'` |
| `onModeChange` | `undefined` | Called when the built-in toggle changes the mode |
| `showModeToggle` | `true` | Renders the plain/rich toggle |
| `onSelectionChange` | `undefined` | Called with every caret move or selection the native input reports |
| `toolbarItems` | expanded toolbar | Toolbar items for both modes; buttons of active formats are highlighted and take the format off again ([Format buttons](#format-buttons)) |
| `enableShortcuts` | `true` | Enter continues lists and quotes and exits an empty item ([Shortcuts](#shortcuts)) |
| `colorScheme` | `'light'` | Default palette of the rich styling: `'light'` or `'dark'` |
| `formatStyles` | built-in | `TextStyle` overrides per style key, e.g. `{syntax: {color: '#999'}, heading1: {fontSize: 30}}` |
| `underline` | `false` | Style `++text++` as underline; enable it when the renderer uses `createMarkdownIt({underline: true})` |
| `markdownit` | `new MarkdownIt()` | Instance whose block rules decide the structure; pass the renderer's instance when it adds block plugins such as containers |
| `richInputComponent` | `MarkdownStyledTextInput` | Input used in rich mode; a native add-on can plug in here |
| `editorStyle` / `textStyle` / `containerStyle` | `undefined` | Styles for the input, its text and the outer container |
| `resolveCommandPayload` | `undefined` | Async or sync payload resolver used before applying a command |

Style keys: `heading1` … `heading6`, `blockquote`, `code-block`, `table`, `table-header`, `bold`, `italic`, `underline`, `strikethrough`, `link`, `image`, `inline-code`, `list-marker`, `syntax`.

What rich mode guarantees:

- The text in the input is always exactly `value`. Typing, pasting, autocorrect and IME composition change it like any `TextInput`; identifiers such as `my_var`, expressions such as `2 * 3 * 4`, paths, URLs and code are never rewritten.
- A format stays while a space is typed at its end. Markdown does not count `**bold **` as bold, because of the space before the markers. The input still shows it bold, and when the caret leaves the format or the input loses the focus, rich mode moves the space behind the markers (`**bold** `). Apart from the shortcuts this is the only change it makes to typed text, and only for a format that counted before the space was typed. An app that reads `value` before that gets `**bold **`. One format is kept this way at a time.
- Markers that can be plain text are left where they are, by this and by Enter: single stars (`*`), which the Italic button writes only where `_` would not count, such as beside a letter, and markers of a footnote (`5 %**, 7 %**`), a calculation (`(a+b)**2 = a**2`), a file pattern (`src/**, lib/**`) or a form line (`____`). The input tells them by the characters around them: a format starts behind a space, an opening bracket, a quote, a dash, a colon, an emoji or a letter, and does not end inside a word when it starts inside one. Other formats lose their look while a space stands at their end.
- Toolbar commands and Enter shortcuts behave the same in both modes. The selection is kept when switching modes, and so is the focus.
- The styling follows the renderer. Block structure (quotes, nested lists, fences, tables, headings, reference definitions, plugin containers) comes from markdown-it's own block parser. Inline content is parsed per block, across soft line breaks, by a port of markdown-it's inline rules: emphasis flanking and the rule of three, code spans, escapes, entities, links, images and reference links with markdown-it's destination rules, and autolinks. Styling never affects the value.

Rich mode runs on iOS and Android. It needs styled text inside a `TextInput`, which react-native-web does not support, so use `'plaintext'` mode there.

### Using the styled input elsewhere

The rich input is exported as `MarkdownStyledTextInput`, a `MarkdownInputComponent`, so it also works inside `MarkdownTextInput` and `MarkdownComposer`:

```tsx
<MarkdownComposer inputComponent={MarkdownStyledTextInput} onChangeText={setValue} value={value} />
```

Styling options can be passed as props or through `MarkdownStyledTextContext`. The format buttons read the text with the `markdownit` and `underline` of that context, so use it when the renderer has block plugins.

### Editing tables as grids (experimental)

This feature is experimental: it is not validated on devices yet, and its behaviour and API may change in any release. With `tableEditing="grid"`, rich mode edits tables as grids instead of styled source:

```tsx
<MarkdownEditor mode="wysiwyg" onChangeText={setValue} tableEditing="grid" value={value} />
```

`tableEditing` is `'source'` (the default, unchanged behaviour) or `'grid'`. With `'grid'` the rich input is `MarkdownIslandInput`, unless `richInputComponent` is given. The value stays the only state:

- The value is split at its tables (the GFM tables markdown-it parses, outside blockquotes and lists). The prose between them is edited in `MarkdownStyledTextInput` inputs, each table in a `MarkdownTableEditor` grid. Every edit is written back into the whole value, and selections are reported in offsets of the whole value, so toolbar commands and Enter shortcuts work as before, inside a selected cell too.
- A cell edit replaces only that cell's trimmed source range; a typed `|` is written as `\|`, a line break as a space. Adding or removing rows and columns and changing an alignment rewrite only the rows they change. The text outside the table is never touched. Each edit is checked with markdown-it: a row that would stop being a table row gets outer pipes, and an edit that would still break the table is not made.
- Tap a cell to edit it; one cell at a time has a live input, the others show their markdown styled. Enter moves down and adds a row below the last one, also with text selected, which stays; Tab moves right (Shift+Tab moves left on the web; Tab after the last cell puts the caret at the start of the text after the table, Shift+Tab before the first cell at the end of the text before it). Pasting text with a tab in it, as copied from a spreadsheet, fills the cells to the right and below from the caret on, adding rows and columns as needed: the text before the caret stays in the first cell, the text after it ends the last one. A copied cell that contains line breaks, tabs or quotes comes in quotes with its own quotes doubled and stays one cell. Only the pasted text is split; a tab already in a cell stays in it. Pasted text without a tab stays in the cell, with its line breaks as spaces, so a copied column of a spreadsheet does not fill a column; the quotes of a single copied cell are dropped like those in a range. The buttons below a grid add and remove rows and columns, cycle the selected column's alignment (none, left, center, right) and switch the table to source ("Edit as markdown"). Rows and columns can be removed only while a cell is selected.
- A table is shown as a grid only while the caret is outside it and it is not part of the focused prose input. A table typed by hand therefore stays styled source until its input is left. While a prose input is focused, the grids around it stay as they are, whatever is typed: the tables below an open code fence turn into source when the input is left, not on the keystroke.
- A table with more than 250 cells stays styled source, because every keystroke in a cell draws its whole grid. A grid that grows above the limit stays one until its cell is left. "Edit as markdown" shows a grid as source again, with the caret in the selected cell.
- The blank lines around a table are kept byte for byte but not shown in the prose inputs. Text typed into an empty input next to a table gets a blank line in front of the table, so it cannot join the table.
- Without a table, `MarkdownIslandInput` renders exactly one `MarkdownStyledTextInput`.
- `maxLength` limits the whole value, not each input: typed or pasted prose is cut to the room left, and a cell or table edit that does not fit is rejected.
- `readOnly` and `editable={false}` lock the grids like the prose inputs: no live cell and no buttons.
- A live cell takes `autoCapitalize`, `autoCorrect`, `inputAccessoryViewID`, `keyboardAppearance`, `keyboardType`, `maxFontSizeMultiplier`, `returnKeyType`, `selectionColor` and `spellCheck` from the editor and reports its keys to `onKeyPress`, its focus to `onFocus` and `onBlur`; other `TextInput` props reach only the prose inputs. `testID`, `nativeID` and `accessibilityLabel` are set on the first prose input only, and `autoFocus` applies to the first mount only.
- The forwarded ref points to the focused input, a prose input or the live cell, and to the prose input with the caret while none is focused, so `ref.current.blur()` and `isFocused()` reach the input that has the focus. `ref.current` therefore changes while the focus moves.
- A selection set by a command inside a cell, such as the selected placeholder of Bold, is applied to the cell input.

The table model is exported for other surfaces: `findTables(source, options)` returns the tables with their rows, trimmed cell ranges (`start`, `end`, `markdown`, and `content` as markdown-it renders it) and alignments; `setTableCell`, `pasteTableCells`, `addTableRow`, `removeTableRow`, `addTableColumn`, `removeTableColumn` and `setTableAlignment` return `{value, status}`, where `status` is `'ok'`, `'repaired'` (outer pipes were added to the edited rows) or `'failed'` (markdown-it does not see the intended table; the value is still returned). `MarkdownTableEditor` can also be used on its own (`value`, `tableIndex`, `onChangeText`, `editable`, `colorScheme`, `formatStyles`, `onExit`, `onEditAsMarkdown`, `onSelectionChange`, and `selection` in offsets of the whole value).

Limitations of grid editing:

- A selection cannot cross a table boundary: selecting or copying the whole message across a table needs plain-text mode.
- React Native's multiline `TextInput` offers no reliable Backspace event at caret 0 on iOS (from reading its sources; not checked on a device), so there is no Backspace or arrow-key move from prose into a table. Moving between prose and grids uses visible controls: tap a cell or a prose input, Tab after the last cell, "Edit as markdown".
- On Android the Tab key of a hardware keyboard leaves the cell instead of moving to the next one: the system moves the focus itself (seen on an emulator).
- Tables inside blockquotes and lists stay styled source.
- A format in a cell loses its look while a space stands at its end; the space still goes behind the markers when the caret leaves the format.
- The quote button in an empty input directly beside a table quotes the table, which then becomes styled source; pressing it again brings the table back.
- Text the parent has not taken over after a tenth of a second counts as refused. When that leaves the caret behind the end of its input, it goes to that end; inside the text it stays where the refused text would have put it.
- Without outer pipes, the edge of a table is also the edge of its first or last cell: a format button in the empty input directly above or below such a grid writes into that cell. Typing a character first avoids it. The table button and edits in a grid write outer pipes.
- Each prose input is styled on its own text: a reference link whose definition sits in another prose input is not styled as a link (the value is not affected).
- While grids are shown, `onContentSizeChange` is not reported, so `compactMaxHeight` does not follow their height.
- Undo of a native input covers only that input's own typing; table edits are separate changes of the value.
- Not yet validated on devices: whether moving the focus between cells and prose keeps the keyboard up without flicker, IME composition in cells, and paste behaviour of the native keyboards. The behaviour above is covered by Jest tests. Checks in a browser ran against a stand-in for `TextInput`: react-native-web's own `TextInput` does not render styled children, so rich mode, and the grids with it, does not work there.

### Spans for custom surfaces

`buildMarkdownSpans(source, options)` returns the recognised structure as spans: `{type, start, contentStart, contentEnd, end, level?, ordered?, replacement?}` in UTF-16 offsets of the source. `[start, contentStart)` and `[contentEnd, end)` are markers and `[contentStart, contentEnd)` is the formatted content. Multi-line structures (emphasis across a soft break, code blocks, tables, setext headings, list items, blockquotes) are one span each; every `>` is a `quote-marker`; an `entity` span carries the rendered text in `replacement`; `table-extra-cell` marks cells the renderer drops. This is the contract for any other surface that draws markdown source, for example a native editor that hides the markers. `options.openFormat` is the offset of closing markers that count although a space stands before them (`**bold |**`); an `inputComponent` or `richInputComponent` gets it as the prop `openFormat` while the user types there. Without it the spans are those of the renderer. `buildMarkdownEditorModel` gives the same information per line with ready-made styled runs, and `getActiveCommandsAt` the toolbar state at an offset.

### Known limitations

- On iOS, React Native drops style-only updates while the text contains an emoji, while a Korean keyboard or dictation is active, or during IME composition (`RCTTextInputComponentView` compares plain strings in those cases). Typing still reaches `value` correctly, but the styling of the current text may lag until the text changes again. Device validation: `doc/wysiwyg-device-checklist.md`.
- On Android, React Native replaces the whole styled text on every key and removes the old styles one by one, which slows down with the square of their number. The input therefore styles at most 1,000 pieces of text there and shows the text after them as plain source. Ordinary prose reaches that at about 25,000 characters, densely formatted markdown at about 4,000.
- The JavaScript part recomputes the styling on every change; the per-block caches keep a keystroke at about 1.4 ms for 2,000 characters and 4.3 ms for 20,000 characters (Hermes 0.12 on a server CPU; a phone is slower). Consider plain mode for very long values (100,000 characters: about 25 ms).
- The lone marker of an odd closing strikethrough run (`~~x~~~`) is styled as struck-through content; the renderer places it after the struck text.
- Like a controlled `TextInput`, the parent must commit `value` synchronously. A rejected edit recreates the native input to restore the text, which resets its undo history. `defaultValue` is ignored.

## Current Editing Model

The editor stays within standard markdown text and selection transforms. That keeps it portable and deterministic, but it also means:

- the stored value is always markdown text
- formatting is applied by inserting/removing markdown markers
- preview renders the formatted output; rich mode styles the markdown in place, and the value never changes shape

If you need architecture-level background, see [doc/markdown-editor-architecture.md](doc/markdown-editor-architecture.md).
