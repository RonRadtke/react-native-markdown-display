package com.ronradtke.markdownwysiwyg

import android.text.DynamicLayout
import android.text.Layout
import android.text.SpannableStringBuilder
import android.view.View
import kotlin.math.abs

/** Helpers of the reflow tests: the counters of the reflow agent, a fresh layout to compare with, the wrapper bookkeeping. */
object ReflowCheck {
    /** The agent's counters (../reflow-agent), on the boot class path of every test JVM of this module. */
    private val counters: Class<*> = Class.forName("reflowagent.Counters", true, null)

    /** What reached DynamicLayout since the last [reset]; `layout*` count only spans that implement UpdateLayout. */
    class Counts(values: LongArray) {
        val reflows = values[0]
        val reflowNanos = values[2]
        val textChanged = values[3]
        val layoutSpanChanged = values[5]
        val layoutSpanAdded = values[7]
        val layoutSpanRemoved = values[9]

        /** Characters the reflows laid out, after DynamicLayout widened each to whole paragraphs and WrapTogetherSpans. */
        val laidOutChars = values[10]

        override fun toString() = "reflows $reflows (%.2f ms, $laidOutChars characters), textChanged $textChanged, onSpanChanged(UpdateLayout) $layoutSpanChanged, onSpanAdded(UL) $layoutSpanAdded, onSpanRemoved(UL) $layoutSpanRemoved".format(reflowNanos / 1e6)
    }

    fun reset() {
        counters.getMethod("reset").invoke(null)
    }

    fun counts(): Counts = Counts(counters.getMethod("snapshot").invoke(null) as LongArray)

    fun relayout(view: View, widthPx: Int) {
        view.measure(View.MeasureSpec.makeMeasureSpec(widthPx, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED))
        view.layout(0, 0, view.measuredWidth, view.measuredHeight)
    }

    /** A fresh DynamicLayout of a copy of [text], configured exactly as [layout] (TextView.makeSingleLayout). */
    fun fresh(layout: Layout, text: CharSequence): Layout = DynamicLayout.Builder.obtain(SpannableStringBuilder(text), layout.paint, layout.width)
        .setAlignment(layout.alignment)
        .setTextDirection(layout.textDirectionHeuristic)
        .setLineSpacing(layout.spacingAdd, layout.spacingMultiplier)
        .setIncludePad(layout.isFontPaddingIncluded)
        .setUseLineSpacingFromFallbacks(layout.isFallbackLineSpacingEnabled)
        .setBreakStrategy(layout.breakStrategy)
        .setHyphenationFrequency(layout.hyphenationFrequency)
        .setJustificationMode(layout.justificationMode)
        .setLineBreakConfig(layout.lineBreakConfig)
        .setUseBoundsForWidth(layout.useBoundsForWidth)
        .setEllipsize(layout.ellipsize)
        .setEllipsizedWidth(layout.ellipsizedWidth)
        .setMinimumFontMetrics(layout.minimumFontMetrics)
        .setShiftDrawingOffsetForStartOverhang(layout.shiftDrawingOffsetForStartOverhang)
        .build()

    /** The first difference between [actual] and [expected], or null. Line widths are computed on demand, so lines are checked by their geometry. */
    fun difference(actual: Layout, expected: Layout): String? {
        if (actual.lineCount != expected.lineCount) return "lineCount ${actual.lineCount} != ${expected.lineCount}"
        if (actual.height != expected.height) return "height ${actual.height} != ${expected.height}"
        for (line in 0 until actual.lineCount) {
            val a = intArrayOf(actual.getLineStart(line), actual.getLineEnd(line), actual.getLineTop(line), actual.getLineBottom(line), actual.getLineDescent(line), actual.getLineAscent(line))
            val e = intArrayOf(expected.getLineStart(line), expected.getLineEnd(line), expected.getLineTop(line), expected.getLineBottom(line), expected.getLineDescent(line), expected.getLineAscent(line))
            if (!a.contentEquals(e)) return "line $line start/end/top/bottom/descent/ascent ${a.toList()} != ${e.toList()}"
            if (abs(actual.getLineWidth(line) - expected.getLineWidth(line)) > 0.01f) return "line $line width ${actual.getLineWidth(line)} != ${expected.getLineWidth(line)}"
        }
        return null
    }

    /** The view's layout against a fresh one of its text, or null when equal. */
    fun staleness(view: MarkdownProseView): String? = difference(view.layout, fresh(view.layout, view.text!!))

    private val watchersField = MdEditable::class.java.getDeclaredField("watchers").apply { isAccessible = true }

    /** Wrappers [text] has registered, and wrapper spans in its span table: (1, 1) while one layout shows it. */
    fun watcherCounts(text: MdEditable): Pair<Int, Int> = (watchersField.get(text) as List<*>).size to wrappers(text).size

    /** The ChangeWatcher wrappers among the spans of [text], a copy included. */
    fun wrappers(text: android.text.Spanned): List<Any> = text.getSpans(0, text.length, Any::class.java).filter { it.javaClass.name.endsWith("MdEditable\$LayoutWatcher") }
}
