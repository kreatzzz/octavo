package io.github.kreatzzz.octavo.ui

import android.text.format.DateUtils
import android.text.format.Formatter
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.layout.WindowInsets
import io.github.kreatzzz.octavo.Entry
import io.github.kreatzzz.octavo.Library
import io.github.kreatzzz.octavo.R
import io.github.kreatzzz.octavo.Settings

/** The contents page: everything opened lately, and where each was left. */
@Composable
fun HomeScreen(library: Library, settings: Settings, message: String?, onPick: () -> Unit, onOpen: (Entry) -> Unit, onShare: (Entry) -> Unit) {
    var choosing by remember { mutableStateOf(false) }
    val kept = library.entries.filter { it.kept }
    val recent = library.entries.filter { !it.kept }
    Scaffold(
        containerColor = MaterialTheme.colorScheme.surface,
        contentWindowInsets = WindowInsets.safeDrawing,
        floatingActionButton = { ExtendedFloatingActionButton(onPick) { Text("Open a file") } },
    ) { inner ->
        Box(Modifier.fillMaxSize(), Alignment.TopCenter) {
            LazyColumn(
                Modifier.widthIn(max = 720.dp).fillMaxSize(),
                contentPadding = PaddingValues(top = inner.calculateTopPadding() + 12.dp, bottom = inner.calculateBottomPadding() + 112.dp),
            ) {
                item {
                    Row(Modifier.fillMaxWidth().padding(start = 24.dp, end = 12.dp, top = 28.dp, bottom = 20.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text("Octavo", Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.displayMedium)
                        Tool(R.drawable.settings, "Settings") { choosing = true }
                    }
                }
                message?.let { item { Text(it, Modifier.padding(horizontal = 24.dp, vertical = 8.dp), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium) } }
                if (library.entries.isEmpty()) item {
                    Column(Modifier.padding(horizontal = 24.dp, vertical = 12.dp), Arrangement.spacedBy(12.dp)) {
                        Text("Documents, sheets, slides, pictures, books, archives, film and music. Files you open are listed here, with the place you stopped.", style = MaterialTheme.typography.bodyLarge)
                        Text("Everything stays on this phone. Octavo has no way to go online.", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
                    }
                }
                if (kept.isNotEmpty()) {
                    item { Section("Kept") }
                    items(kept, { it.id }) { Line(it, library, onOpen, onShare, Modifier.animateItem()) }
                    if (recent.isNotEmpty()) item { Section("Recent") }
                }
                items(recent, { it.id }) { Line(it, library, onOpen, onShare, Modifier.animateItem()) }
            }
        }
    }
    if (choosing) SettingsSheet(settings) { choosing = false }
}

@Composable
private fun Section(name: String) = Text(
    name,
    Modifier.padding(start = 24.dp, top = 24.dp, bottom = 4.dp).semantics { heading() },
    color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium,
)

@Composable
private fun Line(entry: Entry, library: Library, onOpen: (Entry) -> Unit, onShare: (Entry) -> Unit, modifier: Modifier) {
    var menu by remember { mutableStateOf(false) }
    val context = LocalContext.current
    val size = if (entry.size > 0) Formatter.formatShortFileSize(context, entry.size) else null
    val opened = if (System.currentTimeMillis() - entry.opened < DateUtils.MINUTE_IN_MILLIS) "just now" else DateUtils.getRelativeTimeSpanString(entry.opened, System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS, DateUtils.FORMAT_ABBREV_RELATIVE).toString()
    Box(modifier) {
        Leader(
            entry.name, entry.place, listOfNotNull(library.formats.nameOf(entry.kind), size, opened).joinToString(", "),
            Modifier.combinedClickable(onLongClickLabel = "More for this file", onLongClick = { menu = true }) { onOpen(entry) }.padding(horizontal = 24.dp, vertical = 13.dp),
        )
        DropdownMenu(menu, { menu = false }) {
            DropdownMenuItem({ Text(if (entry.kept) "Don't keep" else "Keep") }, { menu = false; library.setKept(entry.id, !entry.kept) })
            DropdownMenuItem({ Text("Share") }, { menu = false; onShare(entry) })
            DropdownMenuItem({ Text("Remove from this list") }, { menu = false; library.remove(entry) })
        }
    }
}
