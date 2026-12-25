package io.github.kreatzzz.octavo.reader

import android.content.ClipData
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import io.github.kreatzzz.octavo.ui.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.artifex.mupdf.fitz.PDFAnnotation
import com.artifex.mupdf.fitz.PDFPage
import com.artifex.mupdf.fitz.Point
import com.artifex.mupdf.fitz.Quad
import com.artifex.mupdf.fitz.Rect
import io.github.kreatzzz.octavo.R
import io.github.kreatzzz.octavo.ui.Tool
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import java.io.File

enum class PdfTool { Highlight, Draw, Note, Sign }

private class Chosen(val page: Int, val index: Int, val rect: Rect, val type: Int)

private class Field(val page: Int, val index: Int, val label: String, val value: String, val options: List<String>, val multiline: Boolean, val limit: Int)

private class Note(val page: Int, val at: Point, val index: Int?, val text: String)

private val inks = listOf("Black" to Color(0xFF1D1D1F), "Blue" to Color(0xFF0A5BD3), "Red" to Color(0xFFD70015), "Green" to Color(0xFF1E8E3E))
private val markers = listOf("Yellow" to Color(0xFFFFE14D), "Green" to Color(0xFFA8F0A0), "Blue" to Color(0xFFA6D8FF), "Pink" to Color(0xFFFFB8DC))

/** Marks, notes, form fields and signatures for a PDF. Every change is one step that can be undone. */
class PdfEdit(private val reader: PdfReader) {
    var tool by mutableStateOf<PdfTool?>(null)
    private var ink by mutableStateOf(inks[1])
    private var marker by mutableStateOf(markers[0])
    private val stroke = mutableStateListOf<Offset>()
    private var strokePage = -1
    private var chosen by mutableStateOf<Chosen?>(null)
    private var field by mutableStateOf<Field?>(null)
    private var note by mutableStateOf<Note?>(null)
    private var signing by mutableStateOf(false)
    private var canUndo by mutableStateOf(false)
    private var canRedo by mutableStateOf(false)

    internal val oneFingerDraws get() = reader.editing && (tool == PdfTool.Draw || tool == PdfTool.Highlight)

    fun stop() {
        tool = null
        chosen = null
        stroke.clear()
    }

    internal suspend fun refresh() {
        chosen = null
        withContext(reader.engine) { reader.pdf?.let { canUndo = it.canUndo(); canRedo = it.canRedo() } }
    }

    /** Runs one undoable change on the engine's thread. */
    private suspend fun change(name: String, relayout: Boolean = false, edit: () -> Unit) {
        var failed = false
        withContext(reader.engine) {
            val pdf = reader.pdf ?: return@withContext
            pdf.beginOperation(name)
            try {
                edit()
                pdf.endOperation()
            } catch (error: Exception) {
                android.util.Log.w("Octavo", "$name failed", error)
                pdf.abandonOperation()
                failed = true
            }
            reader.forget()
        }
        if (failed) reader.message = "That change couldn't be made. Your file is unchanged."
        reader.changed(relayout)
    }

    internal fun step(back: Boolean) = reader.scope.launch {
        withContext(reader.engine) {
            reader.pdf?.let { if (back) it.undo() else it.redo() }
            reader.forget()
        }
        reader.changed(relayout = true)
    }

    private fun page(index: Int) = reader.page(index) as PDFPage

    fun highlight(page: Int, quads: List<Quad>) = reader.scope.launch {
        reader.selection = null
        change("Highlight") {
            page(page).createAnnotation(PDFAnnotation.TYPE_HIGHLIGHT).apply {
                quadPoints = quads.toTypedArray()
                setColor(marker.second.parts())
                update()
            }
        }
    }

    internal fun addInk(page: Int, strokes: List<List<Point>>, color: Color, width: Float) = reader.scope.launch {
        change("Drawing") {
            page(page).createAnnotation(PDFAnnotation.TYPE_INK).apply {
                inkList = strokes.map { it.toTypedArray() }.toTypedArray()
                setColor(color.parts())
                borderWidth = width
                update()
            }
        }
    }

    internal fun keepNote(page: Int, at: Point, index: Int?, text: String) = reader.scope.launch {
        change("Note") {
            val owner = page(page)
            val mark = index?.let { owner.annotations[it] } ?: owner.createAnnotation(PDFAnnotation.TYPE_TEXT).apply {
                rect = Rect(at.x, at.y, at.x + 20, at.y + 20)
                icon = "Note"
                setColor(floatArrayOf(1f, 0.85f, 0.2f))
            }
            mark.contents = text
            mark.update()
        }
    }

    internal fun fill(page: Int, index: Int, value: String) = reader.scope.launch {
        change("Fill in") { page(page).widgets[index].apply { if (isChoice) setChoiceValue(value) else setTextValue(value); update() } }
    }

    // Pages

    fun rotate(pages: Collection<Int>) = reader.scope.launch {
        change("Rotate", relayout = true) {
            for (index in pages) page(index).`object`.let { it.put("Rotate", ((it.getInheritable("Rotate").takeIf { turn -> turn.isNumber }?.asInteger() ?: 0) + 90) % 360) }
        }
    }

    fun delete(pages: Collection<Int>) = reader.scope.launch {
        change("Delete pages", relayout = true) { pages.sortedDescending().forEach { reader.pdf!!.deletePage(it) } }
    }

    /** Moves one page to a new spot. */
    fun move(from: Int, to: Int) = reader.scope.launch {
        change("Move page", relayout = true) {
            val pdf = reader.pdf!!
            val moved = pdf.findPage(from)
            // Pages can take these from the branch of the page tree they sit on. In its new spot the page has to bring its own.
            for (key in listOf("Resources", "MediaBox", "CropBox", "Rotate")) {
                val value = moved.getInheritable(key)
                if (moved.get(key).isNull && !value.isNull) moved.put(key, value)
            }
            pdf.deletePage(from)
            pdf.insertPage(to, moved)
        }
    }

    // Touch

    /** Returns true when the tap was for a field, a mark or a tool, and not for the page. */
    internal suspend fun tap(index: Int, at: Point): Boolean {
        if (reader.pdf == null || !reader.can.edit) return false
        if (reader.editing && tool == PdfTool.Note) {
            note = Note(index, at, null, "")
            return true
        }
        if (reader.editing && tool == PdfTool.Sign) {
            placeSignature(index, at)
            return true
        }
        var toggled = -1
        val handled = withContext(reader.engine) {
            val page = page(index)
            val widgets = page.widgets.orEmpty()
            val hit = widgets.indexOfFirst { it.bounds.contains(at) && !it.isReadOnly }
            if (hit >= 0) {
                val widget = widgets[hit]
                when {
                    widget.isCheckbox || widget.isRadioButton -> { toggled = hit; return@withContext true }
                    widget.isText || widget.isChoice -> {
                        field = Field(index, hit, widget.label.orEmpty().ifEmpty { "Fill in" }, widget.value.orEmpty(), if (widget.isChoice) widget.options.orEmpty().toList() else emptyList(), widget.isMultiline, widget.maxLen)
                        return@withContext true
                    }
                }
            }
            val marks = page.annotations.orEmpty()
            val mark = marks.indexOfLast { it.bounds.contains(at) && it.type in setOf(PDFAnnotation.TYPE_HIGHLIGHT, PDFAnnotation.TYPE_UNDERLINE, PDFAnnotation.TYPE_STRIKE_OUT, PDFAnnotation.TYPE_INK, PDFAnnotation.TYPE_TEXT) }
            val found = marks.getOrNull(mark)
            when {
                found == null -> { chosen = null; false }
                reader.editing -> { chosen = Chosen(index, mark, found.bounds, found.type); true }
                found.type == PDFAnnotation.TYPE_TEXT || !found.contents.isNullOrBlank() -> { note = Note(index, at, mark, found.contents.orEmpty()); true }
                else -> false
            }
        }
        if (toggled >= 0) change("Tick") { page(index).widgets[toggled].apply { toggle(); update() } }
        return handled
    }

    internal fun drawing() = Modifier.pointerInput(Unit) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false)
            val moving = chosen
            val start = reader.locate(down.position) ?: return@awaitEachGesture
            val grabs = moving != null && tool == null && start.first == moving.page && moving.rect.contains(start.second)
            if (!oneFingerDraws && !grabs) return@awaitEachGesture
            strokePage = start.first
            val points = arrayListOf(start.second)
            var several = false
            while (true) {
                val event = awaitPointerEvent()
                if (event.changes.count { it.pressed } > 1) several = true
                if (event.changes.none { it.pressed }) break
                if (several) continue
                val change = event.changes.first()
                val spot = reader.locate(change.position)?.takeIf { it.first == strokePage }?.second ?: continue
                if (kotlin.math.hypot(spot.x - points.last().x, spot.y - points.last().y) < 0.8f) continue
                points += spot
                when {
                    grabs -> {
                        change.consume()
                        shift = Offset(spot.x - points[0].x, spot.y - points[0].y)
                    }
                    tool == PdfTool.Draw -> {
                        if (stroke.isEmpty()) stroke += Offset(points[0].x, points[0].y)
                        stroke += Offset(spot.x, spot.y)
                    }
                    else -> reader.select(strokePage, points[0], spot, true)
                }
            }
            val moved = shift
            shift = Offset.Zero
            stroke.clear()
            if (several || points.size < 2) {
                if (tool == PdfTool.Highlight) reader.selection = null
                return@awaitEachGesture
            }
            when {
                grabs -> moveMark(moving!!, moved)
                tool == PdfTool.Draw -> addInk(strokePage, listOf(points), ink.second, 2f)
                else -> reader.selection?.let { highlight(it.page, it.quads) }
            }
        }
    }

    private var shift by mutableStateOf(Offset.Zero)

    private fun moveMark(mark: Chosen, by: Offset, scale: Float = 1f) = reader.scope.launch {
        if (mark.type != PDFAnnotation.TYPE_INK && mark.type != PDFAnnotation.TYPE_TEXT) return@launch
        change("Move") {
            page(mark.page).annotations[mark.index].apply {
                if (type == PDFAnnotation.TYPE_INK) {
                    inkList = inkList.map { line -> line.map { Point(mark.rect.x0 + (it.x - mark.rect.x0) * scale + by.x, mark.rect.y0 + (it.y - mark.rect.y0) * scale + by.y) }.toTypedArray() }.toTypedArray()
                } else rect = rect.let { Rect(it.x0 + by.x, it.y0 + by.y, it.x1 + by.x, it.y1 + by.y) }
                update()
            }
        }
        // It stays picked up, ready to be nudged again.
        chosen = withContext(reader.engine) { page(mark.page).annotations?.getOrNull(mark.index)?.let { Chosen(mark.page, mark.index, it.bounds, it.type) } }
    }

    internal fun DrawScope.draw(visible: IntRange, accent: Color) {
        if (stroke.size > 1 && strokePage in visible) {
            val path = Path()
            stroke.forEachIndexed { i, point -> reader.onScreen(strokePage, point.x, point.y).let { if (i == 0) path.moveTo(it.x, it.y) else path.lineTo(it.x, it.y) } }
            drawPath(path, ink.second, style = Stroke(2f * reader.boxes[strokePage].unit * reader.zoom.scale, cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
        chosen?.takeIf { it.page in visible }?.let {
            val a = reader.onScreen(it.page, it.rect.x0 + shift.x, it.rect.y0 + shift.y)
            val b = reader.onScreen(it.page, it.rect.x1 + shift.x, it.rect.y1 + shift.y)
            drawRect(accent, a - Offset(6f, 6f), Size(b.x - a.x + 12f, b.y - a.y + 12f), style = Stroke(1.5.dp.toPx()))
        }
    }

    // Signature

    private val signature = File(reader.home, "signature.json")

    private fun placeSignature(page: Int, at: Point) {
        val strokes = runCatching { JSONArray(signature.readText()) }.getOrNull() ?: run { signing = true; return }
        val lines = List(strokes.length()) { i ->
            val line = strokes.getJSONArray(i)
            List(line.length() / 2) { Point(at.x + (line.getDouble(it * 2).toFloat() - 0.5f) * 170, at.y + (line.getDouble(it * 2 + 1).toFloat() - 0.2f) * 170) }
        }
        addInk(page, lines, inks[0].second, 1.6f)
        tool = null
    }

    // Controls

    @Composable
    fun Tools() {
        val mark = chosen
        if (mark != null) {
            if (mark.type == PDFAnnotation.TYPE_INK) {
                Tool(R.drawable.remove, "Smaller") { moveMark(mark, Offset.Zero, 0.85f) }
                Tool(R.drawable.add, "Larger") { moveMark(mark, Offset.Zero, 1.18f) }
            }
            if (mark.type == PDFAnnotation.TYPE_TEXT) Tool(R.drawable.edit, "Edit note") {
                reader.scope.launch {
                    val text = withContext(reader.engine) { page(mark.page).annotations[mark.index].contents.orEmpty() }
                    note = Note(mark.page, Point(0f, 0f), mark.index, text)
                }
            }
            Tool(R.drawable.delete, "Delete") { reader.scope.launch { change("Delete") { page(mark.page).let { it.deleteAnnotation(it.annotations[mark.index]) } } } }
            Tool(R.drawable.close, "Deselect") { chosen = null }
            return
        }
        for ((kind, icon, name) in listOf(
            Triple(PdfTool.Highlight, R.drawable.ink_highlighter, "Highlight"),
            Triple(PdfTool.Draw, R.drawable.draw, "Draw"),
            Triple(PdfTool.Note, R.drawable.sticky_note_2, "Add a note"),
            Triple(PdfTool.Sign, R.drawable.signature, "Sign"),
        )) Tool(icon, name, tool == kind) {
            tool = if (tool == kind) null else kind
            if (tool == PdfTool.Sign && !signature.exists()) signing = true
        }
        if (canUndo || canRedo) {
            Tool(R.drawable.undo, "Undo", enabled = canUndo) { step(true) }
            Tool(R.drawable.redo, "Redo", enabled = canRedo) { step(false) }
        }
    }

    /** The colours or the hint for the tool in hand, in a small strip above the tools. */
    @Composable
    fun ToolOptions(tool: PdfTool) {
        when (tool) {
            PdfTool.Highlight -> Swatches(markers, marker) { marker = it }
            PdfTool.Draw -> Swatches(inks, ink) { ink = it }
            PdfTool.Note -> Hint("Tap the page to add a note")
            PdfTool.Sign -> Row(verticalAlignment = Alignment.CenterVertically) {
                Hint("Tap the page to sign")
                TextButton({ signing = true }) { Text("Draw again") }
            }
        }
    }

    @Composable
    private fun Hint(text: String) = Text(text, Modifier.padding(horizontal = 16.dp, vertical = 12.dp), style = MaterialTheme.typography.bodyMedium)

    @Composable
    private fun Swatches(all: List<Pair<String, Color>>, now: Pair<String, Color>, choose: (Pair<String, Color>) -> Unit) {
        Row(Modifier.padding(horizontal = 6.dp)) {
            for (color in all) Box(
                Modifier.size(48.dp).clip(CircleShape).clickable { choose(color) }.semantics { contentDescription = color.first + if (color == now) ", chosen" else "" },
                Alignment.Center,
            ) {
                if (color == now) Box(Modifier.size(34.dp).background(MaterialTheme.colorScheme.onSurface, CircleShape))
                if (color == now) Box(Modifier.size(30.dp).background(MaterialTheme.colorScheme.surfaceContainerHigh, CircleShape))
                Box(Modifier.size(24.dp).background(color.second, CircleShape))
            }
        }
    }

    @Composable
    fun SelectionTools(selection: Selection) {
        val clipboard = LocalClipboard.current
        val context = LocalContext.current
        val scope = rememberCoroutineScope()
        TextButton({
            scope.launch {
                clipboard.setClipEntry(ClipEntry(ClipData.newPlainText("Text", selection.text)))
                reader.selection = null
            }
        }) { Text("Copy") }
        if (reader.can.edit) TextButton({ highlight(selection.page, selection.quads) }) { Text("Highlight") }
        TextButton({
            val send = android.content.Intent(android.content.Intent.ACTION_SEND).setType("text/plain").putExtra(android.content.Intent.EXTRA_TEXT, selection.text)
            context.startActivity(android.content.Intent.createChooser(send, null))
        }) { Text("Share") }
    }

    @Composable
    fun Dialogs() {
        note?.let { NoteDialog(it) }
        field?.let { FieldDialog(it) }
        if (signing) SignatureDialog()
    }

    @Composable
    private fun NoteDialog(open: Note) {
        var text by remember(open) { mutableStateOf(open.text) }
        AlertDialog(
            { note = null },
            title = { Text("Note") },
            text = { OutlinedTextField(text, { text = it }, Modifier.fillMaxWidth(), readOnly = !reader.can.edit, minLines = 3) },
            confirmButton = {
                if (reader.can.edit) TextButton({
                    note = null
                    if (text.isNotBlank() && text != open.text) keepNote(open.page, open.at, open.index, text)
                }) { Text("Done") }
            },
            dismissButton = { TextButton({ note = null }) { Text(if (reader.can.edit) "Cancel" else "Close") } },
        )
    }

    @Composable
    private fun FieldDialog(open: Field) {
        var text by remember(open) { mutableStateOf(open.value) }
        fun finish(value: String) {
            field = null
            if (value != open.value) fill(open.page, open.index, value)
        }
        AlertDialog(
            { field = null },
            title = { Text(open.label) },
            text = {
                if (open.options.isEmpty()) OutlinedTextField(text, { if (open.limit <= 0 || it.length <= open.limit) text = it }, Modifier.fillMaxWidth(), singleLine = !open.multiline)
                else Column(Modifier.heightIn(max = 360.dp).verticalScroll(rememberScrollState())) {
                    for (option in open.options) Text(
                        option,
                        Modifier.fillMaxWidth().clickable { finish(option) }.padding(vertical = 14.dp),
                        color = if (option == open.value) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
                        style = MaterialTheme.typography.bodyLarge,
                    )
                }
            },
            confirmButton = { if (open.options.isEmpty()) TextButton({ finish(text) }) { Text("Done") } },
            dismissButton = { TextButton({ field = null }) { Text("Cancel") } },
        )
    }

    @Composable
    private fun SignatureDialog() {
        val lines = remember { mutableStateListOf<List<Offset>>() }
        var line by remember { mutableStateOf<List<Offset>>(emptyList()) }
        AlertDialog(
            { signing = false },
            title = { Text("Draw your signature") },
            text = {
                Canvas(
                    Modifier.fillMaxWidth().aspectRatio(2f).clip(RoundedCornerShape(16.dp)).background(Color.White)
                        .semantics { contentDescription = "Signature area" }
                        .pointerInput(Unit) {
                            awaitEachGesture {
                                val down = awaitFirstDown()
                                down.consume()
                                line = listOf(down.position / size.width.toFloat())
                                while (true) {
                                    val event = awaitPointerEvent()
                                    event.changes.forEach { it.consume() }
                                    if (event.changes.none { it.pressed }) break
                                    line = line + (event.changes.first().position / size.width.toFloat())
                                }
                                if (line.size > 1) lines += line
                                line = emptyList()
                            }
                        },
                ) {
                    for (each in lines + listOf(line)) if (each.size > 1) {
                        val path = Path()
                        each.forEachIndexed { i, point -> (point * size.width).let { if (i == 0) path.moveTo(it.x, it.y) else path.lineTo(it.x, it.y) } }
                        drawPath(path, inks[0].second, style = Stroke(2.5.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
                    }
                }
            },
            confirmButton = {
                TextButton({
                    val json = JSONArray()
                    for (each in lines) json.put(JSONArray().apply { each.forEach { put(it.x.toDouble()); put(it.y.toDouble()) } })
                    signature.writeText(json.toString())
                    signing = false
                    tool = PdfTool.Sign
                }, enabled = lines.isNotEmpty()) { Text("Use signature") }
            },
            dismissButton = { Row(horizontalArrangement = Arrangement.End) { TextButton({ lines.clear() }) { Text("Clear") }; TextButton({ signing = false }) { Text("Cancel") } } },
        )
    }

    private fun Color.parts() = floatArrayOf(red, green, blue)
}
