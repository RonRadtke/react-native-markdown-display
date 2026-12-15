package com.ronradtke.markdownwysiwyg

/**
 * The wire format of the `spans` and `spansHash` props, as defined by `src/wire.ts`: a flat array of 7-tuples
 * `[typeCode, start, contentStart, contentEnd, end, level, flags]` in UTF-16 offsets.
 */
object MarkdownWire {
    const val STRIDE = 7
    const val FLAG_ORDERED = 1

    const val BOLD = 0
    const val ITALIC = 1
    const val UNDERLINE = 2
    const val STRIKETHROUGH = 3
    const val INLINE_CODE = 4
    const val ESCAPE = 5
    const val ENTITY = 6
    const val LINK = 7
    const val IMAGE = 8
    const val AUTOLINK = 9
    const val HEADING = 10
    const val LIST_ITEM = 11
    const val BLOCKQUOTE = 12
    const val QUOTE_MARKER = 13
    const val CODE_BLOCK = 14
    const val THEMATIC_BREAK = 15
    const val TABLE = 16
    const val TABLE_HEADER_CELL = 17
    const val TABLE_CELL = 18
    const val TABLE_PIPE = 19
    const val TABLE_DELIMITER = 20
    const val TABLE_EXTRA_CELL = 21
    const val REFERENCE_DEFINITION = 22

    /** 32-bit FNV-1a over the UTF-16 code units of [text] as a signed int, identical to `fnv1aUtf16` in `src/wire.ts`. */
    fun fnv1a(text: CharSequence): Int {
        var hash = -0x7ee3623b // 2166136261 as a signed int
        for (index in 0 until text.length) hash = (hash xor text[index].code) * 16777619
        return hash
    }

    /**
     * Maps [spans] through a local edit that replaced `removed` characters at [at] with `inserted` ones. Offsets after
     * the edit move by the length change. At a pure insertion point, `start` and `contentEnd` move right and
     * `contentStart` and `end` stay, so typed text joins the content and never a marker. Offsets inside a replaced range
     * move to its start. Each span keeps `start <= contentStart <= contentEnd <= end`.
     */
    fun shiftSpans(spans: IntArray, at: Int, removed: Int, inserted: Int): IntArray {
        val shifted = spans.copyOf()
        val replacedEnd = at + removed
        fun map(offset: Int, stickRight: Boolean): Int = when {
            offset < at -> offset
            offset > replacedEnd -> offset + inserted - removed
            removed == 0 -> if (stickRight) at + inserted else at
            offset == replacedEnd -> at + inserted
            else -> at
        }
        var index = 0
        while (index + STRIDE <= shifted.size) {
            val start = map(shifted[index + 1], true)
            val contentStart = maxOf(start, map(shifted[index + 2], false))
            val contentEnd = maxOf(contentStart, map(shifted[index + 3], true))
            shifted[index + 1] = start
            shifted[index + 2] = contentStart
            shifted[index + 3] = contentEnd
            shifted[index + 4] = maxOf(contentEnd, map(shifted[index + 4], false))
            index += STRIDE
        }
        return shifted
    }
}
