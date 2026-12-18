package com.ronradtke.markdownwysiwyg

import android.graphics.Typeface
import android.text.Spannable
import android.text.Spanned
import android.text.TextPaint
import kotlin.math.ceil
import kotlin.math.roundToInt

/** Colors (ARGB) and sizes (px) of the decorations; [lineHeight] 0 keeps the font's line height. */
data class ProseStyle(val syntaxColor: Int, val linkColor: Int, val codeBackgroundColor: Int, val quoteBarColor: Int, val quoteMargin: Int, val quoteBarWidth: Int, val ruleThickness: Int, val lineHeight: Int)

/** One wanted span: [kind] and [param] decide the span object, `[start, end)` where it goes. */
data class Decoration(val kind: Int, val start: Int, val end: Int, val param: Int)

/**
 * Keeps the derived spans of a [Spannable] equal to the wanted [Decoration]s while touching only the spans that
 * changed: spans the text moved along with an edit stay, and only new, moved or obsolete decorations are added or
 * removed. Every span it adds implements [MdSpan]; it never removes another span.
 */
class ProseDecorator {
    private class Applied(val span: Any, val kind: Int, val param: Int)

    private var applied = ArrayList<Applied>()

    /** Spans added plus spans removed by the last [apply]. */
    var lastChanges = 0
        private set

    /** Brings the derived spans of [text] to [wanted]. */
    fun apply(text: Spannable, wanted: Collection<Decoration>, style: ProseStyle) {
        // Where the applied spans are now: the text moves and drops them along with its edits.
        val current = HashMap<Decoration, Applied>(applied.size * 2)
        var changes = 0
        // Paragraph boundaries where the text left a line height span empty: see the end of this function.
        var emptied: ArrayList<Int>? = null
        for (item in applied) {
            val start = text.getSpanStart(item.span)
            if (start < 0) continue
            val key = Decoration(item.kind, start, text.getSpanEnd(item.span), item.param)
            if (key.kind == LINE_HEIGHT && key.start == key.end && key.start > 0) (emptied ?: ArrayList<Int>().also { emptied = it }).add(key.start)
            val duplicate = current.put(key, item)
            if (duplicate != null) {
                text.removeSpan(duplicate.span)
                changes++
            }
        }
        val next = ArrayList<Applied>(wanted.size)
        val missing = ArrayList<Decoration>()
        for (decoration in wanted) {
            val kept = current.remove(decoration)
            if (kept != null) next.add(kept) else missing.add(decoration)
        }
        // SpannableStringBuilder keeps its spans sorted by start and re-indexes every span after the one it inserts or
        // removes: adding from the first start up keeps that tail short (about half the first decoration of a long
        // document), removing from the last start down does the same when many spans go at once (lineHeight switched off).
        for (stale in current.entries.sortedByDescending { it.key.start }) text.removeSpan(stale.value.span)
        missing.sortBy { it.start }
        val keptCount = next.size
        for (decoration in missing) {
            val span = create(decoration, style)
            // A paragraph's line height is a paragraph span: the text keeps it on paragraph boundaries through every edit,
            // and removes it when a replacement takes its whole paragraph, so DynamicLayout never sees it misaligned.
            val flags = if (decoration.kind == LINE_HEIGHT) Spanned.SPAN_PARAGRAPH else Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
            text.setSpan(span, decoration.start, decoration.end, flags or (priority(decoration.kind) shl Spanned.SPAN_PRIORITY_SHIFT))
            next.add(Applied(span, decoration.kind, decoration.param))
        }
        // An edit that removes a line break turns the next paragraph's line height span into an empty span at the joined
        // paragraph's end, and DynamicLayout's text change reflow of the joined paragraph applies it to its last line.
        // Removing it re-lays out only the paragraph after it, and the text reports the joined paragraph's own span only
        // when the length changed. Setting that span again re-lays out the joined paragraph (an added one already did).
        emptied?.let { ends ->
            for (index in 0 until keptCount) {
                val item = next[index]
                if (item.kind != LINE_HEIGHT) continue
                val end = text.getSpanEnd(item.span)
                if (end in ends) text.setSpan(item.span, text.getSpanStart(item.span), end, text.getSpanFlags(item.span))
            }
        }
        applied = next
        lastChanges = changes + current.size + missing.size
    }

    companion object {
        const val HIDDEN = 0
        const val BULLET = 1
        const val DIM = 2
        const val LINK = 3
        const val BOLD = 4
        const val ITALIC = 5
        const val UNDERLINE = 6
        const val STRIKETHROUGH = 7
        const val MONOSPACE = 8
        const val CODE_BACKGROUND = 9
        const val HEADING = 10
        const val CODE_BOX = 11
        const val QUOTE_BAR = 12
        const val LIST_INDENT = 13
        const val COLLAPSE = 14
        const val RULE = 15
        const val LINE_HEIGHT = 16

        /** Font size of heading levels 1-6 relative to the body, as in the core's styled input (26/22/19/17/16/15 at 16). */
        private val HEADING_SIZES = floatArrayOf(1.625f, 1.375f, 1.1875f, 1.0625f, 1f, 0.9375f)

        /**
         * Spans of lower priority come later from `getSpans` and are applied last: a dimmed marker's color wins over a link
         * color, and a collapsed line's zero height over the line height.
         */
        private fun priority(kind: Int): Int = if (kind == DIM || kind == COLLAPSE) 0 else 1

        private fun create(decoration: Decoration, style: ProseStyle): Any = when (decoration.kind) {
            HIDDEN -> HiddenSpan()
            BULLET -> MdBulletSpan()
            DIM, LINK -> MdColorSpan(decoration.param)
            BOLD -> MdStyleSpan(Typeface.BOLD)
            ITALIC -> MdStyleSpan(Typeface.ITALIC)
            UNDERLINE -> MdUnderlineSpan()
            STRIKETHROUGH -> MdStrikethroughSpan()
            MONOSPACE -> MdMonospaceSpan()
            CODE_BACKGROUND -> MdBackgroundSpan(decoration.param)
            HEADING -> MdSizeSpan(HEADING_SIZES[decoration.param - 1])
            CODE_BOX -> CodeBoxSpan(decoration.param)
            QUOTE_BAR -> QuoteBarSpan(style.quoteMargin, style.quoteBarWidth, decoration.param)
            LIST_INDENT -> ListIndentSpan(decoration.param)
            COLLAPSE -> CollapsedLineSpan()
            LINE_HEIGHT -> MdLineHeightSpan(decoration.param)
            else -> RuleSpan(style.ruleThickness, decoration.param)
        }

        private fun isIn(sorted: List<HiddenRange>, offset: Int): Boolean {
            var low = 0
            var high = sorted.size - 1
            while (low <= high) {
                val middle = (low + high) ushr 1
                val range = sorted[middle]
                if (offset < range.start) high = middle - 1 else if (offset >= range.end) low = middle + 1 else return true
            }
            return false
        }

        /**
         * One line height per paragraph, scaled on heading lines by the heading's font size, as on iOS. A LineHeightSpan is
         * a WrapTogetherSpan: DynamicLayout re-lays out all of it on any edit inside it, so a span over the whole text
         * made every keystroke re-lay out the document.
         */
        private fun addLineHeights(text: CharSequence, spans: IntArray, lineHeight: Int, add: (Int, Int, Int, Int) -> Unit) {
            val length = text.length
            fun paragraphEnd(offset: Int): Int = PlanDecorations.lineEnd(text, offset).let { if (it < length) it + 1 else it }
            val headings = HashMap<Int, Int>()
            var index = 0
            while (index + MarkdownWire.STRIDE <= spans.size) {
                if (spans[index] == MarkdownWire.HEADING) {
                    var line = PlanDecorations.lineStart(text, spans[index + 1])
                    val end = paragraphEnd(maxOf(spans[index + 1], spans[index + 4] - 1))
                    while (line < end) {
                        headings[line] = spans[index + 5].coerceIn(1, 6)
                        line = paragraphEnd(line)
                    }
                }
                index += MarkdownWire.STRIDE
            }
            var paragraph = 0
            while (paragraph < length) {
                val end = paragraphEnd(paragraph)
                val level = headings[paragraph]
                add(LINE_HEIGHT, paragraph, end, if (level == null) lineHeight else (lineHeight * HEADING_SIZES[level - 1]).roundToInt())
                paragraph = end
            }
        }

        /** The decorations of [text] for its wire [spans] and the reveal [plan]; [paint] measures list markers. */
        fun decorations(text: CharSequence, spans: IntArray, plan: DecorationPlan, style: ProseStyle, paint: TextPaint): LinkedHashSet<Decoration> {
            val wanted = LinkedHashSet<Decoration>()
            val length = text.length
            fun add(kind: Int, start: Int, end: Int, param: Int = 0) {
                if (start < end && end <= length) wanted.add(Decoration(kind, start, end, param))
            }
            fun paragraphEnd(offset: Int): Int = PlanDecorations.lineEnd(text, offset).let { if (it < length) it + 1 else it }
            fun lines(start: Int, end: Int): Pair<Int, Int> = PlanDecorations.lineStart(text, start) to paragraphEnd(maxOf(start, end - 1))

            // Hidden runs: zero-width segments between line breaks. A line a collapsing run touches gets zero height when
            // none of its characters is visible; other runs may hide part of it (the `> ` of a quoted fence).
            for (run in plan.hidden) {
                var segment = run.start
                for (index in run.start until run.end) {
                    if (text[index] == '\n') {
                        add(HIDDEN, segment, index)
                        segment = index + 1
                    }
                }
                add(HIDDEN, segment, run.end)
                if (run.collapseLine == 1) {
                    var line = PlanDecorations.lineStart(text, run.start)
                    while (line < run.end) {
                        val lineEnd = PlanDecorations.lineEnd(text, line)
                        if (lineEnd > line && (line until lineEnd).all { isIn(plan.hidden, it) }) add(COLLAPSE, line, paragraphEnd(line))
                        line = lineEnd + 1
                    }
                }
            }
            if (style.lineHeight > 0) addLineHeights(text, spans, style.lineHeight, ::add)
            for (range in plan.revealed) add(DIM, range.start, range.end, style.syntaxColor)
            for (offset in plan.bullets) add(BULLET, offset, offset + 1)

            var index = 0
            while (index + MarkdownWire.STRIDE <= spans.size) {
                val start = spans[index + 1]
                val contentStart = spans[index + 2]
                val contentEnd = spans[index + 3]
                val end = spans[index + 4]
                when (spans[index]) {
                    MarkdownWire.BOLD, MarkdownWire.TABLE_HEADER_CELL -> add(BOLD, contentStart, contentEnd)
                    MarkdownWire.ITALIC -> add(ITALIC, contentStart, contentEnd)
                    MarkdownWire.UNDERLINE -> add(UNDERLINE, contentStart, contentEnd)
                    MarkdownWire.STRIKETHROUGH -> add(STRIKETHROUGH, contentStart, contentEnd)
                    MarkdownWire.INLINE_CODE -> {
                        add(MONOSPACE, contentStart, contentEnd)
                        add(CODE_BACKGROUND, contentStart, contentEnd, style.codeBackgroundColor)
                    }
                    MarkdownWire.LINK, MarkdownWire.IMAGE, MarkdownWire.AUTOLINK -> add(LINK, contentStart, contentEnd, style.linkColor)
                    MarkdownWire.HEADING -> {
                        add(HEADING, contentStart, contentEnd, spans[index + 5].coerceIn(1, 6))
                        add(BOLD, contentStart, contentEnd)
                    }
                    MarkdownWire.TABLE_PIPE, MarkdownWire.TABLE_DELIMITER, MarkdownWire.REFERENCE_DEFINITION -> add(DIM, start, end, style.syntaxColor)
                    MarkdownWire.BLOCKQUOTE -> lines(start, end).let { (from, to) -> add(QUOTE_BAR, from, to, style.quoteBarColor) }
                    MarkdownWire.CODE_BLOCK -> {
                        lines(start, end).let { (from, to) -> add(CODE_BOX, from, to, style.codeBackgroundColor) }
                        add(MONOSPACE, contentStart, contentEnd)
                    }
                    MarkdownWire.THEMATIC_BREAK -> if (isIn(plan.hidden, start)) lines(start, end).let { (from, to) -> add(RULE, from, to, style.syntaxColor) }
                    MarkdownWire.LIST_ITEM -> {
                        // Wrapped lines of the item's first line start under its text: indent by the visible marker prefix.
                        val line = PlanDecorations.lineStart(text, start)
                        val markerEnd = minOf(contentStart, PlanDecorations.lineEnd(text, start))
                        val prefix = StringBuilder()
                        for (offset in line until markerEnd) {
                            if (!isIn(plan.hidden, offset)) prefix.append(if (offset == start && plan.bullets.binarySearch(start) >= 0) '•' else text[offset])
                        }
                        add(LIST_INDENT, line, paragraphEnd(start), ceil(paint.measureText(prefix, 0, prefix.length)).toInt())
                    }
                }
                index += MarkdownWire.STRIDE
            }
            return wanted
        }
    }
}
