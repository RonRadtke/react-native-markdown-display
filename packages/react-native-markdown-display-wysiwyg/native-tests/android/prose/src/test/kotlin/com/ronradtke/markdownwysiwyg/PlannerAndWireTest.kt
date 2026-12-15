package com.ronradtke.markdownwysiwyg

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** (a) the Kotlin planner against every JS fixture; FNV-1a parity with wire.ts; offset shifting of local edits. */
class PlannerAndWireTest {
    private fun log(message: String) = println("ADDON[jvm] $message")

    @Test
    fun a_plannerMatchesEveryFixtureExactly() {
        val fixtures = Corpus.fixtures
        val failures = ArrayList<String>()
        for (fixture in fixtures) {
            val plan = PlanDecorations.plan(fixture.spans, fixture.text, fixture.selection.start, fixture.selection.end)
            val actual = Corpus.Expected(plan.bullets.map { listOf(it) }, plan.hidden.map { listOf(it.start, it.end, it.collapseLine) }, plan.revealed.map { listOf(it.start, it.end) })
            if (actual != fixture.expected) failures.add("${fixture.name}: expected ${fixture.expected} got $actual")
        }
        log("planner fixtures: ${fixtures.size} checked, ${failures.size} mismatches ${failures.take(5)}")
        assertTrue("at least 300 fixtures", fixtures.size >= 300)
        assertEquals(emptyList<String>(), failures)
    }

    @Test
    fun hashMatchesWireTs() {
        for (sample in Corpus.hashes) assertEquals("hash of ${sample.text.take(20)}", sample.hash, MarkdownWire.fnv1a(sample.text))
        for (doc in Corpus.fuzz) assertEquals("hash of ${doc.name}", doc.hash, MarkdownWire.fnv1a(doc.text))
        log("fnv1a parity: ${Corpus.hashes.size} samples + ${Corpus.fuzz.size} corpus documents equal to wire.ts")
    }

    @Test
    fun shiftKeepsMarkersOutOfTypedText() {
        // "**b**" bold: start 0, contentStart 2, contentEnd 3, end 5.
        val bold = intArrayOf(MarkdownWire.BOLD, 0, 2, 3, 5, 0, 0)
        fun shifted(at: Int, removed: Int, inserted: Int) = MarkdownWire.shiftSpans(bold, at, removed, inserted).copyOfRange(1, 5).toList()
        assertEquals("typed before the span moves it", listOf(1, 3, 4, 6), shifted(0, 0, 1))
        assertEquals("typed after the opener joins the content", listOf(0, 2, 4, 6), shifted(2, 0, 1))
        assertEquals("typed before the closer joins the content", listOf(0, 2, 4, 6), shifted(3, 0, 1))
        assertEquals("typed after the span leaves it", listOf(0, 2, 3, 5), shifted(5, 0, 1))
        assertEquals("deleted content", listOf(0, 2, 2, 4), shifted(2, 1, 0))
        assertEquals("replaced content", listOf(0, 2, 4, 6), shifted(2, 1, 2))
        assertEquals("deleted closer collapses onto the deletion", listOf(0, 2, 3, 3), shifted(3, 2, 0))
        // Random edits keep every span ordered and inside the text.
        val random = java.util.Random(7)
        for (doc in Corpus.fuzz) {
            var spans = doc.spans
            var length = doc.text.length
            repeat(20) {
                val at = random.nextInt(length + 1)
                val removed = random.nextInt(length - at + 1)
                val inserted = random.nextInt(4)
                spans = MarkdownWire.shiftSpans(spans, at, removed, inserted)
                length += inserted - removed
                for (index in spans.indices step MarkdownWire.STRIDE) {
                    val offsets = spans.copyOfRange(index + 1, index + 5)
                    assertArrayEquals("ordered in ${doc.name}", offsets.sortedArray(), offsets)
                    assertTrue("inside the text in ${doc.name}", offsets[0] >= 0 && offsets[3] <= length)
                }
            }
        }
    }
}
