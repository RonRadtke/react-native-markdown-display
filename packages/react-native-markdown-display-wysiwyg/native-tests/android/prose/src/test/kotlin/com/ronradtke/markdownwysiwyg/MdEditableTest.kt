package com.ronradtke.markdownwysiwyg

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.os.Build
import android.text.DynamicLayout
import android.text.Editable
import android.text.SpanWatcher
import android.text.Spannable
import android.text.SpannableString
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.SpannedString
import android.text.TextPaint
import android.text.TextWatcher
import android.text.style.LineHeightSpan
import android.text.style.MetricAffectingSpan
import android.text.style.RelativeSizeSpan
import android.text.style.ReplacementSpan
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.TextView
import androidx.appcompat.widget.AppCompatEditText
import app.cash.paparazzi.DeviceConfig
import app.cash.paparazzi.Paparazzi
import com.ronradtke.markdownwysiwyg.ReflowCheck.relayout
import com.ronradtke.markdownwysiwyg.ReflowCheck.staleness
import com.ronradtke.markdownwysiwyg.ReflowCheck.watcherCounts
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import java.util.Random

/**
 * The prose view's Editable ([MdEditable]): it keeps DynamicLayout's ChangeWatcher wrapped and invisible to the framework,
 * and a keystroke reaches the layout only through its text change and the spans the decorator adds or removes, not through
 * the report of every span it moved. Counts come from the reflow agent (../../reflow-agent).
 */
class MdEditableTest {
    @get:Rule
    val paparazzi = Paparazzi(deviceConfig = DeviceConfig.PIXEL_5, theme = "Theme.AppCompat.Light.NoActionBar")

    private val ctx: Context get() = paparazzi.context

    private fun log(message: String) = println("REFLOW[editable][sdk=${Build.VERSION.SDK_INT}] $message")

    private val watcherClass = Class.forName("android.text.DynamicLayout\$ChangeWatcher")
    private val layoutWatcher = DynamicLayout::class.java.getDeclaredField("mWatcher").apply { isAccessible = true }

    private fun newView(text: String, spans: IntArray, hash: Int, widthPx: Int, lineHeightSp: Float, platformFactory: Boolean = false): MarkdownProseView {
        val view = MarkdownProseView(ctx)
        if (platformFactory) view.setEditableFactory(Editable.Factory.getInstance())
        view.layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        view.setTextColor(Color.BLACK)
        view.setFontSizeProp(16f)
        view.setLineHeightProp(lineHeightSp)
        view.setInitialText(text)
        view.setSpansProp(spans)
        view.setSpansHashProp(hash)
        view.commitProps()
        relayout(view, widthPx)
        return view
    }

    private fun perfView(perf: Corpus.PerfDoc, lineHeightSp: Float, platformFactory: Boolean = false, widthPx: Int = 1080) = newView(perf.text, perf.steps[0].spans, perf.steps[0].hash, widthPx, lineHeightSp, platformFactory)

    private fun ic(view: MarkdownProseView) = view.onCreateInputConnection(EditorInfo())!!

    @Test
    fun theProseViewEditsAnMdEditable() {
        // What it replaces: AppCompatEditText installs emoji2's EmojiEditableFactory.
        assertEquals("androidx.emoji2.text.SpannableBuilder", AppCompatEditText(ctx).text!!.javaClass.name)
        val view = MarkdownProseView(ctx)
        assertEquals(MdEditable::class.java, view.text!!.javaClass)
        view.setInitialText("# Title")
        view.setText("other")
        assertEquals(MdEditable::class.java, view.text!!.javaClass)
    }

    private fun checkAttached(view: MarkdownProseView) {
        val text = view.text as MdEditable
        val watcher = layoutWatcher.get(view.layout)
        assertEquals("getSpans(ChangeWatcher) answers the layout's watcher only", listOf(watcher), text.getSpans(0, text.length, watcherClass).toList())
        assertEquals(0, text.getSpanStart(watcher))
        assertEquals(text.length, text.getSpanEnd(watcher))
        assertEquals(Spanned.SPAN_INCLUSIVE_INCLUSIVE or (128 shl Spanned.SPAN_PRIORITY_SHIFT), text.getSpanFlags(watcher))
        assertEquals(text.length, text.nextSpanTransition(0, text.length, watcherClass))
        assertEquals(1 to 1, watcherCounts(text))
        // SpannableStringBuilder's own notifications find the wrapper as a SpanWatcher.
        assertEquals(1, text.getSpans(0, text.length, SpanWatcher::class.java).count { it.javaClass.simpleName == "LayoutWatcher" })
    }

    @Test
    fun theWrapperIsInvisibleToTheFramework() {
        val view = MarkdownProseView(ctx)
        view.layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        view.setInitialText("# Title\n\nSome **bold** text\n> quote")
        view.commitProps()
        relayout(view, 1080)
        checkAttached(view)
        val first = view.layout

        // A width change builds a new DynamicLayout, which removes the old watcher through getSpans/removeSpan.
        relayout(view, 500)
        assertTrue(view.layout !== first)
        checkAttached(view)

        // A SpannableStringBuilder copy of the text does not take the wrapper along (NoCopySpan).
        assertEquals(0, ReflowCheck.wrappers(SpannableStringBuilder(view.text)).size)

        // setText makes a new MdEditable through the factory, with exactly one wrapper.
        val old = view.text as MdEditable
        view.setText(view.text.toString())
        relayout(view, 500)
        assertTrue(view.text !== old)
        checkAttached(view)

        // removeSpan(watcher) removes the wrapper; setting the watcher again wraps it again, once.
        val text = view.text as MdEditable
        val watcher = layoutWatcher.get(view.layout)
        text.removeSpan(watcher)
        assertEquals(-1, text.getSpanStart(watcher))
        assertEquals(0 to 0, watcherCounts(text))
        assertEquals(0, text.getSpans(0, text.length, watcherClass).size)
        text.setSpan(watcher, 0, text.length, Spanned.SPAN_INCLUSIVE_INCLUSIVE)
        text.setSpan(watcher, 0, text.length, Spanned.SPAN_INCLUSIVE_INCLUSIVE)
        assertEquals(1 to 1, watcherCounts(text))
        assertSame(watcher, text.getSpans(0, text.length, watcherClass).single())
    }

    /**
     * On documents of 2k to 35k characters, with and without the lineHeight prop, at the start, in the middle and at the
     * end: no span change of a layout span reaches DynamicLayout, so a key reflows once for its text change plus once per
     * layout span the decorator adds or removes, whatever follows the caret, each over a paragraph, not the document. The
     * layout stays exact.
     */
    @Test
    fun aKeystrokeReachesTheLayoutOnlyThroughItsTextChange() {
        // Control: with the platform's Editable every layout span after the caret reflows twice per key.
        val small = Corpus.perf.minBy { it.text.length }
        val platform = perfView(small, 0f, platformFactory = true)
        platform.setSelection(small.offset)
        ic(platform).commitText("y", 1)
        ReflowCheck.reset()
        ic(platform).commitText("y", 1)
        val control = ReflowCheck.counts()
        log("control, platform Editable, ${small.text.length} chars, middle commitText: $control")
        assertTrue("the platform's Editable forwards the moved layout spans", control.layoutSpanChanged > 10 && control.reflows > 20)

        for (perf in Corpus.perf) for (lineHeight in listOf(0f, 22f)) {
            for ((label, caretOf) in listOf<Pair<String, (Int) -> Int>>("start" to { 0 }, "middle" to { perf.offset }, "end" to { it })) {
                for (delete in listOf(false, true)) {
                    if (delete && label == "start") continue
                    val view = perfView(perf, lineHeight)
                    view.setSelection(caretOf(view.text!!.length))
                    val ic = ic(view)
                    fun key() { if (delete) ic.deleteSurroundingText(1, 0) else ic.commitText("y", 1) }
                    key()
                    ReflowCheck.reset()
                    val keys = 5
                    val t0 = System.nanoTime()
                    repeat(keys) { key() }
                    val ms = (System.nanoTime() - t0) / 1e6 / keys
                    val counts = ReflowCheck.counts()
                    val name = "${perf.text.length} chars, lineHeight $lineHeight, $label ${if (delete) "deleteSurroundingText" else "commitText"}"
                    log("$name: ${"%.2f".format(ms)} ms/key; over $keys keys: $counts")
                    assertEquals("$name: layout span changes reaching DynamicLayout", 0L, counts.layoutSpanChanged)
                    assertEquals("$name: reflows = text changes + layout span additions and removals", counts.textChanged + counts.layoutSpanAdded + counts.layoutSpanRemoved, counts.reflows)
                    // Each reflow lays out the edited paragraph, not the document, with lineHeight as without it.
                    val longestParagraph = view.text.toString().split('\n').maxOf { it.length } + 1
                    assertTrue("$name: ${counts.laidOutChars} characters laid out, paragraphs up to $longestParagraph", counts.laidOutChars <= counts.reflows * longestParagraph)
                    relayout(view, 1080)
                    assertNull("$name: layout after the keys", staleness(view))
                }
            }
        }
    }

    /**
     * What joining two paragraphs costs with line heights: the decorator re-sets only the joined paragraph's kept span
     * and the filter forwards only the reports it cannot prove redundant, so a join re-lays out the paragraphs around it,
     * not the document (a variant that re-sets every line height span re-laid out 140,000 characters per join at 35k).
     */
    @Test
    fun aJoinReLaysOutOnlyTheParagraphsAroundIt() {
        val over = ArrayList<String>()
        fun measure(name: String, view: MarkdownProseView, maxReflows: Long, maxLayoutSpanChanges: Long, edit: () -> Unit) {
            relayout(view, 1080)
            ReflowCheck.reset()
            edit()
            val counts = ReflowCheck.counts()
            relayout(view, 1080)
            log("join cost, $name: $counts")
            assertNull("$name: layout after the join", staleness(view))
            if (counts.reflows > maxReflows || counts.layoutSpanChanged > maxLayoutSpanChanges) over.add("$name: $counts")
        }
        for (perf in Corpus.perf) {
            val text = perf.text
            // The first paragraph start after the perf offset whose paragraph and predecessor are not blank.
            var start = text.indexOf('\n', perf.offset) + 1
            while (start < text.length && (text[start] == '\n' || text[start - 2] == '\n')) start = text.indexOf('\n', start) + 1
            for (lineHeight in listOf(0f, 22f)) {
                val name = "${text.length} chars, lineHeight $lineHeight"
                var view = perfView(perf, lineHeight)
                view.setSelection(start)
                measure("$name, backspace at a paragraph start", view, 12, 3) { ic(view).deleteSurroundingText(1, 0) }
                view = perfView(perf, lineHeight)
                view.setSelection(start)
                measure("$name, a space over the line break", view, 12, 3) {
                    val ic = ic(view)
                    ic.setSelection(start - 1, start)
                    ic.commitText(" ", 1)
                }
            }
        }
        // A join that changes the joined paragraph's line height re-adds its span; nothing is set again besides.
        val text = "body\n# Title\nend"
        val view = newView(text, intArrayOf(MarkdownWire.HEADING, 5, 7, 12, 12, 1, 0), MarkdownWire.fnv1a(text), 1080, 22f)
        view.setSelection(5)
        measure("'body\\n# Title\\nend', backspace at the heading", view, 9, 2) { ic(view).deleteSurroundingText(1, 0) }
        assertEquals("joins over their bound", listOf<String>(), over)
    }

    /**
     * A SpanWatcher moves a derived layout span by the edit's length change from inside SpannableStringBuilder's own
     * report of the edit (review finding R1): a real move with the shape of a pure shift. It must reach the layout.
     */
    @Test
    fun aSpanWatcherMoveDuringTheEditReportReachesTheLayout() {
        val perf = Corpus.perf.minBy { it.text.length }
        val rng = Random(11)
        val view = perfView(perf, 0f, widthPx = 480)
        val own = MdSizeSpan(1.6f)
        var armed = false
        var delta = 0
        var movesInReport = 0
        val mover = object : SpanWatcher {
            override fun onSpanAdded(text: Spannable, what: Any, start: Int, end: Int) {}
            override fun onSpanRemoved(text: Spannable, what: Any, start: Int, end: Int) {}
            override fun onSpanChanged(text: Spannable, what: Any, ostart: Int, oend: Int, nstart: Int, nend: Int) {
                if (!armed || what === own) return
                armed = false
                val st = text.getSpanStart(own)
                val en = text.getSpanEnd(own)
                if (st >= 0 && st + delta >= 0 && en + delta <= text.length) {
                    if ((text as SpannableStringBuilder).textWatcherDepth == 0) movesInReport++
                    text.setSpan(own, st + delta, en + delta, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE)
                }
            }
        }
        view.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence, start: Int, before: Int, count: Int) { delta = count - before }
            override fun afterTextChanged(s: Editable) {}
        })
        val stale = ArrayList<String>()
        repeat(60) {
            val text = view.text!!
            if (text.getSpanStart(mover) < 0) text.setSpan(mover, 0, text.length, Spannable.SPAN_INCLUSIVE_INCLUSIVE)
            val a = 200 + rng.nextInt(text.length - 400)
            text.setSpan(own, a, a + 3 + rng.nextInt(10), Spannable.SPAN_EXCLUSIVE_EXCLUSIVE)
            relayout(view, 480)
            val at = rng.nextInt(a - 50)
            armed = true
            if (rng.nextBoolean()) text.insert(at, "yyyy".substring(0, 1 + rng.nextInt(4))) else text.delete(at, at + 1 + rng.nextInt(3))
            armed = false
            relayout(view, 480)
            staleness(view)?.let { stale.add(it) }
        }
        log("span watcher moves inside the edit's report: $movesInReport of 60, stale layouts ${stale.size} ${stale.take(3)}")
        assertTrue("the scenario moved spans from inside the edit's report", movesInReport > 0)
        assertEquals("stale layouts", listOf<String>(), stale)
    }

    /** A derived span whose last line gets extra descent: its layout depends on where it ends, as IconMarginSpan's does. */
    class EndPadSpan : MdLayoutSpan(), LineHeightSpan {
        override fun chooseHeight(text: CharSequence, start: Int, end: Int, spanstartv: Int, lineHeight: Int, fm: Paint.FontMetricsInt) {
            if (end >= (text as Spanned).getSpanEnd(this)) fm.descent += 40
        }
    }

    /** The same as a span of another kind, whose reports the filter must forward whatever their shape. */
    class ForeignEndPadSpan : MetricAffectingSpan(), LineHeightSpan {
        override fun updateMeasureState(paint: TextPaint) {}
        override fun updateDrawState(paint: TextPaint) {}
        override fun chooseHeight(text: CharSequence, start: Int, end: Int, spanstartv: Int, lineHeight: Int, fm: Paint.FontMetricsInt) {
            if (end >= (text as Spanned).getSpanEnd(this)) fm.descent += 40
        }
    }

    /** A derived span that adds descent to the first line it covers: its layout depends on where it starts. */
    class StartPadSpan : MdLayoutSpan(), LineHeightSpan {
        override fun chooseHeight(text: CharSequence, start: Int, end: Int, spanstartv: Int, lineHeight: Int, fm: Paint.FontMetricsInt) {
            if (spanstartv == lineHeight) fm.descent += 30
        }
    }

    /** A span of another kind whose height depends on its position in the text, as a position label's might. */
    class PositionSpan : ReplacementSpan() {
        override fun getSize(paint: Paint, text: CharSequence?, start: Int, end: Int, fm: Paint.FontMetricsInt?): Int {
            if (fm != null) {
                paint.getFontMetricsInt(fm)
                fm.descent += 10 * (start % 4)
                fm.bottom = maxOf(fm.bottom, fm.descent)
            }
            return Math.round(paint.measureText(text, start, end))
        }

        override fun draw(canvas: Canvas, text: CharSequence?, start: Int, end: Int, x: Float, top: Int, y: Int, bottom: Int, paint: Paint) {}
    }

    /** The layout of an EditText with [factory]'s Editable after [edit], against a fresh one; null when equal. */
    private fun staleAfter(factory: Editable.Factory, text: String, widthPx: Int, span: Any, spanStart: Int, spanEnd: Int, flags: Int, edit: (Editable) -> Unit): String? {
        val view = EditText(ctx)
        view.setEditableFactory(factory)
        view.layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        view.setText(text, TextView.BufferType.EDITABLE)
        val editable = view.text!!
        editable.setSpan(span, spanStart, spanEnd, flags)
        relayout(view, widthPx)
        try {
            edit(editable)
        } catch (error: RuntimeException) {
            return "${error.javaClass.simpleName}: ${error.message}"
        }
        relayout(view, widthPx)
        return ReflowCheck.difference(view.layout, ReflowCheck.fresh(view.layout, editable))
    }

    /**
     * The filter's reasoning holds for spans whose layout follows the characters and paragraphs they cover. Each case here is
     * a report it must forward because that reasoning does not cover it (found by adversarial reviews with spans a test
     * places; the decoration creates none of them), or a report outside its shapes; each fails a mutant of the filter that
     * drops it. The platform's Editable keeps every case exact; MdEditable must too.
     */
    @Test
    fun reportsTheFilterCannotProveRedundantReachTheLayout() {
        val pads = "alpha\nbravo\ncharlie delta\necho\n"
        val p1 = "alpha beta gamma delta epsilon zeta eta theta iota kappa\n"
        val p2 = "second paragraph here with several words to wrap\n"
        val p3 = "third paragraph text that also wraps at narrow widths"
        val p2Start = p1.length
        val p3Start = p1.length + p2.length
        class Case(val name: String, val text: String, val widthPx: Int, val span: () -> Any, val start: Int, val end: Int, val flags: Int, val edit: (Editable) -> Unit)
        val ee = Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
        val ii = Spanned.SPAN_INCLUSIVE_INCLUSIVE
        val pars = p1 + p2 + p3
        val cases = listOf(
            Case("end-dependent span whose end a deletion from a paragraph start moves to that paragraph's start", pads, 1080, { EndPadSpan() }, 0, 15, ee) { it.delete(12, 18) },
            Case("the same span, end cut by a replacement (no dropped shape)", pads, 1080, { EndPadSpan() }, 0, 15, ee) { it.replace(12, 18, "x") },
            Case("the same deletion under a span of another kind", pads, 1080, { ForeignEndPadSpan() }, 0, 15, ee) { it.delete(12, 18) },
            Case("span of another kind whose height follows its position, shifted by an insert", "first paragraph\nsecond paragraph\nthird has a mark here", 720, { PositionSpan() }, 43, 47, ee) { it.insert(2, "y") },
            Case("WrapTogetherSpan from mid-paragraph, typing at its end", pars, 300, { MdLineHeightSpan(90) }, 10, p2Start, ii) { it.insert(p2Start, "x") },
            Case("WrapTogetherSpan from mid-paragraph enclosing an insert", pars, 300, { CollapsedLineSpan() }, 10, p2Start + 20, ee) { it.insert(p2Start + 6, "xyz") },
            Case("WrapTogetherSpan from a paragraph start to mid-paragraph, enclosing an insert", pars, 300, { CollapsedLineSpan() }, 0, p2Start + 20, ee) { it.insert(6, "xyz") },
            Case("the same with a line height span", pars, 300, { MdLineHeightSpan(90) }, 0, p2Start + 20, ee) { it.insert(6, "xyz") },
            Case("WrapTogetherSpan from mid-paragraph to a paragraph end, enclosing an insert", pars, 300, { CollapsedLineSpan() }, 10, p3Start, ee) { it.insert(p2Start + 6, "xyz") },
            Case("the same with a line height span", pars, 300, { MdLineHeightSpan(90) }, 10, p3Start, ee) { it.insert(p2Start + 6, "xyz") },
            Case("inclusive span at the text start emptied by a deletion from 0", "abc\ndef", 720, { MdSizeSpan(1.5f) }, 0, 2, ii) { it.delete(0, 3) },
            Case("the same with a WrapTogetherSpan", "abc\ndef", 720, { CollapsedLineSpan() }, 0, 2, ii) { it.delete(0, 3) },
            Case("SPAN_PARAGRAPH span that the edit moves to the next paragraph boundary", "aa\nbb\ncc cc\ndd", 720, { MdLineHeightSpan(90) }, 3, 6, Spanned.SPAN_PARAGRAPH) { it.replace(1, 3, "X") },
            Case("start-dependent SPAN_PARAGRAPH span whose start the edit moves", "aa\nbb\ncc cc\ndd", 720, { StartPadSpan() }, 3, 12, Spanned.SPAN_PARAGRAPH) { it.replace(1, 3, "X") },
        )
        val stale = ArrayList<String>()
        for (case in cases) {
            val platform = staleAfter(Editable.Factory.getInstance(), case.text, case.widthPx, case.span(), case.start, case.end, case.flags, case.edit)
            assertNull("the platform's Editable keeps '${case.name}' exact", platform)
            val md = staleAfter(MdEditable.Factory, case.text, case.widthPx, case.span(), case.start, case.end, case.flags, case.edit)
            log("${case.name}: MdEditable ${md ?: "exact"}")
            if (md != null) stale.add("${case.name}: $md")
        }
        assertEquals("stale layouts", listOf<String>(), stale)
    }

    /** A derived span whose margin on every line it covers follows where it ends (looked up in [host]): wide at [wideAt]. */
    class EndMarginSpan(private val wideAt: Int) : MdLayoutSpan(), android.text.style.LeadingMarginSpan {
        var host: Spanned? = null

        override fun getLeadingMargin(first: Boolean): Int = if (host?.getSpanEnd(this) == wideAt) 600 else 0

        override fun drawLeadingMargin(c: Canvas, p: Paint, x: Int, dir: Int, top: Int, baseline: Int, bottom: Int, text: CharSequence, start: Int, end: Int, first: Boolean, layout: android.text.Layout?) {}
    }

    /**
     * A SPAN_PARAGRAPH span from the text start to the end of the paragraph whose line break a deletion removes: the text
     * moves its end to the next paragraph boundary without a notification, and the report looks like a shift of its end.
     * Its first paragraph is not in the text change reflow, and its margin follows the end, so only the forwarded report
     * re-lays it out. The decoration's line heights are covered by the decorator as well; this span is not.
     */
    @Test
    fun anEndTheEditMovesToAParagraphBoundaryReachesTheLayout() {
        val first = "zero one two three four five six seven eight nine ten eleven twelve\n"
        val text = first + "one one\ntwo two two\nthree"
        val wideAt = first.length + 8
        val results = listOf("platform" to Editable.Factory.getInstance(), "MdEditable" to MdEditable.Factory).map { (name, factory) ->
            val view = EditText(ctx)
            view.setEditableFactory(factory)
            view.layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            view.setText(text, TextView.BufferType.EDITABLE)
            val editable = view.text!!
            val span = EndMarginSpan(wideAt).also { it.host = editable }
            editable.setSpan(span, 0, wideAt, Spanned.SPAN_PARAGRAPH)
            relayout(view, 1080)
            val linesBefore = view.layout.getLineForOffset(first.length - 2)
            editable.delete(wideAt - 1, wideAt)
            assertTrue("$name: the end moved to the next boundary", editable.getSpanEnd(span) > wideAt)
            relayout(view, 1080)
            val fresh = ReflowCheck.fresh(view.layout, editable)
            assertTrue("$name: the margin changes the first paragraph's lines ($linesBefore)", linesBefore > fresh.getLineForOffset(first.length - 2))
            name to ReflowCheck.difference(view.layout, fresh)
        }
        log("end moved by the edit: $results")
        assertNull("platform", results[0].second)
        assertNull("MdEditable", results[1].second)
    }

    /**
     * A text watcher of high priority that edits the text from onTextChanged, before DynamicLayout's ChangeWatcher sees
     * the outer edit (TextWatcher forbids it; the platform's Editable then throws or goes stale in some cases itself).
     * The outer edit's reports are then all forwarded, so MdEditable is never stale where the platform's Editable is
     * exact. Every insert and delete position of a few texts, with and without line height.
     */
    @Test
    fun anEditMadeBeforeTheLayoutSawTheOuterOneLeavesNoMdEditableOnlyStaleness() {
        val texts = listOf("ab\ncd" to IntArray(0), "abc\ndefg\n" to IntArray(0), "one two\nthree\nfour" to IntArray(0), "# T\nbody\nend" to intArrayOf(MarkdownWire.HEADING, 0, 2, 3, 3, 1, 0))
        fun after(text: String, spans: IntArray, lineHeight: Float, platform: Boolean, edit: (Editable) -> Unit): String? {
            val view = newView(text, spans, MarkdownWire.fnv1a(text), 1080, lineHeight, platform)
            var busy = false
            val watcher = object : TextWatcher, android.text.NoCopySpan {
                override fun beforeTextChanged(s: CharSequence, start: Int, count: Int, after: Int) {}
                override fun onTextChanged(s: CharSequence, start: Int, before: Int, count: Int) {
                    if (busy) return
                    busy = true
                    try {
                        (s as Editable).append("^")
                    } finally {
                        busy = false
                    }
                }
                override fun afterTextChanged(s: Editable) {}
            }
            view.text!!.setSpan(watcher, 0, view.text!!.length, Spanned.SPAN_INCLUSIVE_INCLUSIVE or (255 shl Spanned.SPAN_PRIORITY_SHIFT))
            try {
                edit(view.text!!)
                relayout(view, 1080)
            } catch (error: RuntimeException) {
                return "${error.javaClass.simpleName}"
            }
            return staleness(view)
        }
        var cases = 0
        var platformStale = 0
        val mdOnly = ArrayList<String>()
        for ((text, spans) in texts) for (lineHeight in listOf(0f, 22f)) for (pos in 0..text.length) for (delete in listOf(false, true)) {
            if (delete && pos == text.length) continue
            val edit: (Editable) -> Unit = { if (delete) it.delete(pos, pos + 1) else it.insert(pos, "x") }
            val platform = after(text, spans, lineHeight, true, edit)
            val md = after(text, spans, lineHeight, false, edit)
            cases++
            if (platform != null) platformStale++
            if (md != null && platform == null) mdOnly.add("'${text.replace("\n", "\\n")}' lh$lineHeight ${if (delete) "delete" else "insert"}@$pos: $md")
        }
        log("edits from a high priority onTextChanged: $cases cases, platform stale or throwing in $platformStale, MdEditable only ${mdOnly.size} $mdOnly")
        assertEquals(listOf<String>(), mdOnly)
    }

    /**
     * An autoformat listener that rewrites "--" into a dash from afterTextChanged, as apps do (allowed: the layout has seen
     * the edit's text change by then). Its replace must not count as overtaking the edit, so neither edit forwards the
     * reports of the layout spans after the caret.
     */
    @Test
    fun anAutoformatInAfterTextChangedKeepsTheFilter() {
        for (perf in Corpus.perf.sortedBy { it.text.length }.take(2)) for (lineHeight in listOf(0f, 22f)) {
            val view = perfView(perf, lineHeight)
            var rewrites = 0
            view.addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence, start: Int, count: Int, after: Int) {}
                override fun onTextChanged(s: CharSequence, start: Int, before: Int, count: Int) {}
                override fun afterTextChanged(s: Editable) {
                    val caret = android.text.Selection.getSelectionEnd(s)
                    if (caret >= 2 && s[caret - 1] == '-' && s[caret - 2] == '-') {
                        rewrites++
                        s.replace(caret - 2, caret, "\u2014")
                    }
                }
            })
            view.setSelection(perf.offset)
            ic(view).commitText("-", 1)
            relayout(view, 1080)
            ReflowCheck.reset()
            ic(view).commitText("-", 1)
            val counts = ReflowCheck.counts()
            relayout(view, 1080)
            val name = "${perf.text.length} chars, lineHeight $lineHeight"
            log("autoformat in afterTextChanged, $name: $counts")
            assertEquals("$name: the listener rewrote", 1, rewrites)
            assertEquals("$name: layout span changes reaching DynamicLayout", 0L, counts.layoutSpanChanged)
            assertNull("$name: layout", staleness(view))
        }
    }

    /** Every instance field value of [obj], up its class hierarchy. */
    private fun fieldValues(obj: Any): List<Any?> {
        val values = ArrayList<Any?>()
        var type: Class<*>? = obj.javaClass
        while (type != null && type != Any::class.java) {
            for (field in type.declaredFields) {
                if (java.lang.reflect.Modifier.isStatic(field.modifiers)) continue
                field.isAccessible = true
                values.add(field.get(obj))
            }
            type = type.superclass
        }
        return values
    }

    /** Layout span callbacks reaching ChangeWatchers while a second TextView shows a SpannableString copy of [source] and its spans change. */
    private fun callbacksOnACopyOf(source: Spanned): Long {
        val other = TextView(ctx)
        other.layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        other.setText(SpannableString(source), TextView.BufferType.SPANNABLE)
        relayout(other, 480)
        val shown = other.text as Spannable
        val span = RelativeSizeSpan(1.5f)
        ReflowCheck.reset()
        shown.setSpan(span, 0, 5, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE)
        shown.setSpan(span, 2, 9, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE)
        shown.removeSpan(span)
        val counts = ReflowCheck.counts()
        relayout(other, 480)
        assertNull(ReflowCheck.difference(other.layout, ReflowCheck.fresh(other.layout, shown)))
        return counts.layoutSpanAdded + counts.layoutSpanChanged + counts.layoutSpanRemoved
    }

    /**
     * SpannedString(text) and SpannableString(text) copy NoCopySpans, the wrapper included (review finding R3). A wrapper
     * in such a copy neither forwards the copy's span changes to the source view's ChangeWatcher nor references the source.
     */
    @Test
    fun aWrapperCopiedIntoAnotherTextStaysInert() {
        val perf = Corpus.perf.minBy { it.text.length }
        val view = perfView(perf, 0f, widthPx = 480)
        val source = view.text as MdEditable
        for ((kind, copy) in listOf("SpannedString" to SpannedString(source), "SpannableString" to SpannableString(source))) {
            val wrappers = ReflowCheck.wrappers(copy)
            assertEquals("$kind copies NoCopySpans, the wrapper too", 1, wrappers.size)
            assertFalse("the wrapper in a $kind copy references the source editable", fieldValues(wrappers.single()).any { it === source })
        }
        // Against the same operations on a copy of a platform Editable: no callback more reaches a ChangeWatcher.
        val platformCallbacks = callbacksOnACopyOf(perfView(perf, 0f, platformFactory = true, widthPx = 480).text!!)
        val callbacks = callbacksOnACopyOf(source)
        log("layout span callbacks on a copy: platform Editable $platformCallbacks, MdEditable $callbacks")
        assertTrue(platformCallbacks > 0)
        assertEquals(platformCallbacks, callbacks)
        // The source view is unaffected and keeps exactly one wrapper.
        assertEquals(1 to 1, watcherCounts(source))
        ic(view).commitText("z", 1)
        relayout(view, 480)
        assertNull(staleness(view))
    }

    private fun editorOf(view: TextView): Any = TextView::class.java.getDeclaredField("mEditor").apply { isAccessible = true }.get(view)!!

    /**
     * Stylus handwriting's insert mode (API 34+): InsertModeTransformationMethod shows a blank placeholder at the insertion
     * point, and a delete just before it that brings the insertion point to a paragraph start moves the paragraph span
     * behind the placeholder. DynamicLayout's text change reflow does not reach the placeholder's second line, and the
     * reports the filter drops would have re-laid out the whole text there (every UpdateLayout report does in insert
     * mode), so the line kept its old line height. Both Editables against a fresh layout of what they show.
     */
    @Test
    fun anEditInHandwritingInsertModeStaysExact() {
        val enter = editorOf(MarkdownProseView(ctx)).javaClass.getDeclaredMethod("enterInsertMode", Int::class.javaPrimitiveType).apply { isAccessible = true }
        val exit = editorOf(MarkdownProseView(ctx)).javaClass.getDeclaredMethod("exitInsertMode").apply { isAccessible = true }
        // (text, insertion point), each delete moves the insertion point onto a paragraph start
        val cases = listOf("ab\ncd\nef" to 4, "ab\ncd" to 4, "ab\nc\nef" to 4, "# Head\nx\nbody text\nend" to 8)
        val stale = ArrayList<String>()
        for ((text, at) in cases) for (platform in listOf(false, true)) {
            val view = newView(text, IntArray(0), MarkdownWire.fnv1a(text), 1080, 22f, platform)
            assertTrue("enters insert mode", enter.invoke(editorOf(view), at) as Boolean)
            relayout(view, 1080)
            val shown = view.layout.text
            assertTrue("shows a placeholder", shown.length > view.text!!.length)
            ic(view).deleteSurroundingText(1, 0)
            relayout(view, 1080)
            val name = "'${text.replace("\n", "\\n")}' ${if (platform) "platform Editable" else "MdEditable"}"
            ReflowCheck.difference(view.layout, ReflowCheck.fresh(view.layout, view.layout.text))?.let { stale.add("$name in insert mode: $it") }
            exit.invoke(editorOf(view))
            relayout(view, 1080)
            staleness(view)?.let { stale.add("$name after insert mode: $it") }
        }
        log("insert mode: stale ${stale.size} $stale")
        assertEquals(listOf<String>(), stale)
    }
}
