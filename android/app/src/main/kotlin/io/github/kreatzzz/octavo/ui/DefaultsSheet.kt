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
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import io.github.kreatzzz.octavo.Defaults
import io.github.kreatzzz.octavo.FileType
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.launch

/** Where someone is in making Octavo open a type of file. */
private sealed interface Stage {
    val type: FileType
    /** `top` is the name of another app that has to be moved out of the way first. */
    data class Before(override val type: FileType, val top: String?) : Stage
    /** Android's question is up. `again` when it is the second one. */
    data class Asking(override val type: FileType, val again: Boolean, val top: String?) : Stage
    data class Done(override val type: FileType) : Stage
    data class NotYet(override val type: FileType) : Stage
    /** Another app has it, or Octavo does and may be let go. `step` when it was given to that app only to be cleared. */
    data class Taken(override val type: FileType, val step: Boolean = false) : Stage
}

/**
 * What opens each kind of file on this phone, and the way to change it. Android does the asking.
 *
 * When another app opened such a file before, Android puts that app on top with "Just once" and "Always", and lists the others
 * below it, where a tap opens them at once without offering "Always". Up to Android 12 that tap brings Octavo to the top, so
 * Octavo asks a second time by itself. Since Android 13 it doesn't (see `Defaults.onTop`). There the only way is to choose
 * "Always" for the app on top, clear that in its settings, and be asked afresh.
 */
@Composable
fun DefaultsSheet(defaults: Defaults, onClose: () -> Unit) = Sheet(onClose) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val scroll = rememberScrollState()
    var stage by remember { mutableStateOf<Stage?>(null) }
    /** Its settings page is open. */
    var clearing by remember { mutableStateOf<FileType?>(null) }
    /** Android's question has come up since the last time it was asked for. */
    var asked by remember { mutableStateOf(false) }

    fun before(type: FileType) { stage = Stage.Before(type, defaults.onTop(type)?.name) }
    fun ask(type: FileType, again: Boolean = false, top: String? = null) {
        stage = Stage.Asking(type, again, top)
        asked = false
        scope.launch { scroll.scrollTo(0); defaults.choose(type, context) }
    }
    LifecycleResumeEffect(Unit) {
        // Back without a file: another app was picked, or none. A file may get here before this does, and lead to the next question.
        val back = (stage as? Stage.Asking)?.takeIf { asked && defaults.arrived == null }
        if (back != null) stage = null
        val was = clearing.also { clearing = null }
        scope.launch {
            defaults.refresh()
            if (was != null && defaults.openers[was]?.app == null) before(was)
            if (back?.top != null && defaults.openers[back.type]?.app != null) stage = Stage.Taken(back.type, step = true)
        }
        onPauseOrDispose { asked = true }
    }
    LaunchedEffect(Unit) {
        snapshotFlow { defaults.arrived }.filterNotNull().collect { type ->
            // What was answered is read back from Android.
            defaults.refresh()
            val now = stage
            if (defaults.isOurs(defaults.openers[type])) stage = Stage.Done(type)
            else if (defaults.onTop(type) != null) before(type)
            else if (now is Stage.Asking && !now.again) ask(type, again = true)
            else stage = Stage.NotYet(type)
            defaults.arrived = null
        }
    }

    /** The next type of the same kind that Octavo doesn't open yet. */
    fun next(types: List<FileType>) = types.firstOrNull { defaults.openers[it]?.app == null } ?: types.firstOrNull { !defaults.isOurs(defaults.openers[it]) }
    fun start(type: FileType) { if (defaults.openers[type]?.app == null) before(type) else stage = Stage.Taken(type) }

    Column(Modifier.verticalScroll(scroll).navigationBarsPadding().padding(bottom = 16.dp)) {
        // Stays readable above Android's question, which covers the lower half.
        val asking = stage as? Stage.Asking
        Text(if (asking == null) "Open files with Octavo" else if (asking.top != null) "Tap “Always” for ${asking.top}" else if (asking.again) "Last step: tap “Always”" else "Tap Octavo, then “Always”", Modifier.padding(horizontal = 24.dp), style = MaterialTheme.typography.headlineSmall)
        Text(
            if (asking == null) "Tap a kind of file to have it open in Octavo. Android will ask you to confirm."
            else if (asking.top != null) "Then come straight back to Octavo."
            else if (asking.again) "Octavo is at the top now."
            else "If Octavo is already at the top, just tap “Always”.",
            Modifier.padding(horizontal = 24.dp, vertical = 12.dp), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium,
        )
        if (defaults.openers.isNotEmpty()) for ((name, types) in defaults.kinds) {
            val done = types.all { defaults.isOurs(defaults.openers[it]) }
            Column(
                Modifier.fillMaxWidth().clickable(onClickLabel = "Change what opens it") { start(next(types) ?: types.first()) }.padding(horizontal = 24.dp, vertical = 11.dp),
                Arrangement.spacedBy(2.dp),
            ) {
                Text(name, style = MaterialTheme.typography.bodyLarge)
                val said = types.groupBy { defaults.openers.getValue(it).name }.entries.joinToString(". ") { (who, which) ->
                    (if (who == null) "Android asks each time" else "Opens in $who") + if (types.size > 1) ": ${which.joinToString(", ") { it.ending }}" else ""
                }
                Text(said, color = if (done) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
            }
        }
        Text("For any other kind of file, Android asks the first time you open one.", Modifier.padding(horizontal = 24.dp, vertical = 12.dp), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
    }

    val close = { stage = null }
    when (val now = stage) {
        null, is Stage.Asking -> Unit
        is Stage.Before -> Question(
            "Open ${now.type.files} with Octavo",
            if (now.top == null) "Android asks next.\n\n1. Tap Octavo.\n2. Tap “Always”."
            else "You opened such a file with ${now.top} before. Since then Android offers “Always” only for ${now.top}. Three steps change that:\n\n" +
                "1. Android asks next. Tap “Always” for ${now.top}, and come straight back when it opens.\n2. Clear that choice on the page Octavo takes you to.\n3. Android asks again. Tap Octavo, then “Always”.",
            "Continue", { ask(now.type, top = now.top) }, onClose = close,
        )
        is Stage.Done -> {
            val (kind, types) = defaults.kinds.first { now.type in it.second }
            val more = next(types)
            if (more == null) Question("Octavo now opens ${now.type.files}", "Tap one in any app and it opens here.", null, close, "Done", close)
            else Question("Octavo now opens ${now.type.files}", "$kind files can also end in .${more.ending}. Android asks about those separately.", "Do .${more.ending} too", { start(more) }, "Not now", close)
        }
        is Stage.NotYet -> Question("Not set yet", "Android opened Octavo just this once. Try again, and tap “Always” when Android asks.", "Try again", { ask(now.type) }, onClose = close)
        is Stage.Taken -> {
            val opener = defaults.openers[now.type]
            val name = opener?.name.orEmpty()
            if (now.step) Question(
                "Now clear that choice",
                "Android’s settings for $name open next. Tap “Clear default preferences”. Some phones call it “Clear defaults”. Then come back here for the last step.",
                "Open settings", { stage = null; opener?.app?.let { clearing = now.type; defaults.showSettings(it, context) } }, onClose = close,
            )
            else Question(
                "${now.type.files.replaceFirstChar(Char::uppercase)} open in $name",
                if (defaults.isOurs(opener)) "To stop that, tap “Clear default preferences” on the settings page that opens next. Some phones call it “Clear defaults”. It counts for every kind of file Octavo opens."
                else "Only you can change that, in Android’s settings. On the page for $name that opens next, tap “Clear default preferences”. Some phones call it “Clear defaults”. Then come back here.",
                "Open settings", { stage = null; opener?.app?.let { clearing = now.type.takeUnless { defaults.isOurs(opener) }; defaults.showSettings(it, context) } }, onClose = close,
            )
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
    Text("Want your files to open in Octavo by default?", Modifier.weight(1f), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
    TextButton(onChoose) { Text("Set up") }
    TextButton(onClose) { Text("Not now") }
}
