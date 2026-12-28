package io.github.jorges15.anotado

import android.content.Context
import android.net.Uri
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/** The Anotado server this app opens, chosen by the user and kept on the device. */
object Server {
    private const val PREFS = "anotado"
    private const val KEY = "server"

    fun get(context: Context): String? =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null)

    fun set(context: Context, url: String) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, url).apply()
    }

    /** "notas.exemplo.pt" or "https://notas.exemplo.pt/" become "https://notas.exemplo.pt". */
    fun normalize(input: String): String? {
        var text = input.trim().trimEnd('/')
        if (text.isEmpty()) return null
        if (!text.contains("://")) text = "https://$text"
        val uri = Uri.parse(text)
        if (uri.scheme != "https" || uri.host.isNullOrEmpty()) return null
        val port = if (uri.port != -1) ":${uri.port}" else ""
        val path = uri.path?.trimEnd('/') ?: ""
        return "https://${uri.host}$port$path"
    }

    /** True if the address answers like an Anotado server. Runs on a background thread. */
    fun check(url: String): Boolean = try {
        val connection = URL("$url/api/health").openConnection() as HttpURLConnection
        connection.connectTimeout = 10_000
        connection.readTimeout = 10_000
        try {
            connection.responseCode == 200 &&
                JSONObject(connection.inputStream.bufferedReader().readText()).optBoolean("ok")
        } finally {
            connection.disconnect()
        }
    } catch (e: Exception) {
        false
    }
}
