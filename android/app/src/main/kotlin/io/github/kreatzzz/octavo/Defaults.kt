package io.github.kreatzzz.octavo

import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

/** One type of file, the way other apps announce it. Android remembers an app for each of these on its own. */
enum class FileType(val mime: String) {
    PDF("application/pdf"),
    DOCX("application/vnd.openxmlformats-officedocument.wordprocessingml.document"), DOC("application/msword"),
    XLSX("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"), XLS("application/vnd.ms-excel"),
    PPTX("application/vnd.openxmlformats-officedocument.presentationml.presentation"), PPT("application/vnd.ms-powerpoint"),
    JPG("image/jpeg"), PNG("image/png"), GIF("image/gif"), WEBP("image/webp"), HEIC("image/heic"),
    TXT("text/plain"), EPUB("application/epub+zip"), ZIP("application/zip"),
    MP3("audio/mpeg"), M4A("audio/mp4"), WAV("audio/x-wav"),
    MP4("video/mp4"), MKV("video/x-matroska");

    val ending = name.lowercase()
    /** In a sentence. */
    val files get() = if (this == PDF) "PDF files" else ".$ending files"
}

/** Who opens a type of file now. Without a name nobody is chosen, and Android asks each time. */
data class Opener(val name: String?, val app: String? = null)

/**
 * Which files open with Octavo. Android has no way for an app to make itself the one that opens a type: people choose that in
 * Android's own question. So Octavo has a small file of each type to make Android ask, and reads back what was chosen.
 */
class Defaults(private val context: Context) {
    val kinds = listOf(
        "PDF" to listOf(FileType.PDF), "Word" to listOf(FileType.DOCX, FileType.DOC), "Excel" to listOf(FileType.XLSX, FileType.XLS),
        "PowerPoint" to listOf(FileType.PPTX, FileType.PPT), "Pictures" to listOf(FileType.JPG, FileType.PNG, FileType.GIF, FileType.WEBP, FileType.HEIC),
        "Text" to listOf(FileType.TXT), "E-books" to listOf(FileType.EPUB), "Zip files" to listOf(FileType.ZIP),
        "Audio" to listOf(FileType.MP3, FileType.M4A, FileType.WAV), "Video" to listOf(FileType.MP4, FileType.MKV),
    )
    var openers by mutableStateOf<Map<FileType, Opener>>(emptyMap())
        private set
    /** The type whose sample has just come back to Octavo. */
    var arrived by mutableStateOf<FileType?>(null)

    private fun uri(type: FileType): Uri = FileProvider.getUriForFile(context, "${context.packageName}.files", File(context.cacheDir, "samples/sample.${type.ending}"))
    private fun ask(type: FileType) = Intent(Intent.ACTION_VIEW).setDataAndType(uri(type), type.mime)

    fun isOurs(opener: Opener?) = opener?.app == context.packageName

    suspend fun refresh() {
        openers = withContext(Dispatchers.IO) { FileType.entries.associateWith(::opener) }
    }

    private fun opener(type: FileType): Opener {
        val packages = context.packageManager
        val chosen = packages.resolveActivity(ask(type), PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo ?: return Opener(null)
        // When nobody is chosen, the answer is Android's own screen that asks, which is not among the apps that can open the file.
        val able = packages.queryIntentActivities(ask(type), PackageManager.MATCH_DEFAULT_ONLY)
        if (able.none { it.activityInfo.packageName == chosen.packageName }) return Opener(null)
        return Opener(chosen.applicationInfo.loadLabel(packages).toString(), chosen.packageName)
    }

    /**
     * The app that Android keeps at the top of its question, if it isn't Octavo. "Always" is offered for that one only.
     *
     * Up to Android 12 it is the app used last, so using Octavo once is enough. Since Android 13 the first one ever picked stays:
     * the system removes the old entry from a copy of its list (PreferredActivityHelper.setLastChosenActivity). Only choosing
     * "Always" replaces it. Asking for all entries, of no app in particular, also gives those that aren't "Always".
     */
    fun onTop(type: FileType): Opener? {
        if (Build.VERSION.SDK_INT < 33) return null
        val packages = context.packageManager
        val filters = ArrayList<IntentFilter>()
        val apps = ArrayList<ComponentName>()
        @Suppress("DEPRECATION") runCatching { packages.getPreferredActivities(filters, apps, null) }
        val able = packages.queryIntentActivities(ask(type), PackageManager.MATCH_DEFAULT_ONLY).map { it.activityInfo }
        val at = filters.indices.firstOrNull { i ->
            filters[i].match(Intent.ACTION_VIEW, type.mime, "content", uri(type), null, "Octavo") >= 0 &&
                apps[i].packageName != context.packageName && able.any { it.packageName == apps[i].packageName && it.name == apps[i].className }
        } ?: return null
        val app = able.first { it.packageName == apps[at].packageName }
        return Opener(app.applicationInfo.loadLabel(packages).toString(), app.packageName)
    }

    /** Makes Android ask, by opening a small file of that type. A chooser made by the app would leave out "Always". */
    suspend fun choose(type: FileType, from: Context) {
        withContext(Dispatchers.IO) {
            val sample = File(context.cacheDir, "samples/sample.${type.ending}")
            sample.parentFile!!.mkdirs()
            context.assets.open("samples/${sample.name}").use { input -> sample.outputStream().use(input::copyTo) }
        }
        from.startActivity(ask(type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
    }

    /** A sample that came back isn't something anyone wants to read. */
    fun isSample(uri: Uri?): Boolean {
        val type = FileType.entries.find { uri != null && uri == uri(it) } ?: return false
        arrived = type
        return true
    }

    /** Android's page about an app, where what it opens can be cleared. */
    fun showSettings(app: String, from: Context) {
        val link = Uri.parse("package:$app")
        // Xiaomi keeps the button on the app's main page.
        val page = if (Build.VERSION.SDK_INT >= 31 && Build.MANUFACTURER.lowercase() != "xiaomi") Settings.ACTION_APP_OPEN_BY_DEFAULT_SETTINGS else Settings.ACTION_APPLICATION_DETAILS_SETTINGS
        try {
            from.startActivity(Intent(page, link))
        } catch (missing: ActivityNotFoundException) {
            from.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, link))
        }
    }
}
