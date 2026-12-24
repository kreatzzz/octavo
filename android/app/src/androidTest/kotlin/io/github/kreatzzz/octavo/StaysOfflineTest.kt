package io.github.kreatzzz.octavo

import android.content.pm.PackageManager
import android.webkit.WebView
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.test.ext.junit.runners.AndroidJUnit4
import io.github.kreatzzz.octavo.reader.localPlayer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.net.InetAddress
import java.net.ServerSocket
import java.net.SocketTimeoutException
import java.util.concurrent.ConcurrentLinkedQueue
import kotlin.concurrent.thread

/** Octavo may go online for its own updates. Documents may not, however hard they try. */
@RunWith(AndroidJUnit4::class)
class StaysOfflineTest : OnDevice() {
    /** Plays the internet: the remote.* files point here, and every connection counts, answered or not. */
    private class Listener : AutoCloseable {
        val heard = ConcurrentLinkedQueue<String>()
        private val server = ServerSocket(8917, 50, InetAddress.getByName("127.0.0.1"))
        private val ear = thread {
            while (!server.isClosed) runCatching {
                server.accept().use { caller ->
                    caller.soTimeout = 500
                    // Encrypted calls can't be read, but they are calls all the same.
                    heard += try { caller.getInputStream().bufferedReader().readLine().orEmpty().take(80) } catch (_: SocketTimeoutException) { "silent call" }
                    caller.getOutputStream().write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray())
                }
            }
        }
        override fun close() {
            server.close()
            ear.join(2000)
        }
    }

    @Test
    fun documentsReachNothing() = Listener().use { listener ->
        // First the proof that this test would notice: a web view without Octavo's locks opens the same page.
        val page = tools.context.assets.open("remote.html").use { it.readBytes() }.decodeToString()
        val open = onMain { WebView(app).apply { settings.javaScriptEnabled = true; loadDataWithBaseURL("http://127.0.0.1:8917/", page, "text/html", "utf-8", null) } }
        val end = System.currentTimeMillis() + 20_000
        while (listener.heard.size < 5 && System.currentTimeMillis() < end) Thread.sleep(200)
        onMain { open.stopLoading(); open.destroy() }
        assertTrue("an unlocked web view is heard: ${listener.heard}", listener.heard.size >= 5)
        Thread.sleep(2000)
        listener.heard.clear()

        val names = tools.context.assets.list("")!!.filter { it.startsWith("remote.") }
        assertTrue("$names", names.size >= 10)
        for (name in names) {
            val reader = open(name)
            assertEquals(name, null, onMain { reader.failure })
            picture(name, 2500)
            assertEquals("$name went online", emptyList<String>(), listener.heard.toList())
            back()
        }
    }

    @Test
    fun filmsReachNothing() = Listener().use { listener ->
        var refused: PlaybackException? = null
        val player = onMain {
            localPlayer(app).build().apply {
                addListener(object : Player.Listener { override fun onPlayerError(error: PlaybackException) { refused = error } })
                setMediaItem(MediaItem.fromUri("http://127.0.0.1:8917/film.mp4"))
                prepare()
            }
        }
        val end = System.currentTimeMillis() + 10_000
        while (refused == null && System.currentTimeMillis() < end) Thread.sleep(100)
        onMain { player.release() }
        assertTrue("the player refuses", refused != null)
        assertEquals(emptyList<String>(), listener.heard.toList())
    }

    @Test
    fun asksForNoMoreThanItNeeds() {
        val asked = app.packageManager.getPackageInfo(app.packageName, PackageManager.GET_PERMISSIONS).requestedPermissions.orEmpty().filter { !it.startsWith(app.packageName) }
        assertEquals(setOf("android.permission.INTERNET", "android.permission.REQUEST_INSTALL_PACKAGES"), asked.toSet())
    }
}
