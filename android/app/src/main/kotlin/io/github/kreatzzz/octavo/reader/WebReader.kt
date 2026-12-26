package io.github.kreatzzz.octavo.reader

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.print.PrintAttributes
import android.print.PrintManager
import android.os.SystemClock
import android.util.Base64
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.viewinterop.AndroidView
import io.github.kreatzzz.octavo.OpenDoc
import io.github.kreatzzz.octavo.Settings
import io.github.kreatzzz.octavo.canvas
import io.github.kreatzzz.octavo.isDark
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException

private const val HOST = "app.octavo"

/** Formats drawn by the shared renderers, inside a web view that can reach nothing but this one document. */
class WebReader(private val context: Context, doc: OpenDoc, private val settings: Settings, val kind: String = doc.kind) : Reader(doc) {
    private var pageReady by mutableStateOf(false)
    private var late = false
    private var opened = false
    /** Each save has a number, so an answer that comes too late can't be taken for the next one's. */
    private class Saving(val id: Int, val done: CompletableDeferred<ByteArray>) { val parts = ByteArrayOutputStream() }
    private var saving: Saving? = null
    private var saves = 0
    private val oneAtATime = Mutex()
    private var printable: CompletableDeferred<Unit>? = null
    /** What the page shows: the file, or the changes put aside when the system ended the page. */
    private var source = doc.file
    private var brought = false
    private var closed = false
    private var opening = 0L
    private var web by mutableStateOf<WebView?>(createWebView())
    /** The height under the top controls in pixels, and the colour behind the page. */
    private var covered = 0f
    private var paper = 0

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    private fun createWebView() = WebView(context).apply {
        layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        with(this.settings) {
            // Only Octavo's own bundled scripts can run: the page's content policy blocks everything in the document.
            javaScriptEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            blockNetworkLoads = true
            domStorageEnabled = false
            cacheMode = WebSettings.LOAD_NO_CACHE
            setSupportZoom(true)
            builtInZoomControls = true
            displayZoomControls = false
            useWideViewPort = true
            textZoom = 100
        }
        setBackgroundColor(android.graphics.Color.TRANSPARENT)
        overScrollMode = WebView.OVER_SCROLL_IF_CONTENT_SCROLLS
        isVerticalScrollBarEnabled = false
        webViewClient = Client()
        addJavascriptInterface(Bridge(this), "OctavoHost")
        loadUrl("https://$HOST/index.html")
    }

    private inner class Client : WebViewClient() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
            val path = request.url.path.orEmpty().trimStart('/')
            if (request.url.host != HOST || request.url.scheme != "https" || ".." in path) return refuse()
            return runCatching {
                if (path == "document") answer("application/octet-stream", source!!.inputStream())
                else answer(TYPES[path.substringAfterLast('.')] ?: "application/octet-stream", context.assets.open(path))
            }.getOrElse { refuse() }
        }

        /** Nothing may navigate, except the frames the e-book reader fills with a chapter of its own making. */
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = request.isForMainFrame || request.url.scheme != "blob"

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            val visible = view.windowVisibility == View.VISIBLE
            (view.parent as? ViewGroup)?.removeView(view)
            view.destroy()
            if (view === web) ended(visible)
            return true
        }

        private fun answer(type: String, body: java.io.InputStream) =
            WebResourceResponse(type, if (type.startsWith("text")) "utf-8" else null, 200, "OK", mapOf("Cache-Control" to "no-store", "X-Content-Type-Options" to "nosniff"), body)

        private fun refuse() = WebResourceResponse("text/plain", "utf-8", 403, "Blocked", emptyMap(), ByteArrayInputStream(ByteArray(0)))
    }

    /**
     * The page is gone, and the app goes on. Android often ends it to get memory back while Octavo is out of sight.
     * Then it is loaded again at the same place, with the changes put aside when Octavo left the screen.
     */
    private fun ended(visible: Boolean) {
        web = null
        saving?.done?.completeExceptionally(IOException("The page is gone."))
        printable?.completeExceptionally(IOException("The page is gone."))
        // In front of someone, a page that ends while opening or right after would only do so again.
        if (visible && (!ready || SystemClock.elapsedRealtime() - opening < 10_000)) failure = Failure.TooBig to "This file is too big for this phone's memory."
        pageReady = false
        opened = false
        ready = false
        found = null
        if (!dirty) return
        val kept = aside?.invoke()
        if (kept != null) {
            source = kept
            brought = true
            if (!asideIsNew) message = "Something went wrong while showing this file. Your last few changes may be missing."
        } else {
            dirty = false
            editing = false
            failure = Failure.Damaged to "Something went wrong while showing this file, and changes you hadn't saved are lost. The file itself is as it was."
        }
    }

    private inner class Bridge(private val view: WebView) {
        @JavascriptInterface
        fun postMessage(json: String) {
            view.post { if (view === web) receive(JSONObject(json)) }
        }
    }

    private fun receive(message: JSONObject) {
        when (message.getString("type")) {
            "ready" -> {
                pageReady = true
                // It was only slow to start, so the file opens after all.
                if (late) failure = null
                late = false
            }
            "opened" -> {
                title = message.optString("title").ifEmpty { null }
                outline = message.getJSONArray("outline").objects().map { OutlineItem(it.getString("id"), it.getString("title"), it.getInt("level")) }
                notes = message.getJSONArray("notes").let { list -> List(list.length()) { list.getString(it) } }
                val able = message.getJSONObject("can")
                can = Abilities(
                    search = able.optBoolean("search"), textSize = able.optBoolean("textSize"), reflow = able.optBoolean("reflow"),
                    edit = able.optBoolean("edit") && !doc.inArchive, print = kind !in setOf("ebook", "database", "comic", "bytes"),
                )
                ready = true
                opening = SystemClock.elapsedRealtime()
                if (editing) tell("edit", "on" to true)
            }
            "failed" -> {
                val reason = when (message.getString("reason")) {
                    "password" -> Failure.Password
                    "unsupported" -> Failure.Unsupported
                    "too-big" -> Failure.TooBig
                    "empty" -> Failure.Empty
                    else -> Failure.Damaged
                }
                asksPassword = message.optBoolean("unlock")
                failure = reason to message.getString("detail")
            }
            "place" -> place = Place(message.getString("label"), message.optDouble("fraction", 0.0).toFloat(), message.getInt("index"), message.getInt("count"))
            "found" -> found = Found(message.getInt("current"), message.getInt("count"))
            "tap" -> if (!editing) controls = !controls
            "link" -> follow(message.getString("url"))
            "dirty" -> {
                dirty = message.getBoolean("dirty") || brought
                asideIsNew = false
            }
            "printable" -> printable?.complete(Unit)
            "saved" -> saving?.takeIf { it.id == message.getInt("id") }?.run {
                parts.write(Base64.decode(message.getString("part"), Base64.DEFAULT))
                if (message.getBoolean("last")) done.complete(parts.toByteArray())
            }
            "saveFailed" -> saving?.takeIf { it.id == message.getInt("id") }?.done?.completeExceptionally(IOException("The page couldn't write the file."))
        }
    }

    private fun tell(type: String, vararg fields: Pair<String, Any?>) {
        val message = JSONObject().put("type", type)
        for ((key, value) in fields) message.put(key, value)
        web?.evaluateJavascript("window.octavo.receive(${JSONObject.quote(message.toString())})", null)
    }

    override fun unlock(password: String) {
        failure = null
        // The page has to be on screen again before it can lay itself out. Work posted to a view waits for that.
        web?.post { tell("unlock", "password" to password) }
    }

    override fun find(query: String) = tell("find", "query" to query)
    override fun findStep(by: Int) = tell("findStep", "by" to by)
    override fun goTo(item: OutlineItem) = tell("goTo", "id" to item.id)
    override fun goToIndex(index: Int) = tell("goToIndex", "index" to index)

    override fun changeEditing(on: Boolean) {
        super.changeEditing(on)
        tell("edit", "on" to on)
    }

    override suspend fun save(to: File) {
        // Without changes, or before the page has them again, the file is the answer.
        if (!dirty || !ready) return withContext(Dispatchers.IO) { source!!.copyTo(to, overwrite = true); Unit }
        val bytes = oneAtATime.withLock {
            val now = Saving(++saves, CompletableDeferred())
            saving = now
            tell("save", "id" to now.id)
            try { withTimeout(60_000) { now.done.await() } } finally { saving = null }
        }
        withContext(Dispatchers.IO) { to.writeBytes(bytes) }
    }

    override suspend fun print(activity: Activity) {
        // The page first lays out what isn't on screen: the rest of a sheet, or every slide.
        val laidOut = CompletableDeferred<Unit>()
        printable = laidOut
        tell("print")
        withTimeout(30_000) { laidOut.await() }
        val manager = activity.getSystemService(PrintManager::class.java)
        web?.let { manager.print(doc.name, it.createPrintDocumentAdapter(doc.name), PrintAttributes.Builder().build()) }
    }

    /** What is on screen between the floating controls, starting where the page starts. */
    override suspend fun cover(width: Int): Bitmap? {
        val view = web?.takeIf { it.width > 0 && it.height > 0 } ?: return null
        val edge = 8 * view.resources.displayMetrics.density
        val scale = width / (view.width - 2 * edge)
        val height = minOf(view.height - covered, (view.width - 2 * edge) * 1.4f)
        return Bitmap.createBitmap(width, (height * scale).toInt().coerceAtLeast(1), Bitmap.Config.ARGB_8888).also {
            val canvas = Canvas(it)
            canvas.drawColor(paper)
            canvas.scale(scale, scale)
            canvas.translate(-view.scrollX - edge, -view.scrollY - covered)
            view.draw(canvas)
        }
    }

    override fun close() {
        closed = true
        web?.destroy()
        web = null
    }

    @Composable
    override fun Content(padding: PaddingValues) {
        val colors = MaterialTheme.colorScheme
        val density = LocalDensity.current
        val dark = isDark(settings)
        val theme = JSONObject()
            .put("dark", dark)
            .put("canvas", colors.canvas.css()).put("surface", colors.surface.css())
            .put("ink", colors.onSurface.css()).put("ink2", colors.onSurfaceVariant.css()).put("accent", colors.primary.css())
            .put("top", padding.calculateTopPadding().value).put("bottom", padding.calculateBottomPadding().value)
            .put("textScale", density.fontScale.toDouble())
        covered = with(density) { padding.calculateTopPadding().toPx() }
        paper = colors.surface.toArgb()
        val options = JSONObject().put("reflow", settings.reflow).put("textSize", settings.textSize.toDouble())

        LaunchedEffect(pageReady, theme.toString()) {
            if (!pageReady) return@LaunchedEffect
            if (opened) tell("theme", "theme" to theme)
            else {
                opened = true
                tell("open", "url" to "document", "name" to doc.name, "kind" to kind, "theme" to theme, "options" to options, "fraction" to (place?.fraction ?: doc.fraction).toDouble())
            }
        }
        LaunchedEffect(web) {
            // This waits until the app is on screen, so a page ended in the background doesn't come back there to be ended again.
            if (web == null && failure == null && !closed) web = createWebView()
            delay(30_000)
            if (web != null && !pageReady) {
                late = true
                failure = Failure.Damaged to "This file is taking too long to open. You can wait, or close it and open it again. If that doesn't help, update “Android System WebView” in the Play Store."
            }
        }
        LaunchedEffect(options.toString()) { if (opened) tell("options", "options" to options) }
        web?.let { view -> AndroidView({ view.also { (it.parent as? ViewGroup)?.removeView(it) } }, Modifier.fillMaxSize().then(if (editing) Modifier.imePadding() else Modifier)) }
    }

    private fun Color.css() = "#%06X".format(toArgb() and 0xFFFFFF)

    private fun JSONArray.objects() = List(length()) { getJSONObject(it) }

    private companion object {
        val TYPES = mapOf("html" to "text/html", "js" to "text/javascript", "css" to "text/css", "wasm" to "application/wasm", "woff2" to "font/woff2", "json" to "application/json")
    }
}
