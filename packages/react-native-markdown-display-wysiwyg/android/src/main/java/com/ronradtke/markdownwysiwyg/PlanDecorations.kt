package com.ronradtke.markdownwysiwyg

/** Hidden characters `[start, end)`; [collapseLine] 1 gives lines left without visible characters zero height. */
data class HiddenRange(val start: Int, val end: Int, val collapseLine: Int)

/** A range `[start, end)` of the text. */
data class TextRange(val start: Int, val end: Int)

/** Which marker characters are hidden, which are shown dimmed, and which bullet markers are drawn as U+2022. */
data class DecorationPlan(val bullets: List<Int>, val hidden: List<HiddenRange>, val revealed: List<TextRange>)

/** Port of `planDecorations` in `src/planDecorations.ts`; both are tested against `test-fixtures/planner-fixtures.json`. */
object PlanDecorations {
    private val INLINE = intArrayOf(MarkdownWire.BOLD, MarkdownWire.ITALIC, MarkdownWire.UNDERLINE, MarkdownWire.STRIKETHROUGH, MarkdownWire.INLINE_CODE, MarkdownWire.LINK, MarkdownWire.IMAGE, MarkdownWire.AUTOLINK)
    private val LINE = intArrayOf(MarkdownWire.HEADING, MarkdownWire.QUOTE_MARKER, MarkdownWire.THEMATIC_BREAK)

    /** Start of the line containing [offset]: the index after the previous `\n`. */
    fun lineStart(text: CharSequence, offset: Int): Int {
        var index = minOf(offset, text.length) - 1
        while (index >= 0 && text[index] != '\n') index--
        return index + 1
    }

    /** End of the line containing [offset]: the index of the next `\n`, or the text length. */
    fun lineEnd(text: CharSequence, offset: Int): Int {
        var index = maxOf(offset, 0)
        while (index < text.length && text[index] != '\n') index++
        return minOf(index, text.length)
    }

    private fun charAt(text: CharSequence, offset: Int): Char? = if (offset in 0 until text.length) text[offset] else null

    /** Sort ranges and merge the ones that overlap or touch. */
    private fun merge(ranges: List<TextRange>): List<TextRange> {
        val merged = ArrayList<TextRange>()
        for (range in ranges.sortedWith(compareBy({ it.start }, { it.end }))) {
            val last = merged.lastOrNull()
            if (last != null && range.start <= last.end) merged[merged.size - 1] = TextRange(last.start, maxOf(last.end, range.end)) else merged.add(range)
        }
        return merged
    }

    /** The parts of sorted disjoint [ranges] that sorted disjoint [cuts] do not cover. */
    private fun subtract(ranges: List<TextRange>, cuts: List<TextRange>): List<TextRange> {
        val result = ArrayList<TextRange>()
        var first = 0
        for (range in ranges) {
            var from = range.start
            while (first < cuts.size && cuts[first].end <= from) first++
            var index = first
            while (index < cuts.size && cuts[index].start < range.end) {
                if (cuts[index].start > from) result.add(TextRange(from, cuts[index].start))
                from = maxOf(from, cuts[index].end)
                index++
            }
            if (from < range.end) result.add(TextRange(from, range.end))
        }
        return result
    }

    /** The plan for the wire-encoded [spans] of [text] and the selection; see `src/planDecorations.ts` for the rules. */
    fun plan(spans: IntArray, text: CharSequence, selectionStart: Int, selectionEnd: Int): DecorationPlan {
        val from = minOf(selectionStart, selectionEnd)
        val to = maxOf(selectionStart, selectionEnd)
        fun touches(start: Int, end: Int): Boolean = from <= end && to >= start
        val tables = ArrayList<TextRange>()
        val hidden = ArrayList<TextRange>()
        val collapsing = ArrayList<TextRange>()
        val revealed = ArrayList<TextRange>()
        val bullets = ArrayList<Int>()

        fun add(start: Int, end: Int, collapseLine: Boolean, shown: Boolean) {
            if (start >= end) return
            if (shown) {
                revealed.add(TextRange(start, end))
            } else {
                hidden.add(TextRange(start, end))
                if (collapseLine) collapsing.add(TextRange(start, end))
            }
        }

        var index = 0
        while (index + MarkdownWire.STRIDE <= spans.size) {
            if (spans[index] == MarkdownWire.TABLE) tables.add(TextRange(spans[index + 1], spans[index + 4]))
            index += MarkdownWire.STRIDE
        }

        index = 0
        while (index + MarkdownWire.STRIDE <= spans.size) {
            val type = spans[index]
            val start = spans[index + 1]
            val contentStart = spans[index + 2]
            val contentEnd = spans[index + 3]
            val end = spans[index + 4]
            val inTable = tables.any { it.start <= start && start < it.end }

            if (type in INLINE && !inTable) {
                val shown = touches(start, end)
                add(start, contentStart, false, shown)
                add(contentEnd, end, false, shown)
            } else if (type == MarkdownWire.ESCAPE && !inTable) {
                add(start, contentStart, false, touches(start, end))
            } else if (type in LINE) {
                val shown = touches(lineStart(text, start), lineEnd(text, end))
                val closerBreak = text.indexOf('\n', maxOf(contentEnd, 0))
                add(start, contentStart, false, shown)
                add(contentEnd, end, type == MarkdownWire.HEADING && closerBreak != -1 && closerBreak < end, shown)
            } else if (type == MarkdownWire.LIST_ITEM) {
                if ((spans[index + 6] and MarkdownWire.FLAG_ORDERED) == 0 && charAt(text, start).let { it == '-' || it == '*' || it == '+' }) bullets.add(start)
            } else if (type == MarkdownWire.CODE_BLOCK && charAt(text, start).let { it == '`' || it == '~' }) {
                val shown = touches(start, end)
                add(start, contentStart, true, shown)
                add(contentEnd, end, true, shown)
            }
            index += MarkdownWire.STRIDE
        }

        val hiddenRuns = merge(hidden)
        val collapsingRuns = merge(collapsing)
        val runs = collapsingRuns.map { HiddenRange(it.start, it.end, 1) } + subtract(hiddenRuns, collapsingRuns).map { HiddenRange(it.start, it.end, 0) }
        return DecorationPlan(bullets.sorted(), runs.sortedBy { it.start }, subtract(merge(revealed), hiddenRuns))
    }
}
