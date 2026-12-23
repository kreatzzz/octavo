package io.github.kreatzzz.octavo

import android.content.Intent
import androidx.core.content.FileProvider
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import io.github.kreatzzz.octavo.reader.Reader
import org.junit.Assert.assertNotNull
import org.junit.Before
import java.io.File

/** The steps every on-device test shares: send a file the way another app would, tap things, take pictures. */
abstract class OnDevice {
    protected val tools = InstrumentationRegistry.getInstrumentation()
    protected val app = tools.targetContext
    protected val device = UiDevice.getInstance(tools)

    @Before
    fun awake() {
        device.wakeUp()
        device.executeShellCommand("wm dismiss-keyguard")
    }

    /** A failure on the main thread would take the whole app down, so it is carried back here first. */
    protected fun <T> onMain(block: () -> T): T {
        var result: Result<T>? = null
        tools.runOnMainSync { result = runCatching(block) }
        return result!!.getOrThrow()
    }

    protected fun activity(): MainActivity? = onMain { ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED).filterIsInstance<MainActivity>().firstOrNull() }

    protected fun send(name: String, type: String? = null) {
        val file = File(app.cacheDir, "share/$name").apply { parentFile!!.mkdirs() }
        tools.context.assets.open(name).use { from -> file.outputStream().use { from.copyTo(it) } }
        val uri = FileProvider.getUriForFile(app, "${app.packageName}.files", file)
        app.startActivity(
            Intent(Intent.ACTION_VIEW).setClass(app, MainActivity::class.java).setDataAndType(uri, type ?: app.contentResolver.getType(uri))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION),
        )
    }

    /** Waits for the file to be open, or to have said why it can't be. */
    protected fun open(name: String): Reader {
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

    protected fun picture(name: String, wait: Long = 700) {
        Thread.sleep(wait)
        device.executeShellCommand("mkdir -p /sdcard/Pictures/octavo")
        device.executeShellCommand("screencap -p /sdcard/Pictures/octavo/${name.replace(Regex("[ ,]+"), "-")}.png")
    }

    protected fun back() = onMain { ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED).filterIsInstance<MainActivity>().firstOrNull()?.back() }

    /** The open document, also while a system screen covers the app. */
    protected fun activityFront(): Reader = listOf(Stage.RESUMED, Stage.STARTED, Stage.PAUSED, Stage.STOPPED)
        .flatMap { ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(it) }.filterIsInstance<MainActivity>().firstNotNullOf { it.front }

    protected fun tapTool(label: String) {
        val tool = device.wait(Until.findObject(By.desc(label)), 8_000)
        assertNotNull("no \"$label\" control", tool)
        tool.click()
        device.waitForIdle(1000)
    }
}
