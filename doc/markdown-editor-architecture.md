# Markdown Editor Architecture

## Goal

Introduce a native-input markdown editor surface for React Native with two modules:

- `MarkdownTextInput`: focused editing primitive built on native `TextInput`
- `MarkdownComposer`: wrapper that combines compact and expanded editing modes

Markdown remains the source of truth. The renderer already present in this repo is used for preview and output rendering, while the editor layer is responsible for selection-aware markdown transforms and composer UX.

## Scope For First Milestone

- Add typed editor APIs
- Add a compact composer with an expand button
- Add an expanded composer mode
- Add pure markdown command utilities for:
    - bold
    - italic
    - strikethrough
    - inline code
    - headings
    - blockquote
    - bullet lists
    - ordered lists
    - fenced code blocks
    - links
    - tables
- Add tests for command behavior and initial component behavior

Not included yet:

- live attributed styling inside the input
- native iOS/Android attributed text bridges
- image or file support
- advanced table editing UI

## Current Implementation Status

Implemented:

- typed editor command model
- compact and expanded composer modules
- selection-safe markdown command helpers
- async command payload resolution hooks for actions like links and tables
- built-in native composer prompts for link and table insertion
- prompt validation and normalization for URLs and table dimensions
- newline continuation shortcuts for:
    - blockquotes
    - bullet lists
    - ordered lists
- exit shortcuts for empty list and blockquote markers
- compact composer auto-grow with a capped height before expansion
- expanded-mode preview powered by the existing markdown parser and renderer
- expanded-mode preview visibility toggle

Still pending:

- richer keyboard shortcut handling
- more advanced built-in dialogs and field-level UX polish

## Rich Mode (Styled Source)

`MarkdownEditor` has two modes, `plaintext` and `wysiwyg`, that edit the same
markdown text through `MarkdownTextInput`. Rich mode passes
`MarkdownStyledTextInput` as the `inputComponent`: a `TextInput` whose children
are the markdown source split into styled `Text` runs. Markers stay visible in
a muted color, so the text in the native input always equals `value`.

An earlier version (9.1.0 pre-release, never published) hid the markers and
translated every edit of the visible text back onto the source. Fuzzing showed
that the translation rewrote typed text in realistic cases (`self._cache_key`
became `self.*cache*key`), that toolbar toggles re-serialized whole lines, and
that the cost per keystroke grew with the document (backspace was quadratic).
With display equal to source none of that machinery is needed; selection,
commands and shortcuts are shared with plain mode unchanged.

- `utils/markdownSpans.ts` is the parser. Lines are classified with cheap
  regular expressions in markdown-it's block rule order (tables before
  fences, setext before thematic breaks, the blockquote terminators ending a
  table), then each line is parsed once and cached by text and block context.
  The inline parser ports markdown-it's `StateInline` behaviour that affects
  the result: delimiter flanking, `balance_pairs` with the rule of three,
  strikethrough and the `ins` plugin, the backtick scan cache, `skipToken`
  with its position cache, `parseLinkLabel` with nested-link rejection, link
  destinations and titles via markdown-it's own helpers, autolinks and
  entities. `__tests__/markdownSpans.test.ts` compares visible text and
  formats with markdown-it on thousands of random lines.
- The parser's output is a list of spans with marker and content ranges. It is
  the contract for other surfaces: a native add-on can draw the same spans
  with markers hidden, without a second parser.
- `MarkdownStyledTextInput` renders one memoized `Text` per line, so React only
  re-renders changed lines. A rejected edit cannot be reverted in place
  (children and `value` are mutually exclusive in React Native), so the input
  is recreated with the previous text.
- Measured with the Hermes 0.12 CLI on a server CPU (not a phone): a keystroke
  re-parses in about 1 ms at 20,000 characters and 4.6 ms at 100,000; the
  hidden-marker version needed 54 ms (typing) and 96 ms (backspace) at
  20,000 characters on the same machine. React reconciliation and the native
  text update are not included.

Known limitations:

- iOS drops style-only updates in `RCTTextInputComponentView` while the text
  contains an emoji, a Korean keyboard or dictation is active, or IME text is
  marked. Styling may lag until the text changes; the value is unaffected.
- Inline spans are matched per line, and reference links are not recognised.
- The lone marker of an odd closing run (`~~x~~~`) is styled as content; the
  renderer moves it after the closing tag.

## Design Principles

- Native inputs only
- Markdown is always stored as plain text
- Editing commands must be deterministic and selection-safe
- Public APIs must stay strict and typed
- Complex behavior should start as pure utility functions with test coverage

## Module Layout

- `src/editor/types.ts`
- `src/editor/utils/selection.ts`
- `src/editor/commands/formatMarkdown.ts`
- `src/editor/MarkdownTextInput.tsx`
- `src/editor/MarkdownComposer.tsx`
- `src/editor/index.ts`

## Editing Model

Editor state is represented by:

- `value: string`
- `selection: { start: number; end: number }`
- `mode: 'compact' | 'expanded'`

Formatting commands receive the current `value` and `selection`, and return:

- updated markdown string
- updated selection

This keeps command logic independent from React and native event details.

## Two-Module Strategy

### `MarkdownTextInput`

Responsibilities:

- wrap React Native `TextInput`
- keep selection in sync
- expose formatting command entry points
- stay usable on its own

### `MarkdownComposer`

Responsibilities:

- orchestrate compact vs expanded mode
- render the compact editor with an expand button
- render optional toolbars
- later host preview and richer block editing controls

## Next Milestones

### Milestone 2

- typing shortcut engine for markdown prefixes and inline wrappers
- toolbar presets for compact and expanded modes
- preview slot powered by existing markdown renderer

### Milestone 3

- native live styling implementation
- inline syntax highlighting while typing
- platform parity checks for selection edge cases

### Milestone 4

- richer block tools
- link dialog support
- table row and column helpers
- accessibility and keyboard refinements
