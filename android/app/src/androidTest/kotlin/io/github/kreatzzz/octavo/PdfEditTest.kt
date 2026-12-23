package io.github.kreatzzz.octavo

import android.net.Uri
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.artifex.mupdf.fitz.Document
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
}
