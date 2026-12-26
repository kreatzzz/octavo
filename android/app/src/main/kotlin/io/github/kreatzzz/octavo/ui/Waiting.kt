package io.github.kreatzzz.octavo.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularWavyProgressIndicator
import androidx.compose.material3.ContainedLoadingIndicator
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

/**
 * Nothing at first, so quick files open without a flash. Then one sign that stays in place until the wait is over:
 * how much has arrived when that is known, otherwise the loading indicator.
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun Waiting(on: Boolean, modifier: Modifier = Modifier, slow: Boolean = false, amount: (() -> Float)? = null) {
    var time by remember { mutableIntStateOf(0) }
    LaunchedEffect(on) {
        if (!on) return@LaunchedEffect
        time = 0
        delay(300)
        time = 1
        delay(4700)
        time = 2
    }
    val fade = MaterialTheme.motionScheme.defaultEffectsSpec<Float>()
    AnimatedVisibility(on && time > 0, modifier, enter = fadeIn(fade), exit = fadeOut(fade)) {
        Box(contentAlignment = Alignment.Center) {
            val spoken = Modifier.semantics { contentDescription = "Opening" }
            if (amount == null) ContainedLoadingIndicator(spoken)
            else Surface(shape = CircleShape, color = MaterialTheme.colorScheme.surfaceContainerHigh) { CircularWavyProgressIndicator(amount, spoken.padding(8.dp).size(48.dp)) }
            // Hangs below, so its arrival moves nothing.
            if (time > 1) Surface(Modifier.offset(y = if (slow) 100.dp else 56.dp).widthIn(max = 320.dp), shape = RoundedCornerShape(20.dp), color = MaterialTheme.colorScheme.surfaceContainerHigh) {
                Text(if (slow) "This is taking too long. You can wait, or close the file and open it again. If that doesn't help, update “Android System WebView” in the Play Store." else "Still opening. This is a big one.", Modifier.padding(horizontal = 16.dp, vertical = 8.dp), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
            }
        }
    }
}
