package io.github.kreatzzz.octavo

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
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

    /** A cell in the web page. The system hands its label over as text or as a description. */
    private fun cell(label: String): UiObject2 {
        val end = System.currentTimeMillis() + 10_000
        while (System.currentTimeMillis() < end) {
            // Otherwise the test can keep seeing the page as it was before it had cells.
            if (android.os.Build.VERSION.SDK_INT >= 34) androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().uiAutomation.clearCache()
            (device.findObject(By.desc(label)) ?: device.findObject(By.text(label)))?.let { return it }
            Thread.sleep(200)
        }
        device.dumpWindowHierarchy(File(app.cacheDir, "window.xml"))
        device.executeShellCommand("run-as ${app.packageName} cat cache/window.xml").chunked(3000).forEach { android.util.Log.i("OctavoWindow", it) }
        throw AssertionError("no cell \"$label\"")
    }

    private fun type(text: String) = device.executeShellCommand("input text $text")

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
        cell("B1, 1200").click()
        find("Change").click()
        Thread.sleep(1500)
        // The old value starts out selected.
        type("12")
        picture("edit-sheet", 500)
        device.executeShellCommand("input keyevent KEYCODE_ENTER")
        cell("B3, 30")
        replaceOriginal("formulas.xlsx")
        cell("B1, 12")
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
