package com.ronradtke.markdownwysiwyg

import android.content.Context
import android.graphics.Rect
import android.text.Editable
import android.text.InputType
import android.text.Selection
import android.text.TextWatcher
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputConnectionWrapper
import android.view.inputmethod.InputMethodManager
import androidx.appcompat.widget.AppCompatEditText
import androidx.core.view.OnReceiveContentListener
import androidx.core.view.ViewCompat
import kotlin.math.roundToInt

/**
 * The prose view of the WYSIWYG add-on. Its Editable holds exactly the markdown; decorations are derived spans
 * ([MdSpan]) computed from the spans prop (the core's `buildMarkdownSpans`, sent by JS) and the reveal plan
 * ([PlanDecorations]). Markers are hidden by layout only, and a character next to the caret is never hidden, so an edit
 * at the caret only changes visible text. It has no React Native dependency; [MarkdownProseViewManager] wires it up.
 */
class MarkdownProseView(context: Context) : AppCompatEditText(context) {
    /** What the view reports; the view manager turns these into events. Heights are in pixels. */
    interface Listener {
        fun onMdChange(text: String, eventCount: Int)
        fun onMdSelection(start: Int, end: Int)
        fun onMdContentSize(height: Float)
        fun onMdFocus()
        fun onMdBlur()
        fun onMdBoundaryKey(key: String)
    }

    var listener: Listener? = null

    /** Text changes made by the user or the keyboard; a `setValue` with an older count is ignored. */
    var eventCount = 0
        private set

    /**
     * Debug counter of user edits that removed or replaced a character hidden by the plan the user saw: inside a batch edit
     * that is the plan of its start, moved along by its text changes only. The device gates expect 0.
     */
    var hiddenEditCount = 0
        private set

    /** The reveal plan the current decorations were built from. */
    var plan = DecorationPlan(emptyList(), emptyList(), emptyList())
        private set

    /** Span changes of the last decoration pass. */
    val lastSpanChanges: Int get() = decorator.lastChanges

    private val decorator = ProseDecorator()
    private val defaultTextSize = textSize
    private val defaultTextColors = textColors
    private val defaultHintColors = hintTextColors
    private var style = ProseStyle(syntaxColor = 0xFF9AA5B1.toInt(), linkColor = 0xFF1D6FD6.toInt(), codeBackgroundColor = 0xFFEFF4F8.toInt(), quoteBarColor = 0xFF9AA5B1.toInt(), quoteMargin = dp(12f), quoteBarWidth = dp(3f), ruleThickness = maxOf(1, dp(1f)), lineHeight = 0)
    private var spans = IntArray(0)
    private var propSpans: IntArray? = null
    private var propSpansHash = 0
    private var initialTextSet = false
    private var applyingValue = false
    private var inBatchEdit = false
    private var decoratedStart = -2
    private var decoratedEnd = -2
    private var contentHeight = -1f
    private var fontSizeSp = 0f
    private var lineHeightSp = 0f
    private var autoCorrect = true
    private var autoCapitalize = "sentences"
    private var ready = false

    init {
        // Replaces AppCompat's EmojiEditableFactory (installed by AppCompatEditText's constructor); recreates the empty text.
        setEditableFactory(MdEditable.Factory)
        background = null
        setPadding(0, 0, 0, 0)
        gravity = Gravity.TOP or Gravity.START
        inputType = inputTypeFor(autoCorrect, autoCapitalize)
        addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence, start: Int, count: Int, after: Int) {
                if (!applyingValue && count > 0 && plan.hidden.any { it.start < start + count && it.end > start }) hiddenEditCount++
            }

            override fun onTextChanged(s: CharSequence, start: Int, before: Int, count: Int) {
                spans = MarkdownWire.shiftSpans(spans, start, before, count)
            }

            override fun afterTextChanged(s: Editable) {
                if (!applyingValue) {
                    eventCount++
                    listener?.onMdChange(s.toString(), eventCount)
                }
                takeMatchingSpans()
                decorate()
                reportContentSize()
            }
        })
        // Plain text only: pasted HTML or styled text would otherwise bring its own spans.
        ViewCompat.setOnReceiveContentListener(this, arrayOf("text/*"), OnReceiveContentListener { _, payload ->
            val clip = payload.clip
            val pasted = (0 until clip.itemCount).map { clip.getItemAt(it) }.filter { it.text != null || it.htmlText != null }.joinToString("\n") { it.coerceToText(context).toString() }
            val editable = text
            if (pasted.isNotEmpty() && editable != null) {
                val start = maxOf(0, minOf(selectionStart, selectionEnd))
                editable.replace(start, maxOf(start, selectionEnd, selectionStart), pasted)
                Selection.setSelection(editable, start + pasted.length)
            }
            null
        })
        ready = true
    }

    private fun dp(value: Float): Int = (value * resources.displayMetrics.density).roundToInt()

    /** Re-plans the reveal for the current selection and brings the derived spans up to date. */
    private fun decorate() {
        val editable = text ?: return
        decoratedStart = selectionStart
        decoratedEnd = selectionEnd
        plan = PlanDecorations.plan(spans, editable, decoratedStart, decoratedEnd)
        decorator.apply(editable, ProseDecorator.decorations(editable, spans, plan, style, paint), style)
    }

    /**
     * Adopts the latest spans prop whenever the current text is the one it was computed for. The prop is kept, so a text
     * that returns to it (a `setValue` after a rejected edit) gets its exact spans back, not ones shifted through the edits.
     */
    private fun takeMatchingSpans() {
        val candidate = propSpans ?: return
        if (candidate === spans || MarkdownWire.fnv1a(text ?: return) != propSpansHash) return
        spans = candidate
    }

    private fun reportContentSize() {
        val layout = layout ?: return
        val height = (layout.height + compoundPaddingTop + compoundPaddingBottom).toFloat()
        if (height != contentHeight) {
            contentHeight = height
            listener?.onMdContentSize(height)
        }
    }

    /** Replaces only the part between the common prefix and suffix, so spans, undo and the keyboard state outside it stay. */
    private fun replaceWith(value: String) {
        val editable = text ?: return
        val length = editable.length
        val limit = minOf(length, value.length)
        var prefix = 0
        while (prefix < limit && editable[prefix] == value[prefix]) prefix++
        var suffix = 0
        while (suffix < limit - prefix && editable[length - 1 - suffix] == value[value.length - 1 - suffix]) suffix++
        if (prefix == length && length == value.length) return
        applyingValue = true
        try {
            editable.replace(prefix, length - suffix, value, prefix, value.length - suffix)
        } finally {
            applyingValue = false
        }
    }

    override fun onSelectionChanged(selStart: Int, selEnd: Int) {
        super.onSelectionChanged(selStart, selEnd)
        // TextView calls this from its constructor, before this class is initialised.
        if (!ready) return
        listener?.onMdSelection(selStart, selEnd)
        // Every selection is re-planned, also while the keyboard composes and for a range made by touch. Inside a batch edit
        // the plan the user saw stays until the batch ends, so its edits are judged against it: BaseInputConnection moves
        // the caret to the end of a range before it replaces the range.
        if (!inBatchEdit && (selStart != decoratedStart || selEnd != decoratedEnd)) decorate()
    }

    override fun onBeginBatchEdit() {
        super.onBeginBatchEdit()
        inBatchEdit = true
    }

    override fun onEndBatchEdit() {
        super.onEndBatchEdit()
        inBatchEdit = false
        if (selectionStart != decoratedStart || selectionEnd != decoratedEnd) decorate()
    }

    override fun onCreateInputConnection(outAttrs: EditorInfo): InputConnection? {
        val base = super.onCreateInputConnection(outAttrs) ?: return null
        // InputConnectionWrapper, as React Native's ReactEditTextInputConnectionWrapper: unlike Kotlin `by` delegation it
        // also forwards the interface's default methods (TextAttribute variants, replaceText, takeSnapshot, handwriting).
        return object : InputConnectionWrapper(base, false) {
            override fun deleteSurroundingText(beforeLength: Int, afterLength: Int): Boolean {
                if (beforeLength > 0 && selectionStart == 0 && selectionEnd == 0) listener?.onMdBoundaryKey(BACKSPACE_AT_START)
                return super.deleteSurroundingText(beforeLength, afterLength)
            }
        }
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        val layout = layout
        val collapsed = selectionStart == selectionEnd
        val key = when {
            keyCode == KeyEvent.KEYCODE_DEL && collapsed && selectionStart == 0 -> BACKSPACE_AT_START
            keyCode == KeyEvent.KEYCODE_DPAD_UP && collapsed && layout != null && layout.getLineForOffset(selectionStart) == 0 -> "arrowUpAtFirstLine"
            keyCode == KeyEvent.KEYCODE_DPAD_DOWN && collapsed && layout != null && layout.getLineForOffset(selectionStart) == layout.lineCount - 1 -> "arrowDownAtLastLine"
            else -> null
        }
        if (key != null) listener?.onMdBoundaryKey(key)
        return super.onKeyDown(keyCode, event)
    }

    override fun onTextContextMenuItem(id: Int): Boolean = super.onTextContextMenuItem(if (id == android.R.id.paste) android.R.id.pasteAsPlainText else id)

    override fun onFocusChanged(focused: Boolean, direction: Int, previouslyFocusedRect: Rect?) {
        super.onFocusChanged(focused, direction, previouslyFocusedRect)
        if (focused) listener?.onMdFocus() else listener?.onMdBlur()
    }

    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        super.onLayout(changed, left, top, right, bottom)
        reportContentSize()
    }

    /**
     * Command: applies [value] as one minimal replace unless the user made a newer edit, at once, so the `setSelection` that
     * follows applies to it. A composition in progress ends first and the keyboard restarts on the new text, as with
     * `TextView.setText`; a composing region of the old text would otherwise make the next keystroke replace the new one.
     */
    fun setValue(value: String, jsEventCount: Int) {
        val editable = text ?: return
        if (jsEventCount < eventCount || value.contentEquals(editable)) return
        val composing = BaseInputConnection.getComposingSpanStart(editable) != -1
        if (composing) BaseInputConnection.removeComposingSpans(editable)
        replaceWith(value)
        if (composing) (context.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager).restartInput(this)
    }

    /** Command: sets the selection, clamped to the text. */
    fun setSelectionFromJs(start: Int, end: Int) {
        val length = text?.length ?: 0
        setSelection(start.coerceIn(0, length), end.coerceIn(0, length))
    }

    /** Command: focuses the view and shows the keyboard. */
    fun focusFromJs() {
        if (requestFocus()) (context.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager).showSoftInput(this, 0)
    }

    /** Command: hides the keyboard and gives up focus. */
    fun blurFromJs() {
        (context.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager).hideSoftInputFromWindow(windowToken, 0)
        clearFocus()
    }

    /** Prop `text`: the initial value only. */
    fun setInitialText(value: String) {
        if (initialTextSet) return
        initialTextSet = true
        replaceWith(value)
    }

    fun setSpansProp(value: IntArray) {
        propSpans = value
    }

    fun setSpansHashProp(value: Int) {
        propSpansHash = value
    }

    fun setTextColorProp(color: Int?) {
        if (color == null) setTextColor(defaultTextColors) else setTextColor(color)
    }

    fun setSyntaxColorProp(color: Int?) {
        style = style.copy(syntaxColor = color ?: 0xFF9AA5B1.toInt())
    }

    fun setLinkColorProp(color: Int?) {
        style = style.copy(linkColor = color ?: 0xFF1D6FD6.toInt())
    }

    fun setCodeBackgroundColorProp(color: Int?) {
        style = style.copy(codeBackgroundColor = color ?: 0xFFEFF4F8.toInt())
    }

    fun setQuoteBarColorProp(color: Int?) {
        style = style.copy(quoteBarColor = color ?: 0xFF9AA5B1.toInt())
    }

    /** Font size in sp; 0 restores the platform default. */
    fun setFontSizeProp(sp: Float) {
        fontSizeSp = sp
    }

    /** Line height in sp; 0 restores the platform default. */
    fun setLineHeightProp(sp: Float) {
        lineHeightSp = sp
    }

    fun setPlaceholderProp(value: String?) {
        hint = value
    }

    fun setPlaceholderColorProp(color: Int?) {
        if (color == null) setHintTextColor(defaultHintColors) else setHintTextColor(color)
    }

    fun setEditableProp(editable: Boolean) {
        isEnabled = editable
    }

    fun setAutoCorrectProp(value: Boolean) {
        autoCorrect = value
    }

    /** `none`, `sentences`, `words` or `characters`. */
    fun setAutoCapitalizeProp(value: String?) {
        autoCapitalize = value ?: "sentences"
    }

    /** Max height in dp; 0 means none. */
    fun setMaxHeightProp(value: Float) {
        maxHeight = if (value > 0f) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, resources.displayMetrics).roundToInt() else Int.MAX_VALUE
    }

    /** Applies the props of one transaction: text metrics, input type, then the spans if they match the text, and redecorates. */
    fun commitProps() {
        if (fontSizeSp > 0f) setTextSize(TypedValue.COMPLEX_UNIT_SP, fontSizeSp) else setTextSize(TypedValue.COMPLEX_UNIT_PX, defaultTextSize)
        // A derived span, not TextView's line spacing: that adds its extra to collapsed lines too.
        style = style.copy(lineHeight = if (lineHeightSp > 0f) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, lineHeightSp, resources.displayMetrics).roundToInt() else 0)
        val type = inputTypeFor(autoCorrect, autoCapitalize)
        if (inputType != type) inputType = type
        takeMatchingSpans()
        decorate()
        reportContentSize()
    }

    companion object {
        const val BACKSPACE_AT_START = "backspaceAtStart"

        private fun inputTypeFor(autoCorrect: Boolean, autoCapitalize: String): Int {
            val capitalize = when (autoCapitalize) {
                "none" -> 0
                "words" -> InputType.TYPE_TEXT_FLAG_CAP_WORDS
                "characters" -> InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS
                else -> InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            }
            val suggestions = if (autoCorrect) InputType.TYPE_TEXT_FLAG_AUTO_CORRECT else InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            return InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or capitalize or suggestions
        }
    }
}
