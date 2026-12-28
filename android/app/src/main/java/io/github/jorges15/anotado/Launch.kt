package io.github.jorges15.anotado

import java.net.URI
import java.net.URLEncoder

/** Pure logic of the launcher, kept apart from Android so it can be unit tested. */
object Launch {
    /** "notas.exemplo.pt" or "https://notas.exemplo.pt/" become "https://notas.exemplo.pt". Null if invalid. */
    fun normalize(input: String): String? {
        var text = input.trim()
        if (text.isEmpty() || text.any { it.isWhitespace() }) return null
        // Add the scheme before trimming slashes, so "https://" alone stays invalid.
        if (!text.contains("://")) text = "https://$text"
        val uri = try {
            URI(text)
        } catch (e: Exception) {
            return null
        }
        val host = uri.host
        if (uri.scheme != "https" || host.isNullOrEmpty()) return null
        // A real server name has a dot (notas.exemplo.pt); "localhost" is the one exception.
        if (!host.contains('.') && host != "localhost") return null
        val port = if (uri.port != -1 && uri.port != 443) ":${uri.port}" else ""
        // The embedded frontend uses root-relative URLs for assets and /api/.
        if (uri.rawPath.orEmpty().trimEnd('/').isNotEmpty() || uri.rawUserInfo != null || uri.port > 65535) return null
        return "https://${host.lowercase()}$port"
    }

    private fun encode(text: String) = URLEncoder.encode(text, "UTF-8").replace("+", "%20")

    /** The page of the web app to open for a launch: a shortcut's path, a share, or the home page. */
    fun pathFor(extraPath: String?, isShare: Boolean, subject: String?, text: String?): String {
        if (extraPath == "/?new=text" || extraPath == "/?new=checklist") return extraPath
        if (isShare) return "/share?title=${encode(subject ?: "")}&text=${encode(text ?: "")}"
        return "/"
    }
}
