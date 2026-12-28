package io.github.jorges15.anotado

import android.app.Activity
import android.content.Intent
import android.graphics.Color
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

/**
 * Asks for the address of the Anotado server the first time (or from the
 * "Mudar de servidor" shortcut), then opens it. Also turns shares from other
 * apps and the app shortcuts into the matching page of the web app.
 */
class SetupActivity : Activity() {
    private lateinit var input: EditText
    private lateinit var error: TextView
    private lateinit var button: Button

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // The app crashed last time: show why, instead of opening the server and crashing again.
        Crashes.last(this)?.let {
            showCrash(it)
            return
        }
        val server = Server.get(this)
        // Shortcut extras are strings ("true"); other callers may send a boolean.
        val change = intent.getStringExtra(EXTRA_CHANGE) == "true" || intent.getBooleanExtra(EXTRA_CHANGE, false)
        if (server != null && !change && Server.normalize(server) == server) {
            open(server, pathFor(intent))
            return
        }
        buildForm(server)
    }

    /** Where in the web app this launch should go. */
    private fun pathFor(intent: Intent): String = Launch.pathFor(
        intent.getStringExtra("path"),
        intent.action == Intent.ACTION_SEND,
        intent.getStringExtra(Intent.EXTRA_SUBJECT),
        intent.getStringExtra(Intent.EXTRA_TEXT),
    )

    private fun open(server: String, path: String) {
        val page = try {
            NotesView(this, server)
        } catch (_: RuntimeException) {
            buildForm(server)
            error.text = getString(R.string.web_error)
            return
        }
        notes = page
        setContentView(page)
        Server.set(this, server)
        page.loadUrl(server + path)
    }

    private var notes: NotesView? = null

    @Deprecated("WebView history")
    override fun onBackPressed() {
        val page = notes
        if (page != null && page.canGoBack()) page.goBack() else moveTaskToBack(true)
    }

    override fun onStop() {
        super.onStop()
        if (notes != null) android.webkit.CookieManager.getInstance().flush()
    }

    override fun onDestroy() {
        notes?.let {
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
            setBackgroundColor(getColor(R.color.background))
        }
        layout.addView(ImageView(this).apply { setImageResource(R.mipmap.ic_launcher) }, LinearLayout.LayoutParams(dp(72), dp(72)))
        layout.addView(TextView(this).apply {
            text = getString(R.string.app_name)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 26f)
            setTextColor(getColor(R.color.text))
            setPadding(0, dp(12), 0, dp(4))
        })
        layout.addView(TextView(this).apply {
            text = getString(R.string.setup_explanation)
            setTextColor(getColor(R.color.text_secondary))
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
            setTextColor(Color.rgb(0xc0, 0x39, 0x2b))
            setPadding(0, dp(8), 0, dp(8))
        }
        layout.addView(error)
        button = Button(this).apply {
            text = getString(R.string.setup_button)
            setOnClickListener { submit() }
        }
        layout.addView(button, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
        setContentView(layout)
    }

    private fun showCrash(report: String) {
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(56), dp(24), dp(24))
            setBackgroundColor(getColor(R.color.background))
        }
        layout.addView(TextView(this).apply {
            text = getString(R.string.crash_title)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 22f)
            setTextColor(getColor(R.color.text))
        })
        layout.addView(TextView(this).apply {
            text = getString(R.string.crash_explanation)
            setTextColor(getColor(R.color.text_secondary))
            setPadding(0, dp(8), 0, dp(12))
        })
        val details = TextView(this).apply {
            text = report
            setTextIsSelectable(true)
            typeface = android.graphics.Typeface.MONOSPACE
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            setTextColor(getColor(R.color.text))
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
                if (ok) {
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
