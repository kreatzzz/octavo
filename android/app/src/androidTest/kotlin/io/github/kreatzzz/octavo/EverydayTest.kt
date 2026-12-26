package io.github.kreatzzz.octavo

import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Point
import android.net.Uri
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.compose.ui.geometry.Offset
import androidx.core.content.FileProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import io.github.kreatzzz.octavo.reader.PdfReader
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.json.JSONArray
import java.io.File
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import java.util.zip.ZipFile
import kotlin.math.abs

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
     * Waits for a cell, button or piece of text with this label in the web page and gives its middle on the screen. It asks the page, because the web view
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
                    web.evaluateJavascript("(() => { const box = [...document.querySelectorAll('[aria-label], button, a, span')].find(it => (it.getAttribute('aria-label') ?? it.textContent) === '$label')?.getBoundingClientRect(); return box ? [box.x + box.width / 2, box.y + box.height / 2] : null })()", answer::complete)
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
    fun changesSlides() {
        open("slides.pptx")
        tapTool("Edit")
        Thread.sleep(500)
        onPage("Eight leaves from one sheet").let { device.click(it.x, it.y) }
        Thread.sleep(1500)
        type("Zebra")
        picture("edit-slides", 1000)
        onPage("Done").let { device.click(it.x, it.y) }
        Thread.sleep(1500)
        val file = replaceOriginal("slides.pptx")
        ZipFile(file).use { zip -> assertTrue("Zebra" in zip.getInputStream(zip.getEntry("ppt/slides/slide1.xml")).readBytes().decodeToString()) }
        picture("edit-slides-saved", 1500)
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

    /** What other apps see: Octavo has to be among the choices for every kind of file, however badly it is labelled. */
    @Test
    fun isOfferedForFiles() {
        val types = listOf("application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.openxmlformats-officedocument.spreadsheetml.template", "text/csv", "text/x-anything", "image/heic", "application/epub+zip", "application/octet-stream", "message/rfc822", "chemical/x-pdb", "*/*", null)
        val offered = { intent: Intent -> app.packageManager.queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY).any { it.activityInfo.packageName == app.packageName } }
        val file = Uri.parse("content://some.other.app/file/1")
        for (type in types) assertTrue("open $type", offered(Intent(Intent.ACTION_VIEW).setDataAndType(file, type)))
        for (type in types.filterNotNull()) for (action in listOf(Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE)) assertTrue("$action $type", offered(Intent(action).setType(type)))
        assertFalse("web pages stay with the browser", offered(Intent(Intent.ACTION_VIEW, Uri.parse("https://example.com")).addCategory(Intent.CATEGORY_BROWSABLE)))
    }

    private fun shared(name: String): Uri {
        val file = File(app.cacheDir, "share/$name").apply { parentFile!!.mkdirs() }
        tools.context.assets.open(name).use { from -> file.outputStream().use { from.copyTo(it) } }
        return FileProvider.getUriForFile(app, "${app.packageName}.files", file)
    }

    private fun hand(intent: Intent) = app.startActivity(intent.setClass(app, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION))

    private fun waitForFront(name: String) {
        val end = System.currentTimeMillis() + 20_000
        while (System.currentTimeMillis() < end) {
            if (activity()?.let { onMain { it.front?.let { reader -> reader.doc.name == name && reader.ready } } } == true) return
            Thread.sleep(100)
        }
        picture("missing-$name")
        throw AssertionError("$name did not open")
    }

    @Test
    fun takesSharedFiles() {
        hand(Intent(Intent.ACTION_SEND).setType("*/*").putExtra(Intent.EXTRA_STREAM, shared("table.tsv")))
        waitForFront("table.tsv")
        back()
        // An app that gives neither a type nor a useful one.
        hand(Intent(Intent.ACTION_VIEW).setData(shared("fold.py")))
        waitForFront("fold.py")
        back()
        hand(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, "Look at https://example.com/shared"))
        waitForFront("Shared text.txt")
        back()
        hand(Intent(Intent.ACTION_SEND_MULTIPLE).setType("*/*").putParcelableArrayListExtra(Intent.EXTRA_STREAM, arrayListOf(shared("photo.png"), shared("data.json"), shared("semicolon.csv"))))
        for (name in listOf("photo.png", "data.json", "semicolon.csv")) find(name)
        picture("shared-several")
        hand(Intent(Intent.ACTION_SEND).setType("*/*"))
        find("The other app didn't send a file. Try sharing it again.")
    }

    @Test
    fun followsLinks() {
        open("links.docx")
        onPage("Web link").let { device.click(it.x, it.y) }
        find("Open this link?")
        find("https://example.com/paper?a=1&b=2")
        picture("link-asks")
        find("Cancel").click()
        device.wait(Until.gone(By.text("Open this link?")), 5_000)
        onPage("Jump link").let { device.click(it.x, it.y) }
        assertTrue("goes down to the heading", device.wait(Until.hasObject(By.textStartsWith("4 of ")), 5_000) || (onMain { activityFront().place?.index ?: 0 }) > 0)
        picture("link-jumped")
        back()

        val pdf = open("links.pdf") as PdfReader
        // The middle of a link on the first page, given in points from its top left corner.
        val press = { x: Float, y: Float ->
            // A file is ready a moment before its first page has its place on screen.
            val spot = generateSequence {
                Thread.sleep(200)
                onMain {
                    (0 until device.displayHeight step 8).flatMap { down -> (0 until device.displayWidth step 8).map { Offset(it.toFloat(), down.toFloat()) } }
                        .firstOrNull { at -> pdf.locate(at)?.let { (page, point) -> page == 0 && abs(point.x - x) < 12 && abs(point.y - y) < 12 } == true } ?: Offset.Unspecified
                }
            }.take(50).first { it != Offset.Unspecified }
            device.click(spot.x.toInt(), spot.y.toInt())
        }
        press(300f, 210f)
        find("https://example.com/paper?a=1&b=2")
        find("Open").click()
        assertTrue("another app takes over", device.wait(Until.gone(By.pkg(app.packageName).depth(0)), 15_000))
        picture("link-opened", 2500)
        app.startActivity(app.packageManager.getLaunchIntentForPackage(app.packageName)!!.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        waitForFront("links.pdf")
        Thread.sleep(800)
        press(300f, 630f)
        assertTrue("goes to the last page", device.wait(Until.hasObject(By.text("9 of 9")), 5_000))
        picture("link-pdf-jumped")
        back()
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
            tapTool("Settings")
            picture("large-settings", 1200)
            device.pressBack()
        } finally {
            device.executeShellCommand("settings put system font_scale 1.0")
        }
    }
}
