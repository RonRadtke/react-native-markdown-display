package com.ronradtke.markdownwysiwyg

import android.content.Context
import android.graphics.Color
import android.os.Build
import android.text.Editable
import android.text.TextWatcher
import android.util.TypedValue
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import app.cash.paparazzi.DeviceConfig
import app.cash.paparazzi.Paparazzi
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import kotlin.math.roundToInt

/**
 * Regression tests of the review findings AND-1 to AND-7 on layoutlib. Spans are the core's `buildMarkdownSpans`
 * output in wire format and command results the core's `executeCommand`, both computed with the JS build
 * (tsc build of the TypeScript sources) and written here as literals.
 */
class ReviewFixesTest {
    @get:Rule
    val paparazzi = Paparazzi(deviceConfig = DeviceConfig.PIXEL_5, theme = "Theme.AppCompat.Light.NoActionBar")

    private val ctx: Context get() = paparazzi.context

    private fun log(message: String) = println("FIX[layoutlib][sdk=${Build.VERSION.SDK_INT}] $message")

    private class Events : MarkdownProseView.Listener {
        val changes = ArrayList<Pair<String, Int>>()
        val selections = ArrayList<Pair<Int, Int>>()
        override fun onMdChange(text: String, eventCount: Int) { changes.add(text to eventCount) }
        override fun onMdSelection(start: Int, end: Int) { selections.add(start to end) }
        override fun onMdContentSize(height: Float) {}
        override fun onMdFocus() {}
        override fun onMdBlur() {}
        override fun onMdBoundaryKey(key: String) {}
    }

    private fun newView(text: String, spans: IntArray, lineHeightSp: Float = 0f): MarkdownProseView {
        val view = MarkdownProseView(ctx)
        view.layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        view.setTextColor(Color.BLACK)
        view.setFontSizeProp(16f)
        view.setLineHeightProp(lineHeightSp)
        view.setInitialText(text)
        sendSpans(view, text, spans)
        relayout(view)
        return view
    }

    /** One props transaction with the spans of [text]. */
    private fun sendSpans(view: MarkdownProseView, text: String, spans: IntArray) {
        view.setSpansProp(spans)
        view.setSpansHashProp(MarkdownWire.fnv1a(text))
        view.commitProps()
    }

    private fun relayout(view: View) {
        view.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED))
        view.layout(0, 0, view.measuredWidth, view.measuredHeight)
    }

    private fun ic(view: MarkdownProseView): InputConnection = view.onCreateInputConnection(EditorInfo())!!

    private fun composing(view: MarkdownProseView) = BaseInputConnection.getComposingSpanStart(view.text!!) to BaseInputConnection.getComposingSpanEnd(view.text!!)

    private fun selection(view: MarkdownProseView) = view.selectionStart to view.selectionEnd

    /** Hidden ranges of the plan that contain `caret - 1` or `caret`. */
    private fun neighbourHidden(view: MarkdownProseView): List<HiddenRange> {
        val caret = view.selectionStart
        return view.plan.hidden.filter { (it.start <= caret - 1 && caret - 1 < it.end) || (it.start <= caret && caret < it.end) }
    }

    private fun lines(view: MarkdownProseView): List<Pair<String, Int>> {
        val layout = view.layout
        val text = view.text.toString()
        return (0 until layout.lineCount).map { text.substring(layout.getLineStart(it), layout.getLineEnd(it)).trimEnd('\n') to (layout.getLineBottom(it) - layout.getLineTop(it)) }
    }

    /** Records the plan's hidden ranges that each removing edit touches, at the moment of the edit. */
    private class RemovedHidden(private val view: MarkdownProseView) : TextWatcher {
        val hits = ArrayList<String>()

        override fun beforeTextChanged(s: CharSequence, start: Int, count: Int, after: Int) {
            val touched = view.plan.hidden.filter { count > 0 && it.start < start + count && it.end > start }
            if (touched.isNotEmpty()) hits.add("[$start,${start + count}) $touched")
        }

        override fun onTextChanged(s: CharSequence, start: Int, before: Int, count: Int) {}

        override fun afterTextChanged(s: Editable) {}
    }

    private val boldText = "Some **bold** text"
    private val boldSpans = intArrayOf(MarkdownWire.BOLD, 5, 7, 11, 13, 0, 0)

    /** AND-1: a toolbar command while the keyboard composes applies at once, ends the composition and keeps its selection. */
    @Test
    fun and1_setValueWhileComposingAppliesAtOnce() {
        // executeCommand('hello', {5,5}, bold) = 'hello**text**' with selection {7,11}.
        val view = newView("hello", IntArray(0))
        val events = Events()
        view.listener = events
        val ic = ic(view)
        view.setSelection(5)
        ic.setComposingRegion(0, 5)
        events.selections.clear()
        view.setValue("hello**text**", view.eventCount)
        view.setSelectionFromJs(7, 11)
        sendSpans(view, "hello**text**", intArrayOf(MarkdownWire.BOLD, 5, 7, 11, 13, 0, 0))
        log("AND-1 bold: text='${view.text}' sel=${selection(view)} composing=${composing(view)} selection events=${events.selections} changes=${events.changes}")
        assertEquals("hello**text**", view.text.toString())
        assertEquals(7 to 11, selection(view))
        assertEquals("composition ended", -1 to -1, composing(view))
        assertEquals("a JS value is no user edit", 0, view.eventCount)
        assertEquals(emptyList<Pair<String, Int>>(), events.changes)
        assertEquals(7 to 11, events.selections.last())
        // The keyboard, restarted on the new text, types over the selected placeholder.
        ic(view).commitText("x", 1)
        log("AND-1 bold: after typing: text='${view.text}' changes=${events.changes}")
        assertEquals("hello**x**", view.text.toString())
        assertEquals(listOf("hello**x**" to 1), events.changes)

        // executeCommand('hello wor', {9,9}, heading-one) = '# hello wor' with selection {0,11}: the selection is not clamped to the old text.
        val heading = newView("hello wor", IntArray(0))
        val headingIc = ic(heading)
        heading.setSelection(9)
        headingIc.setComposingRegion(6, 9)
        heading.setValue("# hello wor", heading.eventCount)
        heading.setSelectionFromJs(0, 11)
        log("AND-1 heading: text='${heading.text}' sel=${selection(heading)} composing=${composing(heading)}")
        assertEquals("# hello wor", heading.text.toString())
        assertEquals(0 to 11, selection(heading))
        assertEquals(-1 to -1, composing(heading))

        // A value native already has, or one for an older text, leaves the composition alone.
        val same = newView("hello", IntArray(0))
        val sameIc = ic(same)
        same.setSelection(5)
        sameIc.setComposingRegion(0, 5)
        same.setValue("hello", same.eventCount)
        assertEquals(0 to 5, composing(same))
        sameIc.setComposingText("hellox", 1)
        same.setValue("stale", 0)
        assertEquals("hellox", same.text.toString())
        assertEquals(0 to 6, composing(same))
    }

    /** AND-2: a selection change while a composing region exists is re-planned (tap, JS selection), so backspace never removes a hidden character. */
    @Test
    fun and2_selectionChangeWhileComposingIsReplanned() {
        // Tap at 13 ('Some **bold**|') while the keyboard composes 'text'.
        val view = newView(boldText, boldSpans)
        val ic = ic(view)
        view.setSelection(boldText.length)
        ic.setComposingRegion(14, 18)
        view.setSelection(13)
        log("AND-2 tap at 13 while composing: plan.hidden=${view.plan.hidden} neighbours hidden=${neighbourHidden(view)}")
        assertEquals(emptyList<HiddenRange>(), neighbourHidden(view))
        ic.finishComposingText()
        assertEquals(emptyList<HiddenRange>(), neighbourHidden(view))
        ic.deleteSurroundingText(1, 0)
        assertEquals("Some **bold* text", view.text.toString())
        assertEquals(0, view.hiddenEditCount)

        // A real tap past the end of a line that ends in a link closer, while the keyboard composes on the next line.
        val link = "see [docs](https://x.y)\nnext word"
        val linkView = newView(link, intArrayOf(MarkdownWire.LINK, 4, 5, 9, 23, 0, 0))
        val linkIc = ic(linkView)
        linkView.setSelection(link.length)
        linkIc.setComposingRegion(link.length - 4, link.length)
        val layout = linkView.layout
        val tapped = linkView.getOffsetForPosition(layout.width - 10f, (layout.getLineTop(0) + layout.getLineBottom(0)) / 2f)
        linkView.setSelection(tapped)
        log("AND-2 tap past the end of line 0 -> $tapped while composing: neighbours hidden=${neighbourHidden(linkView)}")
        assertEquals(emptyList<HiddenRange>(), neighbourHidden(linkView))
        linkIc.finishComposingText()
        linkIc.deleteSurroundingText(1, 0)
        assertEquals(link.removeRange(tapped - 1, tapped), linkView.text.toString())
        assertEquals(0, linkView.hiddenEditCount)

        // A JS selection while composing.
        val js = newView(boldText, boldSpans)
        val jsIc = ic(js)
        js.setSelection(boldText.length)
        jsIc.setComposingRegion(14, 18)
        js.setSelectionFromJs(13, 13)
        log("AND-2 JS selection 13 while composing: neighbours hidden=${neighbourHidden(js)}")
        assertEquals(emptyList<HiddenRange>(), neighbourHidden(js))
    }

    /** AND-3: with the lineHeight prop, collapsed fence lines keep zero height and every other line gets the line height. */
    @Test
    fun and3_lineHeightKeepsCollapsedLinesCollapsed() {
        val text = "```js\nconst a = 1;\n```\nafter"
        val spans = intArrayOf(MarkdownWire.CODE_BLOCK, 0, 6, 19, 22, 0, 0)
        val expected = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 30f, ctx.resources.displayMetrics).roundToInt()
        val view = newView(text, spans, lineHeightSp = 30f)
        view.setSelection(text.length)
        relayout(view)
        val withLineHeight = lines(view)
        log("AND-3 lineHeight=30sp (${expected}px) hidden=${view.plan.hidden} lines=$withLineHeight")
        assertEquals(listOf("```js" to 0, "const a = 1;" to expected, "```" to 0, "after" to expected), withLineHeight)
        // One span per paragraph, so a reflow stays in its paragraph; typing at either end keeps every span, and each
        // still covers exactly its paragraph.
        val typed = newView(text, spans, lineHeightSp = 30f)
        fun lineHeightSpans() = typed.text!!.getSpans(0, typed.text!!.length, MdLineHeightSpan::class.java).map { Triple(it, typed.text!!.getSpanStart(it), typed.text!!.getSpanEnd(it)) }.sortedBy { it.second }
        fun paragraphs(): List<Pair<Int, Int>> {
            val value = typed.text.toString()
            val result = ArrayList<Pair<Int, Int>>()
            var start = 0
            while (start < value.length) {
                val newline = value.indexOf('\n', start)
                val end = if (newline < 0) value.length else newline + 1
                result.add(start to end)
                start = end
            }
            return result
        }
        assertEquals(paragraphs(), lineHeightSpans().map { it.second to it.third })
        val before = lineHeightSpans().map { it.first }
        val ic = ic(typed)
        typed.setSelection(text.length)
        ic.commitText("!", 1)
        typed.setSelection(0)
        ic.commitText("> ", 1)
        log("AND-3 after typing at both ends: line height spans=${lineHeightSpans().map { it.second to it.third }}")
        assertEquals(paragraphs(), lineHeightSpans().map { it.second to it.third })
        assertEquals(before, lineHeightSpans().map { it.first })

        // Without a line height the lines keep the font's height; removing the prop restores it.
        val plain = newView(text, spans)
        plain.setSelection(text.length)
        relayout(plain)
        view.setLineHeightProp(0f)
        view.commitProps()
        relayout(view)
        log("AND-3 lineHeight=0 lines=${lines(plain)}, after removing the prop lines=${lines(view)}")
        assertEquals(lines(plain), lines(view))
        assertEquals(0, lines(plain)[0].second)
    }

    /** AND-4: after a rejected edit (setValue back to the old value, unchanged props) the kept spans prop applies again. */
    @Test
    fun and4_rejectedEditRetakesTheSpansProp() {
        val text = "**b** x"
        val spans = intArrayOf(MarkdownWire.BOLD, 0, 2, 3, 5, 0, 0)
        val view = newView(text, spans)
        val ic = ic(view)
        view.setSelection(5)
        ic.deleteSurroundingText(1, 0)
        assertEquals("**b* x", view.text.toString())
        view.setValue(text, view.eventCount)
        view.commitProps()
        view.setSelectionFromJs(7, 7)
        val fresh = newView(text, spans)
        fresh.setSelection(7)
        log("AND-4 after setValue(old): plan.hidden=${view.plan.hidden} fresh view=${fresh.plan.hidden}")
        assertEquals(fresh.plan.hidden, view.plan.hidden)
        assertEquals(listOf(HiddenRange(0, 2, 0), HiddenRange(3, 5, 0)), view.plan.hidden)
    }

    /** AND-5: a fence opener inside a blockquote ('> ```js', no visible character) collapses like its closer. */
    @Test
    fun and5_quotedFenceOpenerCollapses() {
        val text = "> ```js\n> code\n> ```\n\nafter"
        val spans = intArrayOf(12, 0, 0, 20, 20, 1, 0, 13, 0, 2, 2, 2, 0, 0, 14, 2, 8, 15, 20, 0, 0, 13, 8, 10, 10, 10, 0, 0, 13, 15, 17, 17, 17, 0, 0)
        val view = newView(text, spans)
        view.setSelection(text.length)
        relayout(view)
        val result = lines(view)
        log("AND-5 hidden=${view.plan.hidden} lines=$result")
        assertEquals(listOf("> ```js", "> code", "> ```", "", "after"), result.map { it.first })
        assertEquals(0, result[0].second)
        assertEquals(0, result[2].second)
        assertTrue(result[1].second > 0 && result[3].second > 0 && result[4].second > 0)
    }

    /** AND-6 and AND-7: typing over a range selection, from JS or made by touch, never removes a character hidden at that moment. */
    @Test
    fun and6and7_typingOverARangeSelection() {
        for (fromJs in listOf(true, false)) {
            val view = newView(boldText, boldSpans)
            val ic = ic(view)
            view.setSelection(boldText.length)
            if (fromJs) view.setSelectionFromJs(9, 16) else view.setSelection(9, 16)
            val inside = view.plan.hidden.filter { it.start <= 16 && it.end >= 9 }
            val removed = RemovedHidden(view)
            view.addTextChangedListener(removed)
            ic.commitText("x", 1)
            log("AND-6/7 fromJs=$fromJs isInTouchMode=${view.isInTouchMode}: hidden at the selection=$inside, hidden removed=${removed.hits} hiddenEditCount=${view.hiddenEditCount} text='${view.text}'")
            assertEquals(emptyList<HiddenRange>(), inside)
            assertEquals(emptyList<String>(), removed.hits)
            assertEquals(0, view.hiddenEditCount)
            assertEquals("Some **boxxt", view.text.toString())
        }
    }
}
