# Native test harnesses

Two harnesses for the native code of the add-on that run on a Linux desktop, without a device, a simulator, a React
Native app or the iOS SDK:

- `android/` runs the React Native independent Kotlin sources of `../android` on layoutlib.
- `ios-core/` tests the C++ decoration core of `../ios` and syntax-checks the ObjC++ sources against stubs.

They are not part of the root Jest run, the npm package (`files` in `../package.json`) or the pod (`source_files` of
`../RNMarkdownWysiwyg.podspec`). Everything they generate lies in `build/` here and in Gradle's own directories under
`android/`; all of it is gitignored.

The times below were measured on the Linux container this was set up in (no phone, no Mac).

## Corpora

Both harnesses compare the native ports against the TypeScript reference (`../src/planDecorations.ts`,
`../src/wire.ts` and `buildMarkdownSpans` of the core library in `../../../src`) through generated corpora. They are
not committed; generate them first, and again after a change of those sources or of
`../test-fixtures/planner-fixtures.json`:

```sh
npm install                 # once, in the repository root
sh gen-corpora.sh           # in this directory; about 5 s
```

`gen-corpora.sh` compiles the package with the repository's TypeScript (`npx tsc`, the same build as
`npm run fixtures`) into `build/ts` and writes `build/corpus/android/` (`android/gen-corpus.js`) and
`build/corpus/ios-core/` (`ios-core/gen-corpus.js`, `ios-core/gen-bench.js`). The output is deterministic: the random
documents come from fixed mulberry32 seeds.

## Android: `android/`

A Gradle project with two modules. `:prose` compiles the Kotlin files of `../android/src/main/java` where they lie,
all except `MarkdownProseViewManager.kt`, and runs JUnit tests on layoutlib through Paparazzi 2.0.0-alpha05
(layoutlib 16.2.1, SDK 36), with AGP 8.13.2 and Kotlin 2.3.0. `:reflow-agent` builds a java agent (ASM 9.8) that every
test JVM of `:prose` runs with: it counts `DynamicLayout.reflow`, the characters each reflow lays out after widening
its region, and the callbacks of `DynamicLayout`'s ChangeWatcher in layoutlib's framework classes, so tests can assert
how often and how much an edit re-lays out.

What it proves:

- `MarkdownProseView.kt`, `MdEditable.kt`, `ProseDecorator.kt`, `ProseSpans.kt`, `PlanDecorations.kt` and `MarkdownWire.kt` compile
  against compileSdk 36 and do not depend on React Native: the task `checkNoReactNativeImports` fails the build when
  one of them mentions `com.facebook`.
- `PlannerAndWireTest`: the Kotlin planner reproduces every case of `../test-fixtures/planner-fixtures.json` exactly
  (348 cases), the Kotlin FNV-1a equals `wire.ts` on 6 samples and all 331 fuzz documents, and shifting spans keeps
  markers out of typed text.
- `ProseViewTest`: on the real Android text stack (layoutlib's `EditText`, `Layout`, spans, `InputConnection`) hidden
  markers take zero width while the text stays markdown; the reveal invariant holds under seven edit paths (IME
  deletes, composing, the DEL key path, touch selections) at every caret of 331 documents; on documents of 2k to 35k
  characters a keystroke and the arrival of its spans change fewer than 20 spans on average (the cost is logged next
  to a full re-decoration); `setValue` is one minimal replace that ends a composition; spans stay on their text
  through local edits; boundary keys, events, paste and content size; a rendered sample is written to
  `android/out/render-sample.png`.
- `ReviewFixesTest`: regression tests of the review findings AND-1 to AND-7.
- `MdEditableTest`: the view's `Editable` keeps DynamicLayout's watcher wrapped and invisible to the framework
  (`getSpans`, `getSpanStart`/`End`/`Flags`, `nextSpanTransition`, `removeSpan` across width changes, `setText` and
  copies); on documents of 2k to 35k characters, with and without `lineHeight`, typing at the start, in the middle and
  at the end and deleting in the middle and at the end (40 configurations), no span change of a layout span reaches
  `DynamicLayout` and a key reflows once per text change plus once per layout span the decoration adds or removes, each
  over no more than a paragraph (a
  control with the platform's `Editable` counts 267 reflows for one key); the regressions of the reflow filter's
  reviews (a span watcher's move during an edit reaches the layout; a wrapper copied into another text stays inert);
  and the reports the filter must forward because its reasoning does not cover them (spans a test places: an
  end-dependent span, WrapTogetherSpans off paragraph boundaries, a SPAN_PARAGRAPH span, one whose margin follows the
  end the edit moved, a span of another kind); an edit in handwriting insert mode, and edits a text watcher makes from
  `onTextChanged` (never stale where the platform's `Editable` is exact); what a join costs with line heights, and an
  autoformat listener in `afterTextChanged` that must not switch the filter off.
- `LineHeightTest`: with `lineHeight`, every line of 334 documents has its paragraph's height (heading lines scaled by
  the heading's size, collapsed lines none); each paragraph keeps exactly one line height span through edits and
  whole-document `setValue`s; joining a heading line with the next paragraph keeps the joined line's height, however
  the edit arrives, with both `Editable`s; inserting lines at a paragraph start the caret was moved onto stays exact
  despite a `SpannableStringBuilder` bug that loses the span order there.
- `ReflowOracleTest`: after each of 2,511 random operations the view's layout equals a fresh layout of its text, with
  the view's `Editable` and with the platform's; a control run that hides span moves from the layout must be caught.
- `KeystrokeProfileTest` only measures and logs where a keystroke's time goes, and what a key costs by caret position
  with the view's `Editable` and with the platform's, in the same run (no assertions).

What it does not prove:

- layoutlib is real Android framework code running on a desktop JVM, not a device or an emulator: no real keyboard or
  IME, no key character map (the DEL key path is driven through `BaseKeyListener`), no touch input, no hardware
  rendering, and other timing. All millisecond figures are desktop JVM figures, not phone figures.
- Reflow counts and the layout oracle cover layoutlib's `DynamicLayout` and `SpannableStringBuilder` (API 36) only;
  other API levels, EmojiCompat loaded and hardware-accelerated drawing are not exercised.
- layoutlib lacks `android.view.inputmethod.InputConnectionWrapper`; `prose/src/test/java` has a test-only copy that
  forwards every call, as the platform class does.
- `MarkdownProseViewManager.kt` is not compiled: react-android could not be downloaded where this was set up. The
  Fabric glue (codegen delegate and interface, props, events, commands) and the add-on's own `../android/build.gradle`
  are not exercised; neither is the add-on inside an app.

Tools: JDK 17 or newer (the sources target Java 17; run here with OpenJDK 21), Gradle 9.0 (no wrapper is committed:
use a local Gradle 9.0 installation), and an Android SDK with `platforms;android-36` and `build-tools;36.0.0`, given by
`ANDROID_HOME` or `ANDROID_SDK_ROOT`, or by `sdk.dir` in an uncommitted `android/local.properties`. The first run
downloads AGP, Kotlin, Paparazzi with layoutlib, appcompat, JUnit and Gson from Google's Maven repository and Maven
Central; with a filled Gradle cache it runs `--offline`.

```sh
sh gen-corpora.sh
cd android
ANDROID_HOME=/path/to/android-sdk gradle --offline --max-workers=1 :prose:testDebugUnitTest
```

Expected: 36 tests, all `PASSED`, among the output `ADDON[jvm] planner fixtures: 348 checked, 0 mismatches []` and
`ADDON[layoutlib][sdk=36] invariant: violations=0 [] ...`. Gradle skips the test task while neither the sources, the
fixtures nor the corpus changed; add `--rerun` to the task to run it anyway. About 1.5 minutes here (4 cores, filled
Gradle cache), nearly all of it in the tests; the reveal-invariant test and the reflow oracle take about 30 seconds
each.

## iOS: `ios-core/`

What it proves:

- `run-tests.sh` compiles `../ios/MDWDecorationCore.cpp` with `test_core.cpp` twice, with g++ (`-Werror`,
  AddressSanitizer and UndefinedBehaviorSanitizer) and with clang++ (`-Werror -Wconversion -Wshadow`), and runs both.
  The C++ planner must equal `planDecorations.ts` exactly on the 348 fixture cases and 105836 random caret and range
  cases (with FNV-1a parity and the reveal invariant), span shifting, minimal edits and caret snapping are checked
  directly, and the incremental decorator, driven as `MDWTextStorage.mm` drives it over 400 edit chains with six
  seeds, must always produce the attributes of a decoration from scratch.
- `syntax-check.sh` parses and type-checks the five ObjC++ files of `../ios` with clang (`-fobjc-arc`, C++20) against
  the `RNMarkdownWysiwygSpec` headers that the repository's `@react-native/codegen` generates from the current
  component spec (`codegen-headers.js`) and against minimal hand-written stubs of Foundation, UIKit, CoreText and
  React in `stubs/`.
- `mutate.sh` checks the tests themselves: each of 12 mutants of the core must make `test_core` fail.
- `bench.sh` measures the per-keystroke cost of the core on 2k, 5k and 10k unit documents.
- `eval-podspec.rb` evaluates the podspec with CocoaPods and React Native's `react_native_pods.rb` and lints it.

What it does not prove:

- The ObjC++ sources are never compiled with the iOS SDK, linked or run. The stubs declare only what the sources use,
  with signatures written by hand, so a wrong selector, type or nullability against the real UIKit, Foundation,
  CoreText or React headers is not found; `ShadowNodes.h` is a stub as well. TextKit layout, `UITextView` behaviour,
  Fabric mounting, events and commands are untested.
- The C++ core runs on x86-64 Linux with GCC and Clang and their standard libraries, not with Apple Clang on arm64.
  The bench figures are desktop figures.
- At the time of writing one mutant, `span diff without line`, survives (`0 failures`): no test distinguishes
  widening the dirty range of a changed span to its whole lines from taking the span's own range.

Tools: Node with the repository's `npm install` (corpus and codegen headers), g++ and clang++ with C++20 (here GCC 13.3
and Clang 18.1), python3 for `mutate.sh`, Ruby with the `cocoapods` gem for `eval-podspec.rb`.

```sh
sh gen-corpora.sh
sh ios-core/run-tests.sh          # about 25 s; ends twice with "1411266 checks, 0 failures"
sh ios-core/syntax-check.sh       # about 2 s; "OK" for each of the five .mm files
sh ios-core/mutate.sh             # about 70 s; every line but one with failures > 0
sh ios-core/bench.sh              # about 5 s
ruby ios-core/eval-podspec.rb ../RNMarkdownWysiwyg.podspec   # ends with "lint results: 0"
```
