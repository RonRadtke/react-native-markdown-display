package com.ronradtke.markdownwysiwyg

import android.content.Context
import android.graphics.Color
import android.os.Build
import android.text.DynamicLayout
import android.text.Editable
import android.text.SpanWatcher
import android.text.Spannable
import android.text.SpannableString
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.SpannedString
import android.text.TextWatcher
import android.text.style.RelativeSizeSpan
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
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
     * layout span the decorator adds or removes, whatever follows the caret. The layout stays exact.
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
                    relayout(view, 1080)
                    assertNull("$name: layout after the keys", staleness(view))
                }
            }
        }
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
}
