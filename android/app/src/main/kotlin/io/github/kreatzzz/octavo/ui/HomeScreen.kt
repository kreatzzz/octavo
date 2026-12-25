package io.github.kreatzzz.octavo.ui

import android.text.format.DateUtils
import android.text.format.Formatter
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridItemScope
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.ToggleButton
import androidx.compose.material3.ToggleButtonDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import io.github.kreatzzz.octavo.Defaults
import io.github.kreatzzz.octavo.Entry
import io.github.kreatzzz.octavo.Formats
import io.github.kreatzzz.octavo.Library
import io.github.kreatzzz.octavo.R
import io.github.kreatzzz.octavo.Settings
import io.github.kreatzzz.octavo.Step
import io.github.kreatzzz.octavo.Updater
import androidx.lifecycle.compose.LifecycleResumeEffect
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.ChronoUnit

/** What home remembers while a document lies over it. */
class Home {
    var query by mutableStateOf<String?>(null)
    var group by mutableStateOf<String?>(null)
    val grid = LazyGridState()
    /** The sheet about which files open with Octavo is up. */
    var defaults by mutableStateOf(false)

    /** Back to the file read last, unless someone is looking through the list. */
    fun showTop() { if (group == null && query == null) grid.requestScrollToItem(0) }
}

/** The contents page: what you were reading, then everything opened lately and where each was left. */
@Composable
fun HomeScreen(library: Library, all: List<Entry>, home: Home, settings: Settings, updater: Updater, defaults: Defaults, message: String?, onPick: () -> Unit, onOpen: (Entry) -> Unit, onShare: (Entry) -> Unit) {
    var choosing by remember { mutableStateOf(false) }
    val query = home.query
    val group = home.group
    val present = all.mapTo(HashSet()) { library.formats.group(it.kind) }
    // The last file of a group may have been removed while the group was chosen.
    val chosen = group?.takeIf { it in present }
    val narrowed = chosen != null || !query.isNullOrBlank()
    val shown = all.filter { (chosen == null || library.formats.group(it.kind) == chosen) && it.name.contains(query.orEmpty().trim(), ignoreCase = true) }
    BackHandler(query != null || chosen != null) { if (query != null) home.query = null else home.group = null }

    LifecycleResumeEffect(updater) {
        updater.homeShown(settings.updates)
        onPauseOrDispose { updater.homeHidden() }
    }
    val context = LocalContext.current
    LaunchedEffect(updater.question) {
        updater.question?.let { context.startActivity(it); updater.questionShown() }
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.surface,
        contentWindowInsets = WindowInsets.safeDrawing,
        floatingActionButton = { ExtendedFloatingActionButton(onPick) { Text("Open a file") } },
    ) { inner ->
        BoxWithConstraints(Modifier.fillMaxSize(), Alignment.TopCenter) {
            val wide = maxWidth >= 840.dp
            val latest = if (narrowed) emptyList() else all.take(if (wide) 2 else 1)
            LazyVerticalGrid(
                GridCells.Fixed(if (wide) 2 else 1),
                Modifier.widthIn(max = 1080.dp).fillMaxSize(), home.grid,
                contentPadding = PaddingValues(start = 8.dp, end = 8.dp, top = inner.calculateTopPadding() + 12.dp, bottom = inner.calculateBottomPadding() + 112.dp),
                horizontalArrangement = Arrangement.spacedBy(if (wide) 24.dp else 0.dp),
            ) {
                across("title") {
                    val fade = MaterialTheme.motionScheme.defaultEffectsSpec<Float>()
                    AnimatedContent(query != null, transitionSpec = { fadeIn(fade) togetherWith fadeOut(fade) using null }, label = "find") { finding ->
                    if (finding) FindField(query.orEmpty(), { home.query = it }) { home.query = null }
                    else Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp, top = 28.dp, bottom = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text("Octavo", Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.displayMedium)
                        if (all.size > 1) Tool(R.drawable.search, "Find a file") { home.query = "" }
                        Tool(R.drawable.settings, "Settings") { choosing = true }
                    }
                    }
                }
                message?.let { across("message") { Text(it, Modifier.padding(horizontal = 16.dp, vertical = 8.dp), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium) } }
                // What was asked for in the settings is answered there.
                if (updater.step !in listOf(Step.Quiet, Step.Checking, Step.Newest)) across("update") { UpdateLine(updater, Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) }
                else if (settings.offersDefaults && all.isNotEmpty() && !narrowed) across("defaults") {
                    LaunchedEffect(Unit) { settings.defaultsOffered() }
                    DefaultsLine({ settings.defaultsOffered(true); home.defaults = true }) { settings.defaultsOffered(true) }
                }
                if (all.isEmpty()) across("welcome") { Welcome() }
                if (present.size > 1) across("groups") { Groups(library.formats.groups.filter { it in present }, chosen) { home.group = it } }
                items(latest, { it.id }) { Latest(it, library, onOpen, onShare, moving()) }
                val rest = shown - latest.toSet()
                if (narrowed && rest.isEmpty()) across("none") { Text("No files found.", Modifier.padding(16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant) }
                for ((name, entries) in sections(rest)) {
                    across(name) { Section(name) }
                    items(entries, { it.id }) { Line(it, library, onOpen, onShare, moving()) }
                }
            }
        }
    }
    if (choosing) SettingsSheet(settings, updater, { choosing = false; home.defaults = true }) { choosing = false }
    if (home.defaults) DefaultsSheet(defaults) { home.defaults = false }
}

private fun LazyGridScope.across(key: String, content: @Composable () -> Unit) = item("across $key", { GridItemSpan(maxLineSpan) }) { Box(moving()) { content() } }

@Composable
private fun LazyGridItemScope.moving(): Modifier = with(MaterialTheme.motionScheme) { Modifier.animateItem(defaultEffectsSpec(), defaultSpatialSpec(), defaultEffectsSpec()) }

/** Kept files first, the others by when they were last open. */
private fun sections(entries: List<Entry>): Map<String, List<Entry>> {
    val today = LocalDate.now()
    val (kept, recent) = entries.partition { it.kept }
    return (if (kept.isEmpty()) emptyMap() else mapOf("Pinned" to kept)) + recent.groupBy {
        val days = ChronoUnit.DAYS.between(Instant.ofEpochMilli(it.opened).atZone(ZoneId.systemDefault()).toLocalDate(), today)
        when {
            days <= 0 -> "Today"
            days == 1L -> "Yesterday"
            days < 7 -> "This week"
            days < 31 -> "This month"
            else -> "Earlier"
        }
    }
}

@Composable
private fun Section(name: String) = Text(
    name,
    Modifier.padding(start = 16.dp, top = 24.dp, bottom = 6.dp).semantics { heading() },
    color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium,
)

@Composable
private fun Welcome() = Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), Arrangement.spacedBy(20.dp)) {
    Text("Open almost any file: PDF, Word, Excel, PowerPoint, photos, books, zip files, music and video.", style = MaterialTheme.typography.headlineMedium)
    Text("Files you open are listed here, and Octavo remembers where you stopped. They stay on this phone." + if (Updater.ON) " Octavo goes online only to check for its own updates." else " Octavo never goes online.", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyLarge)
}

@Composable
private fun FindField(query: String, onChange: (String) -> Unit, onClose: () -> Unit) {
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    TextField(
        query, onChange,
        Modifier.fillMaxWidth().padding(start = 8.dp, end = 8.dp, top = 28.dp, bottom = 16.dp).focusRequester(focus),
        placeholder = { Text("Find a file") }, singleLine = true, shape = CircleShape,
        trailingIcon = { Tool(R.drawable.close, "Close search", onClick = onClose) },
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
        colors = TextFieldDefaults.colors(focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent),
    )
}

/** Narrows the list to one kind of file. Only kinds that are there are offered. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun Groups(names: List<String>, chosen: String?, onChoose: (String?) -> Unit) =
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 4.dp), Arrangement.spacedBy(8.dp)) {
        for (name in listOf(null) + names) ToggleButton(
            chosen == name, { onChoose(if (it) name else null) },
            colors = ToggleButtonDefaults.colors(containerColor = MaterialTheme.colorScheme.surfaceContainerHigh, contentColor = MaterialTheme.colorScheme.onSurface),
        ) { Text(name ?: "All") }
    }

/** The file read last, large, so going on is one tap away. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun Latest(entry: Entry, library: Library, onOpen: (Entry) -> Unit, onShare: (Entry) -> Unit, modifier: Modifier) = WithMenu(entry, library, onShare, modifier.padding(horizontal = 8.dp, vertical = 12.dp)) { more ->
    Surface(Modifier.fillMaxWidth(), RoundedCornerShape(28.dp), MaterialTheme.colorScheme.surfaceContainer) {
        Row(
            Modifier.combinedClickable(onClickLabel = "Continue", onLongClickLabel = "More for this file", onLongClick = more) { onOpen(entry) }.padding(16.dp),
            Arrangement.spacedBy(18.dp), Alignment.CenterVertically,
        ) {
            Cover(entry, library, 116.dp)
            Column(Modifier.weight(1f), Arrangement.spacedBy(6.dp)) {
                Text(entry.name, maxLines = 4, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleLarge)
                Text(about(entry, library), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
                if (entry.place.isNotEmpty()) Text(entry.place, Modifier.padding(top = 8.dp), color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.bodyLarge.copy(fontFeatureSettings = "tnum"))
                if (entry.fraction > 0.01f && entry.place.isNotEmpty()) LinearProgressIndicator({ entry.fraction }, Modifier.fillMaxWidth().clearAndSetSemantics {})
            }
        }
    }
}

@Composable
private fun Line(entry: Entry, library: Library, onOpen: (Entry) -> Unit, onShare: (Entry) -> Unit, modifier: Modifier) = WithMenu(entry, library, onShare, modifier) { more ->
    Row(
        Modifier.clip(RoundedCornerShape(16.dp)).combinedClickable(onLongClickLabel = "More for this file", onLongClick = more) { onOpen(entry) }.padding(horizontal = 16.dp, vertical = 9.dp),
        Arrangement.spacedBy(16.dp), Alignment.CenterVertically,
    ) {
        Cover(entry, library, 42.dp)
        Leader(entry.name, entry.place, about(entry, library), Modifier.weight(1f))
    }
}

@Composable
private fun WithMenu(entry: Entry, library: Library, onShare: (Entry) -> Unit, modifier: Modifier, content: @Composable (() -> Unit) -> Unit) {
    var menu by remember { mutableStateOf(false) }
    Box(modifier) {
        content { menu = true }
        DropdownMenu(menu, { menu = false }) {
            DropdownMenuItem({ Text(if (entry.kept) "Unpin" else "Pin to top") }, { menu = false; library.setKept(entry.id, !entry.kept) })
            DropdownMenuItem({ Text("Share") }, { menu = false; onShare(entry) })
            DropdownMenuItem({ Text("Remove from list") }, { menu = false; library.remove(entry) })
        }
    }
}

@Composable
private fun about(entry: Entry, library: Library): String {
    val size = if (entry.size > 0) Formatter.formatShortFileSize(LocalContext.current, entry.size) else null
    val now = System.currentTimeMillis()
    val opened = if (now - entry.opened < DateUtils.MINUTE_IN_MILLIS) "just now" else DateUtils.getRelativeTimeSpanString(entry.opened, now, DateUtils.MINUTE_IN_MILLIS, DateUtils.FORMAT_ABBREV_RELATIVE).toString()
    return listOfNotNull(library.formats.nameOf(entry.kind), size, opened).joinToString(", ")
}

/** The first page in small. Files without a picture get a plain sheet with their ending on it. */
@Composable
private fun Cover(entry: Entry, library: Library, width: Dp) {
    val colors = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(if (width > 60.dp) 8.dp else 4.dp)
    val picture = faceOf(entry.id, library)
    Box(Modifier.coverOf(entry.id).size(width, width * 4 / 3).clip(shape).background(colors.secondaryContainer).border(1.dp, colors.outlineVariant.copy(alpha = 0.6f), shape)) {
        if (picture != null) Image(picture, null, Modifier.fillMaxSize(), Alignment.TopCenter, ContentScale.Crop)
        else Text(
            Formats.extension(entry.name).take(4).ifEmpty { "file" }, Modifier.align(Alignment.BottomStart).padding(if (width > 60.dp) 10.dp else 4.dp).clearAndSetSemantics {},
            color = colors.onSecondaryContainer, maxLines = 1, style = if (width > 60.dp) MaterialTheme.typography.headlineMedium else MaterialTheme.typography.labelSmall,
        )
    }
}

/** The first page from last time: at once when it was seen lately, otherwise as soon as it is read. */
@Composable
fun faceOf(id: String, library: Library): ImageBitmap? {
    var face by remember(id, library.coverCount) { mutableStateOf(library.faceOf(id)) }
    LaunchedEffect(id, library.coverCount) { if (face == null) face = library.face(id) }
    return face
}
