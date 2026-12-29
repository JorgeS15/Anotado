package io.github.jorges15.anotado

import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.view.View
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.fragment.app.FragmentActivity
import org.json.JSONArray
import org.json.JSONException

/**
 * Asks for the address of the Anotado server the first time (or from the
 * "Mudar de servidor" shortcut), then opens it. Also turns shares from other
 * apps and the app shortcuts into the matching page of the web app.
 */
class SetupActivity : FragmentActivity() {
    private val documents = Documents(this) { foreground && !lock.locked }
    private var recovered = false
    private var needsRecovery = false
    private lateinit var lock: AppLock
    private lateinit var device: DeviceSettings
    private var foreground = false
    private var pageReady = false
    private var pendingReminder: String? = null
    private lateinit var input: EditText
    private lateinit var error: TextView
    private lateinit var button: Button

    override fun onCreate(savedInstanceState: Bundle?) {
        if (dark) setTheme(R.style.Theme_AnotadoDark)
        super.onCreate(savedInstanceState)
        configureSystemBars()
        lock = AppLock(this) { recoverIfNeeded(); deliverReminder() }
        device = DeviceSettings(this, lock)
        if (Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT
            ) { back() }
        }
        startContent()
        lock.shield()
    }

    /** Size the entire content area, including native screens and the WebView viewport. */
    private fun configureSystemBars() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val content = findViewById<View>(android.R.id.content)
        applyPalette(content)
        ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
            // Use the union, not the sum: the keyboard covers the navigation bar.
            val safe = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or
                    WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
            )
            view.setPadding(safe.left, safe.top, safe.right, safe.bottom)
            // Children already occupy only the usable area. Avoid a second inset in WebView.
            WindowInsetsCompat.CONSUMED
        }
        ViewCompat.requestApplyInsets(content)
    }

    private val appearance by lazy { getSharedPreferences("appearance", MODE_PRIVATE) }
    private val dark get() = when (appearance.getString("theme", "auto")) {
        "dark" -> true
        "light" -> false
        else -> (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    }
    val surface get() = getColor(if (dark) R.color.dark_background else R.color.background)
    val dialogTheme get() = if (dark) android.R.style.Theme_Material_Dialog_Alert
        else android.R.style.Theme_Material_Light_Dialog_Alert

    @Suppress("DEPRECATION")
    private fun applyPalette(content: View) {
        content.setBackgroundColor(surface)
        window.setBackgroundDrawable(android.graphics.drawable.ColorDrawable(surface))
        if (Build.VERSION.SDK_INT < 35) {
            window.statusBarColor = surface
            window.navigationBarColor = if (Build.VERSION.SDK_INT < 26) Color.BLACK else surface
        }
        WindowCompat.getInsetsController(window, content).apply {
            isAppearanceLightStatusBars = !dark
            isAppearanceLightNavigationBars = !dark
        }
    }

    private fun startContent() {
        // The app crashed last time: show why, instead of opening the server and crashing again.
        Crashes.last(this)?.let {
            showCrash(it)
            return
        }
        val server = Server.get(this)?.let { Server.normalize(it) }
        // Shortcut extras are strings ("true"); other callers may send a boolean.
        val change = intent.getStringExtra(EXTRA_CHANGE) == "true" || intent.getBooleanExtra(EXTRA_CHANGE, false)
        if (server != null && !change) {
            open(server, pathFor(intent))
            return
        }
        buildForm(server)
    }

    /** Where in the web app this launch should go. */
    private fun pathFor(intent: Intent): String {
        val id = intent.getStringExtra("reminderId")
        if (!id.isNullOrBlank() && id.length <= 256) {
            pendingReminder = id
            return "/"
        }
        return Launch.pathFor(
            intent.getStringExtra("path"),
            intent.action == Intent.ACTION_SEND,
            intent.getStringExtra(Intent.EXTRA_SUBJECT),
            intent.getStringExtra(Intent.EXTRA_TEXT),
        )
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val id = intent.getStringExtra("reminderId") ?: return
        if (id.isBlank() || id.length > 256) return
        pendingReminder = id
        deliverReminder()
    }

    // A cold task may receive onNewIntent before Svelte mounts.
    private fun deliverReminder() {
        val page = notes ?: return
        if (!pageReady || !foreground || lock.locked) return
        val id = pendingReminder ?: return
        pendingReminder = null
        val encoded = org.json.JSONObject.quote(id)
        page.evaluateJavascript("window.anotadoOpen($encoded)", null)
    }

    fun externalLink(uri: Uri) {
        if (foreground && !lock.locked) device.external(uri)
    }

    fun deviceMessage(page: NotesView, server: String, data: String) {
        if (page !== notes || isDestroyed || Server.get(this) != server) return
        when {
            data == "theme:dark" || data == "theme:light" || data == "theme:auto" -> {
                appearance.edit().putString("theme", data.substringAfter(':')).apply()
                applyPalette(findViewById(android.R.id.content))
                if (data == "theme:auto") page.evaluateJavascript("window.anotadoSystemTheme?.($dark)", null)
            }
            foreground && !lock.locked && data.startsWith("export:") -> documents.save(data.substringAfter(':'))
            foreground && !lock.locked && data.startsWith("print:") -> documents.print(data.substringAfter(':'))
            data.startsWith("alarm:") -> {
                val alarm = try { org.json.JSONObject(data.substringAfter(':')) } catch (_: JSONException) { return }
                val status = when {
                    !Reminders.scheduled(this, alarm.optString("id"), alarm.optLong("at")) -> "failed"
                    !Reminders.enabled(this) -> "blocked"
                    else -> "scheduled"
                }
                page.evaluateJavascript("window.anotadoAlarm?.('$status')", null)
            }
            data == "ready" -> {
                pageReady = true
                deliverReminder()
            }
            data.startsWith("[") -> {
                val entries = try { JSONArray(data) } catch (_: JSONException) { return }
                val upcoming = Reminders.replace(this, entries)
                if (foreground && !lock.locked && upcoming) device.notifications(automatic = true)
            }
            data == "login" -> SyncWorker.schedule(this)
            data == "logout" -> {
                SyncWorker.cancel(this)
                Reminders.clear(this)
            }
            foreground && !lock.locked && data == "settings" -> device.show()
            foreground && !lock.locked && data == "permission" -> device.notifications(automatic = false)
        }
    }

    private fun open(server: String, path: String) {
        val page = try {
            NotesView(this, server)
        } catch (_: RuntimeException) {
            buildForm(server)
            error.text = getString(R.string.web_error)
            return
        }
        pageReady = false
        notes = page
        page.webChromeClient = documents
        setContentView(page)
        SyncWorker.attach(page)
        if (Server.get(this) != server) {
            SyncWorker.cancel(this)
            Reminders.clear(this)
        }
        Server.set(this, server)
        page.loadUrl(server + path)
    }

    private var notes: NotesView? = null

    fun rendererLost(page: NotesView) {
        if (page !== notes) return
        notes = null
        pageReady = false
        documents.cancel()
        SyncWorker.detach(page)
        (page.parent as? android.view.ViewGroup)?.removeView(page)
        page.destroy()
        needsRecovery = true
        window.decorView.post { recoverIfNeeded() }
    }

    private fun recoverIfNeeded() {
        if (!needsRecovery || !foreground || lock.locked || isDestroyed || isFinishing) return
        needsRecovery = false
        // Never re-run a shared intent. A second failure requires explicit user action.
        val server = Server.get(this)
        if (recovered || server == null) {
            buildForm(server)
            error.text = getString(R.string.web_error)
        } else {
            recovered = true
            open(server, "/")
            android.widget.Toast.makeText(this, R.string.recovered, android.widget.Toast.LENGTH_LONG).show()
        }
    }

    @Deprecated("Legacy Android back button")
    override fun onBackPressed() = back()

    private fun back() {
        val page = notes
        if (lock.locked || page == null) {
            if (!moveTaskToBack(true)) finish()
            return
        }
        page.evaluateJavascript("window.anotadoBack?.()") { handled ->
            if (handled != "true" && foreground && !isDestroyed) {
                if (page.canGoBack()) page.goBack() else moveTaskToBack(true)
            }
        }
    }

    override fun onResume() {
        super.onResume()
        foreground = true
        lock.unlock()
        recoverIfNeeded()
        deliverReminder()
        Reminders.restore(this)
    }

    override fun onPause() {
        foreground = false
        super.onPause()
    }

    @Deprecated("Compatibility with the bundled FragmentActivity")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        documents.result(requestCode, if (resultCode == RESULT_OK) data?.data else null)
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<out String>, results: IntArray) {
        super.onRequestPermissionsResult(code, permissions, results)
        if (code == 71) {
            device.permissionResult()
            if (Reminders.enabled(this)) Reminders.restore(this)
            else android.widget.Toast.makeText(this, R.string.reminders_off, android.widget.Toast.LENGTH_LONG).show()
        }
    }

    override fun onStop() {
        documents.dismissDialog()
        device.dismiss()
        lock.shield()
        super.onStop()
        if (notes != null) android.webkit.CookieManager.getInstance().flush()
    }

    override fun onDestroy() {
        documents.cancel()
        notes?.let {
            SyncWorker.detach(it)
            (it.parent as? android.view.ViewGroup)?.removeView(it)
            it.destroy()
        }
        super.onDestroy()
    }

    private fun dp(value: Int) =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).toInt()

    private fun buildForm(current: String?) {
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(28), dp(72), dp(28), dp(28))
            setBackgroundColor(surface)
        }
        layout.addView(ImageView(this).apply { setImageResource(R.mipmap.ic_launcher) }, LinearLayout.LayoutParams(dp(72), dp(72)))
        layout.addView(TextView(this).apply {
            text = getString(R.string.app_name)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 26f)
            setTextColor(getColor(if (dark) R.color.dark_text else R.color.text))
            setPadding(0, dp(12), 0, dp(4))
        })
        layout.addView(TextView(this).apply {
            text = getString(R.string.setup_explanation)
            setTextColor(getColor(if (dark) R.color.dark_secondary else R.color.text_secondary))
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(20))
        })
        input = EditText(this).apply {
            hint = getString(R.string.setup_hint)
            setText(current?.removePrefix("https://") ?: "")
            inputType = InputType.TYPE_TEXT_VARIATION_URI or InputType.TYPE_CLASS_TEXT
            imeOptions = EditorInfo.IME_ACTION_GO
            isSingleLine = true
            setOnEditorActionListener { _, _, _ -> submit(); true }
        }
        layout.addView(input, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
        error = TextView(this).apply {
            setTextColor(if (dark) Color.rgb(255, 150, 140) else Color.rgb(0xc0, 0x39, 0x2b))
            setPadding(0, dp(8), 0, dp(8))
        }
        layout.addView(error)
        button = Button(this).apply {
            text = getString(R.string.setup_button)
            setOnClickListener { submit() }
        }
        layout.addView(button, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
        setContentView(android.widget.ScrollView(this).apply { addView(layout) })
    }

    private fun showCrash(report: String) {
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(56), dp(24), dp(24))
            setBackgroundColor(surface)
        }
        layout.addView(TextView(this).apply {
            text = getString(R.string.crash_title)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 22f)
            setTextColor(getColor(if (dark) R.color.dark_text else R.color.text))
        })
        layout.addView(TextView(this).apply {
            text = getString(R.string.crash_explanation)
            setTextColor(getColor(if (dark) R.color.dark_secondary else R.color.text_secondary))
            setPadding(0, dp(8), 0, dp(12))
        })
        val details = TextView(this).apply {
            text = report
            setTextIsSelectable(true)
            typeface = android.graphics.Typeface.MONOSPACE
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            setTextColor(getColor(if (dark) R.color.dark_text else R.color.text))
        }
        layout.addView(
            android.widget.ScrollView(this).apply { addView(details) },
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f),
        )
        val buttons = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        buttons.addView(Button(this).apply {
            text = getString(R.string.crash_share)
            setOnClickListener {
                val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, report)
                startActivity(Intent.createChooser(send, null))
            }
        })
        buttons.addView(Button(this).apply {
            text = getString(R.string.crash_continue)
            setOnClickListener {
                Crashes.clear(this@SetupActivity)
                recreate()
            }
        })
        layout.addView(buttons)
        setContentView(layout)
    }

    private fun submit() {
        if (!button.isEnabled) return
        val url = Server.normalize(input.text.toString())
        if (url == null) {
            error.text = getString(R.string.setup_invalid)
            return
        }
        error.text = ""
        button.isEnabled = false
        button.text = getString(R.string.setup_checking)
        Thread {
            val ok = Server.check(url)
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                button.isEnabled = true
                button.text = getString(R.string.setup_button)
                if (ok && !lock.locked) {
                    open(url, pathFor(intent))
                } else {
                    error.text = getString(R.string.setup_unreachable)
                }
            }
        }.start()
    }

    companion object {
        /** Shows the form even when a server is already set. */
        const val EXTRA_CHANGE = "change"
    }
}
