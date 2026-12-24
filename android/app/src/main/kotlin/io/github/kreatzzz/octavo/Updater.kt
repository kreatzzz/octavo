package io.github.kreatzzz.octavo

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.os.Build
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.IntentCompat
import androidx.core.content.pm.PackageInfoCompat
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.zip.ZipFile

/** A newer Octavo, as the list of updates describes it. */
class Update(val version: String, val code: Long, val notes: String, val size: Long, val sha256: String, val minSdk: Int) {
    /** Newer than this Octavo, and made for this version of Android. */
    val fits get() = code > BuildConfig.VERSION_CODE && minSdk <= Build.VERSION.SDK_INT
}

sealed interface Step {
    data object Quiet : Step
    data object Checking : Step
    data object Newest : Step
    data object Offered : Step
    data class Loading(val fraction: Float) : Step
    data object Ready : Step
    /** Android has to be told once that Octavo may install its own updates. */
    data object NeedsLeave : Step
    data class Trouble(val text: String) : Step
}

/**
 * Finds, downloads, checks and installs new versions. This is the only part of Octavo that goes online.
 * It asks GitHub for two things, a short list and the app itself, and sends nothing about the phone, the person or their files.
 */
class Updater private constructor(private val context: Context) {
    private val scope = MainScope()
    private val store = context.getSharedPreferences("update", Context.MODE_PRIVATE)
    private val folder = File(context.cacheDir, "update")
    private val installer = context.packageManager.packageInstaller
    private var job: Job? = null
    private var line: HttpURLConnection? = null

    /** The file for this phone. The large one is for those who installed the large one. */
    private val fileName by lazy {
        val large = runCatching { ZipFile(context.applicationInfo.sourceDir).use { zip -> zip.entries().asSequence().any { it.name.startsWith("lib/x86") } } }.getOrDefault(false)
        if (large) "octavo-universal.apk" else "octavo.apk"
    }

    var update by mutableStateOf<Update?>(null)
        private set
    var step by mutableStateOf<Step>(Step.Quiet)
        private set
    /** Android's own question, for the home page to show. */
    var question by mutableStateOf<Intent?>(null)
        private set
    /** Installing closes the app, so it only starts from the home page, where no document is open and nothing can be lost. */
    private var atHome = false

    init {
        // Carry on where an earlier run stopped.
        update = store.getString("list", null)?.let { runCatching { read(it) }.getOrNull() }?.takeIf { it.fits }
        val now = update
        folder.listFiles()?.forEach { if (now == null || !it.name.startsWith("${now.sha256}.")) it.delete() }
        if (now != null) step = if (whole(now).exists()) Step.Ready else Step.Offered
    }

    private fun part(update: Update) = File(folder, "${update.sha256}.part")
    private fun whole(update: Update) = File(folder, "${update.sha256}.apk")

    fun homeShown(mayCheck: Boolean) {
        atHome = true
        if (step == Step.NeedsLeave && context.packageManager.canRequestPackageInstalls()) install()
        val since = System.currentTimeMillis() - store.getLong("checked", 0)
        if (ON && mayCheck && since !in 0 until DAY) check(asked = false)
    }

    fun homeHidden() {
        atHome = false
    }

    fun check(asked: Boolean) {
        if (job?.isActive == true) return
        val before = step
        if (asked) step = Step.Checking
        job = scope.launch {
            try {
                val list = withContext(Dispatchers.IO) { connect(BuildConfig.UPDATE_LIST).let { line -> line.inputStream.use { it.readNBytesCompat(64 * 1024) }.decodeToString() } }
                val found = read(list)
                store.edit().putLong("checked", System.currentTimeMillis()).putString("list", list).apply()
                if (found.fits) {
                    // A version that came out after an earlier download takes its place.
                    withContext(Dispatchers.IO) { folder.listFiles()?.forEach { if (!it.name.startsWith("${found.sha256}.")) it.delete() } }
                    update = found
                    step = if (whole(found).exists()) Step.Ready else Step.Offered
                } else {
                    update = null
                    step = if (asked) Step.Newest else Step.Quiet
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                android.util.Log.i("Octavo", "No answer about updates: $error")
                // Not again before an hour has gone by.
                store.edit().putLong("checked", System.currentTimeMillis() - DAY + HOUR).apply()
                step = if (asked) Step.Trouble("GitHub didn't answer. Check the connection and try again.") else before
            }
        }
    }

    /** Downloads what is missing, checks it, and goes on to install it if the home page is still showing. */
    fun download() {
        val wanted = update ?: return
        if (job?.isActive == true) return
        step = Step.Loading(part(wanted).length().toFloat() / wanted.size)
        job = scope.launch {
            try {
                withContext(Dispatchers.IO) {
                    if (!whole(wanted).exists()) fetch(wanted)
                    inspect(wanted)
                }
                step = Step.Ready
                if (atHome) install()
            } catch (error: CancellationException) {
                step = Step.Offered
                throw error
            } catch (error: Refused) {
                step = Step.Trouble(error.message!!)
            } catch (error: IOException) {
                android.util.Log.i("Octavo", "The download stopped: $error")
                step = if (isActive) Step.Trouble("The download stopped. Try again to go on from there.") else Step.Offered
            }
        }
    }

    fun stop() {
        job?.cancel()
        // Without this it would wait for the next bytes, which may never come.
        scope.launch(Dispatchers.IO) { runCatching { line?.disconnect() } }
    }

    private suspend fun fetch(wanted: Update) {
        folder.mkdirs()
        val part = part(wanted)
        if (part.length() > wanted.size) part.delete()
        // Android makes a copy of its own while it installs.
        if (folder.usableSpace < 2 * wanted.size - part.length()) throw Refused("There isn't enough free space on this phone for the update.")
        if (part.length() < wanted.size) {
            val line = connect("${BuildConfig.UPDATE_FILES}/v${wanted.version}/$fileName", part.length())
            this.line = line
            try {
                val goesOn = line.responseCode == 206 && line.getHeaderField("Content-Range").orEmpty().startsWith("bytes ${part.length()}-")
                if (!goesOn && line.responseCode != 200) throw IOException("Answer ${line.responseCode}")
                var done = if (goesOn) part.length() else 0L
                line.inputStream.use { from ->
                    FileOutputStream(part, goesOn).use { to ->
                        val buffer = ByteArray(64 * 1024)
                        while (true) {
                            currentCoroutineContext().ensureActive()
                            val count = from.read(buffer)
                            if (count < 0) break
                            done += count
                            // Never more than was announced.
                            if (done > wanted.size) break
                            to.write(buffer, 0, count)
                            val fraction = done.toFloat() / wanted.size
                            if ((step as? Step.Loading)?.let { fraction - it.fraction > 0.01f } == true) step = Step.Loading(fraction)
                        }
                    }
                }
                if (done < wanted.size) throw IOException("Cut off at $done of ${wanted.size}")
                if (done > wanted.size) spoiled(part)
            } finally {
                line.disconnect()
            }
        }
        if (part.length() != wanted.size || hash(part) != wanted.sha256) spoiled(part)
        if (!part.renameTo(whole(wanted))) throw IOException("The download can't be kept")
    }

    private fun spoiled(file: File): Nothing {
        file.delete()
        throw Refused("The download wasn't what it should be, so it was thrown away. Nothing was installed.")
    }

    /** Only a newer Octavo, signed with the key of the one that is running, gets as far as Android's installer. */
    private fun inspect(wanted: Update) {
        val file = whole(wanted)
        if (file.length() != wanted.size || hash(file) != wanted.sha256) spoiled(file)
        val packages = context.packageManager
        @Suppress("DEPRECATION") val signed = PackageManager.GET_SIGNING_CERTIFICATES or PackageManager.GET_SIGNATURES
        val new = packages.getPackageArchiveInfo(file.path, signed) ?: spoiled(file)
        val own = packages.getPackageInfo(context.packageName, signed)
        val code = PackageInfoCompat.getLongVersionCode(new)
        val fits = new.packageName == context.packageName && code == wanted.code && code > PackageInfoCompat.getLongVersionCode(own)
        if (!fits || signers(new).isEmpty() || signers(new) != signers(own)) {
            file.delete()
            throw Refused("The download doesn't come from the makers of this Octavo, so it was thrown away. Nothing was installed.")
        }
    }

    // Android 9 fills in only the older field for a file that isn't installed.
    @Suppress("DEPRECATION")
    private fun signers(info: PackageInfo) = (info.signingInfo?.apkContentsSigners ?: info.signatures).orEmpty().mapTo(HashSet()) { hash(it.toByteArray()) }

    /** Hands the checked file to Android, which asks before it installs. */
    fun install() {
        val wanted = update ?: return
        if (job?.isActive == true && step != Step.Ready) return
        if (!context.packageManager.canRequestPackageInstalls()) {
            step = Step.NeedsLeave
            return
        }
        step = Step.Ready
        job = scope.launch {
            try {
                withContext(Dispatchers.IO) {
                    inspect(wanted)
                    installer.mySessions.forEach { runCatching { installer.abandonSession(it.sessionId) } }
                    val terms = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
                    terms.setAppPackageName(context.packageName)
                    terms.setSize(wanted.size)
                    installer.openSession(installer.createSession(terms)).use { session ->
                        session.openWrite("octavo", 0, wanted.size).use { to ->
                            whole(wanted).inputStream().use { it.copyTo(to) }
                            session.fsync(to)
                        }
                        val answer = Intent(context, UpdateAnswer::class.java)
                        // Android adds its answer to the intent, so it has to be changeable. It can only reach Octavo's own receiver.
                        val changeable = if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
                        session.commit(PendingIntent.getBroadcast(context, 0, answer, PendingIntent.FLAG_UPDATE_CURRENT or changeable).intentSender)
                    }
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Refused) {
                step = Step.Trouble(error.message!!)
            } catch (error: Exception) {
                android.util.Log.w("Octavo", error)
                step = Step.Trouble("Android couldn't start the update. Nothing was changed.")
            }
        }
    }

    fun questionShown() {
        question = null
    }

    /** What Android says about the installation. After a success this app is no longer running to hear it. */
    internal fun answered(intent: Intent) {
        when (val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> question = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent::class.java)
            PackageInstaller.STATUS_SUCCESS -> Unit
            // Someone said no. The download stays, for when they change their mind.
            PackageInstaller.STATUS_FAILURE_ABORTED -> step = Step.Ready
            PackageInstaller.STATUS_FAILURE_STORAGE -> step = Step.Trouble("There isn't enough free space on this phone for the update.")
            else -> {
                android.util.Log.w("Octavo", "Update refused: $status ${intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)}")
                step = Step.Trouble("Android didn't accept the update. Nothing was changed.")
            }
        }
    }

    /** The list is made by the release workflow, but is read as if anyone could have written it. */
    private fun read(json: String): Update {
        val list = JSONObject(json)
        val file = list.getJSONObject("files").getJSONObject(fileName)
        val found = Update(list.getString("version"), list.getLong("code"), list.optString("notes").filter { it >= ' ' }.take(200), file.getLong("size"), file.getString("sha256"), list.optInt("minSdk"))
        require(Regex("""\d+(\.\d+){1,3}""").matches(found.version) && Regex("[0-9a-f]{64}").matches(found.sha256) && found.size in 1..MOST)
        return found
    }

    /** Opens an address at GitHub, following it only to places that are GitHub's too. */
    private fun connect(address: String, from: Long = 0): HttpURLConnection {
        var url = URL(address)
        repeat(6) {
            if (!trusted(url)) throw IOException("Not an address for updates: ${url.host}")
            val line = url.openConnection() as HttpURLConnection
            line.instanceFollowRedirects = false
            line.connectTimeout = 15_000
            line.readTimeout = 20_000
            // Android would otherwise name the phone's model here.
            line.setRequestProperty("User-Agent", "Octavo")
            line.setRequestProperty("Accept-Encoding", "identity")
            if (from > 0) line.setRequestProperty("Range", "bytes=$from-")
            when (val code = line.responseCode) {
                200, 206 -> return line
                301, 302, 303, 307, 308 -> url = URL(url, line.getHeaderField("Location") ?: throw IOException("Sent nowhere"))
                else -> throw IOException("Answer $code")
            }
            line.disconnect()
        }
        throw IOException("Sent round in circles")
    }

    private fun trusted(url: URL) =
        if (BuildConfig.UPDATE_TEST) url.host == "127.0.0.1"
        else url.protocol == "https" && (url.host == "github.com" || url.host.endsWith(".githubusercontent.com"))

    private class Refused(text: String) : Exception(text)

    companion object {
        /** Debug builds are signed with another key, so they can't be updated this way. */
        val ON = !BuildConfig.DEBUG
        private const val HOUR = 3_600_000L
        private const val DAY = 24 * HOUR
        private const val MOST = 400L shl 20

        // It holds the application's context, which lives as long as it does.
        @Volatile
        private var only: Updater? = null

        fun of(context: Context) = only ?: synchronized(this) { only ?: Updater(context.applicationContext).also { only = it } }

        private fun hash(data: ByteArray) = MessageDigest.getInstance("SHA-256").digest(data).joinToString("") { "%02x".format(it) }

        private fun hash(file: File): String {
            val digest = MessageDigest.getInstance("SHA-256")
            file.inputStream().use { from ->
                val buffer = ByteArray(64 * 1024)
                while (true) {
                    val count = from.read(buffer)
                    if (count < 0) break
                    digest.update(buffer, 0, count)
                }
            }
            return digest.digest().joinToString("") { "%02x".format(it) }
        }
    }
}

/** Android's installer reports here. Nothing outside the system and Octavo can reach it. */
class UpdateAnswer : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) = Updater.of(context).answered(intent)
}
