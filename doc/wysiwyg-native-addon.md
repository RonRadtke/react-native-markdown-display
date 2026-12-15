# WYSIWYG: table grids in the core and the native add-on

Status of 2026-12-15. This document records what was decided, what is built, what was checked and how, and what is
still open. Statements about behaviour name the test or file that shows them; anything not observed is marked
UNVERIFIED. No part of this work has run on a phone or a simulator.

## Decisions

1. **The core stays JavaScript only and shows styled source.** `MarkdownEditor`'s rich mode keeps every marker
   visible (muted) and never rewrites the value (`MarkdownStyledTextInput`). It works in Expo Go and on every React
   Native version the core supports.
2. **Tables are edited as grids in the core**, opt-in with `MarkdownEditor tableEditing="grid"`
   (`MarkdownIslandInput`, `MarkdownTableEditor`, `utils/tableModel.ts`). A cell edit replaces only that cell's
   trimmed source range; every result is re-parsed with markdown-it's block parser. This needs no native code.
3. **True WYSIWYG is a separate package** with its own native views, not a hook into `TextInput`:
   `packages/react-native-markdown-display-wysiwyg`. It plugs into the core's existing seam
   (`MarkdownEditor richInputComponent`, `MarkdownInputComponent`) and adds no second editor API.
   - iOS: a `UITextView` on its own TextKit 1 stack; hidden markers get null glyphs.
   - Android: an `AppCompatEditText`; hidden markers get zero-width `ReplacementSpan`s.
   - The text storage is the markdown, byte for byte. Only layout changes.
4. **Reveal invariant.** A character next to the caret is never hidden: inline markers show (dimmed) while the
   selection touches their element, line markers while it touches their line. A delete or replace at the caret
   therefore always hits visible text. The reference is `src/planDecorations.ts`; both native ports must reproduce
   it exactly (`test-fixtures/planner-fixtures.json`, 348 cases).
5. **One parser.** This deviates from the design proposal, which planned a C++ parser shared by both platforms. The
   core computes the spans in JavaScript (`buildMarkdownSpans`) and sends them as an Int32 prop with an FNV-1a hash of
   the text (`src/wire.ts`). Native only plans and applies ranges; it never parses markdown. Reasons:
   - a second parser must keep parity with markdown-it, plugins included, forever;
   - the measured cost in JavaScript is small for chat-sized input (1.4 ms at 2,000 and 4.3 ms at 20,000 characters
     per keystroke with the toolbar state, Hermes 0.12 CLI on a server CPU, `doc/markdown-editor-architecture.md`);
   - native keeps the last spans shifted through local edits until spans for the current text arrive, so a slow JS
     thread delays styling, not input.

   The C++ code that exists (`ios/MDWDecorationCore.cpp`) is the planner and span shifting, not a parser.

## What is built

| Part | Where | Checked by |
|---|---|---|
| Span contract and styled source | `src/lib/editor/utils/markdownSpans.ts`, `MarkdownStyledTextInput` | Jest: parity fuzz against markdown-it (`__tests__/markdownSpans.test.ts`) |
| Table model | `src/lib/editor/utils/tableModel.ts` | Jest: 3,011 random tables equal markdown-it's grid; one random cell edit and one structural edit each re-parsed with 0 mismatches; 2,014 fixed-table cell edits with 0 failures (`__tests__/tableModel.test.ts`) |
| Grid editor and island input | `MarkdownTableEditor`, `MarkdownIslandInput` | Jest (`MarkdownTableEditor.test.tsx`, `MarkdownIslandInput.test.tsx`, `MarkdownEditor.test.tsx`); react-native-web in Chromium: 23 and 12 end-to-end checks, run from a scratch harness that is not in the repository |
| Add-on JS layer | `packages/.../src` | Jest: wire format, planner, reveal-invariant fuzz, codegen parser, `MarkdownWysiwygInput` against a mocked native view, iOS registration through React Native's own codegen |
| Android view | `packages/.../android` | Layoutlib (Android framework code, API 36) on a desktop JVM: `packages/.../native-tests/android` |
| iOS decoration core | `packages/.../ios/MDWDecorationCore.cpp` | g++ with ASan/UBSan and clang++ on Linux: `packages/.../native-tests/ios-core` |
| iOS view | `packages/.../ios/*.mm` | Syntax only, against hand-written stubs. Never compiled with the iOS SDK |

Every area was built by one agent, reviewed by a second one that tried to break it with probes, and fixed by a third
one with a regression test per finding. The review findings and how they were fixed:

- **Grid (7 findings, all fixed):** a cell holding a tab was split as a paste on every keystroke; Enter over a
  selection on the web overwrote the cell below; a grid stayed bound to a table index after an earlier table
  disappeared; a command's selection inside a cell was ignored; Tab out of the last cell put the caret at the end of
  the next text; every keystroke redrew all grids (5 tables: 21-44 ms down to 3-11 ms per keystroke in Jest); and
  `maxLength` and the forwarded ref were per slice instead of per value.
- **Add-on JS (5 findings):** a native edit the parent rejected was not reverted; the view was not registered with
  `TextInputState` (`Keyboard.dismiss()` ignored it); a native selection was echoed back after clamping; a fixed style
  height was overwritten by the content height. The fifth (Jest in apps) is documented in the README, because the
  core's own `dist` also needs the same transform.
- **Android (7 findings, all fixed):** a toolbar command during a composition was lost; the plan was not refreshed
  when the selection moved during a composition or by touch, so a marker next to the new caret could stay hidden;
  `lineHeight` undid collapsed lines; spans were dropped after a rejected edit; a quoted fence opener did not collapse;
  the hidden-edit debug counter had false positives.
- **iOS (5 findings):** React Native's codegen did not register the view at all (fixed in `package.json`, with a test
  that runs the codegen); a held-back value could overwrite a newer one; the initial text was cut at a NUL character;
  a long placeholder was clipped; restyling during dictation is now skipped as React Native's `TextInput` does. These
  iOS fixes are syntax-checked only.

## Open problem: Android typing cost

Typing in the middle of a long document is slow on Android, and the framework causes it, not our code (layoutlib on a
desktop JVM, a plain `EditText` with the same spans costs the same):

| Document | Typing in the middle | At the start | At the end |
|---|---|---|---|
| 2,000 characters | 11.7 ms | 23 ms | 0.4 ms |
| 5,000 characters | 30 ms | 55 ms | 0.9 ms |
| 10,000 characters | 91 ms | 157 ms | 1.2 ms |
| 35,000 characters | 364 ms | 710 ms | 3.6 ms |

Colour-only spans cost 2.2 ms at 35,000 characters; layout-affecting spans (bold, sizes, hidden markers) cause the
cost. The likely mechanism is that every span an edit shifts notifies the layout, which then re-measures it.
`androidx.emoji2.text.SpannableBuilder`, which AppCompat ships, wraps that same layout watcher for its own purposes,
so there is a maintained precedent for filtering it. Whether a filter that ignores pure shifts keeps the layout exact
is being tested against a fresh-layout oracle; see the commit that follows this document for the result.

## Verified and unverified

| Claim | Status |
|---|---|
| The core's spans match markdown-it on visible characters and inline and block formats | Verified by fuzz in Jest |
| A grid edit changes only the edited cell (or row, for a structural edit) and keeps the value a table | Verified by fuzz in Jest |
| Grid focus moves without the keyboard flickering; IME, Enter and Tab in cells on phones | UNVERIFIED (no devices) |
| The Android planner port equals the JS planner | Verified: 348 of 348 fixtures |
| No hidden character is removed by any edit at any caret (Android) | Verified on layoutlib for 7 input paths, 331 documents, 15,438 carets, 108,066 operations; real keyboards UNVERIFIED |
| A keyboard that replaces a wider range than the word before the caret | UNVERIFIED; such a range holds a hidden marker at 1,791 of 12,553 measured carets |
| The Android ViewManager compiles against `react-android` | UNVERIFIED (download blocked here) |
| The iOS C++ core equals the JS planner | Verified: 348 fixtures plus 1.4 million checks |
| Any UIKit behaviour: null-glyph caret and handles, collapsed lines, IME, dictation, undo, VoiceOver | UNVERIFIED (no macOS) |
| Screen readers | Both platforms read the raw markdown, markers included (Android verified on layoutlib) |

## Device gates

The add-on's README lists the gates per platform. A platform that passes uses the native view; one that fails stays
on the core's styled source (or, if it is worth the effort, a WebView engine such as CodeMirror 6, which an earlier
spike showed working in Chromium but never in WebKit or Android System WebView). The core's own rich mode has its
checklist in `doc/wysiwyg-device-checklist.md`.

## Open decisions for the owner

1. Package name and minimum React Native version (now `@ronradtke/react-native-markdown-display-wysiwyg`,
   React Native 0.82 or newer, New Architecture only).
2. Screen readers hear raw markdown in the native views. Accept it, or fund a mapping layer.
3. `markdownit` plugins: the native views apply whatever spans the core reports, so plugins that the core's span
   parser models work; block plugins it does not model stay visible source.
4. Combining the add-on with the grids: `richInputComponent` currently replaces the grid input, so tables stay styled
   source in the native view.
5. Android performance, depending on the experiment above: a filtered editable, decoration limited to the visible
   area, or a size limit with a fallback to styled source.
