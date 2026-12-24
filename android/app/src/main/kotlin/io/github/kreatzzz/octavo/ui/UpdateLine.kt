package io.github.kreatzzz.octavo.ui

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.LinearWavyProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import io.github.kreatzzz.octavo.Step
import io.github.kreatzzz.octavo.Updater

/** Says that there is a new version, and what happens next. Shows nothing when there is nothing to say. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun UpdateLine(updater: Updater, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val update = updater.update
    val step = updater.step
    val name = "Octavo ${update?.version}"
    Column(modifier.fillMaxWidth(), Arrangement.spacedBy(8.dp)) {
        when (step) {
            Step.Quiet -> Unit
            Step.Checking -> Words("Looking for a new version")
            Step.Newest -> Words("This is the newest version.")
            Step.Offered -> WithButton("$name is out. ${update?.notes.orEmpty()}".trim(), "Update", updater::download)
            is Step.Loading -> {
                WithButton("Downloading $name, ${(step.fraction * 100).toInt()}%", "Stop", updater::stop, quiet = true)
                LinearWavyProgressIndicator({ step.fraction }, Modifier.fillMaxWidth())
            }
            Step.Ready -> WithButton("$name is ready. Octavo closes while Android installs it. Open it again after that: your files and places stay.", "Install", updater::install)
            Step.NeedsLeave -> WithButton("Android asks once if Octavo may install its own updates. Turn on “Allow from this source”, then come back here.", "Open settings", {
                context.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}")))
            })
            is Step.Trouble -> WithButton(step.text, "Try again", { if (update == null) updater.check(asked = true) else updater.download() }, bad = true)
        }
    }
}

@Composable
private fun Words(text: String, modifier: Modifier = Modifier, bad: Boolean = false) =
    Text(text, modifier, color = if (bad) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun WithButton(text: String, label: String, run: () -> Unit, quiet: Boolean = false, bad: Boolean = false) =
    Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
        Words(text, Modifier.weight(1f), bad)
        if (quiet) TextButton(run) { Text(label) } else FilledTonalButton(run, ButtonDefaults.shapes()) { Text(label) }
    }
