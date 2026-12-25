package io.github.kreatzzz.octavo

import android.os.Build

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
