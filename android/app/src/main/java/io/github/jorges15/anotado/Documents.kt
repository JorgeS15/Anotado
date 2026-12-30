package io.github.jorges15.anotado

import android.app.AlertDialog
import android.content.Intent
import android.net.Uri
import android.print.PrintManager
import android.view.ContextThemeWrapper
import android.view.WindowManager
import android.webkit.*
import android.widget.EditText
import android.widget.Toast
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import org.json.JSONObject

/** Keep only the payload, never the activity, across a change of configuration. */
class ExportState : ViewModel() {
    var pending: Payload? = null
    data class Payload(val text: String, val binary: Boolean)
}

/** Only installed on the interactive, packaged page. No filesystem permissions. */
class Documents(private val host: SetupActivity, private val active: () -> Boolean) : WebChromeClient() {
    private var dialog: AlertDialog? = null
    private var chooser: ValueCallback<Array<Uri>>? = null
    private val exports by lazy { ViewModelProvider(host)[ExportState::class.java] }
    private var preview: WebView? = null

    private fun message(id: Int) = Toast.makeText(host, id, Toast.LENGTH_LONG).show()

    private fun selected(uri: Uri?) {
        val callback = chooser
        chooser = null
        callback?.onReceiveValue(uri?.takeIf { it.scheme == "content" }?.let { arrayOf(it) })
    }

    override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
        if (!active() || chooser != null || params.mode != FileChooserParams.MODE_OPEN) return false
        chooser = callback
        try {
            host.startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), OPEN)
        } catch (_: RuntimeException) {
            chooser = null
            callback.onReceiveValue(null)
            message(R.string.document_error)
        }
        return true
    }

    fun result(request: Int, uri: Uri?) {
        if (request == OPEN) return selected(uri)
        if (request != SAVE) return
        val payload = exports.pending
        exports.pending = null
        if (uri != null && payload == null) return message(R.string.document_error)
        if (uri != null && payload != null) {
            Thread {
                val status = try {
                    require(uri.scheme == "content")
                    checkNotNull(host.contentResolver.openOutputStream(uri, "wt")).use { stream ->
                        if (payload.binary) {
                            stream.write(android.util.Base64.decode(payload.text, android.util.Base64.DEFAULT))
                        } else {
                            stream.bufferedWriter().use { it.write(payload.text) }
                        }
                    }
                    R.string.document_saved
                } catch (_: Exception) { R.string.document_error }
                host.runOnUiThread { if (!host.isDestroyed) message(status) }
            }.start()
        }
    }

    private companion object {
        const val OPEN = 81
        const val SAVE = 82
    }

    fun save(payload: String) {
        if (exports.pending != null) return
        try {
            val data = JSONObject(payload)
            val name = data.getString("name")
            val type = data.getString("type")
            exports.pending = when (type) {
                "application/json", "text/markdown" -> ExportState.Payload(data.getString("text"), false)
                "application/octet-stream" -> ExportState.Payload(data.getString("base64"), true)
                else -> return
            }
            host.startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE).setType(type).putExtra(Intent.EXTRA_TITLE, name), SAVE)
        } catch (_: Exception) {
            exports.pending = null
            message(R.string.document_error)
        }
    }

    // Render only the escaped, static HTML created by printNote. No JS or external resources.
    fun print(html: String) {
        preview?.destroy()
        preview = WebView(host).apply {
            settings.blockNetworkLoads = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView, url: String) {
                    if (preview !== view || !active()) return
                    val name = host.getString(R.string.app_name)
                    try {
                        host.getSystemService(PrintManager::class.java).print(name, view.createPrintDocumentAdapter(name), null)
                    } catch (_: RuntimeException) { message(R.string.document_error) }
                }
                override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                    if (preview === view) preview = null
                    view.destroy()
                    return true
                }
            }
            loadDataWithBaseURL(null, html, "text/html", "UTF-8", null)
        }
    }

    override fun onJsConfirm(view: WebView, url: String, message: String, result: JsResult) =
        ask(message, result, null)

    override fun onJsPrompt(view: WebView, url: String, message: String, defaultValue: String?, result: JsPromptResult) =
        ask(message, result, defaultValue.orEmpty())

    private fun ask(message: String, result: JsResult, initial: String?): Boolean {
        if (!active() || dialog != null) {
            result.cancel()
            return true
        }
        val field = initial?.let { EditText(ContextThemeWrapper(host, host.dialogTheme)).apply { setText(it) } }
        var accepted = false
        dialog = AlertDialog.Builder(host, host.dialogTheme)
            .setMessage(message)
            .apply { if (field != null) setView(field) }
            .setNegativeButton(android.R.string.cancel, null)
            .setPositiveButton(android.R.string.ok) { _, _ -> accepted = true }
            .setOnDismissListener {
                dialog = null
                if (!accepted || !active()) result.cancel()
                else if (result is JsPromptResult) result.confirm(field?.text.toString())
                else result.confirm()
            }.create().also {
                if (AppLock.enabled(host)) it.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                it.show()
            }
        return true
    }

    fun dismissDialog() { dialog?.dismiss() }

    fun cancel() {
        dismissDialog()
        chooser?.onReceiveValue(null)
        chooser = null
        if (!host.isChangingConfigurations && !host.isDestroyed) exports.pending = null
        preview?.destroy()
        preview = null
    }
}
