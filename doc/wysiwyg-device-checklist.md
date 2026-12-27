# Rich Mode Device Checklist

The rich mode (`MarkdownStyledTextInput`) renders the markdown source as styled
children of a multiline `TextInput`; the markers stay visible. The parser and
the editor logic are covered by Jest, but the native behaviors below can only
be verified on hardware. Run through this list on a physical iOS device and a
physical Android device (plus one Android device with a non-Latin keyboard)
before calling the mode production ready. Use the example app in `example/`
with the mode toggle set to "Rich text".

## iPhone run (about 15 minutes)

Rich mode was run on an Android 11 emulator (React Native 0.84) and never on iOS. These points decide
whether it can be released; the full list follows below. Start the app from `example/` as its README
says, on a real iPhone, and choose "Rich text".

1. [ ] The toolbar shows icons, not empty boxes.
2. [ ] Type `hello world foo`, select `world`, press Bold and type `X`: the text is `hello **X** foo`.
3. [ ] Type `- a`, Enter, `b`, Enter, `c`; put the caret behind `a`, press Enter and type `NEW`: there is a
       new item between `a` and `b`, and nothing else changed.
4. [ ] On an empty line press the bullet button and type `milk`: the line is `- milk`.
5. [ ] Put the caret inside bold text and press the highlighted Bold button: the markers disappear and the
       caret stays where it was.
6. [ ] Type fast with autocorrect on, for example `teh quick brwon fox`: no doubled or lost words, and
       corrections land in place.
7. [ ] Switch between plain and rich text while the keyboard is open: it stays open and the caret stays.
8. [ ] Paste a long answer with headings, lists, code and a table, then type at its end: typing keeps up.
9. [ ] Type an emoji, then `*x*`: note whether `x` turns italic at once or only after the next key.
10. [ ] Turn on "Table grids" and insert a table: tap a cell, type, move on with Enter; the keyboard stays
        open and the text is in the right cell.
11. [ ] With `- a` and `- b` in two lines put the caret at the start of the second line and press the bullet
        button: the marker disappears, the caret stays at the start of the line, and the text does not flicker.
12. [ ] With a table as a grid and text below it, type `XYZ` at the end of that text: the letters stay in this
        order.

## Typing and caret

- [ ] Type a sentence quickly; no dropped or duplicated characters.
- [ ] Type `**bold** then plain` character by character; "bold" turns bold when the
      second `**` is typed, the markers turn grey, and "then plain" stays plain.
- [ ] Type `snake_case_name`, `2 * 3 * 4`, `C++` and a URL with underscores; nothing
      is styled and the value equals what was typed.
- [ ] Place the caret in the middle of a bold word and type; the caret does not jump.
- [ ] Press Enter inside a list item; a new `- ` item appears with the caret after it.
      Press Enter on the empty item; the marker disappears.
- [ ] iOS emoji lag (known React Native limitation): with an emoji in the text, type
      `*x*`; note whether "x" turns italic. Record the result.

## Selection and toolbar

- [ ] Select text with the handles and press Bold; the selection stays on the same
      text afterwards.
- [ ] Press Bold with a collapsed caret; `**text**` is inserted with "text" selected.
- [ ] The Bold button is highlighted while the caret is inside bold text, and pressing it
      removes the markers.
- [ ] Switch between plain and rich mode with a selection active; the selection
      covers the same characters in both modes.
- [ ] Long-press to select a word; the native menu (Copy, Paste, Select All) works.

## Input methods

- [ ] Android autocorrect: type a misspelled word and accept the suggestion inside
      bold text; the correction lands in the right place and stays bold.
- [ ] iOS predictive text: accept a QuickType suggestion; no doubled words.
- [ ] CJK input (Japanese or Chinese keyboard): compose a word over several
      keystrokes; composition is not interrupted by re-rendering.
- [ ] Dictation: dictate a sentence; text appears once, with correct caret.
- [ ] Emoji keyboard: insert an emoji inside bold text; it renders bold and the
      caret advances by one glyph.
- [ ] Hardware keyboard (iPad / Android with keyboard): Shift+Arrow selection, Cmd/Ctrl+Z
      undo after typing, and after a toolbar command.

## Paste and large content

- [ ] Paste a 20k+ character log or code dump; the paste completes without a
      visible freeze and scrolling stays smooth while typing at the end.
- [ ] Paste content copied from a Windows machine (CRLF line endings); fenced code
      blocks stay literal.
- [ ] Paste a previous assistant answer containing headings, lists, tables and code
      fences; the value sent equals the pasted text.

## Rejection and controlled value

- [ ] Wire `onChangeText` to a parent that ignores edits over a length limit; the
      surface snaps back and keeps focus.
- [ ] Wire `onChangeText` through a debounce (this is unsupported); observe the
      flicker and document it, or remove the debounce.

## Rendering

- [ ] Headings render larger, with `#` in the muted syntax color.
- [ ] Underline plus strikethrough on the same text shows both decorations (`underline` enabled).
- [ ] `colorScheme="dark"` and `formatStyles` overrides apply.
- [ ] Placeholder shows when the value is empty in rich mode.
- [ ] Mixed font sizes on one input (a heading above body text) keep the caret height
      and line spacing sane on both platforms.

## Table grids (`tableEditing="grid"`, experimental)

- [ ] Type a code fence (three backticks, Enter, some text, three backticks) in the
      prose above the only table, and between two tables. The keyboard stays up, the
      caret stays where it is and no text is lost.
- [ ] Leave the fence open and tap the prose below the table: the focus moves there and
      the table turns into source. Tap a cell of the table instead: the table turns into
      source with the caret in front of it, and the keyboard stays up.
- [ ] Tap a cell; the keyboard comes up. Tab or Enter to the next cell; the keyboard
      stays up without flickering (one cell input is mounted per table at a time).
- [ ] Japanese or Korean input inside a cell composes normally.
- [ ] Enter in a cell moves down (iOS and Android send it to `onSubmitEditing`); in the
      last row it adds a row.
- [ ] Paste two rows and columns copied from a spreadsheet into a cell; they fill the
      cells below and to the right. A copied cell with a line break in it stays one cell.
- [ ] Paste two lines of plain text into a cell; they stay in it, with a space between.
- [ ] The remove buttons are dimmed, and announced as disabled, until a cell is selected.
- [ ] With `readOnly`, tapping a cell does nothing.
- [ ] Type a `|` in a cell; the value gets `\|` and the table keeps its columns.
- [ ] Scroll a wide table horizontally; the column widths look reasonable.
- [ ] VoiceOver and TalkBack announce the grid, rows and cells ("row r, column c").
- [ ] Move from the prose before a table into its first cell and back.

Record the device, OS version, React Native version and the outcome of each item
in the pull request that promotes the rich mode.
