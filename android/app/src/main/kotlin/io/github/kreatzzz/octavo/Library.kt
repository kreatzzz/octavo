package io.github.kreatzzz.octavo

import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.security.MessageDigest

/** One file someone has opened, and where they stopped. */
data class Entry(
    val id: String,
    val name: String,
    val kind: String,
    val size: Long,
    /** Where the original lives, when Android lets us go back to it. */
    val uri: String? = null,
    val opened: Long = 0,
    val kept: Boolean = false,
    val place: String = "",
    val fraction: Float = 0f,
)

/** A file ready for a reader. Everything except audio and video is a private copy, so the original can't be changed by accident. */
data class OpenDoc(val id: String, val name: String, val kind: String, val size: Long, val file: File?, val uri: Uri, val fraction: Float = 0f, val inArchive: Boolean = false)

/** A problem in words for the person. Any other error gets a sentence from whoever catches it. */
class Problem(text: String) : IOException(text)

class Library(private val context: Context) {
    val formats = Formats(context)
    val entries = mutableStateListOf<Entry>()
    private val index = File(context.filesDir, "library.json")
    private val covers = File(context.filesDir, "covers").apply { mkdirs() }
    /** Goes up when a cover is added, so the home screen looks again. */
    var coverCount by mutableIntStateOf(0)
        private set
    private val docs = File(context.filesDir, "docs")
    /** Covers seen lately, so home and a document that is still loading can show them at once. */
    private val faces = LruCache<String, ImageBitmap>(24)

    init {
        runCatching {
            val list = JSONArray(index.readText())
            repeat(list.length()) { i ->
                val item = list.getJSONObject(i)
                entries += Entry(
                    id = item.getString("id"), name = item.getString("name"), kind = item.getString("kind"), size = item.getLong("size"),
                    uri = item.optString("uri").ifEmpty { null }, opened = item.getLong("opened"), kept = item.getBoolean("kept"),
                    place = item.optString("place"), fraction = item.optDouble("fraction", 0.0).toFloat(),
                )
            }
        }
    }

    /** Brings in a file from anywhere on the phone. `progress` hears how much of it has arrived, when its size is known. */
    suspend fun open(uri: Uri, progress: (Float) -> Unit = {}): OpenDoc = withContext(Dispatchers.IO) {
        val resolver = context.contentResolver
        val lasting = uri.scheme == ContentResolver.SCHEME_CONTENT && takePermission(resolver, uri)
        val (name, size) = describe(resolver, uri)
        val mime = resolver.getType(uri)
        val guess = formats.detect(name, mime, null)
        if (guess == "video" || guess == "audio") {
            val id = hash(uri.toString().toByteArray())
            if (lasting) remember(Entry(id, name, guess, size, uri.toString()))
            return@withContext OpenDoc(id, name, guess, size, null, uri, entries.find { it.id == id }?.fraction ?: 0f)
        }
        val temp = File.createTempFile("open", null, context.cacheDir)
        try {
            val stream = resolver.openInputStream(uri) ?: throw Problem("This file can't be found any more. It may have been moved or deleted.")
            stream.use { from ->
                temp.outputStream().use { to ->
                    val buffer = ByteArray(1 shl 16)
                    var arrived = 0L
                    while (true) {
                        ensureActive()
                        val count = from.read(buffer)
                        if (count < 0) break
                        to.write(buffer, 0, count)
                        arrived += count
                        if (size > 0) progress((arrived.toFloat() / size).coerceAtMost(1f))
                    }
                }
            }
            // The same file opened from two places is one entry, so its place is remembered either way.
            val id = temp.inputStream().use { hash(it.readNBytesCompat(1 shl 20) + temp.length().toString().toByteArray()) }
            val file = File(docs, "$id/${safeName(name)}")
            file.parentFile!!.mkdirs()
            if (!temp.renameTo(file)) temp.copyTo(file, overwrite = true)
            val kind = formats.detect(name, mime, file)
            remember(Entry(id, name, kind, file.length(), if (lasting) uri.toString() else null))
            trim(id)
            OpenDoc(id, name, kind, file.length(), file, uri, entries.first { it.id == id }.fraction)
        } finally {
            temp.delete()
        }
    }

    suspend fun reopen(entry: Entry, progress: (Float) -> Unit = {}): OpenDoc {
        val copy = File(docs, entry.id).listFiles()?.firstOrNull()
        // The original first, in case it has changed since. The private copy is the fallback.
        entry.uri?.let { uri -> runCatching { return open(Uri.parse(uri), progress).also { if (it.id != entry.id) replace(entry, it.id) } }.onFailure { if (it is CancellationException) throw it } }
        copy ?: throw Problem("${entry.name} has been moved or deleted.")
        remember(entry)
        return OpenDoc(entry.id, entry.name, entry.kind, copy.length(), copy, Uri.fromFile(copy), entry.fraction)
    }

    /** A changed file gets a new id. It takes over the old one's place in the list. */
    private suspend fun replace(old: Entry, id: String) = withContext(Dispatchers.Main) {
        val at = entries.indexOfFirst { it.id == id }
        if (at >= 0) entries[at] = entries[at].copy(kept = old.kept, place = old.place, fraction = old.fraction)
        remove(old)
    }

    private suspend fun remember(entry: Entry) = withContext(Dispatchers.Main) {
        val known = entries.find { it.id == entry.id }
        entries.removeAll { it.id == entry.id }
        entries.add(0, entry.copy(opened = System.currentTimeMillis(), kept = known?.kept ?: false, place = known?.place ?: "", fraction = known?.fraction ?: 0f, uri = entry.uri ?: known?.uri))
        save()
    }

    fun setPlace(id: String, label: String, fraction: Float) = change(id) { it.copy(place = label, fraction = fraction) }

    fun setKept(id: String, kept: Boolean) = change(id) { it.copy(kept = kept) }.also { save() }

    private fun change(id: String, edit: (Entry) -> Entry) {
        val at = entries.indexOfFirst { it.id == id }
        if (at >= 0) entries[at] = edit(entries[at])
    }

    fun remove(entry: Entry) {
        entries.removeAll { it.id == entry.id }
        File(docs, entry.id).deleteRecursively()
        coverOf(entry.id).delete()
        faces.remove(entry.id)
        save()
    }

    /** Forgets every file that isn't pinned, and Octavo's copies of them. */
    fun clear() {
        entries.filterNot { it.kept }.forEach(::remove)
        tidy(0)
    }

    /** Files made on the way, to share, save, print or look inside an archive. An app that got one may need it for a while. */
    fun tidy(age: Long = 24 * 3600_000) {
        val old = System.currentTimeMillis() - age
        context.cacheDir.listFiles().orEmpty().filter { file -> TEMPORARY.any(file.name::startsWith) }
            .forEach { it.walkBottomUp().filter { file -> file.lastModified() <= old }.forEach(File::delete) }
    }

    fun save() {
        val list = JSONArray()
        for (entry in entries) list.put(
            JSONObject().put("id", entry.id).put("name", entry.name).put("kind", entry.kind).put("size", entry.size).put("uri", entry.uri ?: "")
                .put("opened", entry.opened).put("kept", entry.kept).put("place", entry.place).put("fraction", entry.fraction.toDouble())
        )
        val temp = File(index.path + ".new")
        temp.writeText(list.toString())
        temp.renameTo(index)
    }

    /** Changes that nobody saved yet, in case the app is ended while it is out of sight. They become a file of their own. */
    private val aside = File(context.filesDir, "unsaved")

    suspend fun putAside(doc: OpenDoc, write: suspend (File) -> Unit) {
        val temp = File(context.cacheDir, "aside-${doc.id}")
        write(temp)
        withContext(Dispatchers.IO) {
            val name = doc.name.substringBeforeLast('.', doc.name) + " (unsaved changes)" + doc.name.substringAfterLast('.', "").let { if (it.isEmpty()) "" else ".$it" }
            val file = File(aside, "${doc.id}/${safeName(name)}")
            file.parentFile!!.mkdirs()
            if (!temp.renameTo(file)) temp.copyTo(file, overwrite = true).also { temp.delete() }
        }
    }

    fun asideOf(id: String): File? = File(aside, id).listFiles()?.firstOrNull()

    fun dropAside(id: String) { File(aside, id).deleteRecursively() }

    /** Puts what was left behind into the list. Gives back the names. */
    suspend fun recover(): List<String> = aside.listFiles().orEmpty().mapNotNull { folder ->
        folder.listFiles()?.firstOrNull()?.let { file -> runCatching { open(Uri.fromFile(file)).name }.getOrNull() }.also { folder.deleteRecursively() }
    }

    fun coverOf(id: String) = File(covers, "$id.webp")

    fun faceOf(id: String): ImageBitmap? = faces[id]

    suspend fun face(id: String): ImageBitmap? = faces[id] ?: withContext(Dispatchers.IO) { BitmapFactory.decodeFile(coverOf(id).path)?.asImageBitmap() }?.also { faces.put(id, it) }

    /** A small picture of the first page for the home screen. Files opened from inside an archive have no entry and get none. */
    suspend fun setCover(id: String, picture: Bitmap) {
        if (entries.none { it.id == id }) return
        withContext(Dispatchers.IO) {
            @Suppress("DEPRECATION") val format = if (Build.VERSION.SDK_INT >= 30) Bitmap.CompressFormat.WEBP_LOSSY else Bitmap.CompressFormat.WEBP
            coverOf(id).outputStream().use { picture.compress(format, 85, it) }
        }
        faces.remove(id)
        coverCount++
    }

    /** Keeps the list short and the copies under 1 GB, oldest first out. Kept files stay. */
    private suspend fun trim(current: String) = withContext(Dispatchers.Main) {
        var total = 0L
        val drop = entries.filterIndexed { i, entry ->
            total += File(docs, entry.id).walk().sumOf { it.length() }
            !entry.kept && entry.id != current && (i >= 60 || total > 1L shl 30)
        }
        drop.forEach(::remove)
    }

    private fun takePermission(resolver: ContentResolver, uri: Uri): Boolean {
        for (flags in listOf(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION, Intent.FLAG_GRANT_READ_URI_PERMISSION))
            if (runCatching { resolver.takePersistableUriPermission(uri, flags) }.isSuccess) return true
        return false
    }

    private fun describe(resolver: ContentResolver, uri: Uri): Pair<String, Long> {
        if (uri.scheme == ContentResolver.SCHEME_CONTENT) runCatching {
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { row ->
                if (row.moveToFirst() && !row.isNull(0)) return row.getString(0) to (if (row.isNull(1)) 0L else row.getLong(1))
            }
        }
        val file = uri.path?.let(::File)
        return (file?.name ?: "File") to (file?.length() ?: 0L)
    }

    companion object {
        private val TEMPORARY = listOf("share", "save", "inside", "print", "open", "aside")

        /** File names come from other people. Only the last part is used, without anything a path could be made of. */
        fun safeName(name: String): String =
            name.substringAfterLast('/').substringAfterLast('\\').filter { it.code >= 32 }.trim().trimStart('.').takeLast(120).ifEmpty { "File" }

        private fun hash(data: ByteArray) = MessageDigest.getInstance("SHA-256").digest(data).take(12).joinToString("") { "%02x".format(it) }
    }
}

/** The few choices people can make, kept in plain preferences. */
class Settings(context: Context) {
    private val store = context.getSharedPreferences("settings", Context.MODE_PRIVATE)

    var appearance by mutableStateOf(store.getString("appearance", "system")!!)
        private set
    var wallpaperColors by mutableStateOf(store.getBoolean("wallpaperColors", true))
        private set
    var darkPages by mutableStateOf(store.getBoolean("darkPages", false))
        private set
    var reflow by mutableStateOf(store.getBoolean("reflow", false))
        private set
    var textSize by mutableStateOf(store.getFloat("textSize", 1f))
        private set

    var updates by mutableStateOf(store.getBoolean("updates", true))
        private set

    /** Home says once that files can open with Octavo. It stays until answered, or until Octavo is started again. */
    var offersDefaults by mutableStateOf(!store.getBoolean("offeredDefaults", false))
        private set

    fun defaultsOffered(answered: Boolean = false) {
        if (answered) offersDefaults = false
        store.edit().putBoolean("offeredDefaults", true).apply()
    }

    fun chooseUpdates(value: Boolean) { updates = value; store.edit().putBoolean("updates", value).apply() }
    fun chooseAppearance(value: String) { appearance = value; store.edit().putString("appearance", value).apply() }
    fun chooseWallpaperColors(value: Boolean) { wallpaperColors = value; store.edit().putBoolean("wallpaperColors", value).apply() }
    fun chooseDarkPages(value: Boolean) { darkPages = value; store.edit().putBoolean("darkPages", value).apply() }
    fun chooseReflow(value: Boolean) { reflow = value; store.edit().putBoolean("reflow", value).apply() }
    fun chooseTextSize(value: Float) { textSize = value; store.edit().putFloat("textSize", value).apply() }
}
