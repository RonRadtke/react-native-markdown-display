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
| Android view and its `Editable` | `packages/.../android` | Layoutlib (Android framework code, API 36) on a desktop JVM: `packages/.../native-tests/android` |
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

## Android typing cost

Typing in a long document was slow on Android, and the platform caused it, not the decoration: a plain `EditText`
with the same spans cost the same. `SpannableStringBuilder.replace` reports every span an edit moved after the text
change, and `DynamicLayout`'s watcher reflows the old and the new range of each layout-affecting span once more, so a
keystroke reflowed 1 + 2 x (layout spans after the caret) times: 673 reflows in the middle of 5,000 characters, 9,859
at the start of 35,000 (counted with a java agent on layoutlib's framework classes).

`MdEditable` (`android/.../MdEditable.kt`) is now the view's `Editable`. It wraps that watcher, as
`androidx.emoji2.text.SpannableBuilder` wraps it for its own purposes, and drops the reports that only repeat the
reflow the text change already made: a derived span moved by exactly the length change after the new text, or one that
encloses the edit and only grows or shrinks with it. Every other notification is forwarded, including every `setSpan`
any callback makes during an edit. A keystroke now reflows once for its text change, plus once per layout span the
decoration adds or removes, wherever the caret is. Milliseconds per key on layoutlib (desktop JVM), measured by
`KeystrokeProfileTest.proseViewByCaretPosition` with both `Editable`s in the same run, five keys after a warm-up key;
each range spans two runs, one with each `Editable` measured first:

| Document | Platform `Editable`, start | Platform, middle | `MdEditable`, start | `MdEditable`, middle | At the end, both |
|---|---|---|---|---|---|
| 2,059 characters | 28 to 30 ms | 12 to 13 ms | 1.2 to 2.2 ms | 0.9 to 2.3 ms | 0.5 to 1.1 ms |
| 4,943 characters | 74 to 90 ms | 29 to 38 ms | 1.8 to 3.1 ms | 1.5 to 1.9 ms | 1.0 to 1.4 ms |
| 10,093 characters | 167 to 182 ms | 60 to 77 ms | 3.7 to 5.1 ms | 2.7 to 3.4 ms | 1.1 to 2.1 ms |
| 35,019 characters | 728 to 737 ms | 310 to 349 ms | 13 to 15 ms | 7 to 10 ms | 3.6 to 9.2 ms |

At the end of the text no span follows the caret, so both cost the same within the noise of these runs.

How it was checked (`packages/.../native-tests/android`):

- `MdEditableTest`: in 40 configurations (four document sizes, `lineHeight` on and off; typing at the start, in the
  middle and at the end, deleting in the middle and at the end) no span change of a layout span reaches
  `DynamicLayout`, a key reflows once for its text change plus once per layout span the decoration adds or removes
  (none did in these keystrokes), and the layout equals a fresh one afterwards. The same test with the platform's
  `Editable` counts 267 reflows for one key in the middle of 2,000 characters.
- `ReflowOracleTest`: 2,511 random operations (edits, IME commits, deletes and compositions, edits at the end,
  `setValue`, selections, `lineHeight` toggles, width changes, `setText`, span moves by `setSpan` and from text
  watchers); after each one the view's layout equals a fresh layout of its text: 0 differences with `MdEditable` and
  with the platform's `Editable`. A control run that hides span moves from the layout finds 208 differences.
- An adversarial review found three faults in the first version, each fixed with a regression test in
  `MdEditableTest`: a `setSpan` that a span watcher makes during the edit's own report was dropped (layouts went stale
  in 23 of 60 edits); `lineHeight` still forwarded the resize of its whole-text span (three whole-document reflows per
  key); a wrapper copied into a `SpannedString` kept the source editable alive. A fourth was found when the result was
  ported: at the very end of the text `SpannableStringBuilder` reports the `lineHeight` span with its old end unknown,
  so typing there still cost three whole-document reflows; the filter now recognises that report too.
- A second adversarial review attacked the ported filter with 49,509 operations. With the decoration's own spans no
  layout went stale. With spans a test places it found three kinds the reasoning does not cover: WrapTogetherSpans off
  paragraph boundaries, `SPAN_PARAGRAPH` spans that `change` moves unannounced, and spans whose height depends on where
  they end (459 layouts stale only with `MdEditable`). The filter now forwards their reports, and those of empty spans
  (`reportsTheFilterCannotProveRedundantReachTheLayout`, 14 cases); the same suite then leaves 5, all with shapes the
  decoration cannot create (an empty line-height span at a paragraph boundary, a misaligned WrapTogetherSpan the edit
  does not report) that the platform's own text-change reflow also lays out wrongly; the platform ends up exact there
  only because another span's report happens to reflow the region. Mutation testing of the committed tests: 19 of 24
  mutants of `MdEditable` fail them; the 5 that pass are argued equivalent (a defensive depth check, the position and
  zero-length checks, and the start condition of the enclosing rule, whose drops left the layout exact in probes).
- The reviewer's twin oracle compared the filtered view with a platform view under identical operations, including
  RTL text, surrogate pairs, CRLF, undo and redo, handwriting insert mode, pixels, cursor and selection paths and
  accessibility: no difference in 1,936 operations (164 of them appends at the end of the text, 46 `lineHeight`
  toggles), and none in 1,152 operations in handwriting insert mode, rerun on the filter of that time, guards
  included; with one line height span per paragraph insert mode found 5 (next point). Its sensitivity control finds 42
  of 48 span additions hidden from the layout. It lives in the scratch harness of the experiment, not in the
  repository.
- A third adversarial review attacked the per-paragraph line heights (32,831 operations from production paths, the
  earlier suites again, mutation testing and a before/after timing) and found four problems, each now fixed with a
  regression test:
  - A replacement of the same length that removes a line break after a heading (a space typed over the selected
    line break, or a `setValue` that does it) left the joined line at the next paragraph's height, with the platform's
    `Editable` too: the text turns that paragraph's span into an empty span at the joined paragraph's end, the text
    change reflow applies it, and with no length change nothing reports the joined span. The decorator now sets the
    joined paragraph's span again when it removes such an empty span (`LineHeightTest.aJoinKeepsTheJoinedLinesHeight`:
    5 documents, 4 ways to edit, both `Editable`s; 30 of 40 were stale before). A join costs a bounded number of
    reflows (`MdEditableTest.aJoinReLaysOutOnlyTheParagraphsAroundIt`: 10 reflows and 1,031 characters laid out for a
    backspace join at every document size; a variant that set every line height span again re-laid out 140,000
    characters per join at 35,000).
  - In handwriting insert mode (API 34 and later), a delete that brought the insertion point to a paragraph start
    left the placeholder's second line at the old height, with `MdEditable` only (5 of 1,152 operations): the text
    change reflow does not follow the placeholder, and there every report the filter drops would have re-laid out the
    whole text. An edit in insert mode whose reports were dropped now gets one whole-text reflow
    (`MdEditableTest.anEditInHandwritingInsertModeStaysExact`). Insert mode costs one reflow of the document per key:
    54 to 79 ms at 35,019 characters, where the platform's `Editable` takes about 142 seconds per key, because each of
    its 2,453 span reports re-lays out the whole text there.
  - A text watcher that edits the text from `onTextChanged`, which `TextWatcher` forbids, left 21 of 184 edits stale
    with `MdEditable` only (the platform's `Editable` throws or goes stale in 151 of them itself). An edit overtaken
    like that now forwards all its reports (`anEditMadeBeforeTheLayoutSawTheOuterOneLeavesNoMdEditableOnlyStaleness`;
    in the earlier suite's nested-edit mode MdEditable-only stale went from 9 to 0, the 118 shared ones stay). An
    edit a listener makes from `afterTextChanged`, as autoformatting does, keeps the filter
    (`anAutoformatInAfterTextChangedKeepsTheFilter`).
  - The first decoration of a long document took about twice as long (35,019 characters with `lineHeight`: about
    330 ms against 169 ms with the single span, the reviewer's timing on layoutlib). `SpannableStringBuilder.setSpan`
    keeps its spans sorted by start and re-indexes everything after an insertion; the decorator now adds from the
    first start up and removes from the last start down. Timed in one JVM, interleaved, medians of six: 301 to 143 ms
    with `lineHeight`, 170 to 97 ms without (10,093 characters: 32 to 20 ms and 20 to 15 ms); a keystroke costs the
    same as before. The gain comes from the order of the additions; the order of the removals helps when `lineHeight`
    is switched off (the decorator alone: 123 to 103 ms). Switching `lineHeight` on or off on a laid-out
    35,019-character view stays at about 240 ms (35 ms with the single span): every paragraph's span is added or
    removed among the others and re-lays out its paragraph. That is accepted, since the prop rarely changes.
  Mutation testing found the filter's guard for a paragraph span's moved end caught only by one random oracle
  operation; `anEndTheEditMovesToAParagraphBoundaryReachesTheLayout` now catches it with a span whose margin follows
  its end. Giving the line height spans `INCLUSIVE` flags instead of paragraph flags is still caught only by one oracle
  operation; `documentsReplacedBySetValueKeepTheirLineHeights` (330 whole-document `setValue`s) passes with that
  mutant too.
- A review of those fixes (two adversarial agents) found no stale layout from them: 4,211 joins of seven kinds,
  undo and redo included, with both `Editable`s; no pixel difference from the sorted order in 11,594 states; the
  overtaken-edit rule never fires on a normal path (0 of 26,294 replaces from production paths, `afterTextChanged`
  edits, input filters, IME batch edits, paste and undo included); in insert mode 0 of 1,152 twin operations and 0 of
  5,173 attack operations stale with `MdEditable` only, against a fresh layout of what the view shows. It found three
  test gaps, now closed: no test bounded the cost of a join or noticed the overtaken-edit rule firing after an allowed
  edit, and the commit message credited both sort orders with the first-decoration gain.
- It also found an Android bug: a pure insertion moves spans whose start is a point at the insertion offset (the
  cursor's) behind the new text but leaves a paragraph or inclusive start there, and `SpannableStringBuilder` does
  not restore its order by start afterwards, so `getSpans` prunes its interval tree wrongly and misses that span until
  the next `setSpan` or `removeSpan` (shown on a dump of its private arrays). With `lineHeight`, inserting several
  lines at a paragraph start the caret was moved onto hits it: in 528 of 768 such inserts the text change reflow laid
  out the new lines without their height, with either `Editable`; the decoration's own span changes in the same edit
  repair it, and no layout was stale afterwards (`LineHeightTest.anInsertAtAParagraphStartTheCaretMovedOntoStaysExact`).
  A span a test placed with an inclusive start at the cursor showed the same bug as a lasting stale line with
  `MdEditable` only; with the platform's `Editable` the tree happened to keep that span at its root. No workaround
  is built: one would re-sort the span array on every keystroke.

What remains:

- **`lineHeight` (decided: one span per paragraph).** A `LineHeightSpan` is a `WrapTogetherSpan`: `DynamicLayout`
  re-lays out all of it on any edit inside it, so the former single span over the whole text made every key re-lay out
  the document (45 to 72 ms per key at 35,000 characters). Each paragraph now has its own span, flagged
  `SPAN_PARAGRAPH`, so `SpannableStringBuilder` keeps it on paragraph boundaries through every edit and removes it when
  a replacement takes its whole paragraph; heading lines scale the height by the heading's font size, as on iOS
  (before, Android squeezed a heading into a body line). With `lineHeight` a key now re-lays out its paragraph only:
  3 to 10 ms per key at 35,000 characters, one reflow, 4 to 95 characters laid out per key (`MdEditableTest`; the test
  bounds the characters laid out per reflow by the longest paragraph, with and without `lineHeight`). `LineHeightTest`
  checks the height of all 1,936 lines of 334 documents (141 heading lines, 179 collapsed), that each paragraph
  keeps exactly one span through splits, joins, typing at both ends and whole-document `setValue`s, and joins of
  paragraphs whose heights differ (see the third review above). The first version used `INCLUSIVE_EXCLUSIVE`
  spans: a large replacement left them misaligned and empty until the decoration repaired them, and `ReflowOracleTest`
  caught a stale layout with the platform's `Editable` as well as with `MdEditable`. The filter forwards a paragraph
  span's report only where `change` can have moved it unannounced (at the first paragraph boundary after an edit that
  replaced a line break), so typing and deleting within a paragraph stay at one reflow.
- **emoji2:** replacing AppCompat's `EmojiEditableFactory` gives up emoji2's batching of EmojiSpan notifications while
  EmojiCompat is loaded, and with it emoji2's full-document reflow at the end of each batch (from its bytecode;
  EmojiCompat is not loaded on layoutlib).
- **UNVERIFIED:** phones, API levels other than 36 (the code uses `getTextWatcherDepth`, public since API 23; the
  minimum is 24), hardware-accelerated drawing at runtime, and behaviour with EmojiCompat loaded.

## Verified and unverified

| Claim | Status |
|---|---|
| The core's spans match markdown-it on visible characters and inline and block formats | Verified by fuzz in Jest |
| A grid edit changes only the edited cell (or row, for a structural edit) and keeps the value a table | Verified by fuzz in Jest |
| Grid focus moves without the keyboard flickering; IME, Enter and Tab in cells on phones | UNVERIFIED (no devices) |
| The Android planner port equals the JS planner | Verified: 348 of 348 fixtures |
| No hidden character is removed by any edit at any caret (Android) | Verified on layoutlib for 7 input paths, 331 documents, 15,438 carets, 108,066 operations; real keyboards UNVERIFIED |
| An Android keystroke reflows once, plus once per layout span the decoration adds or removes, and the layout stays exact (`MdEditable`) | Verified on layoutlib (API 36): 40 keystroke configurations, 2,511 random operations against a fresh layout; phones and other API levels UNVERIFIED |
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

## Decisions of the owner (2026-12-17)

1. Package name `@ronradtke/react-native-markdown-display-wysiwyg`, React Native 0.82 or newer, New Architecture
   only: accepted.
2. Screen readers hear raw markdown in the native views: accepted; a mapping layer only if someone needs it.
3. `markdownit` plugins: the renderer (`Markdown`, `MarkdownPreview`) uses them as before. The editor, JavaScript and
   native alike, takes the block structure from the same markdown-it instance and styles inline text with
   markdown-it's core rules, so syntax the span parser does not model, such as an inline plugin's `==mark==`, stays
   raw markdown with its symbols: accepted (`__tests__/markdownSpans.test.ts`, "an inline plugin the span parser does
   not model stays raw source").
4. The add-on with grids: `richInputComponent` replaces the grid input, so tables stay styled source in the native
   view; the owner tests it on devices (checklist in the add-on README).
5. Android with `lineHeight` on long documents: one span per paragraph; done (see "Android typing cost").

## Open points

- Heading font sizes differ between the native ports: iOS divides the core's heading sizes (26/22/19/17/16/15) by a
  14 point body (`ios/MDWTextStorage.mm`, React Native's default size), Android by a 16 point body
  (`android/.../ProseDecorator.kt`), and Android's body defaults to the EditText theme's size, not 14. An H1 is 1.86
  times the body on iOS and 1.63 times on Android. Which base is right is a decision; it changes the size of every
  heading on one platform.
