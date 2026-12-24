package io.github.kreatzzz.octavo.ui

import androidx.annotation.DrawableRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.IconToggleButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue

/** One line of a contents page: the name, a row of dots, and the place. A quieter line can follow. */
@Composable
fun Leader(name: String, place: String, under: String, modifier: Modifier = Modifier, strong: Boolean = false) {
    val colors = MaterialTheme.colorScheme
    var line by remember { mutableStateOf<TextLayoutResult?>(null) }
    val dots = colors.outlineVariant
    Column(modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, Arrangement.spacedBy(3.dp)) {
        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(
                name,
                Modifier.weight(1f).drawBehind {
                    // The dots run from the end of the name's last line to the place, on its baseline.
                    val text = line ?: return@drawBehind
                    if (place.isEmpty()) return@drawBehind
                    val last = text.lineCount - 1
                    val y = text.getLineBaseline(last) - 1.dp.toPx()
                    val step = 6.dp.toPx()
                    var x = size.width
                    while (x > text.getLineRight(last) + 10.dp.toPx()) {
                        drawCircle(dots, 1.dp.toPx(), Offset(x, y))
                        x -= step
                    }
                },
                color = if (strong) colors.primary else colors.onSurface,
                style = MaterialTheme.typography.bodyLarge,
                onTextLayout = { line = it },
            )
            if (place.isNotEmpty()) Text(place, Modifier.widthIn(max = 140.dp), color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodyLarge.copy(fontFeatureSettings = "tnum"), textAlign = TextAlign.End)
        }
        if (under.isNotEmpty()) Text(under, color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
    }
}

/** Words to tap. Like every button here, its shape tightens when pressed. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun TextButton(onClick: () -> Unit, enabled: Boolean = true, content: @Composable RowScope.() -> Unit) =
    androidx.compose.material3.TextButton(onClick, ButtonDefaults.shapes(), enabled = enabled, content = content)

/** An icon in a toolbar. It has no room for words, so the label is spoken. Its shape tightens when pressed. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun Tool(@DrawableRes icon: Int, label: String, on: Boolean = false, enabled: Boolean = true, onClick: () -> Unit) {
    if (on) IconToggleButton(true, { onClick() }, shapes = IconButtonDefaults.toggleableShapes(), colors = IconButtonDefaults.filledIconToggleButtonColors()) { Icon(painterResource(icon), label) }
    else IconButton(onClick, enabled = enabled, shapes = IconButtonDefaults.shapes()) { Icon(painterResource(icon), label) }
}
