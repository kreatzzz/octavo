package io.github.kreatzzz.octavo.ui

import android.animation.ValueAnimator
import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibilityScope
import androidx.compose.animation.BoundsTransform
import androidx.compose.animation.ContentTransform
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExperimentalSharedTransitionApi
import androidx.compose.animation.SharedTransitionLayout
import androidx.compose.animation.SharedTransitionScope
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.SeekableTransitionState
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.rememberTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import io.github.kreatzzz.octavo.reader.Reader
import kotlinx.coroutines.launch

/** One screen: home when there is no reader. What is opened from it lies one step deeper. */
data class Screen(val reader: Reader?, val depth: Int)

/** Where a screen comes and goes. Parts of it use this to move with it. */
class Scene(internal val shared: SharedTransitionScope, internal val visibility: AnimatedVisibilityScope) {
    val moving get() = visibility.transition.run { isRunning || currentState != targetState }
}

val LocalScene = staticCompositionLocalOf<Scene?> { null }

/**
 * Home and the open documents, and the way between them. A cover grows into its document and shrinks back into its cover.
 *
 * Everything on that way is laid out evenly from 0 to 1. The theme's spring runs along it, or the finger does during a back
 * gesture, so it can be stopped, turned round or taken over anywhere without a jump.
 */
@OptIn(ExperimentalSharedTransitionApi::class)
@Composable
fun Screens(front: Screen, beneath: Screen, canGoBack: Boolean, onBack: () -> Unit, onSettled: () -> Unit, content: @Composable (Reader?) -> Unit) {
    val state = remember { SeekableTransitionState(front) }
    val transition = rememberTransition(state, "screens")
    val spring = MaterialTheme.motionScheme.defaultSpatialSpec<Float>()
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
        if (state.currentState != front) state.animateTo(front, spring)
        else if (state.targetState != front) {
            // The finger changed its mind.
            animate(state.fraction, 0f, animationSpec = spring) { value, _ -> launch { state.seekTo(value.coerceIn(0f, 1f)) } }
            state.snapTo(front)
        }
        onSettled()
    }

    SharedTransitionLayout(Modifier.fillMaxSize()) {
        transition.AnimatedContent(
            Modifier.fillMaxSize(),
            transitionSpec = {
                // The deeper screen lies on top. The other one waits beneath it, in full.
                val deeper = targetState.depth >= initialState.depth
                ContentTransform(if (deeper) appear else EnterTransition.None, if (deeper) stay else vanish, targetState.depth.toFloat(), null)
            },
        ) { screen ->
            val scene = remember(this) { Scene(this@SharedTransitionLayout, this) }
            CompositionLocalProvider(LocalScene provides scene) { content(screen.reader) }
        }
    }
}

/** How much of the way a whole back swipe covers. The rest follows when the finger lifts. */
private const val PULL = 0.3f
private const val WAY = 300

/** Runs from one point on the way to another, in percent. */
private fun <T> part(from: Int, to: Int) = tween<T>((to - from) * WAY / 100, from * WAY / 100, LinearEasing)

private val appear = fadeIn(part(0, 40))
private val vanish = fadeOut(part(50, 95))
/** Waits in full until the other one has covered it. */
private val stay = fadeOut(part(99, 100))
@OptIn(ExperimentalSharedTransitionApi::class)
private val straight = BoundsTransform { _, _ -> part(0, 100) }

/** A cover at home and the document behind it are one thing in two sizes. */
@OptIn(ExperimentalSharedTransitionApi::class)
@Composable
fun Modifier.coverOf(id: String): Modifier = sameThing(id, false)

@OptIn(ExperimentalSharedTransitionApi::class)
@Composable
fun Modifier.documentOf(id: String): Modifier = sameThing(id, true)

@OptIn(ExperimentalSharedTransitionApi::class)
@Composable
private fun Modifier.sameThing(id: String, whole: Boolean): Modifier {
    val scene = LocalScene.current ?: return this
    val full = LocalWindowInfo.current.containerSize.width.toFloat()
    val clip = remember(full) { Rounded(full) }
    return with(scene.shared) {
        sharedBounds(
            rememberSharedContentState(id), scene.visibility,
            enter = if (whole) appear else EnterTransition.None,
            exit = if (whole) vanish else stay,
            boundsTransform = straight,
            resizeMode = SharedTransitionScope.ResizeMode.scaleToBounds(ContentScale.FillWidth, Alignment.TopCenter),
            clipInOverlayDuringTransition = clip,
            zIndexInOverlay = if (whole) 1f else 0f,
        )
    }
}

/** Corners in proportion to the width, as on a cover, that straighten as the document meets the edges of the screen. */
@OptIn(ExperimentalSharedTransitionApi::class)
private class Rounded(private val full: Float) : SharedTransitionScope.OverlayClip {
    private val path = Path()
    override fun getClipPath(sharedContentState: SharedTransitionScope.SharedContentState, bounds: Rect, layoutDirection: LayoutDirection, density: Density): Path {
        val radius = bounds.width * 0.07f * ((1 - bounds.width / full) * 10).coerceIn(0f, 1f)
        path.rewind()
        path.addRoundRect(RoundRect(bounds, CornerRadius(radius)))
        return path
    }
}
