package io.github.kreatzzz.octavo

import android.content.Intent
import androidx.core.content.FileProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import io.github.kreatzzz.octavo.reader.Failure
import io.github.kreatzzz.octavo.reader.PdfReader
import io.github.kreatzzz.octavo.reader.Reader
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/** Opens every generated file the way another app would, and takes a picture of each. */
@RunWith(AndroidJUnit4::class)
class OpenFilesTest {
    private val tools = InstrumentationRegistry.getInstrumentation()
    private val app = tools.targetContext
    private val device = UiDevice.getInstance(tools)

    @Before
    fun awake() {
        device.wakeUp()
        device.executeShellCommand("wm dismiss-keyguard")
    }

    private fun <T> onMain(block: () -> T): T {
        var result: T? = null
        tools.runOnMainSync { result = block() }
        @Suppress("UNCHECKED_CAST")
        return result as T
    }

    private fun activity(): MainActivity? = onMain { ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED).filterIsInstance<MainActivity>().firstOrNull() }

    private fun send(name: String, type: String? = null) {
        val file = File(app.cacheDir, "share/$name").apply { parentFile!!.mkdirs() }
        tools.context.assets.open(name).use { from -> file.outputStream().use { from.copyTo(it) } }
        val uri = FileProvider.getUriForFile(app, "${app.packageName}.files", file)
        app.startActivity(
            Intent(Intent.ACTION_VIEW).setClass(app, MainActivity::class.java).setDataAndType(uri, type ?: app.contentResolver.getType(uri))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION),
        )
    }

    /** Waits for the file to be open, or to have said why it can't be. */
    private fun open(name: String): Reader {
        send(name)
        val end = System.currentTimeMillis() + 30_000
        while (System.currentTimeMillis() < end) {
            val reader = activity()?.let { onMain { it.front } }
            if (reader != null && reader.doc.name == name && onMain { reader.ready || reader.failure != null }) return reader
            Thread.sleep(100)
        }
        picture("stuck-$name")
        throw AssertionError("$name did not open in 30 seconds")
    }

    private fun picture(name: String, wait: Long = 700) {
        Thread.sleep(wait)
        device.executeShellCommand("mkdir -p /sdcard/Pictures/octavo")
        device.executeShellCommand("screencap -p /sdcard/Pictures/octavo/$name.png")
    }

    private fun back() = onMain { ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED).filterIsInstance<MainActivity>().firstOrNull()?.back() }

    @Test
    fun everyFile() {
        val broken = mapOf("damaged.docx" to Failure.Damaged, "locked.docx" to Failure.Password, "locked.xlsx" to Failure.Password, "locked.pdf" to Failure.Password, "empty.txt" to Failure.Empty, "mystery.qqq" to Failure.Unsupported)
        val problems = ArrayList<String>()
        for (name in tools.context.assets.list("")!!.filter { '.' in it && '+' !in it }.sorted()) {
            // The system adds folders of its own to the list.
            if (runCatching { tools.context.assets.open(name).close() }.isFailure) continue
            runCatching {
                val reader = open(name)
                val failure = onMain { reader.failure }
                picture(name, if (reader.doc.kind in setOf("slides", "ebook", "video")) 1800 else 700)
                val expected = broken[name]
                if (expected == null && failure != null && "damaged" !in name) problems += "$name: ${failure.first} ${failure.second}"
                if (expected != null && failure?.first != expected) problems += "$name: expected $expected, got ${failure?.first}"
            }.onFailure { problems += "$name: $it" }
            runCatching { back() }
        }
        assertEquals("", problems.joinToString("\n"))
    }

    @Test
    fun homeAndControls() {
        for (name in listOf("octavo.pdf", "history.docx", "budget.xlsx", "slides.pptx", "book.epub", "photo.jpg")) { open(name); Thread.sleep(500); back() }
        app.startActivity(app.packageManager.getLaunchIntentForPackage(app.packageName)!!.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        assertTrue(device.wait(Until.hasObject(By.text("Open a file")), 60_000))
        picture("home")
        device.findObject(By.desc("Settings")).click()
        assertTrue(device.wait(Until.hasObject(By.text("Appearance")), 5_000))
        picture("settings")
        device.pressBack()

        open("octavo.pdf")
        tapTool("Contents")
        picture("pdf-contents")
        device.pressBack()
        tapTool("Search")
        assertTrue(device.wait(Until.hasObject(By.clazz("android.widget.EditText")), 5_000))
        device.findObject(By.clazz("android.widget.EditText")).text = "octavo"
        assertTrue("search counts", device.wait(Until.hasObject(By.textContains(" of ")), 10_000))
        picture("pdf-search", 1200)
        tapTool("Close search")
        tapTool("More")
        assertTrue(device.wait(Until.hasObject(By.text("Pages")), 5_000))
        picture("pdf-more")
        device.findObject(By.text("Pages")).click()
        picture("pdf-pages", 2000)
        device.pressBack()
        tapTool("Edit")
        tapTool("Draw")
        device.swipe(arrayOf(android.graphics.Point(300, 900), android.graphics.Point(500, 1100), android.graphics.Point(800, 850)), 20)
        picture("pdf-draw", 1200)
        assertTrue("drawing makes it changed", onMain { activityFront().dirty })
        tapTool("Done")
        assertTrue(device.wait(Until.hasObject(By.text("Save a copy")), 5_000))
        picture("pdf-save")
        device.findObject(By.text("Leave without saving")).click()
    }

    private fun activityFront() = ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED).filterIsInstance<MainActivity>().first().front!!

    private fun tapTool(label: String) {
        val tool = device.wait(Until.findObject(By.desc(label)), 8_000)
        assertNotNull("no \"$label\" control", tool)
        tool.click()
        device.waitForIdle(1000)
    }

    @Test
    fun looksInDarkAndWide() {
        try {
            device.executeShellCommand("cmd uimode night yes")
            for (name in listOf("octavo.pdf", "history.docx", "budget.xlsx", "fold.py", "bundle.zip")) { open(name); picture("dark-$name", 1200); back() }
            app.startActivity(app.packageManager.getLaunchIntentForPackage(app.packageName)!!.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            device.wait(Until.hasObject(By.text("Open a file")), 20_000)
            picture("dark-home")
            device.executeShellCommand("cmd uimode night no")
            device.executeShellCommand("wm size 2560x1600")
            device.executeShellCommand("wm density 320")
            Thread.sleep(2500)
            for (name in listOf("octavo.pdf", "history.docx", "budget.xlsx")) { open(name); picture("wide-$name", 1500); back() }
        } finally {
            device.executeShellCommand("cmd uimode night no")
            device.executeShellCommand("wm size reset")
            device.executeShellCommand("wm density reset")
        }
    }

    @Test
    fun unlocksPdf() {
        val reader = open("locked.pdf") as PdfReader
        onMain { reader.unlock("wrong") }
        Thread.sleep(1000)
        assertEquals(Failure.Password, onMain { reader.failure?.first })
        onMain { reader.unlock("octavo") }
        val end = System.currentTimeMillis() + 10_000
        while (!onMain { reader.ready } && System.currentTimeMillis() < end) Thread.sleep(100)
        assertTrue(onMain { reader.ready && reader.failure == null })
        back()
    }
}
