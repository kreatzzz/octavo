package io.github.kreatzzz.octavo

import android.graphics.Point
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.json.JSONArray
import java.io.File
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import java.util.zip.ZipFile

/** What people do with a file once it is open: change it, save it, share it, print it. All through the screen. */
@RunWith(AndroidJUnit4::class)
class EverydayTest : OnDevice() {
    private fun find(text: String): UiObject2 {
        val found = device.wait(Until.findObject(By.text(text)), 10_000)
        if (found == null) picture("missing-$text")
        assertNotNull("\"$text\" is not on screen", found)
        return found
    }

    /**
     * Waits for a cell or button with this label in the web page and gives its middle on the screen. It asks the page, because the web view
     * only keeps its accessibility tree up to date while a screen reader is on.
     */
    private fun onPage(label: String): Point {
        val end = System.currentTimeMillis() + 10_000
        while (System.currentTimeMillis() < end) {
            val answer = CompletableFuture<String>()
            val origin = IntArray(2)
            val front = activity()!!
            onMain {
                val web = webIn(front.window.decorView)
                if (web == null) answer.complete("null")
                else {
                    web.getLocationOnScreen(origin)
                    web.evaluateJavascript("(() => { const box = [...document.querySelectorAll('[aria-label], button')].find(it => (it.getAttribute('aria-label') ?? it.textContent) === '$label')?.getBoundingClientRect(); return box ? [box.x + box.width / 2, box.y + box.height / 2] : null })()", answer::complete)
                }
            }
            val at = answer.get(5, TimeUnit.SECONDS)
            if (at != "null") {
                val density = app.resources.displayMetrics.density
                return JSONArray(at).let { Point(origin[0] + (it.getDouble(0) * density).toInt(), origin[1] + (it.getDouble(1) * density).toInt()) }
            }
            Thread.sleep(200)
        }
        throw AssertionError("not on the page: \"$label\"")
    }

    private fun webIn(view: View): WebView? =
        view as? WebView ?: (view as? ViewGroup)?.let { group -> (0 until group.childCount).firstNotNullOfOrNull { webIn(group.getChildAt(it)) } }

    private fun type(text: String) {
        // Letters typed before the keyboard is ready get lost.
        val end = System.currentTimeMillis() + 10_000
        while ("mInputShown=true" !in device.executeShellCommand("dumpsys input_method") && System.currentTimeMillis() < end) Thread.sleep(200)
        Thread.sleep(1000)
        device.executeShellCommand("input text $text")
    }

    /** Replaces the original through the dialog, and waits for the saved file to be open again. */
    private fun replaceOriginal(name: String): File {
        val before = onMain { activityFront() }
        tapTool("Done")
        find("Replace the original").click()
        val end = System.currentTimeMillis() + 20_000
        while (System.currentTimeMillis() < end && onMain { activityFront().let { it === before || !it.ready } }) Thread.sleep(100)
        assertTrue("$name opens again after saving", onMain { activityFront().let { it !== before && it.ready && !it.dirty } })
        return File(app.cacheDir, "share/$name")
    }

    @Test
    fun changesText() {
        open("notes.txt")
        tapTool("Edit")
        Thread.sleep(500)
        device.click(device.displayWidth / 2, device.displayHeight / 4)
        Thread.sleep(1500)
        type("Zebra")
        picture("edit-text", 1000)
        val before = tools.context.assets.open("notes.txt").use { it.readBytes() }.decodeToString()
        val after = replaceOriginal("notes.txt").readText()
        assertEquals("only the typed word is new", before, after.replaceFirst("Zebra", ""))
        back()
    }

    @Test
    fun changesWord() {
        open("history.docx")
        tapTool("Edit")
        Thread.sleep(500)
        find("Chapter 1").click()
        Thread.sleep(1500)
        type("Zebra")
        picture("edit-word", 1000)
        val file = replaceOriginal("history.docx")
        ZipFile(file).use { zip -> assertTrue("Zebra" in zip.getInputStream(zip.getEntry("word/document.xml")).readBytes().decodeToString()) }
        picture("edit-word-saved")
        back()
    }

    @Test
    fun changesSheet() {
        open("formulas.xlsx")
        tapTool("Edit")
        Thread.sleep(500)
        onPage("B1, 1200").let { device.click(it.x, it.y) }
        onPage("Change").let { device.click(it.x, it.y) }
        Thread.sleep(1500)
        // The old value starts out selected.
        type("12")
        picture("edit-sheet", 500)
        device.executeShellCommand("input keyevent KEYCODE_ENTER")
        onPage("B3, 30")
        replaceOriginal("formulas.xlsx")
        onPage("B1, 12")
        back()
    }

    @Test
    fun savesCopy() {
        open("readme.md")
        tapTool("More")
        find("Save a copy").click()
        val save = device.wait(Until.findObject(By.text(java.util.regex.Pattern.compile("save", java.util.regex.Pattern.CASE_INSENSITIVE))), 15_000)
        picture("save-copy")
        assertNotNull("the system asks where to save", save)
        save.click()
        assertTrue(device.wait(Until.hasObject(By.pkg(app.packageName).depth(0)), 10_000))
        Thread.sleep(1500)
        assertTrue("readme" in device.executeShellCommand("ls /sdcard/Download /sdcard/Documents /sdcard"))
        back()
    }

    @Test
    fun sharesAndPrints() {
        open("budget.xlsx")
        tapTool("Share")
        assertTrue("the share sheet opens", device.wait(Until.gone(By.desc("More").pkg(app.packageName)), 10_000))
        picture("share", 1500)
        device.pressBack()
        assertTrue(device.wait(Until.hasObject(By.desc("More").pkg(app.packageName)), 10_000))
        Thread.sleep(500)
        back()
        for (name in listOf("budget.xlsx", "slides.pptx", "history.docx", "octavo.pdf")) {
            open(name)
            tapTool("More")
            find("Print").click()
            assertTrue("$name reaches the print screen", device.wait(Until.hasObject(By.pkg("com.android.printspooler")), 20_000))
            picture("print-$name", 5000)
            device.pressBack()
            device.wait(Until.hasObject(By.desc("More").pkg(app.packageName)), 10_000)
            back()
        }
    }

    @Test
    fun largeText() {
        try {
            device.executeShellCommand("settings put system font_scale 1.8")
            Thread.sleep(1500)
            for (name in listOf("notes.txt", "octavo.pdf", "mystery.qqq", "locked.docx")) { open(name); picture("large-$name", 1000); back() }
            open("notes.txt")
            tapTool("More")
            picture("large-more")
            device.pressBack()
            back()
            app.startActivity(app.packageManager.getLaunchIntentForPackage(app.packageName)!!.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
            find("Open a file")
            picture("large-home")
            device.findObject(By.desc("Settings")).click()
            picture("large-settings", 1200)
            device.pressBack()
        } finally {
            device.executeShellCommand("settings put system font_scale 1.0")
        }
    }
}
