package io.github.kreatzzz.octavo

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.DocumentsContract
import android.system.ErrnoException
import android.system.OsConstants
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContract
import androidx.activity.SystemBarStyle
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.core.content.FileProvider
import androidx.core.content.IntentCompat
import androidx.lifecycle.lifecycleScope
import io.github.kreatzzz.octavo.reader.ArchiveReader
import io.github.kreatzzz.octavo.reader.Failure
import io.github.kreatzzz.octavo.reader.IWork
import io.github.kreatzzz.octavo.reader.MediaReader
import io.github.kreatzzz.octavo.reader.PdfReader
import io.github.kreatzzz.octavo.reader.PhotoReader
import io.github.kreatzzz.octavo.reader.PlainReader
import io.github.kreatzzz.octavo.reader.Reader
import io.github.kreatzzz.octavo.reader.WebReader
import io.github.kreatzzz.octavo.ui.Home
import io.github.kreatzzz.octavo.ui.HomeScreen
import io.github.kreatzzz.octavo.ui.ReaderScreen
import io.github.kreatzzz.octavo.ui.Screen
import io.github.kreatzzz.octavo.ui.Screens
import io.github.kreatzzz.octavo.ui.Waiting
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

/** What the screens can ask for. */
interface Octavo {
    val library: Library
    val settings: Settings
    fun back()
    fun share(reader: Reader)
    fun openElsewhere(reader: Reader)
    fun print(reader: Reader)
    fun saveCopy(reader: Reader)
    fun canReplace(reader: Reader): Boolean
    fun replace(reader: Reader)
    fun viewAs(doc: OpenDoc, kind: String)
}

class MainActivity : ComponentActivity(), Octavo {
    override val library by lazy { Library(applicationContext) }
    override val settings by lazy { Settings(applicationContext) }
    private val updater by lazy { Updater.of(this) }
    /** Open documents, the front one last. Archives stay beneath the file opened from inside them. */
    private val readers = mutableStateListOf<Reader>()
    internal val front get() = if (isFinishing) null else readers.lastOrNull()
    /** Closed, but still on their way off the screen. */
    private val leaving = mutableListOf<Reader>()
    private val home = Home()
    private val defaults by lazy { Defaults(applicationContext) }
    /** The list as it was when a file was picked from it. It stays like that until it is out of sight. */
    private var held by mutableStateOf<List<Entry>?>(null)
    /** The file being fetched. */
    private var fetching by mutableStateOf<Fetching?>(null)
    private var message by mutableStateOf<String?>(null)
    /** Another app sent the file, so Back goes to that app and not to the list. */
    private var visiting by mutableStateOf(false)
    private var saving: Reader? = null

    private val pick = registerForActivityResult(PickFile()) { uri -> uri?.let(::open) }
    private val create = registerForActivityResult(CreateFile()) { uri -> uri?.let(::savedAt) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            val dark = isDark(settings)
            LaunchedEffect(dark) {
                val style = if (dark) SystemBarStyle.dark(0) else SystemBarStyle.light(0, 0)
                enableEdgeToEdge(style, style)
            }
            OctavoTheme(settings) {
                fun screen(depth: Int) = Screen(readers.getOrNull(depth - 1), depth)
                // A file from another app gives its place back to that app, which Android animates by itself.
                Screens(screen(readers.size), screen((readers.size - 1).coerceAtLeast(0)), readers.size > if (visiting) 1 else 0, ::back, ::settled) { reader ->
                    val wait = fetching
                    if (reader != null) ReaderScreen(reader, this@MainActivity)
                    else Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface)) {
                        // Coming from another app, the file is next. Home would only flash by.
                        if (!visiting || wait == null && readers.isEmpty()) HomeScreen(library, held ?: library.entries, home, settings, updater, defaults, message, { pick.launch(Unit) }, ::reopen, ::shareEntry)
                        BackHandler(wait != null) { wait?.job?.cancel() }
                        Waiting(wait != null, Modifier.align(Alignment.Center), amount = wait?.amount?.let { { it } })
                    }
                }
            }
        }
        lifecycleScope.launch {
            val found = library.recover()
            if (found.isNotEmpty()) message = listOfNotNull(message, "Octavo was closed before you saved. Your changes are in the list as ${found.joinToString(" and ") { "“$it”" }}.").joinToString(" ")
        }
        if (savedInstanceState == null) {
            library.tidy()
            receive(intent)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        receive(intent)
    }

    private fun receive(intent: Intent) {
        if (defaults.isSample(intent.data)) {
            home.defaults = true
            return
        }
        val stream = Intent.EXTRA_STREAM
        val uris = when (intent.action) {
            Intent.ACTION_VIEW -> listOfNotNull(intent.data)
            Intent.ACTION_SEND -> listOfNotNull(IntentCompat.getParcelableExtra(intent, stream, Uri::class.java) ?: intent.getStringExtra(Intent.EXTRA_TEXT)?.let(::noteFrom))
            Intent.ACTION_SEND_MULTIPLE -> IntentCompat.getParcelableArrayListExtra(intent, stream, Uri::class.java).orEmpty()
            else -> return
        }.filter { it.scheme == "content" || it.toString().startsWith(Uri.fromFile(cacheDir).toString()) } // Paths could point into Octavo's own storage.
        when (uris.size) {
            0 -> message = "The other app didn't send a file. Try sharing it again."
            1 -> {
                visiting = readers.isEmpty()
                opening(fromOutside = true) { library.open(uris[0], it) }
            }
            else -> collect(uris)
        }
    }

    /** Several files at once go into the list, where any of them can be picked. */
    private fun collect(uris: List<Uri>) {
        message = null
        lifecycleScope.launch {
            val failed = uris.asReversed().count { uri -> runCatching { library.open(uri) }.isFailure }
            while (readers.isNotEmpty() && !readers.last().dirty) leave(readers.removeAt(readers.lastIndex))
            if (failed > 0) message = if (failed == 1) "One of the files couldn't be opened." else "$failed of the files couldn't be opened."
            else if (readers.isNotEmpty()) toast("${uris.size} files added to the list")
        }
    }

    /** Text shared on its own becomes a small file, so it can be read and kept like any other. */
    private fun noteFrom(text: String): Uri = Uri.fromFile(File(cacheDir, "Shared text.txt").apply { writeText(text) })

    private fun open(uri: Uri) = opening { library.open(uri, it) }

    private fun reopen(entry: Entry) = opening { library.reopen(entry, it) }

    /** Fetches a file and opens it. Another tap or Back drops the one before. */
    private fun opening(fromOutside: Boolean = false, find: suspend ((Float) -> Unit) -> OpenDoc) {
        message = null
        fetching?.job?.cancel()
        if (readers.isEmpty()) held = library.entries.toList()
        val now = Fetching()
        fetching = now
        now.job = lifecycleScope.launch {
            var opened = false
            try {
                val reader = withContext(Dispatchers.Main) { readerFor(find { now.amount = it }) }
                // Back from another app's file leads to that app. Only documents with changes stay open beneath it.
                val done = if (fromOutside) readers.filter { !it.dirty } else emptyList()
                readers.removeAll(done)
                readers += reader
                if (fromOutside) visiting = readers.size == 1
                done.forEach(::leave)
                opened = true
            } catch (stopped: CancellationException) {
                throw stopped
            } catch (error: SecurityException) {
                message = "Octavo no longer has access to that file. Tap “Open a file” to find it again."
            } catch (error: Exception) {
                message = said(error, "That file can't be found any more. It may have been moved or deleted.")
            } finally {
                if (fetching === now) {
                    fetching = null
                    if (!opened) {
                        held = null
                        if (readers.isEmpty()) visiting = false
                    }
                }
            }
        }
    }

    private suspend fun readerFor(doc: OpenDoc): Reader = make(doc).also { it.aside = { library.asideOf(doc.id) } }

    private suspend fun make(doc: OpenDoc): Reader = when (doc.kind) {
        "pdf" -> PdfReader(filesDir, doc, settings)
        "photo" -> if (android.os.Build.VERSION.SDK_INT < 31 && Formats.extension(doc.name) == "avif") WebReader(this, doc, settings, "image") else PhotoReader(doc)
        "video", "audio" -> MediaReader(this, doc)
        "archive" -> ArchiveReader(this, doc, library.formats) { inner -> lifecycleScope.launch { readers += readerFor(inner) } }
        "iwork" -> {
            val preview = withContext(Dispatchers.IO) { IWork.preview(this@MainActivity, doc) }
            val note = "This is the preview saved inside the file. It may show only the first page."
            when (preview?.kind) {
                "pdf" -> PdfReader(filesDir, preview, settings).also { it.extraNote = note }
                "photo" -> PhotoReader(preview).also { it.notes = listOf(note) }
                else -> PlainReader(doc, Failure.Unsupported to "This file needs Pages, Numbers or Keynote on an Apple device. It has no preview inside that Octavo could show.")
            }
        }
        "unknown" -> PlainReader(doc, Failure.Unsupported to "Octavo doesn't support this kind of file.")
        else -> WebReader(this, doc, settings)
    }

    override fun back() {
        library.save()
        if (visiting && readers.size == 1) return finish()
        readers.removeLastOrNull()?.let(::leave)
    }

    /** A closed document keeps its looks until it is off the screen. */
    private fun leave(reader: Reader) {
        reader.rest()
        library.dropAside(reader.doc.id)
        leaving += reader
    }

    /** The screens have stopped moving. */
    private fun settled() {
        leaving.forEach { it.close() }
        leaving.clear()
        if (readers.isEmpty() || held == null) return
        // Now that nobody sees it, the file just opened can move to the top of the list, where its cover waits for it.
        held = null
        home.showTop()
    }

    override fun onStop() {
        super.onStop()
        library.save()
        for (reader in readers.filter { it.dirty }) lifecycleScope.launch {
            runCatching {
                reader.asideIsNew = true
                library.putAside(reader.doc, reader::save)
            }.onFailure {
                reader.asideIsNew = false
                android.util.Log.w("Octavo", it)
            }
            if (reader !in readers) library.dropAside(reader.doc.id)
        }
    }

    override fun onDestroy() {
        (readers + leaving).forEach { it.close() }
        super.onDestroy()
    }

    private fun shareable(file: File) = FileProvider.getUriForFile(this, "$packageName.files", file)

    /** The file as it stands now, with any changes, ready to hand to another app. */
    private suspend fun current(reader: Reader): Uri {
        val file = reader.doc.file ?: return reader.doc.uri
        if (!reader.dirty) return shareable(file)
        return shareable(File(cacheDir, "share/${file.name}").also { it.parentFile!!.mkdirs(); reader.save(it) })
    }

    private fun send(uri: Uri, action: String = Intent.ACTION_SEND) {
        val type = contentResolver.getType(uri) ?: "application/octet-stream"
        val intent = Intent(action).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        if (action == Intent.ACTION_VIEW) intent.setDataAndType(uri, type) else intent.setType(type).putExtra(Intent.EXTRA_STREAM, uri).setClipData(android.content.ClipData.newRawUri(null, uri))
        startActivity(Intent.createChooser(intent, null).putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, arrayOf(componentName)))
    }

    override fun share(reader: Reader) = attempt { send(current(reader)) }

    override fun openElsewhere(reader: Reader) = attempt { send(current(reader), Intent.ACTION_VIEW) }

    private fun shareEntry(entry: Entry) = attempt { library.reopen(entry).let { send(it.file?.let(::shareable) ?: it.uri) } }

    override fun print(reader: Reader) = attempt { reader.print(this) }

    override fun saveCopy(reader: Reader) {
        saving = reader
        val name = reader.doc.name
        val copy = if (reader.dirty) name.substringBeforeLast('.', name) + " (edited)" + name.substringAfterLast('.', "").let { if (it.isEmpty()) "" else ".$it" } else name
        create.launch(copy)
    }

    override fun canReplace(reader: Reader) = !reader.doc.inArchive && reader.doc.uri.scheme == "content" &&
        (reader.doc.uri.authority == "$packageName.files" || checkCallingOrSelfUriPermission(reader.doc.uri, Intent.FLAG_GRANT_WRITE_URI_PERMISSION) == android.content.pm.PackageManager.PERMISSION_GRANTED)

    override fun replace(reader: Reader) {
        saving = reader
        write(reader.doc.uri)
    }

    /** A place for a copy was chosen. Android makes the file at once, and it is empty until it's written. */
    private fun savedAt(target: Uri) {
        if (saving != null) return write(target)
        // Octavo was ended while Android's save screen was open. The changes were put aside and are on their way into the list.
        lifecycleScope.launch {
            withContext(Dispatchers.IO) { if (isEmpty(target)) remove(target) }
            message = listOfNotNull(message, "The copy wasn't saved. Please save it again.").joinToString(" ")
        }
    }

    private fun isEmpty(target: Uri) = runCatching { contentResolver.openInputStream(target)!!.use { it.read() < 0 } }.getOrDefault(false)

    private fun remove(target: Uri) { runCatching { DocumentsContract.deleteDocument(contentResolver, target) } }

    private fun write(target: Uri) = attempt {
        val reader = saving ?: return@attempt
        saving = null
        val changed = reader.dirty
        val finished = File(cacheDir, "save/${reader.doc.id.hashCode()}").also { it.parentFile!!.mkdirs() }
        val original = target == reader.doc.uri
        // An empty file is of no use to anyone. One that was there before stays.
        val new = !original && withContext(Dispatchers.IO) { isEmpty(target) }
        try {
            reader.save(finished)
        } catch (error: Exception) {
            if (new) withContext(Dispatchers.IO) { remove(target) }
            throw error
        }
        withContext(Dispatchers.IO) {
            // "wt" empties the target first. Without it a shorter file would keep the old one's tail.
            fun put(from: File) = contentResolver.openOutputStream(target, "wt")!!.use { to -> from.inputStream().use { it.copyTo(to) } }
            // If replacing the original stops halfway, put back the version that was opened.
            runCatching { put(finished) }.onFailure { error ->
                if (new) remove(target)
                if (!original) throw Problem(if (isFull(error)) "The copy couldn't be saved: there isn't enough free space there. Your file is unchanged." else "The copy couldn't be saved there. Your file is unchanged. Try another folder.")
                runCatching { put(reader.doc.file!!) }.onFailure { throw Problem("The original couldn't be written, and may now be incomplete. Use “Save a copy” now to keep your work.") }
                throw error
            }
            finished.delete()
        }
        toast("Saved")
        if (android.os.Build.VERSION.SDK_INT >= 30) window.decorView.performHapticFeedback(android.view.HapticFeedbackConstants.CONFIRM)
        if (changed) {
            // Carry on from the saved file, at the same place.
            val place = reader.place
            val next = library.open(target)
            place?.let { library.setPlace(next.id, it.label, it.fraction) }
            val at = readers.indexOf(reader)
            val again = readerFor(next.copy(fraction = place?.fraction ?: 0f))
            if (at >= 0) readers[at] = again
            leave(reader)
        }
    }

    override fun viewAs(doc: OpenDoc, kind: String) {
        readers += WebReader(this, doc, settings, kind)
    }

    private fun toast(text: String) = android.widget.Toast.makeText(this, text, if (text.length > 40) android.widget.Toast.LENGTH_LONG else android.widget.Toast.LENGTH_SHORT).show()

    private fun attempt(block: suspend () -> Unit) {
        lifecycleScope.launch {
            try {
                block()
            } catch (error: android.content.ActivityNotFoundException) {
                toast("No other app on this phone can do that.")
            } catch (error: Exception) {
                android.util.Log.w("Octavo", error)
                toast(said(error, "That didn't work. Your file is unchanged."))
            }
        }
    }
}

private fun isFull(error: Throwable) = generateSequence(error) { it.cause }.any { it is ErrnoException && it.errno == OsConstants.ENOSPC }

/** What to tell the person about an error. The system's own words are never shown. */
private fun said(error: Exception, otherwise: String) = when {
    error is Problem -> error.message!!
    isFull(error) -> "There isn't enough free space on this phone."
    else -> otherwise
}

/** A file on its way in. `amount` is how much of it has arrived, when that can be known. */
private class Fetching {
    var job: Job? = null
    var amount by mutableStateOf<Float?>(null)
}

private class PickFile : ActivityResultContract<Unit, Uri?>() {
    override fun createIntent(context: android.content.Context, input: Unit) = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
    override fun parseResult(resultCode: Int, intent: Intent?) = intent?.data
}

private class CreateFile : ActivityResultContract<String, Uri?>() {
    override fun createIntent(context: android.content.Context, input: String): Intent {
        val type = android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(Formats.extension(input)) ?: "application/octet-stream"
        return Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(type).putExtra(Intent.EXTRA_TITLE, input)
    }
    override fun parseResult(resultCode: Int, intent: Intent?) = intent?.data
}
