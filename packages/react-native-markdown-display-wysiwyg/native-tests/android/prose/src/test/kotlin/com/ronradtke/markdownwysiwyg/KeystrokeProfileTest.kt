package com.ronradtke.markdownwysiwyg

import android.content.Context
import android.os.Build
import android.text.Editable
import android.text.Spannable
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import androidx.appcompat.widget.AppCompatEditText
import app.cash.paparazzi.DeviceConfig
import app.cash.paparazzi.Paparazzi
import org.junit.Rule
import org.junit.Test

/** Diagnostic: where a keystroke's time goes on layoutlib, compared with plain EditTexts. Logs only. */
class KeystrokeProfileTest {
    @get:Rule
    val paparazzi = Paparazzi(deviceConfig = DeviceConfig.PIXEL_5, theme = "Theme.AppCompat.Light.NoActionBar")

    private val ctx: Context get() = paparazzi.context

    private fun log(message: String) = println("ADDON[profile][sdk=${Build.VERSION.SDK_INT}] $message")

    private fun layOut(view: View) {
        view.layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        view.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED))
        view.layout(0, 0, view.measuredWidth, view.measuredHeight)
    }

    /** Average ms of [keys] keystrokes of [type], with the hottest frames of a 1 ms stack sampler. */
    private fun profile(label: String, keys: Int, type: () -> Unit) {
        type()
        val main = Thread.currentThread()
        val counts = HashMap<String, Int>()
        val running = java.util.concurrent.atomic.AtomicBoolean(true)
        val sampler = Thread {
            while (running.get()) {
                val stack = main.stackTrace
                // The deepest frame of android/androidx/our code that is not a JDK frame.
                val frame = stack.firstOrNull { !it.className.startsWith("java.") && !it.className.startsWith("jdk.") && !it.className.startsWith("sun.") && !it.className.startsWith("kotlin.") }
                val ours = stack.firstOrNull { it.className.startsWith("android.") || it.className.startsWith("androidx.") || it.className.startsWith("com.ronradtke") }
                if (frame != null) counts.merge("${frame.className}.${frame.methodName} <- ${ours?.className}.${ours?.methodName}", 1, Int::plus)
                Thread.sleep(1)
            }
        }
        sampler.start()
        val t0 = System.nanoTime()
        repeat(keys) { type() }
        val ms = (System.nanoTime() - t0) / 1e6 / keys
        running.set(false)
        sampler.join()
        log("$label: avg ${"%.2f".format(ms)} ms; top frames ${counts.entries.sortedByDescending { it.value }.take(6).map { "${it.value}x ${it.key}" }}")
    }

    @Test
    fun keystrokeBreakdownAt35k() {
        val perf = Corpus.perf.last()
        val step = perf.steps[0]

        val plain = EditText(ctx)
        plain.setText(perf.text)
        layOut(plain)
        plain.setSelection(perf.offset)
        val plainIc = plain.onCreateInputConnection(EditorInfo())!!
        profile("plain EditText commitText", 10) { plainIc.commitText("y", 1) }

        val compat = AppCompatEditText(ctx)
        compat.setText(perf.text)
        layOut(compat)
        compat.setSelection(perf.offset)
        val compatIc = compat.onCreateInputConnection(EditorInfo())!!
        profile("AppCompatEditText commitText", 10) { compatIc.commitText("y", 1) }

        val view = MarkdownProseView(ctx)
        view.setInitialText(perf.text)
        view.setSpansProp(step.spans)
        view.setSpansHashProp(step.hash)
        view.commitProps()
        layOut(view)
        view.setSelection(perf.offset)
        val ic = view.onCreateInputConnection(EditorInfo())!!
        profile("MarkdownProseView commitText", 10) { ic.commitText("y", 1) }
        profile("MarkdownProseView Editable.insert", 10) { view.text!!.insert(view.selectionStart, "y") }

        // The same derived spans on a plain EditText without any watcher: the framework's own cost of the spans.
        val copy = EditText(ctx)
        copy.setText(view.text, android.widget.TextView.BufferType.EDITABLE)
        layOut(copy)
        copy.setSelection(perf.offset)
        val copied = (copy.text as Spannable).getSpans(0, copy.text.length, MdSpan::class.java).size
        val copyIc = copy.onCreateInputConnection(EditorInfo())!!
        profile("plain EditText with the $copied derived spans, commitText", 10) { copyIc.commitText("y", 1) }
    }

    /** Plain EditText, 35k chars, N spans after the caret: layout-affecting (UpdateLayout) versus appearance-only spans. */
    @Test
    fun shiftedSpansCostByKind() {
        val text = Corpus.perf.last().text
        for (kind in listOf("none", "ForegroundColorSpan", "StyleSpan(BOLD)", "HiddenSpan")) {
            val edit = EditText(ctx)
            edit.setText(text)
            layOut(edit)
            val editable = edit.text
            var count = 0
            var offset = 10
            while (kind != "none" && offset + 2 < text.length) {
                val span: Any = when (kind) {
                    "ForegroundColorSpan" -> android.text.style.ForegroundColorSpan(0xFF888888.toInt())
                    "StyleSpan(BOLD)" -> android.text.style.StyleSpan(android.graphics.Typeface.BOLD)
                    else -> HiddenSpan()
                }
                editable.setSpan(span, offset, offset + 2, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE)
                count++
                offset += 10
            }
            edit.setSelection(5)
            val ic = edit.onCreateInputConnection(EditorInfo())!!
            ic.commitText("y", 1)
            val t0 = System.nanoTime()
            repeat(5) { ic.commitText("y", 1) }
            log("plain EditText ${text.length} chars, $count $kind spans after the caret: commitText avg ${"%.2f".format((System.nanoTime() - t0) / 1e6 / 5)} ms")
        }
    }

    /** The prose view on the 35k document: typing at the start, in the middle and at the end. */
    @Test
    fun proseViewByCaretPosition() {
        // The view's own Editable (MdEditable) against the platform's, same documents, same run.
        for ((editable, factory) in listOf("MdEditable" to null, "platform Editable" to Editable.Factory.getInstance())) for (perf in Corpus.perf) {
            val step = perf.steps[0]
            val results = ArrayList<String>()
            for ((label, caret) in listOf("start" to 0, "middle" to perf.offset, "end" to perf.text.length)) {
                val view = MarkdownProseView(ctx)
                if (factory != null) view.setEditableFactory(factory)
                view.setInitialText(perf.text)
                view.setSpansProp(step.spans)
                view.setSpansHashProp(step.hash)
                view.commitProps()
                layOut(view)
                view.setSelection(caret)
                val ic = view.onCreateInputConnection(EditorInfo())!!
                ic.commitText("y", 1)
                val t0 = System.nanoTime()
                repeat(5) { ic.commitText("y", 1) }
                results.add("$label ${"%.2f".format((System.nanoTime() - t0) / 1e6 / 5)} ms")
            }
            log("prose view, $editable, ${perf.text.length} chars, commitText avg by caret: $results")
        }
    }
}
