package io.github.kreatzzz.octavo.ui

import android.animation.ValueAnimator
import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibilityScope
import androidx.compose.animation.ContentTransform
import androidx.compose.animation.EnterExitState
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.SeekableTransitionState
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.rememberTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.lerp
import androidx.compose.ui.geometry.toRect
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.toSize
import io.github.kreatzzz.octavo.reader.Reader
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

/** One screen: home when there is no reader. What is opened from it lies one step deeper. */
data class Screen(val reader: Reader?, val depth: Int)

/** Where a screen comes and goes. Parts of it use this to move with it. */
class Scene(private val visibility: AnimatedVisibilityScope, internal val covers: MutableMap<String, Rect>, private val way: State<Float>) {
    /** From 0, gone, to 1, all there. */
    internal val open get() = way.value.coerceIn(0f, 1f)
    val moving get() = visibility.transition.run { isRunning || currentState != targetState }
}

val LocalScene = staticCompositionLocalOf<Scene?> { null }

/**
 * Home and the open documents, and the way between them. A cover grows into its document and shrinks back into its cover.
 *
 * Everything on that way is laid out evenly from 0 to 1. The theme's spring runs along it, or the finger does during a back
 * gesture, so it can be stopped, turned round or taken over anywhere without a jump.
 */
@Composable
fun Screens(front: Screen, beneath: Screen, canGoBack: Boolean, onBack: () -> Unit, onSettled: () -> Unit, content: @Composable (Reader?) -> Unit) {
    val state = remember { SeekableTransitionState(front) }
    val transition = rememberTransition(state, "screens")
    val spring = MaterialTheme.motionScheme.defaultSpatialSpec<Float>()
    val covers = remember { mutableStateMapOf<String, Rect>() }
    var held by remember { mutableStateOf(false) }

    PredictiveBackHandler(canGoBack) { progress ->
        try {
            progress.collect {
                // With animations turned off in Android's settings, nothing moves until the gesture is done.
                if (!ValueAnimator.areAnimatorsEnabled()) return@collect
                held = true
                state.seekTo(it.progress * PULL, beneath)
            }
            onBack()
        } finally {
            held = false
        }
    }
    LaunchedEffect(front, held) {
        if (held) return@LaunchedEffect
        if (state.currentState != front) {
            // A new screen is built and drawn once before it sets off, or the first part of its way would be skipped.
            if (state.targetState == state.currentState) {
                state.seekTo(0f, front)
                repeat(2) { withFrameNanos {} }
            }
            state.animateTo(front, spring)
        }
        else if (state.targetState != front) {
            // The finger changed its mind.
            animate(state.fraction, 0f, animationSpec = spring) { value, _ -> launch { state.seekTo(value.coerceIn(0f, 1f)) } }
            state.snapTo(front)
        }
        onSettled()
    }

    transition.AnimatedContent(
        Modifier.fillMaxSize(),
        // The deeper screen lies on top and does the moving. The other one waits beneath it.
        transitionSpec = { ContentTransform(EnterTransition.None, ExitTransition.None, targetState.depth.toFloat(), null) },
    ) { screen ->
        val way = this.transition.animateFloat({ tween(WAY, easing = LinearEasing) }, "way") { if (it == EnterExitState.Visible) 1f else 0f }
        val scene = remember(this) { Scene(this, covers, way) }
        CompositionLocalProvider(LocalScene provides scene) { content(screen.reader) }
    }
}

/** How much of the way a whole back swipe covers. The rest follows when the finger lifts. */
private const val PULL = 0.3f
private const val WAY = 300

/** Remembers where the cover of a document is, for the document to come out of and go back to. */
@Composable
fun Modifier.coverOf(id: String): Modifier {
    val covers = LocalScene.current?.covers ?: return this
    DisposableEffect(id) { onDispose { covers.remove(id) } }
    return onGloballyPositioned { covers[id] = Rect(it.positionInRoot(), it.size.toSize()) }
}

/**
 * Grows the document out of its cover. `face` is the picture on the cover, `slot` the place in the document that it shows.
 * So the two lie exactly on top of each other all the way, and only the rest of the document is uncovered or cut away.
 *
 * This is one layer that is moved, scaled and clipped. The document isn't laid out or drawn again for it.
 */
@Composable
fun Modifier.documentOf(id: String, face: ImageBitmap?, slot: Density.(Size) -> Rect): Modifier {
    val scene = LocalScene.current ?: return this
    return graphicsLayer {
        val open = scene.open
        if (open == 1f || size.isEmpty()) return@graphicsLayer
        val cover = scene.covers[id]
        if (cover == null) {
            // Its cover is out of sight, or it never had one.
            alpha = (open * 2.5f).coerceAtMost(1f)
            scaleX = 0.9f + 0.1f * open
            scaleY = scaleX
            clip = true
            shape = Cut(size.toRect(), size.width * 0.07f * corner(open))
            return@graphicsLayer
        }
        val now = lerp(cover, size.toRect(), open)
        val from = slot(size)
        val scale = now.width / lerp(from, size.toRect(), open).width
        val corner = lerp(from, size.toRect(), open).topLeft
        transformOrigin = TransformOrigin(0f, 0f)
        scaleX = scale
        scaleY = scale
        translationX = now.left - corner.x * scale
        translationY = now.top - corner.y * scale
        clip = true
        shape = Cut(Rect(corner, now.size / scale), now.width * 0.07f * corner(open) / scale)
        if (face == null) alpha = (open * 2.5f).coerceAtMost(1f)
    }.drawWithContent {
        drawContent()
        val open = scene.open
        if (face == null || open >= 0.4f || id !in scene.covers) return@drawWithContent
        val place = slot(size)
        val scale = maxOf(place.width / face.width, place.height / face.height)
        val whole = IntSize((face.width * scale).roundToInt(), (face.height * scale).roundToInt())
        val left = place.left + (place.width - whole.width) / 2
        drawImage(face, dstOffset = IntOffset(left.roundToInt(), place.top.roundToInt()), dstSize = whole, alpha = 1 - open / 0.4f, filterQuality = FilterQuality.Medium)
    }
}

/** Corners stay in proportion to the width, as on a cover, and straighten as the document meets the edges of the screen. */
private fun corner(open: Float) = ((1 - open) * 10).coerceAtMost(1f)

private data class Cut(val area: Rect, val radius: Float) : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density) = Outline.Rounded(RoundRect(area, CornerRadius(radius)))
}
