package io.github.kreatzzz.octavo.reader

import android.content.Context
import android.net.Uri
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.runtime.Composable
import io.github.kreatzzz.octavo.OpenDoc
import java.io.File
import java.util.zip.ZipFile

/** A file that can't be shown. The screen around it offers the other ways to look at it. */
class PlainReader(doc: OpenDoc, why: Pair<Failure, String>) : Reader(doc) {
    init { failure = why }

    @Composable
    override fun Content(padding: PaddingValues) = Unit
}

/** Pages, Numbers and Keynote files can't be read outside Apple's apps, but most carry a preview. */
object IWork {
    fun preview(context: Context, doc: OpenDoc): OpenDoc? = runCatching {
        ZipFile(doc.file!!).use { zip ->
            val entry = zip.getEntry("QuickLook/Preview.pdf") ?: zip.getEntry("preview.jpg") ?: zip.getEntry("QuickLook/Thumbnail.jpg") ?: return null
            if (entry.size > 200L shl 20) return null
            val pdf = entry.name.endsWith("pdf")
            val file = File(context.cacheDir, "inside/${doc.id}-preview.${if (pdf) "pdf" else "jpg"}")
            file.parentFile!!.mkdirs()
            zip.getInputStream(entry).use { from -> file.outputStream().use { from.copyTo(it) } }
            doc.copy(kind = if (pdf) "pdf" else "photo", file = file, inArchive = true)
        }
    }.getOrNull()
}
