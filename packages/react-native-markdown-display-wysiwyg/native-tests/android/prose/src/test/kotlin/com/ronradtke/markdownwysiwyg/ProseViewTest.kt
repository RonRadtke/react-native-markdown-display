package com.ronradtke.markdownwysiwyg

import android.content.ClipData
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.os.Build
import android.text.Editable
import android.text.Spanned
import android.text.TextWatcher
import android.text.style.CharacterStyle
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import androidx.core.view.ContentInfoCompat
import androidx.core.view.ViewCompat
import app.cash.paparazzi.DeviceConfig
import app.cash.paparazzi.Paparazzi
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import java.io.File
import java.io.FileOutputStream

/** The prose view on layoutlib (Android Studio's JVM build of the Android framework), driven through Paparazzi. */
class ProseViewTest {
    @get:Rule
    val paparazzi = Paparazzi(deviceConfig = DeviceConfig.PIXEL_5, theme = "Theme.AppCompat.Light.NoActionBar")

    private val ctx: Context get() = paparazzi.context

    private fun log(message: String) = println("ADDON[layoutlib][sdk=${Build.VERSION.SDK_INT}] $message")

    private class Events : MarkdownProseView.Listener {
        val changes = ArrayList<Pair<String, Int>>()
        val keys = ArrayList<String>()
        val heights = ArrayList<Float>()
        override fun onMdChange(text: String, eventCount: Int) { changes.add(text to eventCount) }
        override fun onMdSelection(start: Int, end: Int) {}
        override fun onMdContentSize(height: Float) { heights.add(height) }
        override fun onMdFocus() {}
        override fun onMdBlur() {}
        override fun onMdBoundaryKey(key: String) { keys.add(key) }
    }

    /** A view as the view manager sets it up: initial text, spans props, one commit; then measured and laid out. */
    private fun newView(doc: Corpus.Doc, widthPx: Int = 1080): MarkdownProseView = newView(doc.text, doc.spans, doc.hash, widthPx)

    private fun newView(text: String, spans: IntArray, hash: Int, widthPx: Int = 1080): MarkdownProseView {
        val view = MarkdownProseView(ctx)
        // A detached view has no LayoutParams; TextView.checkForResize dereferences them after the first layout.
        view.layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        view.setTextColor(Color.BLACK)
        view.setFontSizeProp(16f)
        view.setInitialText(text)
        view.setSpansProp(spans)
        view.setSpansHashProp(hash)
        view.commitProps()
        relayout(view, widthPx)
        return view
    }

    private fun relayout(view: View, widthPx: Int = view.width.takeIf { it > 0 } ?: 1080) {
        view.measure(View.MeasureSpec.makeMeasureSpec(widthPx, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED))
        view.layout(0, 0, view.measuredWidth, view.measuredHeight)
    }

    private fun ic(view: MarkdownProseView): InputConnection = view.onCreateInputConnection(EditorInfo())!!

    private fun hiddenSpans(text: Spanned): List<Pair<Int, Int>> = text.getSpans(0, text.length, HiddenSpan::class.java).map { text.getSpanStart(it) to text.getSpanEnd(it) }.sortedBy { it.first }

    @Test
    fun b_hiddenMarkersTakeZeroWidthAndTextStaysMarkdown() {
        val doc = Corpus.doc("inline emphasis")
        val view = newView(doc)
        view.setSelection(doc.text.length)
        relayout(view)
        assertEquals("Editable holds exactly the markdown", doc.text, view.text.toString())
        val layout = view.layout
        val hidden = hiddenSpans(view.text!!)
        log("inline emphasis hidden spans=$hidden plan=${view.plan.hidden}")
        assertEquals(view.plan.hidden.map { it.start to it.end }, hidden)
        assertTrue(hidden.isNotEmpty())
        for ((start, end) in hidden) assertEquals("zero width $start-$end", layout.getPrimaryHorizontal(start), layout.getPrimaryHorizontal(end), 0.001f)
        // A visible character keeps its width.
        assertTrue(layout.getPrimaryHorizontal(8) > layout.getPrimaryHorizontal(7))

        // Fences and a setext underline collapse their lines; a list marker is drawn as a bullet of the same length.
        val fences = Corpus.doc("fences")
        val fenceView = newView(fences)
        fenceView.setSelection(fences.text.length)
        relayout(fenceView)
        val fl = fenceView.layout
        val heights = (0 until fl.lineCount).map { fl.getLineBottom(it) - fl.getLineTop(it) }
        val lineTexts = (0 until fl.lineCount).map { fences.text.substring(fl.getLineStart(it), fl.getLineEnd(it)).trimEnd('\n') }
        log("fences lines=${lineTexts.zip(heights)} plan=${fenceView.plan.hidden}")
        assertEquals(fences.text, fenceView.text.toString())
        for ((line, height) in lineTexts.zip(heights)) if (line == "```js" || line == "~~~") assertEquals("collapsed fence line '$line'", 0, height)

        val lists = Corpus.doc("lists")
        val listView = newView(lists)
        listView.setSelection(lists.text.length)
        relayout(listView)
        val bullets = listView.text!!.getSpans(0, lists.text.length, MdBulletSpan::class.java).map { listView.text!!.getSpanStart(it) }.sorted()
        val chain = ic(listView)
        val base = android.view.inputmethod.InputConnectionWrapper::class.java.getDeclaredField("mTarget").apply { isAccessible = true }.get(chain)
        log("input connection chain: ${chain.javaClass.name} -> ${base.javaClass.name} (superclass ${base.javaClass.superclass?.name})")
        log("lists bullets=$bullets plan=${listView.plan.bullets} accessibility text='${listView.createAccessibilityNodeInfo().text}'")
        assertEquals(listView.plan.bullets, bullets)
        assertEquals(lists.text, listView.text.toString())
    }

    /** Asserts that no character removed or replaced by a user edit was hidden at that moment (plan and actual spans). */
    private class HiddenEditGuard(private val view: MarkdownProseView) : TextWatcher {
        var armed = false
        var label = ""
        val violations = ArrayList<String>()
        var checkedEdits = 0

        override fun beforeTextChanged(s: CharSequence, start: Int, count: Int, after: Int) {
            if (!armed || count == 0) return
            checkedEdits++
            val end = start + count
            val planned = view.plan.hidden.filter { it.start < end && it.end > start }
            val spanned = view.text!!.getSpans(start, end, HiddenSpan::class.java).filter { view.text!!.getSpanStart(it) < end && view.text!!.getSpanEnd(it) > start }
            if (planned.isNotEmpty() || spanned.isNotEmpty()) violations.add("$label removed [$start,$end) '${s.subSequence(start, end)}' hidden=$planned spans=${spanned.size}")
        }

        override fun onTextChanged(s: CharSequence, start: Int, before: Int, count: Int) {}

        override fun afterTextChanged(s: Editable) {}
    }

    private fun isMidSurrogate(text: String, caret: Int) = caret in 1 until text.length && Character.isHighSurrogate(text[caret - 1]) && Character.isLowSurrogate(text[caret])

    /** Start of the run of letters and digits that ends at [caret]: the word an autocorrecting keyboard replaces. */
    private fun wordStart(text: CharSequence, caret: Int): Int {
        var start = caret
        while (start > 0) {
            val codePoint = Character.codePointBefore(text, start)
            if (!Character.isLetterOrDigit(codePoint)) break
            start -= Character.charCount(codePoint)
        }
        return start
    }

    @Test
    fun c_revealInvariantUnderEveryEditPathAtEveryCaret() {
        val ops = listOf("deleteSurroundingText(1,0)", "deleteSurroundingTextInCodePoints(1,0)", "setComposingText+commitText", "setComposingRegion(word)+commitText", "onKeyDown(KEYCODE_DEL)", "tap while composing+finishComposingText+deleteSurroundingText(1,0)", "touch range selection+commitText")
        var keyPath = "unknown"
        var carets = 0
        var operations = 0
        val wrongResults = ArrayList<String>()
        val allViolations = ArrayList<String>()
        var hiddenEdits = 0
        var guardedEdits = 0
        // Measured, not asserted: an autocorrect range over the whole non-whitespace run before the caret.
        var wideReplaceHits = 0
        var wideReplaces = 0
        val started = System.nanoTime()
        for (doc in Corpus.fuzz) {
            val view = newView(doc)
            val guard = HiddenEditGuard(view)
            view.addTextChangedListener(guard)
            val ic = ic(view)
            fun reset() {
                guard.armed = false
                ic.finishComposingText()
                view.setValue(doc.text, view.eventCount)
                view.setSpansProp(doc.spans)
                view.setSpansHashProp(doc.hash)
                view.commitProps()
            }
            for (caret in 0..doc.text.length) {
                if (isMidSurrogate(doc.text, caret)) continue
                carets++
                for ((opIndex, op) in ops.withIndex()) {
                    reset()
                    assertEquals(doc.text, view.text.toString())
                    if (opIndex == 5) {
                        // The keyboard still composes the end of the document when the user taps at the caret.
                        view.setSelection(doc.text.length)
                        ic.setComposingRegion(maxOf(0, doc.text.length - 3), doc.text.length)
                    }
                    // Op 6 selects up to three characters after the caret in touch mode (a handle drag), the others place a caret.
                    val rangeEnd = if (opIndex == 6) minOf(doc.text.length, caret + 3).let { if (isMidSurrogate(doc.text, it)) it + 1 else it } else caret
                    view.setSelection(caret, rangeEnd)
                    assertEquals(caret, view.selectionStart)
                    // The planner invariant itself, at this selection: no hidden range touches [caret, rangeEnd].
                    val bad = view.plan.hidden.filter { it.start <= rangeEnd && it.end >= caret }
                    if (bad.isNotEmpty()) allViolations.add("${doc.name}@$caret..$rangeEnd $op plan hides a neighbour: $bad")
                    guard.label = "${doc.name}@$caret $op"
                    guard.armed = true
                    when (opIndex) {
                        0 -> ic.deleteSurroundingText(1, 0)
                        1 -> ic.deleteSurroundingTextInCodePoints(1, 0)
                        2 -> {
                            ic.setComposingText("ab", 1)
                            ic.setComposingText("abc", 1)
                            ic.commitText("abc ", 1)
                        }
                        3 -> {
                            ic.setComposingRegion(wordStart(view.text!!, caret), caret)
                            ic.commitText("Word", 1)
                        }
                        5 -> {
                            ic.finishComposingText()
                            ic.deleteSurroundingText(1, 0)
                        }
                        6 -> ic.commitText("x", 1)
                        else -> {
                            val down = KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DEL)
                            keyPath = try {
                                view.onKeyDown(KeyEvent.KEYCODE_DEL, down)
                                "TextView.onKeyDown"
                            } catch (error: Throwable) {
                                // Layoutlib cannot load a KeyCharacterMap. TextView.doKeyDown opened a batch edit around the key
                                // listener that the exception skipped closing (no handler there); close it as a returning call does.
                                view.endBatchEdit()
                                // Do what BaseKeyListener.backspace does with the framework's own offset.
                                val method = android.text.method.BaseKeyListener::class.java.getDeclaredMethod("getOffsetForBackspaceKey", CharSequence::class.java, Int::class.javaPrimitiveType)
                                method.isAccessible = true
                                val from = method.invoke(null, view.text, caret) as Int
                                if (from < caret) view.text!!.delete(from, caret)
                                "BaseKeyListener.getOffsetForBackspaceKey + delete (onKeyDown threw ${error.javaClass.simpleName}: ${error.message?.take(80)})"
                            }
                        }
                    }
                    guard.armed = false
                    operations++
                    // The text after the plain deletes is the document minus exactly the character before the caret.
                    val after = view.text.toString()
                    if (caret > 0 && (opIndex == 0 || opIndex == 1 || opIndex == 5)) {
                        val from = if (opIndex == 1) doc.text.offsetByCodePoints(caret, -1) else caret - 1
                        val expected = if (opIndex != 1 && Character.isLowSurrogate(doc.text[caret - 1])) null else doc.text.removeRange(from, caret)
                        if (expected != null && after != expected) wrongResults.add("${doc.name}@$caret $op -> '$after'")
                    }
                    if (opIndex == 2 && after != doc.text.substring(0, caret) + "abc " + doc.text.substring(caret)) wrongResults.add("${doc.name}@$caret $op -> '$after'")
                    if (opIndex == 6 && after != doc.text.substring(0, caret) + "x" + doc.text.substring(rangeEnd)) wrongResults.add("${doc.name}@$caret..$rangeEnd $op -> '$after'")
                }
                // Measured only: replace the whole non-whitespace run before the caret.
                reset()
                view.setSelection(caret)
                var start = caret
                while (start > 0 && !doc.text[start - 1].isWhitespace()) start--
                if (start < caret) {
                    wideReplaces++
                    if (view.plan.hidden.any { it.start < caret && it.end > start }) wideReplaceHits++
                }
            }
            allViolations.addAll(guard.violations)
            hiddenEdits += view.hiddenEditCount
            guardedEdits += guard.checkedEdits
        }
        val seconds = (System.nanoTime() - started) / 1e9
        log("invariant: ${Corpus.fuzz.size} documents, $carets carets, $operations operations (${ops.joinToString()}), $guardedEdits removing edits checked, ${"%.1f".format(seconds)} s")
        log("invariant: DEL key path = $keyPath")
        log("invariant: violations=${allViolations.size} ${allViolations.take(10)} view.hiddenEditCount total=$hiddenEdits wrong results=${wrongResults.size} ${wrongResults.take(5)}")
        log("invariant: violations by op ${ops.associateWith { op -> allViolations.count { it.contains(" $op ") } }}")
        log("measured only: whole non-whitespace run before the caret contains a hidden character in $wideReplaceHits of $wideReplaces carets")
        assertEquals(emptyList<String>(), allViolations)
        assertEquals(0, hiddenEdits)
        assertEquals(emptyList<String>(), wrongResults)
    }

    @Test
    fun d_spanDiffingCostPerKeystroke() {
        for (perf in Corpus.perf) {
            val first = perf.steps[0]
            val view = newView(perf.text, first.spans, first.hash)
            val ic = ic(view)
            view.setSelection(perf.offset)
            // Warm-up keystroke.
            ic.commitText("y", 1)
            view.setSpansProp(perf.steps[1].spans)
            view.setSpansHashProp(perf.steps[1].hash)
            view.commitProps()
            var typeNs = 0L
            var applyNs = 0L
            var typeChanges = 0
            var applyChanges = 0
            val keys = perf.steps.size - 2
            for (k in 2 until perf.steps.size) {
                val t0 = System.nanoTime()
                ic.commitText("y", 1)
                val t1 = System.nanoTime()
                typeChanges += view.lastSpanChanges
                assertEquals("text is what JS computed spans for", perf.steps[k].hash, MarkdownWire.fnv1a(view.text!!))
                view.setSpansProp(perf.steps[k].spans)
                view.setSpansHashProp(perf.steps[k].hash)
                view.commitProps()
                val t2 = System.nanoTime()
                applyChanges += view.lastSpanChanges
                typeNs += t1 - t0
                applyNs += t2 - t1
            }
            // Reference: the same text decorated from scratch (all derived spans removed, then re-added).
            val text = view.text!!
            val t3 = System.nanoTime()
            for (span in text.getSpans(0, text.length, MdSpan::class.java)) text.removeSpan(span)
            view.commitProps()
            val fullNs = System.nanoTime() - t3
            val total = text.getSpans(0, text.length, MdSpan::class.java).size
            log("diffing ${perf.text.length} chars (${perf.steps[0].spans.size / 7} wire spans, $total derived spans): keystroke (commitText, shifted spans) avg ${"%.3f".format(typeNs / 1e6 / keys)} ms with ${"%.1f".format(typeChanges.toFloat() / keys)} span changes; matching spans prop avg ${"%.3f".format(applyNs / 1e6 / keys)} ms with ${"%.1f".format(applyChanges.toFloat() / keys)} span changes; full re-decoration ${"%.2f".format(fullNs / 1e6)} ms with ${view.lastSpanChanges} span changes")
            assertTrue("diffing touches few spans per keystroke", typeChanges / keys < 20 && applyChanges / keys < 20)
        }
    }

    @Test
    fun e_setValueIsOneMinimalReplaceAndEndsComposition() {
        val doc = Corpus.doc("inline emphasis")
        val view = newView(doc)
        val events = Events()
        view.listener = events
        val changes = ArrayList<Triple<Int, Int, Int>>()
        view.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence, start: Int, before: Int, count: Int) { changes.add(Triple(start, before, count)) }
            override fun afterTextChanged(s: Editable) {}
        })
        val editable = view.text
        val next = doc.text.replace("**bold**", "**very bold**")
        view.setValue(next, view.eventCount)
        log("setValue changes=$changes eventCount=${view.eventCount} events=${events.changes}")
        assertEquals(next, view.text.toString())
        assertSame("same Editable: no setText", editable, view.text)
        assertEquals("one replace of the differing middle only", listOf(Triple(7, 0, 5)), changes)
        assertEquals("a JS value is no user edit", 0, view.eventCount)
        assertEquals(emptyList<Pair<String, Int>>(), events.changes)

        // A user edit makes an older setValue obsolete.
        val ic = ic(view)
        view.setSelection(next.length)
        ic.commitText("!", 1)
        assertEquals(1, view.eventCount)
        assertEquals(listOf("$next!" to 1), events.changes)
        view.setValue("stale", 0)
        assertEquals("$next!", view.text.toString())

        // While the keyboard composes, setValue applies at once as one replace and ends the composition.
        ic.setComposingText("ab", 1)
        val composingStart = BaseInputConnection.getComposingSpanStart(view.text!!)
        val composingEnd = BaseInputConnection.getComposingSpanEnd(view.text!!)
        val composed = view.text.toString()
        changes.clear()
        view.setValue("# Title\n$composed", view.eventCount)
        assertEquals("applied while composing", "# Title\n$composed", view.text.toString())
        assertEquals("composition ended", -1, BaseInputConnection.getComposingSpanStart(view.text!!))
        assertEquals("applied as one insert", listOf(Triple(0, 0, 8)), changes)
        assertSame(editable, view.text)
        assertEquals("a JS value is no user edit", 2, view.eventCount)
        log("setValue while composing [$composingStart,$composingEnd): changes=$changes composing now ${BaseInputConnection.getComposingSpanStart(view.text!!)}")

        // Undo after a setValue, through the framework's text context menu action (informational).
        val beforeUndo = view.text.toString()
        val handled = view.onTextContextMenuItem(android.R.id.undo)
        log("undo after setValue: handled=$handled text changed=${view.text.toString() != beforeUndo} -> '${view.text.toString().take(30)}'")
    }

    @Test
    fun spansApplyOnlyToTheirTextAndShiftThroughLocalEdits() {
        val text = "**bold** x"
        val doc = Corpus.fuzz.first() // any spans with another hash
        val view = newView(text, doc.spans, doc.hash)
        view.setSelection(text.length)
        assertEquals("spans of another text are not applied", emptyList<Pair<Int, Int>>(), hiddenSpans(view.text!!))
        val spans = intArrayOf(MarkdownWire.BOLD, 0, 2, 6, 8, 0, 0)
        view.setSpansProp(spans)
        view.setSpansHashProp(MarkdownWire.fnv1a(text))
        view.commitProps()
        assertEquals(listOf(0 to 2, 6 to 8), hiddenSpans(view.text!!))
        // Local edits before the matching spans arrive: the previous spans move with the text.
        val ic = ic(view)
        view.setSelection(0)
        ic.commitText("ab ", 1)
        view.setSelection(view.text!!.length)
        assertEquals("ab **bold** x", view.text.toString())
        assertEquals(listOf(3 to 5, 9 to 11), hiddenSpans(view.text!!))
        view.setSelection(7)
        ic.commitText("er", 1)
        view.setSelection(view.text!!.length)
        assertEquals("ab **boerld** x", view.text.toString())
        assertEquals(listOf(3 to 5, 11 to 13), hiddenSpans(view.text!!))
        assertEquals(listOf(5 to 11), view.text!!.getSpans(0, view.text!!.length, MdStyleSpan::class.java).map { view.text!!.getSpanStart(it) to view.text!!.getSpanEnd(it) })
        // A spans prop for an older text waits; one for the current text applies.
        view.setSpansProp(spans)
        view.setSpansHashProp(MarkdownWire.fnv1a(text))
        view.commitProps()
        assertEquals(listOf(3 to 5, 11 to 13), hiddenSpans(view.text!!))
    }

    @Test
    fun boundaryKeysEventsPasteAndContentSize() {
        val doc = Corpus.doc("inline emphasis")
        val view = newView(doc)
        val events = Events()
        view.listener = events
        val ic = ic(view)
        view.setSelection(3)
        ic.deleteSurroundingText(1, 0)
        assertEquals(emptyList<String>(), events.keys)
        view.setSelection(0)
        ic.deleteSurroundingText(1, 0)
        val keyResult = runCatching { view.onKeyDown(KeyEvent.KEYCODE_DEL, KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DEL)) }
        // On layoutlib the key listener throws inside the batch edit TextView.doKeyDown opened; close it as a returning call does.
        if (keyResult.isFailure) view.endBatchEdit()
        log("boundary keys=${events.keys} (onKeyDown at 0: ${keyResult.exceptionOrNull()?.javaClass?.simpleName ?: "returned " + keyResult.getOrNull()})")
        assertEquals(listOf(MarkdownProseView.BACKSPACE_AT_START, MarkdownProseView.BACKSPACE_AT_START), events.keys)
        assertEquals(listOf(doc.text.removeRange(2, 3) to 1), events.changes)

        // Paste through the content receiver: plain text only, no foreign spans.
        view.setSelection(0)
        val clip = ClipData.newHtmlText("label", "plain **x** ", "<b>plain</b> <i>x</i>")
        ViewCompat.performReceiveContent(view, ContentInfoCompat.Builder(clip, ContentInfoCompat.SOURCE_CLIPBOARD).build())
        val styled = view.text!!.getSpans(0, view.text!!.length, CharacterStyle::class.java).filter { it !is MdSpan }
        log("after paste '${view.text.toString().take(24)}' foreign character styles=${styled.map { it.javaClass.simpleName }} eventCount=${view.eventCount}")
        assertTrue(view.text.toString().startsWith("plain **x** "))
        assertEquals(emptyList<CharacterStyle>(), styled)
        assertEquals(2, view.eventCount)

        relayout(view, 600)
        log("content heights reported (px)=${events.heights}")
        assertTrue(events.heights.isNotEmpty())
        assertEquals(view.layout.height.toFloat() + view.compoundPaddingTop + view.compoundPaddingBottom, events.heights.last())
    }

    @Test
    fun f_renderSample() {
        val doc = Corpus.doc("sample")
        val view = newView(doc, widthPx = 900)
        view.setBackgroundColor(Color.WHITE)
        view.setPadding(24, 24, 24, 24)
        view.setSelection(doc.text.indexOf("revealed") + 2)
        relayout(view, 900)
        assertEquals(doc.text, view.text.toString())
        val bitmap = Bitmap.createBitmap(view.measuredWidth, view.measuredHeight, Bitmap.Config.ARGB_8888)
        view.draw(Canvas(bitmap))
        val dir = File(System.getProperty("addon.out") ?: "build")
        dir.mkdirs()
        val file = File(dir, "render-sample.png")
        FileOutputStream(file).use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        log("rendered ${bitmap.width}x${bitmap.height} hidden=${view.plan.hidden} revealed=${view.plan.revealed} -> ${file.absolutePath}")
        paparazzi.snapshot(view, "sample")
    }
}
