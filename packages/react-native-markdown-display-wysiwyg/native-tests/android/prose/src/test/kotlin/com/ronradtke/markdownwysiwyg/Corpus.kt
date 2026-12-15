package com.ronradtke.markdownwysiwyg

import com.google.gson.Gson
import java.io.File

/** Test inputs written by android/gen-corpus.js (run by native-tests/gen-corpora.sh) and the add-on's planner fixtures. */
object Corpus {
    class Selection(val start: Int, val end: Int)

    data class Expected(val bullets: List<List<Int>>, val hidden: List<List<Int>>, val revealed: List<List<Int>>)

    class Fixture(val name: String, val text: String, val selection: Selection, val spans: IntArray, val expected: Expected)

    class Doc(val name: String, val text: String, val underline: Boolean, val hash: Int, val spans: IntArray)

    class Step(val hash: Int, val spans: IntArray)

    class PerfDoc(val name: String, val text: String, val offset: Int, val steps: List<Step>)

    class HashSample(val text: String, val hash: Int)

    private val gson = Gson()
    private fun corpusFile(name: String) = File(System.getProperty("addon.corpus"), name)

    val fixtures: Array<Fixture> by lazy { gson.fromJson(File(System.getProperty("addon.fixtures")).readText(), Array<Fixture>::class.java) }
    val fuzz: Array<Doc> by lazy { gson.fromJson(corpusFile("fuzz-corpus.json").readText(), Array<Doc>::class.java) }
    val perf: Array<PerfDoc> by lazy { gson.fromJson(corpusFile("perf-corpus.json").readText(), Array<PerfDoc>::class.java) }
    val hashes: Array<HashSample> by lazy { gson.fromJson(corpusFile("hash-samples.json").readText(), Array<HashSample>::class.java) }

    fun doc(name: String): Doc = fuzz.first { it.name == name }
}
