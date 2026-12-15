package com.ronradtke.markdownwysiwyg

import android.content.Context
import android.graphics.Color
import android.os.Build
import android.text.Editable
import android.text.Layout
import android.text.Spannable
import android.text.TextWatcher
import android.text.style.RelativeSizeSpan
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import app.cash.paparazzi.DeviceConfig
import app.cash.paparazzi.Paparazzi
import com.ronradtke.markdownwysiwyg.ReflowCheck.relayout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import java.util.Random

/**
 * Correctness oracle of [MdEditable]'s reflow filter: after every operation of randomized edit sequences on fuzzed
 * documents, the view's incrementally reflowed layout must equal a fresh layout of the same text at the same width,
 * as it does with the platform's Editable. A control run hides span moves from the layout and must be caught.
 */
class ReflowOracleTest {
    @get:Rule
    val paparazzi = Paparazzi(deviceConfig = DeviceConfig.PIXEL_5, theme = "Theme.AppCompat.Light.NoActionBar")

    private val ctx: Context get() = paparazzi.context

    private fun log(message: String) = println("REFLOW[oracle][sdk=${Build.VERSION.SDK_INT}] $message")

    private val watcherClass = Class.forName("android.text.DynamicLayout\$ChangeWatcher")

    private class Doc(val name: String, val text: String, val spans: IntArray) {
        val hash = MarkdownWire.fnv1a(text)
    }

    /** Fuzz corpus documents joined into bigger ones, spans offset; plus the smallest perf document. */
    private fun documents(rng: Random, count: Int): List<Doc> {
        val docs = ArrayList<Doc>()
        repeat(count) { n ->
            val text = StringBuilder()
            val spans = ArrayList<Int>()
            repeat(3 + rng.nextInt(10)) {
                val part = Corpus.fuzz[rng.nextInt(Corpus.fuzz.size)]
                if (text.isNotEmpty()) text.append(if (rng.nextBoolean()) "\n" else "\n\n")
                val offset = text.length
                text.append(part.text)
                var index = 0
                while (index + MarkdownWire.STRIDE <= part.spans.size) {
                    for (field in 0 until MarkdownWire.STRIDE) spans.add(if (field in 1..4) part.spans[index + field] + offset else part.spans[index + field])
                    index += MarkdownWire.STRIDE
                }
            }
            docs.add(Doc("joined $n", text.toString(), spans.toIntArray()))
        }
        val perf = Corpus.perf.minBy { it.text.length }
        docs.add(Doc("perf ${perf.text.length}", perf.text, perf.steps[0].spans))
        return docs
    }

    private fun newView(doc: Doc, widthPx: Int, lineHeightSp: Float, platformFactory: Boolean): MarkdownProseView {
        val view = MarkdownProseView(ctx)
        if (platformFactory) view.setEditableFactory(Editable.Factory.getInstance())
        view.layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        view.setTextColor(Color.BLACK)
        view.setFontSizeProp(16f)
        view.setLineHeightProp(lineHeightSp)
        view.setInitialText(doc.text)
        sendSpans(view, doc)
        relayout(view, widthPx)
        return view
    }

    private fun sendSpans(view: MarkdownProseView, doc: Doc) {
        view.setSpansProp(doc.spans)
        view.setSpansHashProp(doc.hash)
        view.commitProps()
    }

    /** Runs [block] with the layout's ChangeWatcher taken out of [text], so the layout does not see what it changes. */
    private fun unseen(text: Editable, block: () -> Unit) {
        val watchers = text.getSpans(0, text.length, watcherClass).map { Triple(it, text.getSpanStart(it), text.getSpanEnd(it)) to text.getSpanFlags(it) }
        for ((place, _) in watchers) text.removeSpan(place.first)
        block()
        for ((place, flags) in watchers) text.setSpan(place.first, place.second, place.third, flags)
    }

    private class Result(val label: String) {
        var ops = 0
        var stale = 0
        var watcherViolations = 0
        val byOp = LinkedHashMap<String, Int>()
        val staleByOp = LinkedHashMap<String, Int>()
        val examples = ArrayList<String>()
        var textHash = 17L
        var seconds = 0.0

        override fun toString() = "$label: ops=$ops stale=$stale watcherViolations=$watcherViolations textHash=$textHash ${"%.1f".format(seconds)} s staleByOp=$staleByOp opsByType=$byOp examples=${examples.take(6)}"
    }

    private val alphabet = "aab c  d*_#>`-\n\n|[]()!~1."

    private fun randomText(rng: Random, min: Int, max: Int): String = buildString { repeat(min + rng.nextInt(max - min + 1)) { append(alphabet[rng.nextInt(alphabet.length)]) } }

    /** One randomized run over every document, [opsPerDoc] operations each, compared after every operation. */
    private fun run(label: String, platformFactory: Boolean, hideSpanMoves: Boolean, docs: List<Doc>, opsPerDoc: Int, seed: Long): Result {
        val result = Result(label)
        val widths = intArrayOf(300, 480, 720, 1080)
        val started = System.nanoTime()
        for ((docIndex, doc) in docs.withIndex()) {
            val rng = Random(seed * 1000 + docIndex)
            var width = widths[rng.nextInt(widths.size)]
            var lineHeight = if (rng.nextBoolean()) 0f else 22f
            val view = newView(doc, width, lineHeight, platformFactory)
            val ic: InputConnection = view.onCreateInputConnection(EditorInfo())!!
            // Test-owned layout spans the decorator never touches: a foreign UpdateLayout span and one of a derived kind.
            val foreign = RelativeSizeSpan(1.4f)
            val ownMd = MdSizeSpan(1.3f)
            // When armed, moves ownMd by the length change from inside afterTextChanged of an edit: a real move that looks
            // exactly like a pure shift; the filter must forward it because a text watcher made it.
            var armedMove = false
            val mover = object : TextWatcher {
                var delta = 0
                override fun beforeTextChanged(s: CharSequence, start: Int, count: Int, after: Int) {}
                override fun onTextChanged(s: CharSequence, start: Int, before: Int, count: Int) { delta = count - before }
                override fun afterTextChanged(s: Editable) {
                    if (!armedMove) return
                    armedMove = false
                    val st = s.getSpanStart(ownMd)
                    val en = s.getSpanEnd(ownMd)
                    if (st >= 0 && st + delta >= 0 && en + delta <= s.length && st + delta < en + delta) s.setSpan(ownMd, st + delta, en + delta, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE)
                }
            }
            view.addTextChangedListener(mover)
            fun check(op: String) {
                result.ops++
                result.byOp.merge(op, 1, Int::plus)
                val editable = view.text!!
                if (editable is MdEditable && ReflowCheck.watcherCounts(editable) != (1 to 1)) {
                    result.watcherViolations++
                    if (result.examples.size < 20) result.examples.add("${doc.name}#${result.ops} $op watcher counts ${ReflowCheck.watcherCounts(editable)}")
                }
                val layout: Layout = view.layout
                val diff = ReflowCheck.difference(layout, ReflowCheck.fresh(layout, editable))
                if (diff != null) {
                    result.stale++
                    result.staleByOp.merge(op, 1, Int::plus)
                    if (result.examples.size < 20) result.examples.add("${doc.name}#${result.ops} $op: $diff")
                    // Resynchronise (new layouts), so later operations are judged on their own.
                    relayout(view, width + 1)
                    relayout(view, width)
                }
            }
            fun moveSpan(span: Any, a: Int, b: Int) {
                val text = view.text!!
                if (hideSpanMoves) unseen(text) { text.setSpan(span, a, b, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE) } else text.setSpan(span, a, b, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE)
            }
            check("initial")
            for (step in 0 until opsPerDoc) {
                val editable = view.text!!
                val length = editable.length
                fun pos() = rng.nextInt(length + 1)
                val roll = rng.nextInt(100)
                val op = when {
                    roll < 9 -> { editable.insert(pos(), randomText(rng, 1, 4)); "insert" }
                    roll < 16 -> { val a = pos(); editable.delete(a, minOf(length, a + 1 + rng.nextInt(6))); "delete" }
                    roll < 23 -> { val a = pos(); editable.replace(a, minOf(length, a + rng.nextInt(7)), randomText(rng, 0, 5)); "replace" }
                    roll < 33 -> {
                        val spans = editable.getSpans(0, length, MdSpan::class.java)
                        if (spans.isEmpty()) { editable.insert(pos(), "x"); "insert" } else {
                            val span = spans[rng.nextInt(spans.size)]
                            val at = if (rng.nextBoolean()) editable.getSpanStart(span) else editable.getSpanEnd(span)
                            when (rng.nextInt(3)) {
                                0 -> editable.insert(at, randomText(rng, 1, 3))
                                1 -> editable.delete(maxOf(0, at - 1), at)
                                else -> editable.delete(at, minOf(length, at + 1))
                            }
                            "spanBoundaryEdit"
                        }
                    }
                    roll < 42 -> { view.setSelection(pos()); ic.commitText(randomText(rng, 1, 3), 1); "imeCommitText" }
                    roll < 48 -> { view.setSelection(pos()); ic.deleteSurroundingText(1 + rng.nextInt(3), 0); "imeDeleteSurroundingText" }
                    roll < 52 -> {
                        view.setSelection(pos())
                        ic.setComposingText("ab", 1)
                        ic.setComposingText("abc", 1)
                        ic.commitText("abc ", 1)
                        "imeComposeCommit"
                    }
                    roll < 57 -> {
                        // At the very end of the text, where the lineHeight span grows and shrinks with the text.
                        view.setSelection(length)
                        if (rng.nextBoolean()) ic.commitText(randomText(rng, 1, 3), 1) else ic.deleteSurroundingText(1 + rng.nextInt(3), 0)
                        "imeEditAtEnd"
                    }
                    roll < 64 -> {
                        if (rng.nextInt(3) == 0) {
                            val other = docs[rng.nextInt(docs.size)]
                            view.setValue(other.text, view.eventCount)
                            sendSpans(view, other)
                            "setValueOtherDoc"
                        } else {
                            val a = pos()
                            val b = minOf(length, a + rng.nextInt(8))
                            val current = editable.toString()
                            view.setValue(current.substring(0, a) + randomText(rng, 0, 6) + current.substring(b), view.eventCount)
                            "setValueMinimalReplace"
                        }
                    }
                    roll < 75 -> {
                        val a = pos()
                        view.setSelection(a, if (rng.nextInt(4) == 0) minOf(length, a + rng.nextInt(10)) else a)
                        "selectionReplan"
                    }
                    roll < 79 -> {
                        lineHeight = if (lineHeight > 0f) 0f else 18f + rng.nextInt(14)
                        view.setLineHeightProp(lineHeight)
                        view.commitProps()
                        "lineHeightToggle"
                    }
                    roll < 83 -> {
                        width = widths.filter { it != width }[rng.nextInt(widths.size - 1)]
                        "widthChange"
                    }
                    roll < 85 -> { view.setText(editable.toString()); "setText" }
                    roll < 89 -> {
                        val a = pos()
                        val b = minOf(length, a + 1 + rng.nextInt(12))
                        if (a < b) moveSpan(foreign, a, b)
                        "foreignSpanSetSpanMove"
                    }
                    roll < 93 -> {
                        val a = pos()
                        val b = minOf(length, a + 1 + rng.nextInt(12))
                        if (a < b) moveSpan(ownMd, a, b)
                        "mdSpanSetSpanMove"
                    }
                    else -> {
                        armedMove = true
                        val a = rng.nextInt(maxOf(1, (view.text!!.getSpanStart(ownMd).takeIf { it > 0 } ?: length) + 1))
                        if (rng.nextBoolean()) editable.insert(minOf(a, length), randomText(rng, 1, 3)) else editable.delete(maxOf(0, minOf(a, length) - 1), minOf(a, length))
                        armedMove = false
                        "mdSpanMovedByTextWatcherDuringEdit"
                    }
                }
                relayout(view, width)
                check(op)
            }
            result.textHash = result.textHash * 31 + view.text.toString().hashCode()
        }
        result.seconds = (System.nanoTime() - started) / 1e9
        log(result.toString())
        return result
    }

    @Test
    fun layoutEqualsFreshLayoutAfterEveryOperation() {
        val docs = documents(Random(42), 30)
        log("documents: ${docs.size}, lengths ${docs.map { it.text.length }}")
        val opsPerDoc = 80
        val seed = 7L
        val platform = run("platform Editable", platformFactory = true, hideSpanMoves = false, docs, opsPerDoc, seed)
        val md = run("MdEditable", platformFactory = false, hideSpanMoves = false, docs, opsPerDoc, seed)
        val control = run("MdEditable, span moves hidden from the layout (control)", platformFactory = false, hideSpanMoves = true, docs, opsPerDoc, seed)
        assertEquals("the same operation sequences in every run", setOf(platform.textHash), setOf(platform.textHash, md.textHash, control.textHash))
        for (result in listOf(platform, md)) {
            assertEquals("${result.label} stale layouts: ${result.examples}", 0, result.stale)
            assertEquals("${result.label} watcher bookkeeping: ${result.examples}", 0, result.watcherViolations)
        }
        assertTrue("the edits at the end ran", (md.byOp["imeEditAtEnd"] ?: 0) > 50)
        assertEquals(0, control.watcherViolations)
        assertTrue("the oracle must catch span moves the layout did not see", control.stale > 0)
    }
}
