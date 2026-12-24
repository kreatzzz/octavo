package io.github.kreatzzz.octavo

import android.content.Intent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import io.github.kreatzzz.octavo.reader.Failure
import io.github.kreatzzz.octavo.reader.Reader
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/** Opens every generated file the way another app would, and takes a picture of each. */
@RunWith(AndroidJUnit4::class)
class OpenFilesTest : OnDevice() {
    @Test
    fun everyFile() {
        val broken = mapOf("damaged.docx" to Failure.Damaged, "locked.docx" to Failure.Password, "locked.xlsx" to Failure.Password, "locked.pdf" to Failure.Password, "locked-2007.pptx" to Failure.Password, "empty.txt" to Failure.Empty, "mystery.qqq" to Failure.Unsupported)
        val problems = ArrayList<String>()
        for (name in tools.context.assets.list("")!!.filter { '.' in it && '+' !in it }.sorted()) {
            // The system adds folders of its own to the list.
            if (runCatching { tools.context.assets.open(name).close() }.isFailure) continue
            runCatching {
                val reader = open(name)
                val failure = onMain { reader.failure }
                picture(name, if (reader.doc.kind in setOf("slides", "ebook", "video") || "chart" in name) 1800 else 700)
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
        for (name in listOf("octavo.pdf", "history.docx", "budget.xlsx", "slides.pptx", "book.epub", "clip.mp4", "bundle.zip", "photo.jpg")) { open(name); Thread.sleep(2200); back() }
        app.startActivity(app.packageManager.getLaunchIntentForPackage(app.packageName)!!.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        assertTrue(device.wait(Until.hasObject(By.text("Open a file")), 60_000))
        picture("home")
        device.findObject(By.text("Sheets")).click()
        assertTrue("only sheets are left", device.wait(Until.gone(By.text("octavo.pdf")), 5_000) && device.hasObject(By.text("budget.xlsx")))
        picture("home-sheets")
        device.findObject(By.text("All")).click()
        tapTool("Find a file")
        assertTrue(device.wait(Until.hasObject(By.clazz("android.widget.EditText")), 5_000))
        device.findObject(By.clazz("android.widget.EditText")).text = "HIST"
        assertTrue("finds by name", device.wait(Until.gone(By.text("octavo.pdf")), 5_000) && device.hasObject(By.text("history.docx")))
        picture("home-find")
        tapTool("Close search")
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
            picture("wide-home")
            for (name in listOf("octavo.pdf", "history.docx", "budget.xlsx")) { open(name); picture("wide-$name", 1500); back() }
        } finally {
            device.executeShellCommand("cmd uimode night no")
            device.executeShellCommand("wm size reset")
            device.executeShellCommand("wm density reset")
        }
    }

    @Test
    fun unlocksFiles() {
        for (name in listOf("locked.pdf", "locked.docx", "locked.xlsx", "locked-2007.pptx")) {
            val reader = open(name)
            for (password in listOf("wrong", "octavo")) {
                onMain { reader.failure = null; reader.unlock(password) }
                val end = System.currentTimeMillis() + 20_000
                while (onMain { !reader.ready && reader.failure == null } && System.currentTimeMillis() < end) Thread.sleep(100)
                assertEquals("$name with $password", if (password == "wrong") Failure.Password else null, onMain { reader.failure?.first })
            }
            assertTrue(name, onMain { reader.ready })
            // Being ready isn't enough: there have to be words on the page.
            val drawn = System.currentTimeMillis() + 8_000
            while (!hasInk() && System.currentTimeMillis() < drawn) Thread.sleep(200)
            picture("unlocked-$name")
            assertTrue("$name shows something", hasInk())
            back()
        }
    }
    /** Whether anything dark is drawn in the upper half of the screen, below the title. */
    private fun hasInk(): Boolean {
        val shot = tools.uiAutomation.takeScreenshot() ?: return false
        val dark = (shot.height / 5 until shot.height / 2 step 3).sumOf { y -> (0 until shot.width step 3).count { x -> android.graphics.Color.luminance(shot.getPixel(x, y)) < 0.25f } }
        return dark > 100
    }
}
