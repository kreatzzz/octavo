package io.github.kreatzzz.octavo.reader

import android.content.Context
import android.net.Uri
import android.text.format.Formatter
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import io.github.kreatzzz.octavo.Formats
import io.github.kreatzzz.octavo.Library
import io.github.kreatzzz.octavo.OpenDoc
import io.github.kreatzzz.octavo.readNBytesCompat
import io.github.kreatzzz.octavo.ui.Leader
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.apache.commons.compress.archivers.sevenz.SevenZFile
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream
import org.apache.commons.compress.archivers.zip.ZipFile
import org.apache.commons.compress.compressors.CompressorStreamFactory
import java.io.BufferedInputStream
import java.io.File
import java.io.IOException
import java.io.InputStream

/** One file inside an archive. `path` is cleaned for showing. `raw` is the name to ask the archive for. */
class Packed(val path: List<String>, val raw: String, val size: Long, val locked: Boolean = false) {
    val name get() = path.last()
}

/** Lists what is inside and opens one file at a time. Nothing is unpacked until it is asked for. */
class ArchiveReader(private val context: Context, doc: OpenDoc, private val formats: Formats, private val open: (OpenDoc) -> Unit) : Reader(doc) {
    private var files by mutableStateOf<List<Packed>>(emptyList())
    private var folder by mutableStateOf<List<String>>(emptyList())
    private var query by mutableStateOf("")
    private var busy by mutableStateOf(false)
    private var problem by mutableStateOf<String?>(null)

    private suspend fun load() = withContext(Dispatchers.IO) {
        try {
            files = list()
            val locked = files.count { it.locked }
            notes = buildList {
                if (locked > 0) add(if (locked == files.size) "The files inside are locked with a password. Octavo can list them but not open them." else "$locked of the files inside are locked with a password.")
                if (files.size >= MAX_FILES) add("Only the first $MAX_FILES files are listed.")
            }
            can = Abilities(search = true)
            place = Place(if (files.size == 1) "1 file" else "${files.size} files", 0f)
            if (files.isEmpty()) failure = Failure.Empty to "This archive is empty." else ready = true
        } catch (error: Throwable) {
            if (error !is Exception && error !is OutOfMemoryError) throw error
            failure = Failure.Damaged to "This archive can't be opened. It is damaged, locked with a password, or of a kind Octavo doesn't support."
        }
    }

    private fun packed(name: String, size: Long, locked: Boolean = false): Packed? {
        val path = name.split('/', '\\').filter { it.isNotBlank() && it != "." && it != ".." }.map { part -> part.filter { it.code >= 32 } }
        return if (path.isEmpty()) null else Packed(path, name, size, locked)
    }

    private fun list(): List<Packed> {
        val file = doc.file!!
        val out = ArrayList<Packed>()
        when (type(file)) {
            "zip" -> ZipFile.builder().setFile(file).get().use { zip ->
                for (entry in zip.entries) if (!entry.isDirectory && out.size < MAX_FILES) packed(entry.name, entry.size, entry.generalPurposeBit.usesEncryption())?.let(out::add)
            }
            "7z" -> SevenZFile.builder().setFile(file).setMaxMemoryLimitKiB(MEMORY).get().use { seven ->
                for (entry in seven.entries) if (!entry.isDirectory && out.size < MAX_FILES) packed(entry.name ?: file.nameWithoutExtension, entry.size)?.let(out::add)
            }
            "tar" -> TarArchiveInputStream(unpacked(file)).use { tar ->
                while (out.size < MAX_FILES) {
                    val entry = tar.nextEntry ?: break
                    if (entry.isFile) packed(entry.name, entry.size)?.let(out::add)
                }
            }
            else -> {
                val name = doc.name.substringBeforeLast('.').ifEmpty { "File" }
                packed(name, -1)?.let(out::add)
            }
        }
        return out
    }

    /** "single" is one compressed file with no archive around it, like notes.txt.gz. */
    private fun type(file: File): String {
        val head = file.inputStream().use { it.readNBytesCompat(6) }
        if (head.size > 4 && head[0] == 0x50.toByte() && head[1] == 0x4b.toByte()) return "zip"
        if (head.size > 4 && head[0] == '7'.code.toByte() && head[1] == 'z'.code.toByte()) return "7z"
        val start = unpacked(file).use { it.readNBytesCompat(512) }
        return if (start.size == 512 && String(start, 257, 5, Charsets.ISO_8859_1) == "ustar" || doc.name.lowercase().endsWith(".tar")) "tar" else "single"
    }

    private fun unpacked(file: File): InputStream {
        val stream = BufferedInputStream(file.inputStream())
        return try {
            CompressorStreamFactory(true, MEMORY).createCompressorInputStream(stream)
        } catch (error: Exception) {
            stream
        }
    }

    private fun <T> read(packed: Packed, use: (InputStream) -> T): T {
        val file = doc.file!!
        return when (type(file)) {
            "zip" -> ZipFile.builder().setFile(file).get().use { zip -> use(zip.getInputStream(zip.getEntry(packed.raw))) }
            "7z" -> SevenZFile.builder().setFile(file).setMaxMemoryLimitKiB(MEMORY).get().use { seven -> use(seven.getInputStream(seven.entries.first { it.name == packed.raw || it.name == null })) }
            "tar" -> TarArchiveInputStream(unpacked(file)).use { tar ->
                while (true) if ((tar.nextEntry ?: throw IOException("missing")).name == packed.raw) break
                use(tar)
            }
            else -> unpacked(file).use(use)
        }
    }

    private suspend fun openInside(packed: Packed) {
        if (packed.locked) {
            problem = "${packed.name} is locked with a password."
            return
        }
        busy = true
        try {
            val inner = withContext(Dispatchers.IO) {
                val folder = File(context.cacheDir, "inside/${doc.id}-${packed.raw.hashCode().toUInt()}")
                folder.mkdirs()
                val target = File(folder, Library.safeName(packed.name))
                val room = minOf(MAX_BYTES, context.cacheDir.usableSpace - (200L shl 20))
                read(packed) { from ->
                    target.outputStream().use { to ->
                        // Counts what really comes out. The size an archive claims can be a lie.
                        val buffer = ByteArray(1 shl 16)
                        var total = 0L
                        while (true) {
                            val n = from.read(buffer)
                            if (n < 0) break
                            total += n
                            if (total > room) {
                                target.delete()
                                throw TooMuch()
                            }
                            to.write(buffer, 0, n)
                        }
                    }
                }
                OpenDoc("${doc.id}/${packed.raw}", target.name, formats.detect(target.name, null, target), target.length(), target, Uri.fromFile(target), inArchive = true)
            }
            open(inner)
        } catch (error: TooMuch) {
            problem = "${packed.name} is too big to unpack here."
        } catch (error: Exception) {
            problem = "${packed.name} is damaged and can't be unpacked."
        }
        busy = false
    }

    private class TooMuch : IOException()

    override fun find(query: String) {
        this.query = query
        found = if (query.isBlank()) null else files.count { it.name.contains(query, true) }.let { Found(minOf(1, it), it) }
    }

    @Composable
    override fun Content(padding: PaddingValues) {
        LaunchedEffect(Unit) { if (files.isEmpty()) load() }
        val scope = rememberCoroutineScope()
        val context = LocalContext.current
        BackHandler(folder.isNotEmpty() && query.isBlank()) { folder = folder.dropLast(1) }
        val inside = if (query.isBlank()) files.filter { it.path.size > folder.size && it.path.subList(0, folder.size) == folder } else emptyList()
        val folders = inside.filter { it.path.size > folder.size + 1 }.groupBy { it.path[folder.size] }.toSortedMap(String.CASE_INSENSITIVE_ORDER)
        val here = if (query.isBlank()) inside.filter { it.path.size == folder.size + 1 } else files.filter { it.name.contains(query, true) }
        LazyColumn(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface), contentPadding = padding) {
            problem?.let { item { Text(it, Modifier.padding(horizontal = 24.dp, vertical = 12.dp), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium) } }
            if (folder.isNotEmpty() && query.isBlank()) item {
                Text(folder.joinToString(" / "), Modifier.fillMaxWidth().clickable(onClickLabel = "Go up a folder") { folder = folder.dropLast(1) }.padding(horizontal = 24.dp, vertical = 14.dp), color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.bodyMedium)
            }
            items(folders.entries.toList(), { "folder ${it.key}" }) { (name, all) ->
                Leader(name, if (all.size == 1) "1 file" else "${all.size} files", "Folder", Modifier.clickable { folder = folder + name }.padding(horizontal = 24.dp, vertical = 12.dp))
            }
            items(here.sortedBy { it.name.lowercase() }) { file ->
                Leader(
                    file.name, if (file.size >= 0) Formatter.formatShortFileSize(context, file.size) else "",
                    if (query.isBlank()) formats.nameOf(formats.detect(file.name, null, null)) else file.path.dropLast(1).joinToString(" / ").ifEmpty { "At the top" },
                    Modifier.clickable(enabled = !busy) { problem = null; scope.launch { openInside(file) } }.padding(horizontal = 24.dp, vertical = 12.dp),
                )
            }
            if (here.isEmpty() && folders.isEmpty() && ready) item { Column(Modifier.padding(24.dp)) { Text("No files found.", color = MaterialTheme.colorScheme.onSurfaceVariant) } }
        }
    }

    private companion object {
        const val MAX_FILES = 20_000
        const val MAX_BYTES = 1L shl 30
        const val MEMORY = 256 * 1024
    }
}
