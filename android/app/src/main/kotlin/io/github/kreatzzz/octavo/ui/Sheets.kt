package io.github.kreatzzz.octavo.ui

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.text.format.Formatter
import android.widget.Toast
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonGroupDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.ToggleButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import io.github.kreatzzz.octavo.BuildConfig
import io.github.kreatzzz.octavo.Library
import io.github.kreatzzz.octavo.Settings
import io.github.kreatzzz.octavo.Step
import io.github.kreatzzz.octavo.Updater
import io.github.kreatzzz.octavo.reader.OutlineItem
import io.github.kreatzzz.octavo.reader.PdfReader
import io.github.kreatzzz.octavo.reader.Reader

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun Sheet(onClose: () -> Unit, tall: Boolean = false, content: @Composable () -> Unit) {
    ModalBottomSheet(onClose, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = !tall)) { content() }
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun SettingsSheet(settings: Settings, updater: Updater, library: Library, onDefaults: () -> Unit, onClose: () -> Unit) = Sheet(onClose) {
    val context = LocalContext.current
    var licences by remember { mutableStateOf(false) }
    Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 24.dp).navigationBarsPadding().padding(bottom = 16.dp), Arrangement.spacedBy(20.dp)) {
        Text("Settings", style = MaterialTheme.typography.headlineSmall)
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("Appearance", style = MaterialTheme.typography.bodyLarge)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(ButtonGroupDefaults.ConnectedSpaceBetween)) {
                val all = listOf("system" to "Same as phone", "light" to "Light", "dark" to "Dark")
                all.forEachIndexed { i, (value, name) ->
                    ToggleButton(
                        settings.appearance == value, { settings.chooseAppearance(value) },
                        shapes = when (i) {
                            0 -> ButtonGroupDefaults.connectedLeadingButtonShapes()
                            all.lastIndex -> ButtonGroupDefaults.connectedTrailingButtonShapes()
                            else -> ButtonGroupDefaults.connectedMiddleButtonShapes()
                        },
                    ) { Text(name) }
                }
            }
        }
        if (Build.VERSION.SDK_INT >= 31) Choice("Use wallpaper colours", settings.wallpaperColors, settings::chooseWallpaperColors)
        Choice("Dark pages", settings.darkPages, settings::chooseDarkPages, "Show PDF pages dark when dark mode is on.")
        Text("Open files with Octavo", Modifier.fillMaxWidth().clickable(onClick = onDefaults).padding(vertical = 4.dp), style = MaterialTheme.typography.bodyLarge)
        if (library.entries.any { !it.kept }) {
            var asking by remember { mutableStateOf(false) }
            Text("Clear list", Modifier.fillMaxWidth().clickable { asking = true }.padding(vertical = 4.dp), style = MaterialTheme.typography.bodyLarge)
            if (asking) AlertDialog(
                { asking = false },
                title = { Text("Clear the list?") },
                text = { Text("Octavo forgets these files and deletes its copies. The originals stay where they are. Files that exist only in Octavo are gone. Pinned files stay.") },
                confirmButton = { TextButton({ asking = false; library.clear() }) { Text("Clear") } },
                dismissButton = { TextButton({ asking = false }) { Text("Cancel") } },
            )
        }
        if (Updater.ON) Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Choice("Check for updates automatically", settings.updates, settings::chooseUpdates, "Once a day, from GitHub. Nothing about you or your files is sent. Octavo uses the internet for nothing else.")
            if (updater.step != Step.Checking && updater.step !is Step.Loading) Text("Check now", Modifier.clickable { updater.check(asked = true) }.padding(vertical = 6.dp), color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.bodyMedium)
            UpdateLine(updater)
        }
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("Octavo ${BuildConfig.VERSION_NAME}. Free and open source, AGPL 3.0 or later.", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
            for ((name, page) in listOf("Privacy" to "blob/main/docs/privacy.md", "Source code" to "")) Text(name, Modifier.clickable {
                runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://github.com/kreatzzz/octavo/$page"))) }
                    .onFailure { Toast.makeText(context, "No app on this phone can open that link.", Toast.LENGTH_SHORT).show() }
            }.padding(vertical = 6.dp), color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.bodyMedium)
            Text("Open source licences", Modifier.clickable { licences = !licences }.padding(vertical = 6.dp), color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.bodyMedium)
            if (licences) Text(remember { runCatching { context.assets.open("licences.txt").bufferedReader().readText() }.getOrDefault("") }, style = MaterialTheme.typography.bodySmall)
        }
    }
}

@Composable
private fun Choice(name: String, on: Boolean, change: (Boolean) -> Unit, under: String? = null) {
    val haptic = LocalHapticFeedback.current
    Row(Modifier.fillMaxWidth().toggleable(on, role = Role.Switch) {
        haptic.performHapticFeedback(if (it) HapticFeedbackType.ToggleOn else HapticFeedbackType.ToggleOff)
        change(it)
    }, Arrangement.spacedBy(16.dp), androidx.compose.ui.Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(name, style = MaterialTheme.typography.bodyLarge)
            under?.let { Text(it, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium) }
        }
        Switch(on, null)
    }
}

@Composable
fun Outline(reader: Reader, onPick: (OutlineItem) -> Unit, modifier: Modifier = Modifier, padding: PaddingValues = PaddingValues()) {
    val now = reader.currentHeading
    val list = rememberLazyListState(maxOf(0, reader.outline.indexOf(now) - 3))
    LazyColumn(modifier.fillMaxWidth(), list, padding) {
        itemsIndexed(reader.outline) { _, item ->
            Text(
                item.title,
                Modifier.fillMaxWidth().clickable { onPick(item) }.padding(start = (24 + 18 * item.level.coerceIn(0, 6)).dp, end = 24.dp, top = 12.dp, bottom = 12.dp),
                color = if (item == now) MaterialTheme.colorScheme.primary else if (item.level > 0) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
                style = MaterialTheme.typography.bodyLarge,
            )
        }
    }
}

@Composable
fun DetailsSheet(reader: Reader, kindName: String, onClose: () -> Unit, actions: List<Pair<String, () -> Unit>>) = Sheet(onClose) {
    val context = LocalContext.current
    Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 24.dp).navigationBarsPadding().padding(bottom = 16.dp), Arrangement.spacedBy(14.dp)) {
        Text(reader.doc.name, style = MaterialTheme.typography.headlineSmall)
        reader.title?.takeIf { it != reader.doc.name }?.let { Detail("Title", it) }
        Detail("Type", kindName)
        if (reader.doc.size > 0) Detail("Size", Formatter.formatFileSize(context, reader.doc.size))
        reader.place?.let { if (it.label.isNotEmpty()) Detail("You are at", it.label) }
        for (note in reader.notes) Text(note, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
        Column(Modifier.padding(top = 6.dp)) {
            for ((name, run) in actions) Text(name, Modifier.fillMaxWidth().clickable { onClose(); run() }.padding(vertical = 13.dp), color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.bodyLarge)
        }
    }
}

@Composable
private fun Detail(name: String, value: String) = Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(16.dp)) {
    Text(name, Modifier.weight(1f), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyLarge)
    Text(value, Modifier.weight(3f), style = MaterialTheme.typography.bodyLarge)
}

@Composable
fun JumpDialog(count: Int, now: Int, onGo: (Int) -> Unit, onClose: () -> Unit) {
    var text by remember { mutableStateOf("") }
    val page = text.toIntOrNull()?.takeIf { it in 1..count }
    fun go() {
        page?.let { onGo(it - 1); onClose() }
    }
    AlertDialog(
        onClose, title = { Text("Go to") },
        text = {
            OutlinedTextField(
                text, { new -> text = new.filter { it.isDigit() }.take(6) }, Modifier.fillMaxWidth(), singleLine = true,
                placeholder = { Text("${now + 1}") }, supportingText = { Text("1 to $count") }, isError = text.isNotEmpty() && page == null,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Go), keyboardActions = KeyboardActions { go() },
            )
        },
        confirmButton = { TextButton(::go, enabled = page != null) { Text("Go") } },
        dismissButton = { TextButton(onClose) { Text("Cancel") } },
    )
}

/** Every page small. Tap to go there; touch and hold to pick pages to turn, move or delete. */
@Composable
fun PagesSheet(reader: PdfReader, onClose: () -> Unit) = Sheet(onClose, tall = true) {
    var picked by remember { mutableStateOf(emptySet<Int>()) }
    val now = reader.place?.index ?: 0
    val count = reader.place?.count ?: 0
    Column {
        Row(Modifier.fillMaxWidth().padding(start = 24.dp, end = 12.dp, bottom = 8.dp), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
            if (picked.isEmpty()) Text(if (reader.can.edit) "Touch and hold a page to move, rotate or delete it" else "Pages", Modifier.weight(1f).padding(vertical = 12.dp), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
            else {
                Text("${picked.size} selected", Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
                val one = picked.singleOrNull()
                if (one != null && one > 0) Tool(io.github.kreatzzz.octavo.R.drawable.arrow_upward, "Move earlier") { reader.edit.move(one, one - 1); picked = setOf(one - 1) }
                if (one != null && one < count - 1) Tool(io.github.kreatzzz.octavo.R.drawable.arrow_downward, "Move later") { reader.edit.move(one, one + 1); picked = setOf(one + 1) }
                Tool(io.github.kreatzzz.octavo.R.drawable.rotate_right, "Rotate right") { reader.edit.rotate(picked) }
                Tool(io.github.kreatzzz.octavo.R.drawable.delete, "Delete", enabled = picked.size < count) { reader.edit.delete(picked); picked = emptySet() }
                Tool(io.github.kreatzzz.octavo.R.drawable.close, "Clear selection") { picked = emptySet() }
            }
        }
        LazyVerticalGrid(GridCells.Adaptive(104.dp), state = rememberLazyGridState(maxOf(0, now - 3)), contentPadding = PaddingValues(start = 20.dp, end = 20.dp, bottom = 48.dp), horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            items(count) { index ->
                val picture by produceState<ImageBitmap?>(null, index, reader.version) { value = reader.thumbnail(index, 320) }
                Column(
                    Modifier.combined(
                        tap = { if (picked.isEmpty()) { reader.goToIndex(index); onClose() } else picked = if (index in picked) picked - index else picked + index },
                        hold = { if (reader.can.edit) picked = picked + index },
                    ).semantics(mergeDescendants = true) { contentDescription = "Page ${index + 1}" + if (index in picked) ", selected" else "" },
                    Arrangement.spacedBy(4.dp), androidx.compose.ui.Alignment.CenterHorizontally,
                ) {
                    val image = picture
                    val edge = Modifier.border(if (index in picked) 3.dp else 1.dp, if (index in picked) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant)
                    if (image == null) Box(edge.fillMaxWidth().aspectRatio(0.72f).background(Color.White))
                    else Image(image, null, edge.fillMaxWidth().aspectRatio(image.width.toFloat() / image.height))
                    Text("${index + 1}", color = if (index == now) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
                }
            }
        }
    }
}

private fun Modifier.combined(tap: () -> Unit, hold: () -> Unit) = this.combinedClickable(onLongClick = hold, onLongClickLabel = "Select", onClick = tap)
