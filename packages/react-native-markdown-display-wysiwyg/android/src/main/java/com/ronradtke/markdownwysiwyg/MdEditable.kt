package com.ronradtke.markdownwysiwyg

import android.os.Build
import android.text.Editable
import android.text.NoCopySpan
import android.text.SpanWatcher
import android.text.Spannable
import android.text.SpannableStringBuilder
import android.text.TextWatcher
import android.text.style.UpdateLayout
import android.text.style.WrapTogetherSpan
import java.lang.ref.WeakReference

/**
 * The Editable of the prose view. It wraps `DynamicLayout`'s ChangeWatcher, found by class name as androidx.emoji2's
 * `SpannableBuilder` does, and drops the span change notifications that only repeat, for a derived span ([MdSpan]), the
 * reflow the text change of an edit already made. Without it a keystroke reflows once per text change plus twice per
 * layout-affecting span after the caret; with it, once per text change plus once per layout span the decoration adds or
 * removes (`native-tests/android`, MdEditableTest).
 *
 * Why they are redundant: `SpannableStringBuilder.replace` moves every span first (`change`), then sends `onTextChanged`,
 * on which the ChangeWatcher reflows the paragraphs from the one containing the edit start to the one containing the end
 * of the new text (widened to every WrapTogetherSpan they touch), from the final text and the final span positions. Only
 * then, after `afterTextChanged`, it reports every span the edit moved (`sendToSpanWatchers`), and the ChangeWatcher
 * reflows the old and the new range of each `UpdateLayout` span once more. Two shapes of that report are dropped:
 * - a span entirely after the new text, reported as moved by exactly the length change: its characters and their
 *   paragraphs are unchanged, so both reflows re-lay out paragraphs that are either the ones just reflowed or ones whose
 *   text and spans are the same as when they were laid out;
 * - a span that encloses the replaced range, reported with its start unchanged and its end either moved by the length
 *   change past the new text's end or at the new text's end, where SpannableStringBuilder cannot compute the old end and
 *   reports the new one (typing at the end of the text under the lineHeight span): every surviving character keeps its
 *   coverage, because an end now at the new text's end lay in the replaced range, and the new characters lie in the
 *   paragraphs the text change reflowed.
 * Every other notification is forwarded: span additions and removals, other resizes, spans of other kinds, notifications
 * outside a replace, and every notification of a public `setSpan`, whichever callback (text watcher, span watcher,
 * selection listener) makes it during an edit: `replace` moves spans only through the private `setSpan` without
 * notifications, so a notification sent while a public `setSpan` runs is never the edit's own report.
 *
 * The reasoning holds for spans laid out by the characters and paragraphs they cover. Reports of spans it does not cover
 * are forwarded too (an adversarial review found each with spans a test placed): an empty span, a SPAN_PARAGRAPH span
 * that `change` may have moved unannounced (one starting or ending at the first paragraph boundary after an edit that
 * replaced a line break: a span whose layout follows where it starts or ends then changes on lines the text change did
 * not reflow), a WrapTogetherSpan that does not start and end at paragraph boundaries, since DynamicLayout widens a
 * reflow to its bounds without going back to a paragraph start, and a span whose end now closes a paragraph before the
 * edit, since a span's height may depend on where it ends (as IconMarginSpan's does) and that line was not reflowed. Not
 * covered, because only a scan of the whole text would find them: an empty LineHeightSpan or a WrapTogetherSpan off
 * paragraph boundaries that the edit does not report. DynamicLayout's own text change reflow is wrong for them, and the
 * platform ends up exact only when another span's report happens to reflow the same region. The decoration's own empty
 * line height span, which an edit that removes a line break leaves at the joined paragraph's end, is handled by
 * [ProseDecorator]: it re-lays out the joined paragraph after removing it.
 *
 * Two states forward more. While stylus handwriting holds the text open in insert mode, the layout shows a placeholder
 * the text change reflow does not follow, and every UpdateLayout report re-lays out the whole text there: an edit whose
 * reports were dropped gets one whole-text reflow instead. And an edit that another replace overtook before the layout
 * saw its text change (a text watcher editing from onTextChanged, which TextWatcher forbids) forwards all its reports.
 *
 * Replacing AppCompat's `EmojiEditableFactory` gives up emoji2's batching of EmojiSpan notifications (a performance
 * matter, only while EmojiCompat is loaded) and with it emoji2's full-document reflow at the end of each batch.
 *
 * The hidden overloads `getSpans(int, int, Class, boolean)` and `removeSpan(Object, int)` are not mapped. On API 36
 * (layoutlib 16.2.1) the framework calls them only from `Layout.getParagraphSpans` (paragraph styles) and
 * `Selection.removeSelection`; `DynamicLayout` finds and removes its watcher through the mapped
 * `getSpans(int, int, Class)` and `removeSpan(Object)`. Other API levels are not checked.
 */
class MdEditable(source: CharSequence) : SpannableStringBuilder(source) {
    /**
     * The replace in progress, set while `super.replace` runs; [depth] is the text watcher depth outside it,
     * [removesLineBreak] whether the replaced text holds a line break.
     */
    private class Edit(val depth: Int, val removesLineBreak: Boolean) {
        var changed = false
        var start = 0
        var newEnd = 0
        var delta = 0
        var boundary = -1

        /** Whether a report of this edit was dropped. */
        var dropped = false

        /**
         * Whether another replace ran before the layout saw this edit's text change (a text watcher editing from
         * beforeTextChanged or onTextChanged, which TextWatcher forbids): the layout then reflowed for the other edit
         * first, so this edit's reports are all forwarded.
         */
        var disturbed = false
    }

    private val watchers = ArrayList<LayoutWatcher>(2)
    private var edit: Edit? = null

    /** The TextView's InsertModeTransformationMethod while stylus handwriting holds the text open (API 34+). */
    private var insertMode: Any? = null

    /** Public setSpan calls in progress: their span change notifications are never the edit's own report. */
    private var settingSpan = 0

    override fun replace(start: Int, end: Int, tb: CharSequence, tbstart: Int, tbend: Int): SpannableStringBuilder {
        val outer = edit
        if (outer != null && !outer.changed) outer.disturbed = true
        var removesLineBreak = false
        for (index in start until end) if (this[index] == '\n') removesLineBreak = true
        val current = Edit(textWatcherDepth, removesLineBreak)
        edit = current
        val result = try {
            super.replace(start, end, tb, tbstart, tbend)
        } finally {
            edit = outer
        }
        // In insert mode the layout shows a placeholder after the insertion point that the text change reflow does not
        // follow: a moved paragraph span can leave its lines laid out with the old one. Every UpdateLayout report would
        // re-lay out the whole text there, so the ones dropped are made up for by one whole-text reflow.
        if (current.dropped && insertMode?.let { super.getSpanStart(it) >= 0 } == true) {
            for (wrapper in watchers.toTypedArray()) if (super.getSpanStart(wrapper) >= 0) wrapper.reflowAll(this)
        }
        return result
    }

    /** Records the text change of the current replace, as the wrapped ChangeWatcher receives it (after input filters). */
    private fun textChanged(start: Int, before: Int, count: Int) {
        val current = edit ?: return
        if (textWatcherDepth != current.depth + 1) return
        current.changed = true
        current.start = start
        current.newEnd = start + count
        current.delta = count - before
        current.boundary = -1
    }

    /** The first paragraph boundary after the new text of [current], or the text's end. */
    private fun boundaryAfter(current: Edit): Int {
        if (current.boundary < 0) {
            var index = current.newEnd
            while (index < length && this[index] != '\n') index++
            current.boundary = if (index < length) index + 1 else length
        }
        return current.boundary
    }

    /** Whether a span change notification only repeats the reflow the text change already made. */
    private fun redundant(what: Any?, ostart: Int, oend: Int, nstart: Int, nend: Int): Boolean {
        val current = edit ?: return false
        if (!current.changed || current.disturbed || current.delta == 0 || what !is MdSpan || settingSpan > 0) return false
        if (getSpanStart(what) != nstart || getSpanEnd(what) != nend || !followsItsCoverage(what, nstart, nend, current)) return false
        val delta = current.delta
        if (nstart - ostart == delta && nend - oend == delta && nstart > current.newEnd) return true
        if (ostart != nstart || nstart > current.start) return false
        if (nend - oend == delta && nend > current.newEnd) return true
        // An end at the new text's end is reported with the old end unknown (oend == nend): it lay in the replaced range.
        // Unless it now closes a paragraph before the edit, whose last line the text change did not reflow.
        return oend == nend && nend == current.newEnd && (nend > current.start || this[nend - 1] != '\n')
    }

    /** Whether [span] at [start, end) is laid out by what it covers alone, as the text change reflow sees it. */
    private fun followsItsCoverage(span: MdSpan, start: Int, end: Int, current: Edit): Boolean {
        // An empty span at a paragraph boundary is found by both paragraphs. A non-empty span also keeps the index reads
        // below at 0 or above.
        if (start == end) return false
        // change() moves a SPAN_PARAGRAPH bound in the replaced range to the first paragraph boundary after it, without a
        // notification, so its report looks like a shift. Only a replaced line break puts a paragraph bound there.
        if (current.removesLineBreak && (getSpanFlags(span) and SPAN_PARAGRAPH) == SPAN_PARAGRAPH) {
            val boundary = boundaryAfter(current)
            if (start == boundary || end == boundary) return false
        }
        // DynamicLayout widens a reflow to a WrapTogetherSpan's bounds without going back to a paragraph start.
        return span !is WrapTogetherSpan || ((start == 0 || this[start - 1] == '\n') && (end == length || this[end - 1] == '\n'))
    }

    private fun wrapperFor(watcher: Any): LayoutWatcher? = watchers.firstOrNull { it.watcher === watcher }

    override fun setSpan(what: Any?, start: Int, end: Int, flags: Int) {
        settingSpan++
        try {
            if (what != null && what.javaClass === INSERT_MODE_CLASS) insertMode = what
            if (what != null && what.javaClass === WATCHER_CLASS) {
                // Setting the same watcher again moves its wrapper, as setSpan moves an existing span.
                watchers.removeAll { super.getSpanStart(it) < 0 }
                val wrapper = wrapperFor(what) ?: LayoutWatcher(this, what).also { watchers.add(it) }
                super.setSpan(wrapper, start, end, flags)
                return
            }
            super.setSpan(what, start, end, flags)
        } finally {
            settingSpan--
        }
    }

    override fun removeSpan(what: Any?) {
        if (what != null && what === insertMode) insertMode = null
        val wrapper = if (what != null && what.javaClass === WATCHER_CLASS) wrapperFor(what) else what as? LayoutWatcher
        if (wrapper != null) {
            super.removeSpan(wrapper)
            watchers.remove(wrapper)
            return
        }
        super.removeSpan(what)
    }

    @Suppress("UNCHECKED_CAST")
    override fun <T : Any?> getSpans(queryStart: Int, queryEnd: Int, kind: Class<T>?): Array<T> {
        if (kind == null || kind !== WATCHER_CLASS) return super.getSpans(queryStart, queryEnd, kind)
        val wrapped = super.getSpans(queryStart, queryEnd, LayoutWatcher::class.java)
        // A ChangeWatcher copied in unwrapped (from a Spanned inserted into this text) is returned too.
        val raw = super.getSpans(queryStart, queryEnd, kind)
        val result = java.lang.reflect.Array.newInstance(kind, wrapped.size + raw.size) as Array<T>
        for (index in wrapped.indices) result[index] = wrapped[index].watcher as T
        System.arraycopy(raw, 0, result, wrapped.size, raw.size)
        return result
    }

    override fun getSpanStart(what: Any?): Int = super.getSpanStart(unwrapped(what))

    override fun getSpanEnd(what: Any?): Int = super.getSpanEnd(unwrapped(what))

    override fun getSpanFlags(what: Any?): Int = super.getSpanFlags(unwrapped(what))

    override fun nextSpanTransition(start: Int, limit: Int, kind: Class<*>?): Int {
        if (kind == null || kind !== WATCHER_CLASS) return super.nextSpanTransition(start, limit, kind)
        return minOf(super.nextSpanTransition(start, limit, LayoutWatcher::class.java), super.nextSpanTransition(start, limit, kind))
    }

    /** The wrapper that stands for a wrapped ChangeWatcher in the span table, else [what] itself. */
    private fun unwrapped(what: Any?): Any? = if (what != null && what.javaClass === WATCHER_CLASS) wrapperFor(what) ?: what else what

    /**
     * Stands for one DynamicLayout ChangeWatcher in the span table and forwards to it the callbacks of its own editable.
     * NoCopySpan: SpannableStringBuilder copies (the next setText through Editable.Factory, subSequence) skip it, but
     * `SpannedString(text)` and `SpannableString(text)` copy it, as they copy the platform's watchers. In such a copy it
     * forwards nothing (the ChangeWatcher only acts on its own layout's text) and holds its editable weakly.
     */
    private class LayoutWatcher(owner: MdEditable, val watcher: Any) : TextWatcher, SpanWatcher, NoCopySpan {
        private val owner = WeakReference(owner)
        private val textWatcher = watcher as TextWatcher
        private val spanWatcher = watcher as SpanWatcher

        /** The editable this wrapper belongs to, if [text] is it. */
        private fun own(text: CharSequence): MdEditable? = owner.get()?.takeIf { it === text }

        override fun beforeTextChanged(s: CharSequence, start: Int, count: Int, after: Int) {
            if (own(s) != null) textWatcher.beforeTextChanged(s, start, count, after)
        }

        override fun onTextChanged(s: CharSequence, start: Int, before: Int, count: Int) {
            val editable = own(s) ?: return
            editable.textChanged(start, before, count)
            textWatcher.onTextChanged(s, start, before, count)
        }

        override fun afterTextChanged(s: Editable) {
            if (own(s) != null) textWatcher.afterTextChanged(s)
        }

        override fun onSpanAdded(text: Spannable, what: Any, start: Int, end: Int) {
            if (own(text) != null) spanWatcher.onSpanAdded(text, what, start, end)
        }

        override fun onSpanRemoved(text: Spannable, what: Any, start: Int, end: Int) {
            if (own(text) != null) spanWatcher.onSpanRemoved(text, what, start, end)
        }

        override fun onSpanChanged(text: Spannable, what: Any, ostart: Int, oend: Int, nstart: Int, nend: Int) {
            val editable = own(text) ?: return
            if (editable.redundant(what, ostart, oend, nstart, nend)) {
                editable.edit?.dropped = true
                return
            }
            // Kept from emoji2's WatcherWrapper: before API 28 the ChangeWatcher crashes on a start after the end.
            var oldStart = ostart
            var newStart = nstart
            if (Build.VERSION.SDK_INT < 28) {
                if (oldStart > oend) oldStart = 0
                if (newStart > nend) newStart = 0
            }
            spanWatcher.onSpanChanged(text, what, oldStart, oend, newStart, nend)
        }

        /** Makes the ChangeWatcher re-lay out all of [text], as for an UpdateLayout span added over it. */
        fun reflowAll(text: MdEditable) {
            spanWatcher.onSpanAdded(text, WHOLE_TEXT, 0, text.length)
        }
    }

    /** Creates [MdEditable]s; a plain SpannableStringBuilder where the ChangeWatcher class is not found. */
    object Factory : Editable.Factory() {
        override fun newEditable(source: CharSequence): Editable = if (WATCHER_CLASS != null) MdEditable(source) else SpannableStringBuilder(source)
    }

    private companion object {
        val WATCHER_CLASS: Class<*>? = classNamed("android.text.DynamicLayout\$ChangeWatcher")
        val INSERT_MODE_CLASS: Class<*>? = classNamed("android.text.method.InsertModeTransformationMethod")

        /** Stands for a layout-affecting change of the whole text; never a span of it. */
        val WHOLE_TEXT = object : UpdateLayout {}

        fun classNamed(name: String): Class<*>? = try {
            Class.forName(name, false, MdEditable::class.java.classLoader)
        } catch (error: Throwable) {
            null
        }
    }
}
