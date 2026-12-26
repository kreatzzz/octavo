package io.github.kreatzzz.octavo.reader

import android.app.Activity
import android.graphics.Bitmap
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import io.github.kreatzzz.octavo.OpenDoc
import java.io.File

data class OutlineItem(val id: String, val title: String, val level: Int)

/** Where the reader is. `count` is 0 for documents without pages. */
data class Place(val label: String, val fraction: Float, val index: Int = 0, val count: Int = 0)

data class Found(val current: Int, val count: Int)

enum class Failure { Damaged, Password, Unsupported, TooBig, Empty }

data class Abilities(
    val search: Boolean = false,
    val textSize: Boolean = false,
    val reflow: Boolean = false,
    val edit: Boolean = false,
    val print: Boolean = false,
    val darkPages: Boolean = false,
    val pages: Boolean = false,
)

/** One open document. The screen around it only knows this much, whatever the format. */
abstract class Reader(val doc: OpenDoc) {
    var title by mutableStateOf<String?>(null)
    var ready by mutableStateOf(false)
    var failure by mutableStateOf<Pair<Failure, String>?>(null)
    var outline by mutableStateOf<List<OutlineItem>>(emptyList())
    var place by mutableStateOf<Place?>(null)
    var can by mutableStateOf(Abilities())
    var notes by mutableStateOf<List<String>>(emptyList())
    var found by mutableStateOf<Found?>(null)
    var editing by mutableStateOf(false)
    var dirty by mutableStateOf(false)
    /** The floating controls. One tap on the document hides or shows them. */
    var controls by mutableStateOf(true)
    /** A web, mail or phone link someone tapped, waiting for a yes before leaving the app. */
    var link by mutableStateOf<String?>(null)

    /** Only web, mail and phone links may leave. Anything else could start something in another app, or points to a file that isn't here. */
    protected fun follow(url: String) {
        if (url.substringBefore(':', "").lowercase() in setOf("http", "https", "mailto", "tel", "sms")) link = url
        else message = "This link leads to another file or app, so Octavo can't follow it."
    }

    /** The entry of the contents being read, when that can be known. */
    open val currentHeading: OutlineItem? get() = place?.takeIf { it.count > 1 && it.count == outline.size }?.let { outline.getOrNull(it.index) }

    /** The file is locked and a password would open it. */
    var asksPassword by mutableStateOf(false)
    open fun unlock(password: String) {}

    /** Something short to tell the person, shown once. */
    var message by mutableStateOf<String?>(null)

    open fun find(query: String) {}
    open fun findStep(by: Int) {}
    open fun goTo(item: OutlineItem) {}
    open fun goToIndex(index: Int) {}
    open fun changeEditing(on: Boolean) { editing = on }

    /** Finds the changes the app put aside when it left the screen. */
    var aside: (() -> File?)? = null
    /** Nothing was changed since they were put aside. */
    var asideIsNew = false

    /** Writes the document with its changes into a new file. */
    open suspend fun save(to: File) { doc.file!!.copyTo(to, overwrite = true) }
    open suspend fun print(activity: Activity) {}
    /** The face of the document for the home screen, about `width` pixels wide. */
    open suspend fun cover(width: Int): Bitmap? = null
    /** Something can be seen. Until then the first page from last time stands in for it, or a sign that it is loading. */
    open val shown: Boolean get() = ready
    /** Opening takes so long that something may be wrong. It goes on all the same. */
    open val slow: Boolean get() = false

    /** The screen is on its way out. Nothing may go on by itself, but it still has to look the same. */
    open fun rest() {}
    open fun close() {}

    /** Draws the document edge to edge. `padding` is the space the floating controls cover. */
    @Composable
    abstract fun Content(padding: PaddingValues)

    /** Something that takes the dock's place for a moment, such as what to do with selected text. */
    open val bar: (@Composable () -> Unit)? get() = null

    /** Tools shown in place of the dock while editing, for readers that have them. */
    @Composable
    open fun EditTools() {}
}
