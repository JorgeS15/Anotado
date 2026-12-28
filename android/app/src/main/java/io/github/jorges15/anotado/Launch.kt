package io.github.jorges15.anotado

import java.net.URI
import java.net.URLEncoder

/** Pure logic of the launcher, kept apart from Android so it can be unit tested. */
object Launch {
    /** "notas.exemplo.pt" or "https://notas.exemplo.pt/" become "https://notas.exemplo.pt". Null if invalid. */
    fun normalize(input: String): String? {
        var text = input.trim().trimEnd('/')
        if (text.isEmpty() || text.any { it.isWhitespace() }) return null
        if (!text.contains("://")) text = "https://$text"
        val uri = try {
            URI(text)
        } catch (e: Exception) {
            return null
        }
        if (uri.scheme != "https" || uri.host.isNullOrEmpty()) return null
        val port = if (uri.port != -1) ":${uri.port}" else ""
        val path = uri.rawPath?.trimEnd('/') ?: ""
        return "https://${uri.host}$port$path"
    }

    private fun encode(text: String) = URLEncoder.encode(text, "UTF-8").replace("+", "%20")

    /** The page of the web app to open for a launch: a shortcut's path, a share, or the home page. */
    fun pathFor(extraPath: String?, isShare: Boolean, subject: String?, text: String?): String {
        if (extraPath != null && extraPath.startsWith("/")) return extraPath
        if (isShare) return "/share?title=${encode(subject ?: "")}&text=${encode(text ?: "")}"
        return "/"
    }
}
