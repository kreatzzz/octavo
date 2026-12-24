package io.github.kreatzzz.octavo

import android.content.Context
import org.json.JSONObject
import java.io.File
import java.util.zip.ZipFile

/** Which reader opens which file. The table is shared with the iOS app and lives in renderers/src/formats.json. */
class Formats(context: Context) {
    private val byExtension = HashMap<String, String>()
    private val byMime = HashMap<String, String>()
    private val names = HashMap<String, String>()
    private val groupOf = LinkedHashMap<String, String>()

    init {
        val table = JSONObject(context.assets.open("formats.json").bufferedReader().readText())
        for (kind in table.keys()) {
            val entry = table.getJSONObject(kind)
            names[kind] = entry.getString("name")
            groupOf[kind] = entry.getString("group")
            entry.getJSONArray("ext").let { list -> repeat(list.length()) { byExtension.putIfAbsent(list.getString(it), kind) } }
            entry.getJSONArray("mime").let { list -> repeat(list.length()) { byMime.putIfAbsent(list.getString(it), kind) } }
        }
    }

    fun nameOf(kind: String) = names[kind] ?: "File"

    /** The heap a kind belongs to on the home screen, such as "Sheets". */
    fun group(kind: String) = groupOf[kind] ?: OTHER

    /** Every heap, in the order of the table, the leftovers last. */
    val groups get() = groupOf.values.distinct() - OTHER + OTHER

    /** Goes by the file's own first bytes when they are telling, then its name, then what the other app claims. */
    fun detect(name: String, mime: String?, file: File?): String {
        val ext = extension(name)
        val named = byExtension[ext] ?: byExtension[name.lowercase()]
        val claimed = byMime[mime?.lowercase()] ?: mime?.substringBefore('/')?.let { byMime["$it/*"] }
        val head = file?.inputStream()?.use { it.readNBytesCompat(4096) } ?: return named ?: claimed ?: "unknown"
        val seen = sniff(head, file)
        return when {
            ext == "ts" -> if (head.firstOrNull() == 0x47.toByte()) "video" else "text"
            named == null -> seen ?: claimed?.takeIf { it != "text" || looksLikeText(head) } ?: if (looksLikeText(head)) "text" else "unknown"
            // Office files that are really something else inside, such as a locked workbook or an RTF letter named .doc.
            seen == "rtf" -> "rtf"
            seen == "container" -> named
            named in zipped && seen !in zipped && seen != null -> seen
            named in setOf("iwork", "database") && seen == null && looksLikeText(head) -> "text"
            else -> named
        }.let { if (it == "container") "legacy" else it }
    }

    private val zipped = setOf("word", "sheet", "slides", "odt", "odp", "iwork", "ebook", "comic", "archive")

    private fun sniff(head: ByteArray, file: File): String? {
        fun starts(text: String, at: Int = 0) = head.size >= at + text.length && text.indices.all { head[at + it] == text[it].code.toByte() }
        fun bytes(vararg values: Int) = head.size >= values.size && values.indices.all { head[it] == values[it].toByte() }
        return when {
            starts("%PDF") -> "pdf"
            bytes(0x50, 0x4b, 3, 4) -> insideZip(file)
            bytes(0xd0, 0xcf, 0x11, 0xe0) -> "container"
            starts("{\\rtf") -> "rtf"
            starts("SQLite format 3") -> "database"
            bytes(0xff, 0xd8, 0xff) || bytes(0x89, 0x50, 0x4e, 0x47) || starts("GIF8") || starts("WEBP", 8) || starts("BM") && head.size > 14 && head[14] == 40.toByte() -> "photo"
            starts("ftypheic", 4) || starts("ftypheix", 4) || starts("ftypmif1", 4) || starts("ftypavif", 4) -> "photo"
            starts("8BPS") || bytes(0xff, 0x0a) || bytes(0, 0, 0, 0x0c, 0x4a, 0x58, 0x4c) || starts("II*") || starts("MM\u0000*") -> "image"
            starts("ftyp", 4) || bytes(0x1a, 0x45, 0xdf, 0xa3) -> "video"
            starts("ID3") || starts("fLaC") || starts("OggS") || starts("WAVE", 8) -> "audio"
            starts("7z\u00bc\u00af") || bytes(0x1f, 0x8b) || starts("BZh") || starts("\u00fd7zXZ") || starts("ustar", 257) -> "archive"
            starts("BOOKMOBI", 60) -> "ebook"
            starts("BEGIN:VCALENDAR") -> "calendar"
            starts("BEGIN:VCARD") -> "contact"
            else -> null
        }
    }

    private fun insideZip(file: File): String = runCatching {
        ZipFile(file).use { zip ->
            val type = zip.getEntry("mimetype")?.let { entry -> zip.getInputStream(entry).use { String(it.readNBytesCompat(200)) } }.orEmpty()
            when {
                "epub" in type -> "ebook"
                "opendocument.text" in type -> "odt"
                "opendocument.spreadsheet" in type -> "sheet"
                "opendocument" in type -> "odp"
                zip.getEntry("[Content_Types].xml") == null -> "archive"
                zip.entries().asSequence().any { it.name.startsWith("word/") } -> "word"
                zip.entries().asSequence().any { it.name.startsWith("xl/") } -> "sheet"
                zip.entries().asSequence().any { it.name.startsWith("ppt/") } -> "slides"
                else -> "archive"
            }
        }
    }.getOrDefault("archive")

    private fun looksLikeText(head: ByteArray): Boolean {
        if (head.size >= 2 && (head[0] == 0xff.toByte() && head[1] == 0xfe.toByte() || head[0] == 0xfe.toByte() && head[1] == 0xff.toByte())) return true
        return head.count { it in 0..8 || it in 14..26 || it in 28..31 } <= head.size / 50
    }

    companion object {
        private const val OTHER = "Other"

        fun extension(name: String): String = name.substringAfterLast('.', "").lowercase()
    }
}

fun java.io.InputStream.readNBytesCompat(limit: Int): ByteArray {
    val buffer = ByteArray(limit)
    var size = 0
    while (size < limit) {
        val read = read(buffer, size, limit - size)
        if (read < 0) break
        size += read
    }
    return buffer.copyOf(size)
}
