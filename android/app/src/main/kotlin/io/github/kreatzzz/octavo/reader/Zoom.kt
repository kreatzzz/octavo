package io.github.kreatzzz.octavo.reader

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationState
import androidx.compose.animation.core.VectorConverter
import androidx.compose.animation.core.animateDecay
import androidx.compose.animation.core.spring
import androidx.compose.animation.splineBasedDecay
import androidx.compose.foundation.OverscrollEffect
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculateCentroidSize
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.input.pointer.util.addPointerInputChange
import androidx.compose.ui.unit.Velocity
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlin.math.abs

/** Pan and zoom over a surface of any size. `x` and `y` are how far the view has moved over the scaled content. */
class ZoomState(val maxScale: Float = 8f) {
    var scale by mutableFloatStateOf(1f)
        private set
    var x by mutableFloatStateOf(0f)
        private set
    var y by mutableFloatStateOf(0f)
        private set
    var view by mutableStateOf(Size.Zero)
    var content by mutableStateOf(Size.Zero)
    /** Space above and below the content that it can scroll into, so nothing hides behind the controls for good. */
    var top by mutableFloatStateOf(0f)
    var bottom by mutableFloatStateOf(0f)
    /** Pictures sit in the middle when they are smaller than the screen. Pages start at the top. */
    var centered = false
    var moving by mutableStateOf(false)
        private set
    private var job: Job? = null

    private val rangeX get() = if (content.width * scale <= view.width) ((content.width * scale - view.width) / 2).let { it..it } else 0f..content.width * scale - view.width
    private val rangeY: ClosedFloatingPointRange<Float>
        get() {
            val height = content.height * scale
            if (centered && height <= view.height) return ((height - view.height) / 2).let { it..it }
            return -top..maxOf(-top, height + bottom - view.height)
        }

    val progress get() = rangeY.let { if (it.endInclusive - it.start < 1) 1f else ((y - it.start) / (it.endInclusive - it.start)).coerceIn(0f, 1f) }

    fun moveTo(x: Float = this.x, y: Float = this.y) {
        this.x = x.coerceIn(rangeX)
        this.y = y.coerceIn(rangeY)
    }

    fun settle() = moveTo()

    fun zoomBy(factor: Float, at: Offset) {
        val next = (scale * factor).coerceIn(1f, maxScale)
        val ratio = next / scale
        scale = next
        moveTo((x + at.x) * ratio - at.x, (y + at.y) * ratio - at.y)
    }

    fun stop() {
        job?.cancel()
        moving = false
    }

    private fun run(scope: CoroutineScope, block: suspend () -> Unit) {
        job?.cancel()
        moving = true
        job = scope.launch {
            block()
            moving = false
        }
    }

    fun animateTo(scope: CoroutineScope, scale: Float, at: Offset) = run(scope) {
        Animatable(this.scale).animateTo(scale, spring(stiffness = 500f)) { zoomBy(value / this@ZoomState.scale, at) }
    }

    fun animateScroll(scope: CoroutineScope, y: Float) = run(scope) {
        Animatable(this.y).animateTo(y.coerceIn(rangeY), spring(stiffness = 400f)) { moveTo(y = value) }
    }

    /** One finger moves, two fingers move and zoom, letting go keeps the speed. */
    suspend fun PointerInputScope.gestures(stretch: OverscrollEffect?, oneFinger: () -> Boolean = { true }) = coroutineScope {
        val decay = splineBasedDecay<Offset>(this@gestures)
        /** Moves by what the finger or a fling asks for, and says how much of it there was room for. */
        fun drag(by: Offset): Offset {
            val before = Offset(x, y)
            moveTo(x - by.x, y - by.y)
            return before - Offset(x, y)
        }
        /** Only the ways the content can scroll have ends to stretch. */
        fun along(way: Offset) = Offset(if (rangeX.run { endInclusive - start } > 1) way.x else 0f, if (rangeY.run { endInclusive - start } > 1) way.y else 0f)
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false)
            stop()
            val speed = VelocityTracker()
            speed.addPointerInputChange(down)
            var past = false
            var travelled = Offset.Zero
            var pinched = false
            while (true) {
                val event = awaitPointerEvent()
                if (event.changes.none { it.pressed }) break
                // Something above, such as a text selection, has taken this touch.
                if (event.changes.any { it.isConsumed }) {
                    moving = false
                    return@awaitEachGesture
                }
                val fingers = event.changes.count { it.pressed }
                if (fingers < 2 && !oneFinger() && !pinched) continue
                val pan = event.calculatePan()
                val zoom = event.calculateZoom()
                travelled += pan
                if (!past) past = travelled.getDistance() > viewConfiguration.touchSlop || abs(1 - zoom) * event.calculateCentroidSize(false) > viewConfiguration.touchSlop / 2
                if (!past) continue
                moving = true
                if (fingers > 1) {
                    if (!pinched) speed.resetTracking()
                    pinched = true
                    zoomBy(zoom, event.calculateCentroid(useCurrent = false))
                } else event.changes.first { it.pressed }.let(speed::addPointerInputChange)
                if (stretch == null || fingers > 1) drag(pan) else stretch.applyToScroll(along(pan), NestedScrollSource.UserInput, ::drag)
                event.changes.forEach { if (it.positionChanged()) it.consume() }
            }
            if (!past) {
                moving = false
                return@awaitEachGesture
            }
            val velocity = if (pinched) Offset.Zero else speed.calculateVelocity().let { Offset(it.x, it.y) }
            run(this@coroutineScope) {
                suspend fun fling(from: Velocity): Velocity {
                    var last = Offset.Zero
                    var left = Offset.Zero
                    AnimationState(Offset.VectorConverter, Offset.Zero, Offset(from.x, from.y)).animateDecay(decay) {
                        val moved = drag(value - last)
                        // What speed is left at the end goes into the stretch.
                        if (moved == Offset.Zero && value != last) {
                            left = this.velocity
                            cancelAnimation()
                        }
                        last = value
                    }
                    return from - Velocity(left.x, left.y)
                }
                val from = along(velocity).let { Velocity(it.x, it.y) }
                if (stretch == null) fling(from) else stretch.applyToFling(from, ::fling)
            }
        }
    }
}
