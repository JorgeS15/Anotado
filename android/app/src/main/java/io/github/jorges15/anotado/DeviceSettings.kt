package io.github.jorges15.anotado

import android.Manifest
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.widget.Toast

class DeviceSettings(private val host: SetupActivity, private val lock: AppLock) {
    private val appUri get() = Uri.parse("package:" + host.packageName)
    private var dialog: AlertDialog? = null
    private var requesting = false
    fun dismiss() { dialog?.dismiss() }

    fun notifications(automatic: Boolean) {
        if (requesting || Reminders.enabled(host)) return
        val prefs = host.getSharedPreferences("access", 0)
        if (automatic && prefs.getBoolean("asked", false)) return
        if (Build.VERSION.SDK_INT >= 33 &&
            host.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED &&
            (!prefs.getBoolean("asked", false) ||
                host.shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS))) {
            prefs.edit().putBoolean("asked", true).apply()
            requesting = true
            host.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 71)
        } else if (!automatic) openNotifications()
    }

    fun permissionResult() { requesting = false }

    private fun openNotifications() {
        val intent = if (Build.VERSION.SDK_INT >= 26) {
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, host.packageName)
        } else Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, appUri)
        open(intent)
    }

    private fun open(intent: Intent) {
        try {
            host.startActivity(intent)
        } catch (_: SecurityException) {
            Toast.makeText(host, R.string.no_handler, Toast.LENGTH_SHORT).show()
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(host, R.string.no_handler, Toast.LENGTH_SHORT).show()
        }
    }

    fun show() {
        dismiss()
        val allowed = Reminders.enabled(host)
        val rows = mutableListOf(
            host.getString(if (AppLock.enabled(host)) R.string.disable_lock else R.string.enable_lock),
            host.getString(if (allowed) R.string.notifications_on else R.string.notifications_off)
        )
        if (Build.VERSION.SDK_INT >= 31) {
            rows.add(host.getString(if (Reminders.exact(host)) R.string.exact_on else R.string.exact_off))
        }
        val syncIndex = rows.size
        val last = SyncWorker.lastSuccess(host)
        val label = when {
            !SyncWorker.enabled(host) -> host.getString(R.string.sync_off)
            last == 0L -> host.getString(R.string.sync_on)
            else -> host.getString(R.string.sync_last, java.text.DateFormat.getDateTimeInstance(
                java.text.DateFormat.SHORT, java.text.DateFormat.SHORT
            ).format(java.util.Date(last)))
        }
        rows.add(label)
        dialog = AlertDialog.Builder(host, host.dialogTheme).setTitle(R.string.device_settings)
            .setItems(rows.toTypedArray()) { _, index ->
                if (index == syncIndex) {
                    SyncWorker.toggle(host)
                    host.window.decorView.post { if (!host.isDestroyed && !lock.locked) show() }
                    return@setItems
                }
                when (index) {
                    0 -> lock.toggle()
                    1 -> if (allowed) openNotifications() else notifications(false)
                    2 -> if (Build.VERSION.SDK_INT >= 31) open(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, appUri))
                }
            }.setNegativeButton(android.R.string.cancel, null).show()
    }

    fun external(uri: Uri) {
        if (uri.scheme !in setOf("https", "http", "mailto", "tel")) return
        if (uri.scheme in setOf("https", "http") && (uri.host.isNullOrBlank() || uri.userInfo != null)) return
        val action = when (uri.scheme) {
            "tel" -> Intent.ACTION_DIAL
            "mailto" -> Intent.ACTION_SENDTO
            else -> Intent.ACTION_VIEW
        }
        open(Intent(action, uri))
    }
}
