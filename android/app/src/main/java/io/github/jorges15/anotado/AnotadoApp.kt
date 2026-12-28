package io.github.jorges15.anotado

import android.app.Application
import android.content.Context
import android.os.Build
import java.io.File
import java.io.PrintWriter
import java.io.StringWriter

/**
 * Keeps the last crash on the device, so the next launch can show it (and the
 * user can copy it into a bug report) instead of crashing again in a loop.
 */
class AnotadoApp : Application() {
    override fun onCreate() {
        super.onCreate()
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            try {
                Crashes.save(this, error)
            } catch (_: Throwable) {
                // Never hide the original crash.
            }
            previous?.uncaughtException(thread, error)
        }
    }
}

object Crashes {
    private fun file(context: Context) = File(context.filesDir, "last-crash.txt")

    fun save(context: Context, error: Throwable) {
        val trace = StringWriter().also { error.printStackTrace(PrintWriter(it)) }.toString()
        val info = context.packageManager.getPackageInfo(context.packageName, 0)
        val report = buildString {
            appendLine("Anotado ${info.versionName} · Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})")
            appendLine("${Build.MANUFACTURER} ${Build.MODEL}")
            appendLine()
            append(trace.take(20_000))
        }
        file(context).writeText(report)
    }

    /** The last crash report, if the app crashed since it was last shown. */
    fun last(context: Context): String? = file(context).takeIf { it.exists() }?.readText()

    fun clear(context: Context) {
        file(context).delete()
    }
}
