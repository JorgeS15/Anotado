package io.github.jorges15.anotado

import android.app.NotificationManager
import android.content.Context
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Button
import android.widget.FrameLayout
import android.widget.Toast
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.fragment.app.FragmentActivity

/** Device-local access gate. Never stores a password or any biometric data. */
class AppLock(private val host: FragmentActivity, private val unlocked: () -> Unit) {
    companion object {
        private fun prefs(c: Context) = c.getSharedPreferences("access", Context.MODE_PRIVATE)
        fun enabled(c: Context) = prefs(c).getBoolean("locked", false)
        private const val METHODS = BiometricManager.Authenticators.BIOMETRIC_WEAK or
            BiometricManager.Authenticators.DEVICE_CREDENTIAL
    }

    private val root get() = host.findViewById<ViewGroup>(android.R.id.content)
    private var cover: FrameLayout? = null
    val locked get() = cover != null
    private var pending: (() -> Unit)? = null
    private val prompt = BiometricPrompt(host, object : BiometricPrompt.AuthenticationCallback() {
        override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
            val action = pending
            pending = null
            action?.invoke()
        }

        override fun onAuthenticationError(code: Int, message: CharSequence) {
            pending = null
            Toast.makeText(host, message, Toast.LENGTH_SHORT).show()
        }
    })

    private fun authenticate(title: Int, success: () -> Unit) {
        if (pending != null) return
        if (BiometricManager.from(host).canAuthenticate(METHODS) != BiometricManager.BIOMETRIC_SUCCESS) {
            Toast.makeText(host, R.string.lock_unavailable, Toast.LENGTH_LONG).show()
            return
        }
        pending = success
        prompt.authenticate(BiometricPrompt.PromptInfo.Builder()
            .setTitle(host.getString(title)).setAllowedAuthenticators(METHODS).build())
    }

    fun toggle() {
        val enable = !enabled(host)
        authenticate(if (enable) R.string.enable_lock else R.string.disable_lock) {
            prefs(host).edit().putBoolean("locked", enable).apply()
            if (enable) {
                host.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                host.getSystemService(NotificationManager::class.java).cancelAll()
            } else host.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
            Toast.makeText(host, if (enable) R.string.lock_on else R.string.lock_off, Toast.LENGTH_SHORT).show()
        }
    }

    fun shield() {
        if (!enabled(host) || locked) return
        host.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        root.getChildAt(0)?.visibility = View.INVISIBLE
        val frame = FrameLayout(host).apply {
            setBackgroundColor(host.getColor(R.color.background))
            isClickable = true
            addView(Button(host).apply {
                setText(R.string.unlock)
                setOnClickListener { unlock() }
            }, FrameLayout.LayoutParams(-2, -2, Gravity.CENTER))
        }
        cover = frame
        root.addView(frame, ViewGroup.LayoutParams(-1, -1))
    }

    fun unlock() {
        if (!locked) return
        authenticate(R.string.unlock) {
            root.removeView(cover)
            cover = null
            root.getChildAt(0)?.visibility = View.VISIBLE
            unlocked()
        }
    }
}
