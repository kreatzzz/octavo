package io.github.kreatzzz.octavo

import android.net.Uri
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.artifex.mupdf.fitz.Document
import com.artifex.mupdf.fitz.PDFAnnotation
import com.artifex.mupdf.fitz.PDFDocument
import com.artifex.mupdf.fitz.PDFPage
import com.artifex.mupdf.fitz.Point
import io.github.kreatzzz.octavo.reader.PdfReader
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/** Changes a PDF, saves it, opens the result afresh and checks nothing else moved. */
@RunWith(AndroidJUnit4::class)
class PdfEditTest {
    private val tools = InstrumentationRegistry.getInstrumentation()
    private val app = tools.targetContext

    private fun edited(name: String = "octavo.pdf", change: suspend (PdfReader) -> Unit): Pair<ByteArray, File> = runBlocking {
        val source = File(app.cacheDir, "edit-$name")
        tools.context.assets.open(name).use { from -> source.outputStream().use { from.copyTo(it) } }
        val out = File(app.cacheDir, "edited-$name")
        withContext(Dispatchers.Main) {
            val reader = PdfReader(app.filesDir, OpenDoc("t", name, "pdf", source.length(), source, Uri.fromFile(source)), Settings(app))
            withTimeout(20_000) { while (!reader.ready) delay(50) }
            change(reader)
            reader.save(out)
            reader.close()
        }
        source.readBytes() to out
    }

    private suspend fun PdfReader.settled(version: Int) = withTimeout(10_000) { while (this@settled.version <= version) delay(30) }

    private fun <T> read(file: File, use: (PDFDocument) -> T): T = (Document.openDocument(file.path) as PDFDocument).let { doc -> use(doc).also { doc.destroy() } }

    @Test
    fun findsEveryWord() {
        edited { reader ->
            for ((query, count) in listOf("octavo" to 96, "OCTÁVO" to 96, "nothing like this" to 0)) {
                reader.find(query)
                withTimeout(20_000) { while (reader.found == null) delay(50) }
                delay(1500)
                assertEquals(query, count, reader.found!!.count)
            }
        }
    }

    @Test
    fun highlightIsAddedAfterTheOriginal() {
        val (before, file) = edited { reader ->
            val text = withContext(reader.engine) { reader.page(0).toStructuredText().highlight(Point(0f, 0f), Point(400f, 300f)).toList() }
            val version = reader.version
            reader.edit.highlight(0, text)
            reader.settled(version)
            assertTrue(reader.dirty)
        }
        val after = file.readBytes()
        assertTrue(after.size > before.size)
        assertArrayEquals("the original bytes stay as they were", before, after.copyOf(before.size))
        read(file) { assertEquals(1, (it.loadPage(0) as PDFPage).annotations.size) }
    }

    @Test
    fun pagesCanBeTurnedMovedAndDeleted() {
        var count = 0
        var second = ""
        val (_, file) = edited { reader ->
            count = withContext(reader.engine) { second = reader.page(1).toStructuredText().asText(); reader.document!!.countPages() }
            var version = reader.version
            reader.edit.move(1, 0); reader.settled(version)
            version = reader.version
            reader.edit.rotate(listOf(1)); reader.settled(version)
            version = reader.version
            reader.edit.delete(listOf(count - 1)); reader.settled(version)
        }
        read(file) { doc ->
            assertEquals(count - 1, doc.countPages())
            assertEquals("the second page came first", second, doc.loadPage(0).toStructuredText().asText())
            assertEquals(90, (doc.loadPage(1) as PDFPage).`object`.get("Rotate").asInteger())
        }
    }

    @Test
    fun marksNotesAndFormsAreSaved() {
        val (_, file) = edited { reader ->
            var version = reader.version
            reader.edit.addInk(0, listOf(listOf(Point(50f, 50f), Point(90f, 80f), Point(120f, 60f))), androidx.compose.ui.graphics.Color.Red, 2f); reader.settled(version)
            version = reader.version
            reader.edit.keepNote(0, Point(100f, 200f), null, "Ask the printer"); reader.settled(version)
            version = reader.version
            val name = withContext(reader.engine) { (reader.page(0) as PDFPage).widgets.indexOfFirst { it.isText } }
            reader.edit.fill(0, name, "Aldus"); reader.settled(version)
        }
        read(file) { doc ->
            val page = doc.loadPage(0) as PDFPage
            assertEquals(2, page.annotations.size)
            assertTrue(page.annotations.any { it.contents == "Ask the printer" })
            assertEquals("Aldus", page.widgets.first { it.isText }.value)
        }
    }

    @Test
    fun undoTakesItAllBack() {
        val (before, file) = edited { reader ->
            val version = reader.version
            reader.edit.rotate(listOf(0)); reader.settled(version)
            assertTrue(reader.dirty)
            val next = reader.version
            reader.edit.step(true); reader.settled(next)
            assertFalse(reader.dirty)
        }
        assertArrayEquals(before, file.readBytes())
    }

    /** What the first page of a file holds, by a plain look at it. */
    private fun marks(file: File, password: String): List<String> = read(file) { doc ->
        if (doc.needsPassword()) assertTrue(doc.authenticatePassword(password))
        assertFalse("the file is damaged", doc.wasRepaired())
        (doc.loadPage(0) as PDFPage).annotations.orEmpty().map { if (it.type == PDFAnnotation.TYPE_INK) "ink" else it.contents }.sorted()
    }

    /** Any order of changes, undo, redo, sharing and saving, compared with a plain list of what should be there. */
    @Test
    fun everySavedFileHoldsEveryChange() = runBlocking {
        var seed = 7L
        fun random(below: Int): Int { seed = seed * 48271 % 2147483647; return (seed % below).toInt() }
        val out = File(app.cacheDir, "order.pdf")
        for (name in listOf("octavo.pdf", "signed.pdf", "locked.pdf", "links.pdf")) {
            val source = File(app.cacheDir, "order-$name")
            tools.context.assets.open(name).use { from -> source.outputStream().use { from.copyTo(it) } }
            val before = source.readBytes()
            repeat(6) { round ->
                val did = ArrayList<String>()
                withContext(Dispatchers.Main) {
                    val reader = PdfReader(app.filesDir, OpenDoc("t", name, "pdf", source.length(), source, Uri.fromFile(source)), Settings(app))
                    withTimeout(20_000) { while (!reader.ready && !reader.asksPassword) delay(20) }
                    if (reader.asksPassword) { reader.unlock("octavo"); withTimeout(20_000) { while (!reader.ready) delay(20) } }
                    var steps = emptyList<String>()
                    var at = 0
                    suspend fun wait(run: () -> Unit) { val version = reader.version; run(); reader.settled(version) }
                    for (step in 0 until 14) {
                        val what = listOf("note", "note", "ink", "undo", "undo", "redo", "save", "save", "print")[random(9)]
                        did += what
                        when (what) {
                            "note" -> { wait { reader.edit.keepNote(0, Point(100f, 200f + step), null, "n$step") }; steps = steps.take(at++) + "n$step" }
                            "ink" -> { wait { reader.edit.addInk(0, listOf(listOf(Point(50f, 50f), Point(90f, 80f))), androidx.compose.ui.graphics.Color.Red, 2f) }; steps = steps.take(at++) + "ink" }
                            "undo" -> if (at > 0) { wait { reader.edit.step(true) }; at-- }
                            "redo" -> if (at < steps.size) { wait { reader.edit.step(false) }; at++ }
                            "print" -> { reader.printable(out); assertEquals("$name printed after $did", steps.take(at).sorted(), marks(out, "")) }
                            else -> {
                                reader.save(out)
                                assertEquals("$name saved after $did", steps.take(at).sorted(), marks(out, "octavo"))
                                assertArrayEquals("$name keeps its first bytes after $did", before, out.readBytes().copyOf(before.size))
                            }
                        }
                        assertEquals("unsaved after $did", at > 0, reader.dirty)
                        val shown = withContext(reader.engine) { (reader.page(0) as PDFPage).annotations.orEmpty().size }
                        assertEquals("$name on screen after $did", at, shown)
                    }
                    reader.close()
                }
            }
            if (name == "signed.pdf") read(out) { assertEquals("the signature is still there", 1, it.countSignatures()) }
        }
    }

    /** Pages turned, moved and deleted between two saves. */
    @Test
    fun pagesSurviveASecondSave() {
        var second = ""
        val (_, file) = edited { reader ->
            var version = reader.version
            reader.edit.delete(listOf(0)); reader.settled(version)
            second = withContext(reader.engine) { reader.page(0).toStructuredText().asText() }
            reader.save(File(app.cacheDir, "first.pdf"))
            version = reader.version
            reader.edit.rotate(listOf(0)); reader.settled(version)
        }
        read(file) { doc ->
            assertFalse(doc.wasRepaired())
            assertEquals(11, doc.countPages())
            assertEquals(second, doc.loadPage(0).toStructuredText().asText())
            assertEquals(90, (doc.loadPage(0) as PDFPage).`object`.get("Rotate").asInteger())
        }
    }
}
