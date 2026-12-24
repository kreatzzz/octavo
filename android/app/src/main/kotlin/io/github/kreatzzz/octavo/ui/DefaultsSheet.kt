package io.github.kreatzzz.octavo.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import io.github.kreatzzz.octavo.Defaults
import io.github.kreatzzz.octavo.FileType
import io.github.kreatzzz.octavo.Opener
import kotlinx.coroutines.launch

/** What opens each kind of file on this phone, and the way to change it. Android does the asking. */
@Composable
fun DefaultsSheet(defaults: Defaults, onClose: () -> Unit) = Sheet(onClose, tall = true) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var picked by remember { mutableStateOf<FileType?>(null) }
    var visits by remember { mutableIntStateOf(0) }
    LifecycleResumeEffect(Unit) {
        visits++
        onPauseOrDispose {}
    }
    LaunchedEffect(visits, defaults.arrived) { defaults.refresh() }

    /** The next type of the same kind that Octavo doesn't open yet. */
    fun next(types: List<FileType>) = types.firstOrNull { defaults.openers[it]?.app == null } ?: types.firstOrNull { !defaults.isOurs(defaults.openers[it]) }

    Column(Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding().padding(bottom = 16.dp)) {
        Text("Open files with Octavo", Modifier.padding(horizontal = 24.dp), style = MaterialTheme.typography.headlineSmall)
        Text(
            "Android asks which app should open each type of file, and remembers it when you pick “Always”. Tap a kind to be asked now.",
            Modifier.padding(horizontal = 24.dp, vertical = 12.dp), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium,
        )
        if (defaults.openers.isNotEmpty()) for ((name, types) in defaults.kinds) {
            val done = types.all { defaults.isOurs(defaults.openers[it]) }
            Column(
                Modifier.fillMaxWidth().clickable(onClickLabel = "Change what opens it") { defaults.arrived = null; picked = next(types) ?: types.first() }.padding(horizontal = 24.dp, vertical = 11.dp),
                Arrangement.spacedBy(2.dp),
            ) {
                Text(name, style = MaterialTheme.typography.bodyLarge)
                Text(
                    types.groupBy { defaults.openers.getValue(it).name ?: "Not chosen" }.entries.joinToString(". ") { (who, which) -> "$who: ${which.joinToString(", ") { it.ending }}" },
                    color = if (done) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium,
                )
            }
        }
        Text("For any other type, Android asks the first time you open one.", Modifier.padding(horizontal = 24.dp, vertical = 12.dp), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
    }

    fun ask(type: FileType) {
        picked = null
        defaults.arrived = null
        scope.launch { defaults.choose(type, context) }
    }
    val arrived = defaults.arrived
    val type = picked
    if (arrived != null) {
        val (kind, types) = defaults.kinds.first { arrived in it.second }
        // The answer is read back from Android. "Just once" brings the sample here too.
        if (defaults.openers.isNotEmpty()) if (defaults.isOurs(defaults.openers[arrived])) {
            val more = next(types)
            Question(
                "Octavo opens ${arrived.ending} files now", if (more == null) "They go straight to Octavo from any app." else "$kind files also come as ${more.ending}. Android asks about those separately.",
                if (more == null) null else "Go on with ${more.ending}", { more?.let { if (defaults.openers[it]?.app == null) ask(it) else { defaults.arrived = null; picked = it } } }, if (more == null) "Done" else "Not now",
            ) { defaults.arrived = null }
        } else Question("That was for once", "Android will ask again for the next ${arrived.ending} file. To stop that, pick Octavo and then “Always”.", "Ask again", { ask(arrived) }) { defaults.arrived = null }
    } else if (type != null) {
        val opener = defaults.openers[type] ?: Opener(null)
        when {
            opener.app == null -> Question("${type.ending} files", "Android asks next. Pick Octavo, then “Always”.", "Go on", { ask(type) }) { picked = null }
            else -> {
                val ours = defaults.isOurs(opener)
                Question(
                    "${opener.name} opens ${type.ending} files",
                    if (ours) "To change that, tap “Clear default preferences” on the page that opens next. Android then asks again, for every type Octavo opens."
                    else "To change that, tap “Clear default preferences” on ${opener.name}’s page, which opens next. Then come back and tap here again.",
                    "Open the page", { picked = null; defaults.showSettings(opener.app, context) },
                ) { picked = null }
            }
        }
    }
}

@Composable
private fun Question(title: String, text: String, yes: String?, onYes: () -> Unit, no: String = "Cancel", onClose: () -> Unit) = AlertDialog(
    onClose, title = { Text(title) }, text = { Text(text) },
    confirmButton = { if (yes != null) TextButton(onYes) { Text(yes) } else TextButton(onClose) { Text(no) } },
    dismissButton = { if (yes != null) TextButton(onClose) { Text(no) } },
)

/** Said once on the home page. After that it lives in the settings. */
@Composable
fun DefaultsLine(onChoose: () -> Unit, onClose: () -> Unit) = Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
    Text("Your files can open with Octavo straight away.", Modifier.weight(1f), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
    TextButton(onChoose) { Text("Choose") }
    TextButton(onClose) { Text("Not now") }
}
