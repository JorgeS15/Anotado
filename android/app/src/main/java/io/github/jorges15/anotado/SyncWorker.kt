package io.github.jorges15.anotado

import android.content.Context
import androidx.work.*
import java.lang.ref.WeakReference
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONException

/**
 * Use the same HTTPS origin, WebView cookie jar and IndexedDB as the editor.
 * A stopped activity may still own dirty notes, so never start a second editor.
 * All page ownership and callbacks are confined to the main thread.
 */
class SyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    companion object {
        internal const val NAME = "anotado-periodic-pull"
        private const val INTERVAL = 15L
        private var editor = WeakReference<NotesView>(null)
        private var running: SyncWorker? = null

        private fun prefs(c: Context) = c.getSharedPreferences("background", Context.MODE_PRIVATE)
        fun enabled(c: Context) = prefs(c).getBoolean("enabled", true)
        fun lastSuccess(c: Context) = prefs(c).getLong("last", 0)

        private fun request() = PeriodicWorkRequestBuilder<SyncWorker>(INTERVAL, TimeUnit.MINUTES)
            .setInitialDelay(INTERVAL, TimeUnit.MINUTES)
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 1, TimeUnit.MINUTES)
            .build()

        fun schedule(c: Context) {
            if (!enabled(c)) return
            WorkManager.getInstance(c).enqueueUniquePeriodicWork(NAME, ExistingPeriodicWorkPolicy.KEEP, request())
        }

        fun cancel(c: Context) {
            running?.finish()
            prefs(c).edit().remove("last").apply()
            WorkManager.getInstance(c).cancelUniqueWork(NAME)
        }

        fun toggle(c: Context) {
            val next = !enabled(c)
            prefs(c).edit().putBoolean("enabled", next).apply()
            if (next) schedule(c) else cancel(c)
        }

        fun attach(view: NotesView) {
            // Foreground startup will perform its own sync.
            running?.finish()
            editor = WeakReference(view)
        }

        fun detach(view: NotesView) {
            if (editor.get() !== view) return
            running?.finish()
            editor.clear()
        }
    }

    private val result = CompletableDeferred<String>()
    private var temporary: NotesView? = null
    private var target: NotesView? = null

    private fun finish() {
        target?.onRendererLost = null
        target?.onPull = null
        target = null
        temporary?.destroy()
        temporary = null
        if (running === this) running = null
        result.complete("cancelled")
    }

    override suspend fun doWork(): Result = withContext(Dispatchers.Main.immediate) {
        val c = applicationContext
        val server = Server.get(c)?.let(Server::normalize) ?: return@withContext Result.success()
        if (!enabled(c) || running != null) return@withContext Result.success()
        running = this@SyncWorker
        try {
            val page = editor.get() ?: NotesView(c, server).also { temporary = it }
            target = page
            page.onRendererLost = { result.complete("retry") }
            // WorkManager reuses the work ID across periods. Only accept this run's reply.
            val token = java.util.UUID.randomUUID().toString()
            val prefix = "pull:$token:"
            page.onPull = { message ->
                if (message == "ready" && temporary === page) {
                    page.pull(token)
                } else if (message.startsWith(prefix)) {
                    // Leave the WebView callback before destroying the temporary renderer.
                    android.os.Handler(android.os.Looper.getMainLooper()).post {
                        result.complete(message.removePrefix(prefix))
                    }
                }
            }
            if (temporary != null) page.loadUrl("$server/android-sync") else page.pull(token)
            val reply = withTimeoutOrNull(60000) { result.await() } ?: return@withContext Result.retry()
            if (isStopped || !enabled(c) || Server.get(c) != server || running !== this@SyncWorker) {
                return@withContext Result.success()
            }
            when (reply) {
                "cancelled" -> Result.success()
                "retry" -> Result.retry()
                "logout" -> {
                    Reminders.clear(c)
                    cancel(c)
                    Result.success()
                }
                else -> {
                    Reminders.replace(c, JSONArray(reply.removePrefix("partial:").removePrefix("blocked:")))
                    // An edit or user choice is required. Keep the normal schedule without a retry storm.
                    if (reply.startsWith("blocked:")) return@withContext Result.success()
                    if (reply.startsWith("partial:")) return@withContext Result.retry()
                    prefs(c).edit().putLong("last", System.currentTimeMillis()).apply()
                    Result.success()
                }
            }
        } catch (_: JSONException) {
            Result.retry()
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (_: RuntimeException) {
            Result.retry()
        } finally {
            finish()
        }
    }
}
