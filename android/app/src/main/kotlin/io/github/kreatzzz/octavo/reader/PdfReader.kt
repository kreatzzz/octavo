package io.github.kreatzzz.octavo.reader

import android.app.Activity
import android.graphics.Bitmap
import android.print.PrintManager
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.drag
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.overscroll
import androidx.compose.foundation.rememberOverscrollEffect
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.ScrollAxisRange
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.scrollBy
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.verticalScrollAxisRange
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.toSize
import com.artifex.mupdf.fitz.Cookie
import com.artifex.mupdf.fitz.Document
import com.artifex.mupdf.fitz.Link
import com.artifex.mupdf.fitz.Matrix
import com.artifex.mupdf.fitz.Outline
import com.artifex.mupdf.fitz.PDFDocument
import com.artifex.mupdf.fitz.Page
import com.artifex.mupdf.fitz.Point
import com.artifex.mupdf.fitz.Quad
import com.artifex.mupdf.fitz.StructuredText
import com.artifex.mupdf.fitz.android.AndroidDrawDevice
import io.github.kreatzzz.octavo.OpenDoc
import io.github.kreatzzz.octavo.Settings
import io.github.kreatzzz.octavo.canvas
import io.github.kreatzzz.octavo.isDark
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.util.concurrent.Executors
import kotlin.math.roundToInt

/** Where a page sits, in screen pixels at zoom 1. `unit` is pixels per point. */
class PageBox(val left: Float, val top: Float, val width: Float, val height: Float, val unit: Float)

class Selection(val page: Int, val from: Point, val to: Point, val quads: List<Quad>, val text: String)

private class Hit(val page: Int, val quads: List<Quad>)

private class Picture(val bitmap: ImageBitmap, val version: Int)

/** A sharp picture of just what is on screen, for when the page is zoomed in. */
private class Detail(val bitmap: ImageBitmap, val x: Float, val y: Float, val scale: Float, val version: Int)

private val inverted = ColorFilter.colorMatrix(
    // Turns lightness over and keeps the hues, so white paper goes dark and red stays red.
    ColorMatrix(floatArrayOf(0.4f, -0.95f, -0.32f, 0f, 245f, -0.48f, -0.07f, -0.32f, 0f, 245f, -0.48f, -0.95f, 0.56f, 0f, 245f, 0f, 0f, 0f, 1f, 0f)),
)

class PdfReader(internal val home: File, doc: OpenDoc, private val settings: Settings) : Reader(doc) {
    /** MuPDF documents belong to one thread. Everything that touches one goes through here. */
    private val executor = Executors.newSingleThreadExecutor()
    internal val engine = executor.asCoroutineDispatcher()
    internal val scope = CoroutineScope(SupervisorJob() + kotlinx.coroutines.Dispatchers.Main)

    internal var document: Document? = null
    internal val pdf: PDFDocument? get() = document as? PDFDocument
    private var password = ""
    private var sizes by mutableStateOf<List<Size>>(emptyList())
    internal var boxes by mutableStateOf<List<PageBox>>(emptyList())
    internal val zoom = ZoomState(10f)
    private val loaded = object : LinkedHashMap<Int, Page>(8, 0.75f, true) {
        override fun removeEldestEntry(eldest: Map.Entry<Int, Page>) = (size > 8).also { if (it) eldest.value.destroy() }
    }
    private val texts = object : LinkedHashMap<Int, StructuredText>(8, 0.75f, true) {
        override fun removeEldestEntry(eldest: Map.Entry<Int, StructuredText>) = size > 8
    }
    private val pictures = mutableStateMapOf<Int, Picture>()
    /** Goes up with every change, so pictures drawn before it are drawn again. */
    internal var version by mutableIntStateOf(0)
    private var hits by mutableStateOf<List<Hit>>(emptyList())
    private var hit by mutableIntStateOf(-1)
    private var searching: Job? = null
    var selection by mutableStateOf<Selection?>(null)
    internal val edit = PdfEdit(this)
    private var wanted: Int? = null
    var extraNote: String? = null
    /** The first page has been drawn, or can't be. */
    private var drawn by mutableStateOf(false)
    override val shown get() = ready && drawn

    init {
        zoom.moveTo()
        scope.launch { load() }
    }

    private suspend fun load() {
        try {
            withContext(engine) {
                val opened = document ?: Document.openDocument(doc.file!!.path).also { document = it }
                // Ask only once. MuPDF answers by trying an empty password, which would throw away the right key.
                val locked = opened.needsPassword()
                if (locked && !opened.authenticatePassword(password)) throw Locked()
                val count = opened.countPages()
                if (count == 0) throw IllegalStateException("no pages")
                val first = page(0).bounds.let { Size(it.x1 - it.x0, it.y1 - it.y0) }
                val list = opened.loadOutline()?.let { flatten(opened, it, 0) }.orEmpty()
                val name = opened.getMetaData(Document.META_INFO_TITLE)?.trim()?.ifEmpty { null }
                pdf?.enableJournal()
                val fillable = pdf?.hasPermission(Document.PERMISSION_ANNOTATE) == true && !doc.inArchive
                val printable = opened.hasPermission(Document.PERMISSION_PRINT)
                val about = buildList {
                    extraNote?.let(::add)
                    if (pdf?.hasXFAForm() == true) add("This form was made for Adobe software only. Some of it may be missing here.")
                    if (pdf?.wasRepaired() == true) add("This file was damaged and has been repaired for reading. The original is unchanged.")
                    if ((pdf?.countSignatures() ?: 0) > 0) add("This file has a digital signature. Octavo doesn't check signatures. Changes are added after the signed part.")
                    if (locked) add("This file is locked with a password.")
                }
                withContext(kotlinx.coroutines.Dispatchers.Main) {
                    sizes = List(count) { first }
                    outline = list
                    title = name?.takeUnless { it.equals("untitled", true) }
                    notes = about
                    can = Abilities(search = true, edit = fillable, print = printable, darkPages = true, pages = true)
                    failure = null
                    ready = true
                }
            }
            measure()
        } catch (locked: Locked) {
            asksPassword = true
            failure = Failure.Password to if (password.isEmpty()) "This file is locked." else "That password didn't work."
        } catch (error: Exception) {
            failure = Failure.Damaged to "This PDF is damaged and can't be opened."
        }
    }

    private class Locked : Exception()

    override fun unlock(password: String) {
        this.password = password
        scope.launch { load() }
    }

    /** Pages are assumed to be the size of the first until each has been looked at, so long files open at once. */
    internal suspend fun measure() {
        val count = withContext(engine) { document!!.countPages() }
        val real = ArrayList<Size>(count)
        while (real.size < count) {
            withContext(engine) {
                repeat(minOf(200, count - real.size)) {
                    val page = document!!.loadPage(real.size)
                    real += page.bounds.let { Size(it.x1 - it.x0, it.y1 - it.y0) }
                    page.destroy()
                }
            }
            sizes = List(count) { real.getOrNull(it) ?: sizes.getOrNull(it) ?: real[0] }
        }
    }

    private fun flatten(document: Document, items: Array<Outline>, level: Int): List<OutlineItem> = items.flatMap { item ->
        val page = runCatching { document.pageNumberFromLocation(document.resolveLink(item)) }.getOrDefault(-1)
        listOf(OutlineItem(page.toString(), item.title?.trim().orEmpty().ifEmpty { "Untitled" }, level)) + item.down?.let { flatten(document, it, level + 1) }.orEmpty()
    }

    // The next few run on the engine's thread.
    internal fun page(index: Int): Page = loaded.getOrPut(index) { document!!.loadPage(index) }
    private fun text(index: Int): StructuredText = texts.getOrPut(index) { page(index).toStructuredText("preserve-whitespace") }

    /** Forgets what was read from pages that have since changed. */
    internal fun forget() {
        loaded.values.forEach { it.destroy() }
        loaded.clear()
        texts.clear()
    }

    internal suspend fun changed(relayout: Boolean = false) {
        if (relayout) measure()
        version++
        dirty = withContext(engine) { pdf?.hasUnsavedChanges() == true && pdf!!.undoRedoPosition() > 0 }
        edit.refresh()
    }

    private fun picture(index: Int, width: Int): Bitmap {
        val page = page(index)
        val bounds = page.bounds
        val unit = width / (bounds.x1 - bounds.x0)
        val height = ((bounds.y1 - bounds.y0) * unit).roundToInt().coerceIn(1, 8192)
        val bitmap = Bitmap.createBitmap(width.coerceAtLeast(1), height, Bitmap.Config.ARGB_8888)
        bitmap.eraseColor(android.graphics.Color.WHITE)
        val device = AndroidDrawDevice(bitmap, false)
        try {
            page.run(device, Matrix(unit), null as Cookie?)
            device.close()
        } finally {
            device.destroy()
        }
        return bitmap
    }

    override suspend fun cover(width: Int): Bitmap? = withContext(engine) { runCatching { picture(0, width) }.getOrNull() }

    internal suspend fun thumbnail(index: Int, width: Int): ImageBitmap? = withContext(engine) { runCatching { picture(index, width).asImageBitmap() }.getOrNull() }

    private fun layout(view: Size, density: Float) {
        if (view.width == 0f || sizes.isEmpty()) return
        val side = if (view.width / density >= 700) 24 * density else 0f
        val width = minOf(view.width - side * 2, 900 * density)
        val gap = 10 * density
        // Keep the same spot under the eye when pages turn out taller than guessed, or the phone turns.
        val anchor = if (boxes.isEmpty()) null else pageAt(zoom.y + zoom.top).let { it to ((zoom.y + zoom.top) / zoom.scale - boxes[it].top) / boxes[it].height }
        var y = 0f
        boxes = sizes.map { size ->
            val unit = width / size.width
            PageBox((view.width - width) / 2, y, width, size.height * unit, unit).also { y += it.height + gap }
        }
        zoom.content = Size(view.width, y - gap)
        val goal = wanted
        when {
            goal != null -> zoom.moveTo(y = boxes[goal.coerceIn(boxes.indices)].top * zoom.scale - zoom.top)
            anchor != null -> boxes.getOrNull(anchor.first)?.let { zoom.moveTo(y = (it.top + anchor.second * it.height) * zoom.scale - zoom.top) }
            else -> zoom.moveTo(y = doc.fraction * zoom.content.height - zoom.top)
        }
    }

    internal fun pageAt(y: Float): Int {
        val at = y / zoom.scale
        var low = 0
        var high = boxes.size - 1
        while (low < high) {
            val middle = (low + high + 1) / 2
            if (boxes[middle].top <= at) low = middle else high = middle - 1
        }
        return low
    }

    /** The page under a finger and the point on it, in the page's own units. */
    internal fun locate(at: Offset): Pair<Int, Point>? {
        if (boxes.isEmpty()) return null
        val index = pageAt(at.y + zoom.y)
        val box = boxes[index]
        val x = (at.x + zoom.x) / zoom.scale - box.left
        val y = (at.y + zoom.y) / zoom.scale - box.top
        return if (x < 0 || x > box.width || y > box.height) null else index to Point(x / box.unit, y / box.unit)
    }

    internal fun onScreen(page: Int, x: Float, y: Float): Offset {
        val box = boxes[page]
        return Offset((box.left + x * box.unit) * zoom.scale - zoom.x, (box.top + y * box.unit) * zoom.scale - zoom.y)
    }

    override fun goToIndex(index: Int) {
        val box = boxes.getOrNull(index) ?: return
        val target = box.top * zoom.scale - zoom.top
        // Far jumps cut straight there. Flying past a hundred pages helps nobody.
        if (kotlin.math.abs(target - zoom.y) > zoom.view.height * 3) zoom.moveTo(y = target) else zoom.animateScroll(scope, target)
    }

    override fun goTo(item: OutlineItem) {
        item.id.toIntOrNull()?.takeIf { it >= 0 }?.let(::goToIndex)
    }

    override val currentHeading get() = place?.let { now -> outline.lastOrNull { (it.id.toIntOrNull() ?: -1) in 0..now.index } }

    override fun find(query: String) {
        searching?.cancel()
        hits = emptyList()
        hit = -1
        found = null
        if (query.isBlank()) return
        val start = pageAt(zoom.y + zoom.view.height / 3)
        searching = scope.launch {
            delay(150)
            val all = ArrayList<Hit>()
            for (index in sizes.indices) {
                val here = withContext(engine) { runCatching { PdfSearch(text(index)).find(query).map { Hit(index, it) } }.getOrDefault(emptyList()) }
                if (!isActive) return@launch
                if (here.isEmpty()) continue
                all += here
                hits = all.toList()
                if (hit < 0) all.indexOfFirst { it.page >= start }.takeIf { it >= 0 }?.let { hit = it; showHit() }
                found = Found(hit + 1, all.size)
            }
            if (hit < 0 && all.isNotEmpty()) { hit = 0; showHit() }
            found = Found(hit + 1, all.size)
        }
    }

    override fun findStep(by: Int) {
        if (hits.isEmpty()) return
        hit = (hit + by + hits.size) % hits.size
        found = Found(hit + 1, hits.size)
        showHit()
    }

    private fun showHit() {
        if (boxes.isEmpty()) return
        val quad = hits[hit].quads.first()
        val spot = onScreen(hits[hit].page, quad.ul_x, quad.ul_y)
        if (spot.y < zoom.top || spot.y > zoom.view.height * 0.6f) {
            val target = zoom.y + spot.y - zoom.view.height * 0.3f
            if (kotlin.math.abs(target - zoom.y) > zoom.view.height * 3) zoom.moveTo(y = target) else zoom.animateScroll(scope, target)
        }
        if (spot.x < 0 || spot.x > zoom.view.width) zoom.moveTo(x = zoom.x + spot.x - zoom.view.width / 3)
    }

    private var selecting: Job? = null

    /** Selects from one point to another. A long press gives the same point twice, which means that word. */
    internal fun select(page: Int, from: Point, to: Point, words: Boolean) {
        selecting?.cancel()
        selecting = scope.launch {
            selection = withContext(engine) {
                val text = text(page)
                val a = Point(from.x, from.y)
                val b = Point(to.x, to.y)
                if (words) text.snapSelection(a, b, StructuredText.SELECT_WORDS)
                val quads = text.highlight(a, b)?.toList().orEmpty()
                if (quads.isEmpty()) null else Selection(page, a, b, quads, text.copy(a, b).trim())
            } ?: selection.takeIf { !words }
        }
    }

    private fun tap(at: Offset) {
        if (selection != null) {
            selection = null
            return
        }
        val (index, point) = locate(at) ?: run { if (!editing) controls = !controls; return }
        scope.launch {
            if (edit.tap(index, point)) return@launch
            val link = withContext(engine) { page(index).links.orEmpty().firstOrNull { it.bounds.contains(point) } }
            when {
                editing -> Unit
                link == null -> controls = !controls
                Link.isExternal(link.uri) -> this@PdfReader.follow(link.uri)
                else -> withContext(engine) { document!!.pageNumberFromLocation(document!!.resolveLink(link)) }.takeIf { it >= 0 }?.let(::goToIndex)
            }
        }
    }

    override fun changeEditing(on: Boolean) {
        super.changeEditing(on)
        selection = null
        edit.stop()
    }

    override suspend fun save(to: File) = withContext(engine) {
        val pdf = pdf
        if (pdf == null || !dirty) return@withContext super.save(to)
        doc.file!!.copyTo(to, overwrite = true)
        // Changes go after the original bytes, which stay exactly as they were.
        if (pdf.canBeSavedIncrementally()) pdf.save(to.path, "incremental") else pdf.save(to.path, "encrypt=keep")
    }

    override suspend fun print(activity: Activity) {
        val copy = File(activity.cacheDir, "print.pdf")
        withContext(engine) { pdf?.save(copy.path, "decrypt") ?: doc.file!!.copyTo(copy, overwrite = true) }
        activity.getSystemService(PrintManager::class.java).print(doc.name, FilePrintAdapter(copy, doc.name, sizes.size), null)
    }

    override fun close() {
        searching?.cancel()
        scope.launch {
            withContext(engine) {
                forget()
                document?.destroy()
                document = null
            }
            executor.shutdown()
        }
    }

    @Composable
    override fun Content(padding: PaddingValues) {
        val density = LocalDensity.current
        val colors = MaterialTheme.colorScheme
        val paint = rememberCoroutineScope()
        val stretch = rememberOverscrollEffect()
        val dark = isDark(settings) && settings.darkPages
        zoom.top = with(density) { padding.calculateTopPadding().toPx() }
        zoom.bottom = with(density) { padding.calculateBottomPadding().toPx() }
        LaunchedEffect(sizes, zoom.view) { layout(zoom.view, density.density) }

        val visible by remember {
            derivedStateOf {
                if (boxes.isEmpty() || zoom.view.height == 0f) IntRange.EMPTY else pageAt(zoom.y)..pageAt(zoom.y + zoom.view.height)
            }
        }
        LaunchedEffect(Unit) {
            snapshotFlow { if (boxes.isEmpty()) null else Triple(pageAt(zoom.y + zoom.view.height * 0.4f), zoom.y, zoom.content.height * zoom.scale) }
                .distinctUntilChanged().collectLatest { spot ->
                    val (index, y, height) = spot ?: return@collectLatest
                    val at = if (zoom.progress >= 1f && y > 0) boxes.size - 1 else index
                    place = Place("${at + 1} of ${boxes.size}", ((y + zoom.top) / height).coerceIn(0f, 1f), at, boxes.size)
                }
        }
        LaunchedEffect(Unit) {
            snapshotFlow { Triple(visible, boxes, version) }.collectLatest { (range, all, now) ->
                if (range.isEmpty()) return@collectLatest
                val wide = all[range.first].width.roundToInt()
                val near = range.toList() + listOf(range.last + 1, range.first - 1, range.last + 2).filter { it in all.indices }
                pictures.keys.filter { it !in range.first - 3..range.last + 3 }.forEach(pictures::remove)
                for (index in near) {
                    if (pictures[index]?.let { it.version == now && it.bitmap.width == wide } == true) continue
                    withContext(engine) {
                        runCatching { picture(index, wide) }.getOrNull()?.let { pictures[index] = Picture(it.asImageBitmap(), now) }
                    }
                    drawn = true
                }
            }
        }
        var detail by remember { mutableStateOf<Detail?>(null) }
        LaunchedEffect(Unit) {
            snapshotFlow { listOf(zoom.x, zoom.y, zoom.scale, zoom.moving, version, zoom.view) }.collectLatest {
                if (zoom.scale < 1.02f) detail = null
                if (zoom.scale < 1.02f || zoom.moving || boxes.isEmpty()) return@collectLatest
                delay(90)
                val (x, y, scale) = Triple(zoom.x, zoom.y, zoom.scale)
                val now = version
                val pages = visible
                val bitmap = withContext(engine) {
                    runCatching {
                        Bitmap.createBitmap(zoom.view.width.toInt(), zoom.view.height.toInt(), Bitmap.Config.ARGB_8888).also { bitmap ->
                            val canvas = android.graphics.Canvas(bitmap)
                            val white = android.graphics.Paint().apply { color = android.graphics.Color.WHITE }
                            for (index in pages) {
                                val box = boxes[index]
                                val left = box.left * scale - x
                                val top = box.top * scale - y
                                canvas.drawRect(left, top, left + box.width * scale, top + box.height * scale, white)
                                val device = AndroidDrawDevice(bitmap, false)
                                page(index).run(device, Matrix(box.unit * scale, 0f, 0f, box.unit * scale, left, top), null as Cookie?)
                                device.close()
                                device.destroy()
                            }
                        }
                    }.getOrNull()
                }
                if (bitmap != null) detail = Detail(bitmap.asImageBitmap(), x, y, scale, now)
            }
        }

        Box(
            Modifier.fillMaxSize().background(colors.canvas)
                .onSizeChanged { zoom.view = it.toSize() }
                .semantics {
                    verticalScrollAxisRange = ScrollAxisRange({ zoom.y + zoom.top }, { zoom.content.height * zoom.scale + zoom.top + zoom.bottom - zoom.view.height })
                    scrollBy { _, y -> zoom.animateScroll(paint, zoom.y + y); true }
                }
                .overscroll(stretch)
                .pointerInput(stretch) { with(zoom) { gestures(stretch) { !edit.oneFingerDraws } } }
                .pointerInput(Unit) {
                    detectTapGestures(
                        onTap = ::tap,
                        onDoubleTap = { if (!editing) zoom.animateTo(paint, if (zoom.scale > 1.2f) 1f else 2.2f, it) },
                    )
                }
                .pointerInput(Unit) {
                    var from: Pair<Int, Point>? = null
                    detectDragGesturesAfterLongPress(
                        onDragStart = { at -> if (!edit.oneFingerDraws) from = locate(at)?.also { select(it.first, it.second, it.second, true) } },
                        onDrag = { change, _ ->
                            val start = from ?: return@detectDragGesturesAfterLongPress
                            val end = locate(change.position)
                            if (end != null && end.first == start.first) select(start.first, start.second, end.second, true)
                        },
                    )
                }
                .pointerInput(Unit) {
                    awaitEachGesture {
                        val down = awaitFirstDown(requireUnconsumed = false)
                        val chosen = selection ?: return@awaitEachGesture
                        val ends = listOf(chosen.quads.first().let { onScreen(chosen.page, it.ll_x, it.ll_y) }, chosen.quads.last().let { onScreen(chosen.page, it.lr_x, it.lr_y) })
                        val held = ends.indexOfFirst { (it + Offset(0f, 10.dp.toPx()) - down.position).getDistance() < 26.dp.toPx() }
                        if (held < 0) return@awaitEachGesture
                        down.consume()
                        val shift = ends[held] - down.position - Offset(0f, 6.dp.toPx())
                        drag(down.id) { change ->
                            change.consume()
                            val end = locate(change.position + shift)?.takeIf { it.first == chosen.page }?.second ?: return@drag
                            val now = selection ?: return@drag
                            if (held == 0) select(chosen.page, end, now.to, false) else select(chosen.page, now.from, end, false)
                        }
                    }
                }
                .then(edit.drawing()),
        ) {
            Canvas(Modifier.fillMaxSize()) {
                for (index in visible) {
                    val box = boxes[index]
                    val left = box.left * zoom.scale - zoom.x
                    val top = box.top * zoom.scale - zoom.y
                    val size = Size(box.width * zoom.scale, box.height * zoom.scale)
                    drawRect(if (dark) Color(0xFF1A1A1A) else Color.White, Offset(left, top), size)
                    pictures[index]?.let {
                        drawImage(it.bitmap, dstOffset = IntOffset(left.roundToInt(), top.roundToInt()), dstSize = IntSize(size.width.roundToInt(), size.height.roundToInt()), colorFilter = if (dark) inverted else null)
                    }
                }
                detail?.takeIf { it.version == version }?.let {
                    val by = zoom.scale / it.scale
                    drawImage(
                        it.bitmap, colorFilter = if (dark) inverted else null,
                        dstOffset = IntOffset((it.x * by - zoom.x).roundToInt(), (it.y * by - zoom.y).roundToInt()),
                        dstSize = IntSize((it.bitmap.width * by).roundToInt(), (it.bitmap.height * by).roundToInt()),
                    )
                }
                val blend = if (dark) BlendMode.Screen else BlendMode.Multiply
                val soft = if (dark) Color(0xFF4A3F00) else Color(0xFFFFE680)
                val strong = if (dark) Color(0xFF8A5200) else Color(0xFFFFB347)
                hits.forEachIndexed { i, hit -> if (hit.page in visible) mark(hit.page, hit.quads, if (i == this@PdfReader.hit) strong else soft, blend) }
                selection?.let { chosen ->
                    mark(chosen.page, chosen.quads, colors.primary.copy(alpha = 0.28f), BlendMode.SrcOver)
                    val first = chosen.quads.first().let { onScreen(chosen.page, it.ll_x, it.ll_y) }
                    val last = chosen.quads.last().let { onScreen(chosen.page, it.lr_x, it.lr_y) }
                    for (end in listOf(first, last)) drawCircle(colors.primary, 9.dp.toPx(), end + Offset(0f, 8.dp.toPx()))
                }
                with(edit) { draw(visible, colors.primary) }
            }
            // The canvas is only a picture. These carry each page's words to screen readers.
            for (index in visible) PageForScreenReaders(index)
        }
        edit.Dialogs()
    }

    @Composable
    private fun PageForScreenReaders(index: Int) {
        var words by remember(index, version) { mutableStateOf("") }
        LaunchedEffect(index, version) { words = withContext(engine) { runCatching { text(index).asText().take(4000) }.getOrDefault("") } }
        val density = LocalDensity.current
        val box = boxes.getOrNull(index) ?: return
        Box(
            Modifier.offset { onScreen(index, 0f, 0f).let { IntOffset(it.x.roundToInt(), it.y.roundToInt()) } }
                .size(with(density) { box.width.toDp() }, with(density) { box.height.toDp() })
                .semantics { contentDescription = "Page ${index + 1} of ${boxes.size}. ${words.ifBlank { "No text on this page." }}" },
        )
    }

    private fun DrawScope.mark(page: Int, quads: List<Quad>, color: Color, blend: BlendMode) {
        for (quad in quads) {
            val path = Path()
            onScreen(page, quad.ul_x, quad.ul_y).let { path.moveTo(it.x, it.y) }
            onScreen(page, quad.ur_x, quad.ur_y).let { path.lineTo(it.x, it.y) }
            onScreen(page, quad.lr_x, quad.lr_y).let { path.lineTo(it.x, it.y) }
            onScreen(page, quad.ll_x, quad.ll_y).let { path.lineTo(it.x, it.y) }
            path.close()
            drawPath(path, color, blendMode = blend)
        }
    }

    override val bar: (@Composable () -> Unit)? get() = selection?.let { { edit.SelectionTools(it) } }

    @Composable
    override fun EditTools() = edit.Tools()
}
