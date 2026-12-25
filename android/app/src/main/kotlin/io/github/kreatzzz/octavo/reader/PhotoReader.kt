package io.github.kreatzzz.octavo.reader

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BitmapRegionDecoder
import android.graphics.ImageDecoder
import android.graphics.Rect
import android.graphics.drawable.AnimatedImageDrawable
import android.graphics.drawable.Drawable
import android.widget.ImageView
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.overscroll
import androidx.compose.foundation.rememberOverscrollEffect
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.toSize
import androidx.compose.ui.viewinterop.AndroidView
import androidx.print.PrintHelper
import io.github.kreatzzz.octavo.OpenDoc
import io.github.kreatzzz.octavo.canvas
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlin.math.roundToInt

/** Pictures Android can decode itself. Big ones show a reduced picture first, then sharp detail for the part in view. */
class PhotoReader(doc: OpenDoc) : Reader(doc) {
    private var picture by mutableStateOf<Bitmap?>(null)
    private var moving by mutableStateOf<Drawable?>(null)
    private var full = IntSize.Zero
    private var regions: BitmapRegionDecoder? = null
    private val zoom = ZoomState(24f).apply { centered = true }

    private suspend fun load() = withContext(Dispatchers.IO) {
        val file = doc.file!!
        try {
            var turned = false
            val drawable = ImageDecoder.decodeDrawable(ImageDecoder.createSource(file)) { decoder, info, _ ->
                full = IntSize(info.size.width, info.size.height)
                var sample = 1
                while (full.width / sample > MAX_SIDE || full.height / sample > MAX_SIDE) sample *= 2
                decoder.setTargetSampleSize(sample)
                decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            }
            if (drawable is AnimatedImageDrawable) moving = drawable.apply { start() }
            else {
                val bitmap = (drawable as android.graphics.drawable.BitmapDrawable).bitmap
                picture = bitmap
                if (full.width > bitmap.width) {
                    // Region decoding ignores a photo's rotation, so it only sharpens photos stored upright.
                    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                    BitmapFactory.decodeFile(file.path, bounds)
                    turned = bounds.outWidth != full.width || androidx.exifinterface.media.ExifInterface(file).rotationDegrees != 0
                    if (!turned) regions = runCatching { @Suppress("DEPRECATION") BitmapRegionDecoder.newInstance(file.path, false) }.getOrNull()
                }
                can = Abilities(print = true)
            }
            ready = true
        } catch (error: Exception) {
            failure = Failure.Damaged to "This picture is damaged, or uses a format this phone can't read."
        } catch (error: OutOfMemoryError) {
            failure = Failure.TooBig to "This picture is too big for this phone's memory."
        }
    }

    override suspend fun print(activity: Activity) {
        picture?.let { PrintHelper(activity).apply { scaleMode = PrintHelper.SCALE_MODE_FIT }.printBitmap(doc.name, it) }
    }

    override suspend fun cover(width: Int): Bitmap? = picture?.let {
        withContext(Dispatchers.Default) { Bitmap.createScaledBitmap(it, width, (it.height.toLong() * width / it.width).toInt().coerceIn(1, width * 3), true) }
    }

    override fun close() {
        regions?.recycle()
        regions = null
    }

    private class Detail(val bitmap: Bitmap, val area: Rect)

    @Composable
    override fun Content(padding: PaddingValues) {
        LaunchedEffect(Unit) { if (!ready) load() }
        val scope = rememberCoroutineScope()
        val stretch = rememberOverscrollEffect()
        val background = Modifier.fillMaxSize().background(MaterialTheme.colorScheme.canvas)
        val taps = Modifier.pointerInput(Unit) {
            detectTapGestures(
                onTap = { controls = !controls },
                onDoubleTap = { zoom.animateTo(scope, if (zoom.scale > 1.2f) 1f else 2.5f, it) },
            )
        }
        moving?.let { drawable ->
            AndroidView({ ImageView(it).apply { setImageDrawable(drawable); contentDescription = doc.name } }, background.then(taps))
            return
        }
        val bitmap = picture ?: return Canvas(background) {}
        var detail by androidx.compose.runtime.remember { mutableStateOf<Detail?>(null) }
        val image = androidx.compose.runtime.remember(bitmap) { bitmap.asImageBitmap() }
        // How many screen pixels one pixel of the full picture takes at zoom 1.
        val fit = if (zoom.view == Size.Zero) 1f else minOf(zoom.view.width / full.width, zoom.view.height / full.height)
        LaunchedEffect(zoom.view, full) {
            zoom.content = Size(full.width * fit, full.height * fit)
            zoom.settle()
        }
        LaunchedEffect(zoom.scale, zoom.x, zoom.y, zoom.moving) {
            val decoder = regions ?: return@LaunchedEffect
            if (zoom.moving || zoom.scale * fit * full.width <= bitmap.width) return@LaunchedEffect
            delay(120)
            val unit = zoom.scale * fit
            val area = Rect(
                (zoom.x / unit).toInt().coerceIn(0, full.width - 1), (zoom.y / unit).toInt().coerceIn(0, full.height - 1),
                ((zoom.x + zoom.view.width) / unit).roundToInt().coerceIn(1, full.width), ((zoom.y + zoom.view.height) / unit).roundToInt().coerceIn(1, full.height),
            )
            if (area.isEmpty) return@LaunchedEffect
            withContext(Dispatchers.IO) {
                var sample = 1
                while (sample * 2 * unit <= 1f) sample *= 2
                runCatching { decoder.decodeRegion(area, BitmapFactory.Options().apply { inSampleSize = sample }) }.getOrNull()
            }?.let { detail = Detail(it, area) }
        }
        Canvas(
            background.semantics { contentDescription = doc.name }
                .onSizeChanged { zoom.view = it.toSize() }
                .overscroll(stretch)
                .pointerInput(stretch) { with(zoom) { gestures(stretch) } }
                .then(taps)
        ) {
            val unit = zoom.scale * fit
            fun draw(source: androidx.compose.ui.graphics.ImageBitmap, left: Float, top: Float, width: Float, height: Float, smooth: Boolean) = drawImage(
                source,
                dstOffset = IntOffset((left * unit - zoom.x).roundToInt(), (top * unit - zoom.y).roundToInt()),
                dstSize = IntSize((width * unit).roundToInt().coerceAtLeast(1), (height * unit).roundToInt().coerceAtLeast(1)),
                // Very close up, show the actual pixels instead of a blur.
                filterQuality = if (smooth) FilterQuality.Medium else FilterQuality.None,
            )
            draw(image, 0f, 0f, full.width.toFloat(), full.height.toFloat(), unit < 6f)
            detail?.let { draw(it.bitmap.asImageBitmap(), it.area.left.toFloat(), it.area.top.toFloat(), it.area.width().toFloat(), it.area.height().toFloat(), unit < 6f) }
        }
    }

    private companion object { const val MAX_SIDE = 4096 }
}
