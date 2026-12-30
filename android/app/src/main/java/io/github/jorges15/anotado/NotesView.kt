package io.github.jorges15.anotado

import android.annotation.SuppressLint
import android.content.Context
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import android.webkit.*
import java.io.ByteArrayInputStream
import java.io.IOException

/** Load the packaged UI at the configured HTTPS origin. Only the API needs a network. */
@SuppressLint("SetJavaScriptEnabled")
class NotesView(context: Context, server: String) : WebView(context) {
    private val host = context as? SetupActivity
    var onRendererLost: (() -> Unit)? = null
    var onPull: ((String) -> Unit)? = null

    fun pull(token: String) {
        evaluateJavascript("window.anotadoPull?.('$token')", null)
    }

    private val files = context.assets
    private val origin = android.net.Uri.parse(server).encodedAuthority
    private val names = setOf("index.html", "favicon.svg", "apple-touch-icon.png") +
        files.list("assets").orEmpty().map { "assets/$it" }

    init {
        settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(this, false)
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            throw IllegalStateException("Update System WebView")
        }
        WebViewCompat.addWebMessageListener(this, "AnotadoDevice", setOf(server)) { _, message, _, main, _ ->
            if (main && message.type == androidx.webkit.WebMessageCompat.TYPE_STRING) {
                message.data?.let { data ->
                    if (data.startsWith("pull:") || host == null) onPull?.invoke(data)
                    else host.deviceMessage(this, server, data)
                }
            }
        }
        webViewClient = object : WebViewClient() {
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                if (host != null) host.rendererLost(this@NotesView)
                else onRendererLost?.invoke()
                return true
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (request.isForMainFrame && request.hasGesture() && !request.isRedirect) {
                    host?.externalLink(request.url)
                }
                return true
            }

            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                val url = request.url
                if (url.scheme != "https" || url.encodedAuthority != origin) return blocked()
                val path = url.encodedPath ?: return blocked()
                if (!request.isForMainFrame && path.startsWith("/api/")) {
                    if (host == null) {
                        val endpoint = path.replaceFirst(Regex("^/api/u/[a-z][a-z0-9_-]{0,31}/"), "/api/")
                        val allowed = when (request.method) {
                            "GET" -> endpoint == "/api/notes" || endpoint == "/api/settings" ||
                                Regex("/api/attachments/[a-f0-9]{64}").matches(endpoint)
                            "PUT", "DELETE" -> (endpoint == "/api/settings" && request.method == "PUT") ||
                                Regex("/api/notes/[A-Za-z0-9_-]{1,64}").matches(endpoint)
                            else -> false
                        }
                        if (!allowed) return blocked()
                    }
                    return null
                }
                if (request.method != "GET") return blocked()
                val entry = if (host == null) path == "/android-sync" else path == "/" || path == "/share"
                val name = if (request.isForMainFrame && entry) {
                    "index.html"
                } else path.removePrefix("/")
                if (name !in names) return blocked()
                val mime = when (name.substringAfterLast('.')) {
                    "html" -> "text/html"
                    "js" -> "application/javascript"
                    "css" -> "text/css"
                    "png" -> "image/png"
                    "svg" -> "image/svg+xml"
                    "woff2" -> "font/woff2"
                    else -> return blocked()
                }
                val headers = mapOf(
                    "Cache-Control" to "no-store",
                    "Referrer-Policy" to "no-referrer",
                    "Content-Security-Policy" to "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'"
                )
                return try {
                    WebResourceResponse(mime, "UTF-8", 200, "OK", headers, files.open(name))
                } catch (_: IOException) { blocked() }
            }
        }
    }

    private fun blocked() = WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
        emptyMap(), ByteArrayInputStream(byteArrayOf()))
}
