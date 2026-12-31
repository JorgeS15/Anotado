package io.github.jorges15.anotado

import android.Manifest
import android.annotation.SuppressLint
import android.app.*
import android.content.*
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject

/** A single wakeup for the next group, regardless of how many notes have reminders. */
object Reminders {
    private const val CHANNEL = "reminders"
    private const val GRACE_MS = 24 * 60 * 60 * 1000L
    private const val KEY = "schedule"
    private const val FLAGS = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    private fun prefs(c: Context) = c.getSharedPreferences("reminders", Context.MODE_PRIVATE)
    private fun manager(c: Context) = c.getSystemService(NotificationManager::class.java)
    private fun alarms(c: Context) = c.getSystemService(AlarmManager::class.java)
    private fun alarm(c: Context, code: Int) = PendingIntent.getBroadcast(
        c, code, Intent(c, ReminderReceiver::class.java), FLAGS
    )

    fun channel(c: Context) {
        if (Build.VERSION.SDK_INT >= 26) {
            manager(c).createNotificationChannel(NotificationChannel(
                CHANNEL, c.getString(R.string.reminders), NotificationManager.IMPORTANCE_HIGH
            ))
        }
    }

    fun enabled(c: Context): Boolean {
        channel(c)
        return manager(c).areNotificationsEnabled() && (Build.VERSION.SDK_INT < 26 ||
            manager(c).getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE)
    }

    fun exact(c: Context) = Build.VERSION.SDK_INT < 31 || alarms(c).canScheduleExactAlarms()

    fun clear(c: Context) {
        prefs(c).edit().clear().apply()
        manager(c).cancelAll()
        schedule(c, null)
    }

    // Keep already delivered timestamps so reloading the same note never repeats an alert.
    fun replace(c: Context, entries: JSONArray): Boolean {
        val old = JSONObject(prefs(c).getString(KEY, "{}")!!)
        val next = JSONObject()
        val now = System.currentTimeMillis()
        for (i in 0 until entries.length()) {
            val item = entries.optJSONObject(i) ?: continue
            val id = item.optString("id")
            val at = item.optLong("at")
            if (id.isBlank() || id.length > 256 || at <= 0) continue
            val prior = old.optJSONObject(id)
            val same = prior?.optLong("at") == at
            if (at < now - GRACE_MS) continue
            next.put(id, JSONObject().put("at", at)
                .put("title", item.optString("title").take(100))
                .put("sent", same && prior?.optBoolean("sent") == true))
        }
        for (id in old.keys()) {
            if (old.getJSONObject(id).optLong("at") != next.optJSONObject(id)?.optLong("at")) {
                manager(c).cancel(id, 1)
            }
        }
        return dispatch(c, next)
    }

    fun scheduled(c: Context, id: String, at: Long): Boolean {
        val entry = JSONObject(prefs(c).getString(KEY, "{}")!!).optJSONObject(id) ?: return false
        return at > System.currentTimeMillis() && entry.optLong("at") == at && !entry.optBoolean("sent")
    }

    fun restore(c: Context) = dispatch(c, JSONObject(prefs(c).getString(KEY, "{}")!!))

    private fun dispatch(c: Context, notes: JSONObject): Boolean {
        val now = System.currentTimeMillis()
        var earliest: Long? = null
        for (id in notes.keys()) {
            val entry = notes.getJSONObject(id)
            if (entry.optBoolean("sent")) continue
            val at = entry.getLong("at")
            if (at > now) {
                earliest = minOf(earliest ?: at, at)
            } else if (at >= now - GRACE_MS && enabled(c)) {
                notify(c, id, entry.optString("title"))
                entry.put("sent", true)
            }
        }
        prefs(c).edit().putString(KEY, notes.toString()).apply()
        schedule(c, earliest)
        return earliest != null
    }

    @SuppressLint("ScheduleExactAlarm")
    private fun schedule(c: Context, at: Long?) {
        val am = alarms(c)
        val precise = alarm(c, 0)
        val backup = alarm(c, 1)
        am.cancel(precise)
        am.cancel(backup)
        if (at == null) return
        // Revoking exact alarm access removes exact alarms and stops the process.
        // Leave an inexact wakeup in place until the first receiver runs.
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, backup)
        if (exact(c)) {
            try {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, precise)
            } catch (_: SecurityException) { /* Access changed while scheduling. */ }
        }
    }

    @Suppress("DEPRECATION")
    private fun notify(c: Context, id: String, title: String) {
        if (Build.VERSION.SDK_INT >= 33 &&
            c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val open = Intent(c, SetupActivity::class.java)
            .setData(Uri.Builder().scheme("anotado").authority("note").appendPath(id).build())
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra("reminderId", id)
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(c, CHANNEL)
            else Notification.Builder(c).setDefaults(Notification.DEFAULT_ALL).setPriority(Notification.PRIORITY_HIGH)
        val label = if (AppLock.enabled(c) || title.isBlank()) c.getString(R.string.open_reminder) else title
        val notification = builder.setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(c.getString(R.string.reminder_title))
            .setContentText(label)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(c, 0, open, FLAGS)).build()
        manager(c).notify(id, 1, notification)
    }
}

class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        Reminders.restore(context)
    }
}
