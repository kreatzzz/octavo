package io.github.kreatzzz.octavo.ui

import android.content.Intent
import android.net.Uri
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.FloatingToolbarDefaults
import androidx.compose.material3.HorizontalFloatingToolbar
import androidx.compose.material3.LoadingIndicator
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import io.github.kreatzzz.octavo.Octavo
import io.github.kreatzzz.octavo.R
import io.github.kreatzzz.octavo.canvas
import io.github.kreatzzz.octavo.reader.Failure
import io.github.kreatzzz.octavo.reader.MediaReader
import io.github.kreatzzz.octavo.reader.PdfReader
import io.github.kreatzzz.octavo.reader.Reader
import kotlinx.coroutines.delay

private enum class Open { Contents, Details, Pages, Jump, Save }

/** The document, edge to edge, with three things floating over it: back and name, the dock, and the place. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun ReaderScreen(reader: Reader, app: Octavo) {
    var open by remember { mutableStateOf<Open?>(null) }
    var searching by remember { mutableStateOf(false) }
    val colors = MaterialTheme.colorScheme
    val bars = WindowInsets.systemBars.asPaddingValues()
    val shown = reader.controls || searching || reader.editing || reader.failure != null
    val name = reader.title ?: reader.doc.name

    fun leave() { if (reader.dirty) open = Open.Save else app.back() }
    BackHandler {
        when {
            searching -> { searching = false; reader.find("") }
            reader.editing && !reader.dirty -> reader.changeEditing(false)
            else -> leave()
        }
    }
    LaunchedEffect(reader.place) { reader.place?.let { app.library.setPlace(reader.doc.id, it.label, it.fraction) } }

    // Once, when a file is first read. A locked file keeps its face to itself.
    LaunchedEffect(reader.ready) {
        if (!reader.ready || reader.asksPassword || app.library.coverOf(reader.doc.id).exists()) return@LaunchedEffect
        delay(900)
        runCatching { reader.cover(480) }.getOrNull()?.let { app.library.setCover(reader.doc.id, it) }
    }

    val context = LocalContext.current
    LaunchedEffect(reader.message) {
        reader.message?.let { Toast.makeText(context, it, Toast.LENGTH_LONG).show() }
        reader.message = null
    }

    BoxWithConstraints(Modifier.fillMaxSize().background(colors.surface)) {
        val wide = maxWidth >= 840.dp && reader.outline.isNotEmpty()
        var side by remember { mutableStateOf(true) }
        Row(Modifier.fillMaxSize()) {
            if (wide && side && shown) {
                Surface(Modifier.width(300.dp).fillMaxHeight(), color = colors.surfaceContainerLow) {
                    Outline(reader, reader::goTo, padding = PaddingValues(top = bars.calculateTopPadding() + 80.dp, bottom = bars.calculateBottomPadding() + 24.dp))
                }
            }
            Box(Modifier.weight(1f).fillMaxHeight()) {
                val failure = reader.failure
                if (failure == null) reader.Content(PaddingValues(top = bars.calculateTopPadding() + 72.dp, bottom = bars.calculateBottomPadding() + 88.dp))
                else CannotOpen(reader, failure, app)
                if (!reader.ready && failure == null) Waiting(Modifier.align(Alignment.Center))

                // Keeps the clock readable over whatever scrolls beneath it.
                Box(Modifier.fillMaxWidth().height(bars.calculateTopPadding() + 12.dp).background(Brush.verticalGradient(listOf((if (reader is PdfReader) colors.canvas else colors.surface).copy(alpha = 0.9f), Color.Transparent))))

                Column(Modifier.align(Alignment.BottomCenter).imePadding().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal)).padding(bottom = bars.calculateBottomPadding() + 16.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    val special = reader.bar
                    if (reader.editing && reader is PdfReader && special == null && reader.edit.tool != null) Surface(shape = CircleShape, color = colors.surfaceContainerHigh, shadowElevation = 3.dp) { reader.edit.ToolOptions() }
                    AnimatedVisibility(shown || special != null, enter = fadeIn() + slideInVertically { it / 2 }, exit = fadeOut() + slideOutVertically { it / 2 }) {
                        when {
                            special != null -> HorizontalFloatingToolbar(true, expandedShadowElevation = 3.dp) { special() }
                            searching -> SearchBar(reader) { searching = false; reader.find("") }
                            else -> FlowRow(Modifier.padding(horizontal = 12.dp), Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                                Dock(reader, app, wide, { searching = true }, { if (wide && it == Open.Contents) side = !side else open = it })
                                if (!reader.editing) PlaceLabel(reader) { open = if (reader.outline.size == reader.place?.count && reader.outline.isNotEmpty()) Open.Contents else Open.Jump }
                            }
                        }
                    }
                }
            }
        }
        AnimatedVisibility(shown, Modifier.align(Alignment.TopStart), enter = fadeIn() + slideInVertically { -it / 2 }, exit = fadeOut() + slideOutVertically { -it / 2 }) {
            Surface(
                Modifier.windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal)).padding(start = 12.dp, end = 12.dp, top = 8.dp).widthIn(max = 480.dp),
                shape = CircleShape, color = colors.surfaceContainerHigh, shadowElevation = 3.dp,
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Tool(R.drawable.arrow_back, "Back") { leave() }
                    Text(name, Modifier.weight(1f, fill = false).clickable(onClickLabel = "Details") { open = Open.Details }.padding(start = 4.dp, end = 20.dp, top = 12.dp, bottom = 12.dp), maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyLarge)
                }
            }
        }
    }

    when (open) {
        Open.Contents -> Sheet({ open = null }, tall = true) { Outline(reader, { open = null; reader.goTo(it) }, padding = PaddingValues(bottom = 48.dp)) }
        Open.Details -> DetailsSheet(reader, app.library.formats.nameOf(reader.doc.kind), { open = null }, buildList {
            if (reader.doc.file != null) add("Save a copy" to { app.saveCopy(reader) })
            add("Share" to { app.share(reader) })
            if (reader.doc.file != null && reader.doc.kind !in setOf("text", "photo", "video", "audio")) add("View as text" to { app.viewAs(reader.doc, "text") })
            if (reader.doc.file != null) add("View bytes" to { app.viewAs(reader.doc, "bytes") })
        })
        Open.Pages -> (reader as? PdfReader)?.let { PagesSheet(it) { open = null } }
        Open.Jump -> reader.place?.takeIf { it.count > 1 }?.let { JumpDialog(it.count, it.index, reader::goToIndex) { open = null } }
        Open.Save -> SaveDialog(reader, app) { open = null }
        null -> Unit
    }
    reader.link?.let { LinkDialog(it) { reader.link = null } }
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun Dock(reader: Reader, app: Octavo, wide: Boolean, onSearch: () -> Unit, onOpen: (Open) -> Unit) {
    var more by remember { mutableStateOf(false) }
    HorizontalFloatingToolbar(true, colors = FloatingToolbarDefaults.vibrantFloatingToolbarColors(), expandedShadowElevation = 3.dp) {
        if (reader.editing) {
            reader.EditTools()
            Tool(R.drawable.check, "Done") { if (reader.dirty) onOpen(Open.Save) else reader.changeEditing(false) }
            return@HorizontalFloatingToolbar
        }
        if (reader.outline.isNotEmpty()) Tool(R.drawable.toc, if (wide) "Contents beside the page" else "Contents") { onOpen(Open.Contents) }
        if (reader.can.search) Tool(R.drawable.search, "Search", onClick = onSearch)
        if (reader.can.edit) Tool(R.drawable.edit, "Edit") { reader.changeEditing(true) }
        Tool(R.drawable.share, "Share") { app.share(reader) }
        Box {
            Tool(R.drawable.more_vert, "More") { more = true }
            DropdownMenu(more, { more = false }) {
                @Composable
                fun item(name: String, run: () -> Unit) = DropdownMenuItem({ Text(name) }, { more = false; run() })
                val settings = app.settings
                if (reader.dirty) item("Save changes") { onOpen(Open.Save) }
                if (reader.can.pages) item("Pages") { onOpen(Open.Pages) }
                if (reader.can.reflow) item(if (settings.reflow) "Show as pages" else "Fit text to screen") { settings.chooseReflow(!settings.reflow) }
                if (reader.can.textSize) Row(Modifier.padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("Text size", Modifier.padding(horizontal = 8.dp).weight(1f), style = MaterialTheme.typography.bodyLarge)
                    Tool(R.drawable.remove, "Smaller", enabled = settings.textSize > 0.7f) { settings.chooseTextSize(settings.textSize - 0.1f) }
                    Tool(R.drawable.add, "Larger", enabled = settings.textSize < 2.4f) { settings.chooseTextSize(settings.textSize + 0.1f) }
                }
                if (reader.can.darkPages) item(if (settings.darkPages) "Keep pages white" else "Dark pages in the dark") { settings.chooseDarkPages(!settings.darkPages) }
                if (reader.can.print) item("Print") { app.print(reader) }
                if (reader.doc.file != null) item("Save a copy") { app.saveCopy(reader) }
                item("Details") { onOpen(Open.Details) }
            }
        }
    }
}

@Composable
private fun PlaceLabel(reader: Reader, onJump: () -> Unit) {
    val place = reader.place ?: return
    if (place.label.isEmpty() || !reader.ready || reader is MediaReader) return
    val colors = MaterialTheme.colorScheme
    Surface(shape = CircleShape, color = colors.surfaceContainerHigh, shadowElevation = 3.dp) {
        val jumps = if (place.count > 1) Modifier.clickable(onClickLabel = "Go to another place", onClick = onJump) else Modifier
        Text(place.label, jumps.widthIn(max = 160.dp).padding(horizontal = 16.dp, vertical = 14.dp), maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelLarge.copy(fontFeatureSettings = "tnum"))
    }
}

@Composable
private fun SearchBar(reader: Reader, onClose: () -> Unit) {
    var query by remember { mutableStateOf("") }
    val focus = remember { FocusRequester() }
    val colors = MaterialTheme.colorScheme
    LaunchedEffect(Unit) { focus.requestFocus() }
    LaunchedEffect(query) { delay(200); reader.find(query) }
    Surface(Modifier.padding(horizontal = 12.dp).widthIn(max = 560.dp).fillMaxWidth(), shape = CircleShape, color = colors.surfaceContainerHigh, shadowElevation = 3.dp) {
        Row(Modifier.padding(start = 24.dp, end = 6.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            BasicTextField(
                query, { query = it }, Modifier.weight(1f).focusRequester(focus).semantics { contentDescription = "Search in this file" },
                textStyle = MaterialTheme.typography.bodyLarge.copy(color = LocalContentColor.current), singleLine = true, cursorBrush = SolidColor(colors.primary),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search), keyboardActions = KeyboardActions { reader.findStep(1) },
                decorationBox = { field -> Box { if (query.isEmpty()) Text("Search", color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodyLarge); field() } },
            )
            val found = reader.found
            if (query.isNotBlank() && found != null) {
                Text(if (found.count == 0) "None" else "${found.current} of ${found.count}", Modifier.padding(horizontal = 8.dp).semantics { liveRegion = LiveRegionMode.Polite }, color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium.copy(fontFeatureSettings = "tnum"))
                if (found.count > 1) {
                    Tool(R.drawable.keyboard_arrow_up, "Previous") { reader.findStep(-1) }
                    Tool(R.drawable.keyboard_arrow_down, "Next") { reader.findStep(1) }
                }
            }
            Tool(R.drawable.close, "Close search", onClick = onClose)
        }
    }
}

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun Waiting(modifier: Modifier) {
    var time by remember { mutableStateOf(0) }
    LaunchedEffect(Unit) { delay(300); time = 1; delay(4700); time = 2 }
    if (time > 0) Column(modifier.padding(32.dp), Arrangement.spacedBy(16.dp), Alignment.CenterHorizontally) {
        LoadingIndicator(Modifier.semantics { contentDescription = "Opening" })
        if (time > 1) Text("Still opening. This is a big one.", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
    }
}

/** Never a dead end: say what happened, then offer every other way to look at the file. */
@Composable
private fun CannotOpen(reader: Reader, failure: Pair<Failure, String>, app: Octavo) {
    val doc = reader.doc
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).windowInsetsPadding(WindowInsets.safeDrawing).padding(start = 24.dp, end = 24.dp, top = 96.dp, bottom = 96.dp).widthIn(max = 560.dp),
        Arrangement.spacedBy(14.dp),
    ) {
        Text(failure.second, style = MaterialTheme.typography.headlineSmall)
        val size = if (doc.size > 0) android.text.format.Formatter.formatShortFileSize(LocalContext.current, doc.size) else null
        Text(listOfNotNull(doc.name, app.library.formats.nameOf(doc.kind), size).joinToString(", "), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
        if (reader.asksPassword) {
            var password by remember { mutableStateOf("") }
            OutlinedTextField(
                password, { password = it }, Modifier.fillMaxWidth(), singleLine = true, label = { Text("Password") }, visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = androidx.compose.ui.text.input.KeyboardType.Password, imeAction = ImeAction.Done), keyboardActions = KeyboardActions { reader.unlock(password) },
            )
            androidx.compose.material3.Button({ reader.unlock(password) }, enabled = password.isNotEmpty()) { Text("Open") }
        } else Column {
            @Composable
            fun action(name: String, run: () -> Unit) = Text(name, Modifier.fillMaxWidth().clickable(onClick = run).padding(vertical = 13.dp), color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.bodyLarge)
            if (doc.file != null) {
                action("View as text") { app.viewAs(doc, "text") }
                action("View bytes") { app.viewAs(doc, "bytes") }
            }
            action("Open in another app") { app.openElsewhere(reader) }
            action("Share") { app.share(reader) }
        }
    }
}

@Composable
private fun SaveDialog(reader: Reader, app: Octavo, onClose: () -> Unit) {
    AlertDialog(
        onClose,
        title = { Text("Save your changes?") },
        text = {
            Column {
                @Composable
                fun choice(name: String, under: String?, run: () -> Unit) = Column(Modifier.fillMaxWidth().clickable { onClose(); run() }.padding(vertical = 12.dp)) {
                    Text(name, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.bodyLarge)
                    under?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
                }
                choice("Save a copy", "The original stays as it was.") { app.saveCopy(reader) }
                if (app.canReplace(reader)) choice("Replace the original", null) { app.replace(reader) }
                choice("Leave without saving", null) { app.back() }
            }
        },
        confirmButton = {}, dismissButton = { TextButton(onClose) { Text("Keep editing") } },
    )
}

@Composable
private fun LinkDialog(link: String, onClose: () -> Unit) {
    val context = LocalContext.current
    AlertDialog(
        onClose, title = { Text("Open this link?") }, text = { Text(link, maxLines = 6, overflow = TextOverflow.Ellipsis) },
        confirmButton = { TextButton({ onClose(); 
            // Only an app for this link can open it, and the phone may have none.
            runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(link)).addCategory(Intent.CATEGORY_BROWSABLE)) }
                .onFailure { Toast.makeText(context, "No app on this phone opens that link.", Toast.LENGTH_SHORT).show() }
        }) { Text("Open") } },
        dismissButton = { TextButton(onClose) { Text("Cancel") } },
    )
}
