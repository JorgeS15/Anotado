package io.github.jorges15.anotado

import android.net.Uri
import com.google.androidbrowserhelper.trusted.LauncherActivity

/**
 * Opens the chosen server in a Trusted Web Activity. The server proves it trusts this
 * app with /.well-known/assetlinks.json; without it, Chrome shows its address bar.
 */
class MainActivity : LauncherActivity() {
    override fun getLaunchingUrl(): Uri {
        val server = Server.get(this) ?: return super.getLaunchingUrl()
        val path = intent.getStringExtra(EXTRA_PATH) ?: "/"
        return Uri.parse(server + path)
    }

    companion object {
        /** A path on the server to open, e.g. "/?new=checklist" or "/share?text=…". */
        const val EXTRA_PATH = "path"
    }
}
