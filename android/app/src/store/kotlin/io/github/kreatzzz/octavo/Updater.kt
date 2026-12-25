package io.github.kreatzzz.octavo

import android.content.Context
import android.content.Intent

/** A store brings its own updates, and its rules forbid apps to fetch them. So here is nothing, and no internet permission either. */
@Suppress("UNUSED_PARAMETER")
class Updater private constructor() {
    val update: Update? = null
    val step: Step = Step.Quiet
    val question: Intent? = null

    fun homeShown(mayCheck: Boolean) = Unit
    fun homeHidden() = Unit
    fun check(asked: Boolean) = Unit
    fun download() = Unit
    fun stop() = Unit
    fun install() = Unit
    fun questionShown() = Unit

    companion object {
        const val ON = false
        fun of(context: Context) = Updater()
    }
}
