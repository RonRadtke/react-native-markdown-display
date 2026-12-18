package com.ronradtke.markdownwysiwyg

import android.content.Context
import android.graphics.Color
import android.os.Build
import android.util.TypedValue
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import app.cash.paparazzi.DeviceConfig
import app.cash.paparazzi.Paparazzi
import com.ronradtke.markdownwysiwyg.ReflowCheck.relayout
import com.ronradtke.markdownwysiwyg.ReflowCheck.staleness
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import kotlin.math.roundToInt

/**
 * The lineHeight prop: every line of a paragraph gets the height, heading lines scaled by their font size, collapsed
 * lines none; one span per paragraph, so an edit re-lays out its paragraph only.
 */
class LineHeightTest {
    @get:Rule
    val paparazzi = Paparazzi(deviceConfig = DeviceConfig.PIXEL_5, theme = "Theme.AppCompat.Light.NoActionBar")

    private val ctx: Context get() = paparazzi.context

    private fun log(message: String) = println("ADDON[lineHeight][sdk=${Build.VERSION.SDK_INT}] $message")

    /** Heading font sizes relative to the body, as the decoration draws them (26/22/19/17/16/15 at 16). */
    private val headingScale = floatArrayOf(26f / 16, 22f / 16, 19f / 16, 17f / 16, 16f / 16, 15f / 16)

    private fun newView(text: String, spans: IntArray, hash: Int, lineHeightSp: Float, platformFactory: Boolean = false): MarkdownProseView {
        val view = MarkdownProseView(ctx)
        if (platformFactory) view.setEditableFactory(android.text.Editable.Factory.getInstance())
        view.layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        view.setTextColor(Color.BLACK)
        view.setFontSizeProp(16f)
        view.setLineHeightProp(lineHeightSp)
        view.setInitialText(text)
        view.setSpansProp(spans)
        view.setSpansHashProp(hash)
        view.commitProps()
        relayout(view, 1080)
        return view
    }

    /** The paragraph [start, end) around [offset]: from after the previous line break to after the next one. */
    private fun paragraph(text: String, offset: Int): Pair<Int, Int> {
        val start = text.lastIndexOf('\n', offset - 1) + 1
        val newline = text.indexOf('\n', offset)
        return start to if (newline < 0) text.length else newline + 1
    }

    /** The expected height of each paragraph start's lines: the line height, scaled on heading lines. */
    private fun expectedHeights(text: String, spans: IntArray, lineHeightPx: Int): Map<Int, Int> {
        val scales = HashMap<Int, Float>()
        var index = 0
        while (index + MarkdownWire.STRIDE <= spans.size) {
            if (spans[index] == MarkdownWire.HEADING) {
                var start = paragraph(text, spans[index + 1]).first
                val end = paragraph(text, maxOf(spans[index + 1], spans[index + 4] - 1)).second
                while (start < end) {
                    scales[start] = headingScale[spans[index + 5].coerceIn(1, 6) - 1]
                    start = paragraph(text, start).second
                }
            }
            index += MarkdownWire.STRIDE
        }
        val heights = HashMap<Int, Int>()
        var start = 0
        while (start < text.length) {
            heights[start] = (lineHeightPx * (scales[start] ?: 1f)).roundToInt()
            start = paragraph(text, start).second
        }
        return heights
    }

    @Test
    fun everyLineGetsItsParagraphsHeight() {
        val lineHeightSp = 22f
        val lineHeightPx = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, lineHeightSp, ctx.resources.displayMetrics).roundToInt()
        val docs = Corpus.fuzz.map { Triple(it.text, it.spans, it.hash) } + Corpus.perf.filter { it.text.length < 12000 }.map { Triple(it.text, it.steps[0].spans, it.steps[0].hash) }
        var lines = 0
        var headingLines = 0
        var collapsedLines = 0
        val wrong = ArrayList<String>()
        for ((text, spans, hash) in docs) {
            if (text.isEmpty()) continue
            val view = newView(text, spans, hash, lineHeightSp)
            val layout = view.layout
            val editable = view.text!!
            val expected = expectedHeights(text, spans, lineHeightPx)
            for (line in 0 until layout.lineCount) {
                val start = layout.getLineStart(line)
                // The empty line after a final line break belongs to no paragraph and keeps the font's height.
                if (start == text.length) continue
                lines++
                val collapsed = editable.getSpans(start, start, CollapsedLineSpan::class.java).any { editable.getSpanStart(it) <= start && editable.getSpanEnd(it) > start }
                val want = if (collapsed) 0 else expected.getValue(paragraph(text, start).first)
                if (collapsed) collapsedLines++ else if (want != lineHeightPx) headingLines++
                val got = layout.getLineBottom(line) - layout.getLineTop(line)
                if (got != want && wrong.size < 12) wrong.add("'${text.substring(start, layout.getLineEnd(line)).take(30)}' height $got != $want")
            }
        }
        log("${docs.size} documents, $lines lines ($headingLines heading lines, $collapsedLines collapsed): wrong ${wrong.size} $wrong")
        assertTrue("the corpus has heading lines", headingLines > 20)
        assertEquals(listOf<String>(), wrong)
    }

    /**
     * Joining a paragraph with the next one whose line height differs (a heading line with body text). The text turns the
     * next paragraph's span into an empty span at the joined paragraph's end, and DynamicLayout's text change reflow of
     * the joined paragraph applies it; removing it re-lays out only the paragraph after. A replacement of the same length
     * gets no span report at all, and a deletion away from the caret changes no decoration of the joined line, so only an
     * explicit reflow of the joined paragraph keeps its first line at the heading's height. Both Editables, every way an
     * edit arrives, before the spans of the new text come back from JS.
     */
    @Test
    fun aJoinKeepsTheJoinedLinesHeight() {
        // (text, offset of the line break the edit replaces, the core's wire spans of the text)
        val docs = listOf(
            Triple("# Head\nbody\nafter", 6, intArrayOf(MarkdownWire.HEADING, 0, 2, 6, 6, 1, 0)),
            Triple("# Head\n\nafter", 6, intArrayOf(MarkdownWire.HEADING, 0, 2, 6, 6, 1, 0)),
            Triple("Title\n=====\nbody\nend", 11, intArrayOf(MarkdownWire.HEADING, 0, 0, 5, 11, 1, 0)),
            Triple("# T\n```\ncode\n```\nafter", 3, intArrayOf(MarkdownWire.HEADING, 0, 2, 3, 3, 1, 0, MarkdownWire.CODE_BLOCK, 4, 8, 13, 16, 0, 0)),
            Triple("x\n## Two words\nplain text here\n# One\nz", 14, intArrayOf(MarkdownWire.HEADING, 2, 5, 14, 14, 2, 0, MarkdownWire.HEADING, 31, 33, 36, 36, 1, 0)),
        )
        val edits = listOf("setValue", "Editable.replace", "input connection", "delete away from the caret")
        val stale = ArrayList<String>()
        var cases = 0
        for ((text, at, spans) in docs) for (platform in listOf(false, true)) for (how in edits) {
            val view = MarkdownProseView(ctx)
            if (platform) view.setEditableFactory(android.text.Editable.Factory.getInstance())
            view.layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            view.setTextColor(Color.BLACK)
            view.setFontSizeProp(16f)
            view.setLineHeightProp(22f)
            view.setInitialText(text)
            view.setSpansProp(spans)
            view.setSpansHashProp(MarkdownWire.fnv1a(text))
            view.commitProps()
            view.setSelection(text.length)
            relayout(view, 1080)
            when (how) {
                "setValue" -> view.setValue(text.substring(0, at) + " " + text.substring(at + 1), view.eventCount)
                "Editable.replace" -> view.text!!.replace(at, at + 1, " ")
                "input connection" -> {
                    val ic = view.onCreateInputConnection(EditorInfo())!!
                    ic.setSelection(at, at + 1)
                    ic.commitText(" ", 1)
                }
                else -> view.text!!.delete(at, at + 1)
            }
            relayout(view, 1080)
            cases++
            val name = if (platform) "platform Editable" else "MdEditable"
            staleness(view)?.let { stale.add("'${text.replace("\n", "\\n")}' $name $how: $it") }
        }
        log("joins: $cases cases, stale ${stale.size} $stale")
        assertEquals(40, cases)
        assertEquals(listOf<String>(), stale)
    }

    /**
     * One view shown every corpus document in turn through `setValue`, each followed by its spans from JS: a replacement
     * of most of the text must leave one aligned span per paragraph and a layout equal to a fresh one, before and after
     * the new spans arrive. Paragraph flags keep the spans on boundaries; spans that stretch over a replacement would not.
     */
    @Test
    fun documentsReplacedBySetValueKeepTheirLineHeights() {
        val docs = Corpus.fuzz.filter { it.text.isNotEmpty() }
        val first = docs[0]
        val view = newView(first.text, first.spans, first.hash, 22f)
        view.setSelection(first.text.length)
        val stale = ArrayList<String>()
        fun check(label: String) {
            relayout(view, 1080)
            staleness(view)?.let { if (stale.size < 12) stale.add("$label: $it") }
            val text = view.text!!
            val value = text.toString()
            val spans = text.getSpans(0, text.length, MdLineHeightSpan::class.java).map { text.getSpanStart(it) to text.getSpanEnd(it) }.sortedBy { it.first }
            val paragraphs = ArrayList<Pair<Int, Int>>()
            var start = 0
            while (start < value.length) {
                paragraphs.add(paragraph(value, start))
                start = paragraphs.last().second
            }
            if (spans != paragraphs && stale.size < 12) stale.add("$label: line height spans $spans != paragraphs $paragraphs")
        }
        for (doc in docs.drop(1) + first) {
            view.setValue(doc.text, view.eventCount)
            check("${doc.name} before its spans")
            view.setSpansProp(doc.spans)
            view.setSpansHashProp(doc.hash)
            view.commitProps()
            check("${doc.name} with its spans")
        }
        log("setValue through ${docs.size} documents: stale ${stale.size} $stale")
        assertEquals(listOf<String>(), stale)
    }

    /**
     * SpannableStringBuilder bug: a pure insertion moves spans whose start is a point at the insertion offset (the cursor)
     * behind the new text but leaves a paragraph start there, without restoring its order by start, so `getSpans` can
     * miss that paragraph's line height span until the next setSpan or removeSpan. It needs the cursor before the span
     * in the builder's array, as after moving the caret rightwards onto a paragraph start. DynamicLayout's text change
     * reflow can then lay out the inserted lines without their height; the decoration's own span changes in the same
     * edit restore the order and re-lay them out. Both Editables, before the spans of the new text arrive.
     */
    @Test
    fun anInsertAtAParagraphStartTheCaretMovedOntoStaysExact() {
        val docs = Corpus.fuzz.filter { it.text.count { c -> c == '\n' } >= 3 }.take(15)
        var cases = 0
        var missedAtTextChange = 0
        val stale = ArrayList<String>()
        for (doc in docs) for (platform in listOf(false, true)) for (viaInputConnection in listOf(false, true)) {
            for (p in (1 until doc.text.length).filter { doc.text[it - 1] == '\n' }.take(6)) for (insert in listOf("abc\ndef", "x\ny\nz", "one two three\nfour")) {
                val view = newView(doc.text, doc.spans, doc.hash, 22f, platform)
                view.setSelection(p - 1)
                view.setSelection(p)
                relayout(view, 1080)
                val text = view.text!!
                var missed = false
                val probe = object : android.text.TextWatcher, android.text.NoCopySpan {
                    override fun beforeTextChanged(s: CharSequence, start: Int, count: Int, after: Int) {}
                    override fun onTextChanged(s: CharSequence, start: Int, before: Int, count: Int) {
                        val atStart = text.getSpans(0, text.length, MdLineHeightSpan::class.java).count { text.getSpanStart(it) == p }
                        if (text.getSpans(p, p + 1, MdLineHeightSpan::class.java).count { text.getSpanStart(it) == p } != atStart) missed = true
                    }
                    override fun afterTextChanged(s: android.text.Editable) {}
                }
                text.setSpan(probe, 0, text.length, android.text.Spanned.SPAN_INCLUSIVE_INCLUSIVE)
                if (viaInputConnection) view.onCreateInputConnection(EditorInfo())!!.commitText(insert, 1) else text.insert(p, insert)
                relayout(view, 1080)
                cases++
                if (missed) missedAtTextChange++
                staleness(view)?.let { if (stale.size < 12) stale.add("${if (platform) "platform" else "MdEditable"} ${doc.name}@$p '${insert.replace("\n", "\\n")}': $it") }
            }
        }
        log("inserts at a paragraph start the caret moved onto: $cases cases, getSpans missed the line height span at the text change in $missedAtTextChange, stale ${stale.size} $stale")
        // The bug this test exists for: if Android fixes it, the count drops to 0 and this assertion can go.
        assertTrue("the platform still loses the span order", missedAtTextChange > 0)
        assertEquals(listOf<String>(), stale)
    }

    /** Each paragraph has exactly one line height span, which an edit of another paragraph leaves in place. */
    @Test
    fun oneSpanPerParagraphThroughEdits() {
        val perf = Corpus.perf.minBy { it.text.length }
        val view = newView(perf.text, perf.steps[0].spans, perf.steps[0].hash, 22f)
        val ic = view.onCreateInputConnection(EditorInfo())!!
        fun check(label: String) {
            val text = view.text!!
            val value = text.toString()
            val spans = text.getSpans(0, text.length, MdLineHeightSpan::class.java).map { text.getSpanStart(it) to text.getSpanEnd(it) }.sortedBy { it.first }
            val paragraphs = ArrayList<Pair<Int, Int>>()
            var start = 0
            while (start < value.length) {
                paragraphs.add(paragraph(value, start))
                start = paragraphs.last().second
            }
            assertEquals("$label: line height spans", paragraphs, spans)
            relayout(view, 1080)
            assertEquals("$label: layout", null, staleness(view))
        }
        check("initial")
        val middle = perf.offset
        view.setSelection(middle)
        ic.commitText("y", 1)
        check("typed in a paragraph")
        ic.commitText("\n", 1)
        check("split a paragraph")
        ic.deleteSurroundingText(1, 0)
        check("joined it again")
        view.setSelection(0)
        ic.commitText("a", 1)
        check("typed at the start")
        view.setSelection(view.text!!.length)
        ic.commitText("\nlast", 1)
        check("new paragraph at the end")
        ic.commitText(" words", 1)
        check("typed at the end")
        ic.deleteSurroundingText(11, 0)
        check("deleted the last paragraph")
    }
}
