package io.github.jorges15.anotado

import android.content.Context
import android.content.Intent
import android.view.ViewGroup
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.test.core.app.ActivityScenario
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Opens the app as a user would once a server is set, and fails if it crashes:
 * an uncaught exception kills the process and fails the instrumentation run.
 */
@RunWith(AndroidJUnit4::class)
class LaunchOnDeviceTest {
    private val context: Context = InstrumentationRegistry.getInstrumentation().targetContext

    @Before
    fun setUp() {
        Crashes.clear(context)
        Server.set(context, "https://anotado.invalid")
    }

    @After
    fun tearDown() {
        context.getSharedPreferences("anotado", Context.MODE_PRIVATE).edit().clear().commit()
    }

    private fun launch(intent: Intent) {
        context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        // Allow time for WebView startup.
        Thread.sleep(8_000)
        InstrumentationRegistry.getInstrumentation().waitForIdleSync()
        assertNull("The app crashed:\n${Crashes.last(context)}", Crashes.last(context))
    }

    @Test
    fun rendersPackagedLoginWithoutAReachableServer() {
        ActivityScenario.launch(SetupActivity::class.java).use { scenario ->
            val results = LinkedBlockingQueue<String>()
            repeat(40) {
                scenario.onActivity { activity ->
                    val content = activity.findViewById<ViewGroup>(android.R.id.content)
                    val page = content.getChildAt(0) as NotesView
                    page.evaluateJavascript("!!document.querySelector('#password')") { results.offer(it) }
                }
                if (results.poll(1, TimeUnit.SECONDS) == "true") {
                    scenario.onActivity { activity ->
                        val decor = activity.window.decorView
                        val page = activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0)
                        val bars = checkNotNull(ViewCompat.getRootWindowInsets(decor)).getInsets(
                            WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
                        )
                        val pos = IntArray(2)
                        page.getLocationInWindow(pos)
                        assertTrue(pos[1] >= bars.top && pos[1] + page.height <= decor.height - bars.bottom)
                        assertTrue(pos[0] >= bars.left && pos[0] + page.width <= decor.width - bars.right)
                    }
                    return
                }
                Thread.sleep(500)
            }
            throw AssertionError("The bundled login form did not render offline")
        }
    }

    @Test
    fun opensASharedTextWithoutCrashing() {
        launch(
            Intent(context, SetupActivity::class.java)
                .setAction(Intent.ACTION_SEND)
                .setType("text/plain")
                .putExtra(Intent.EXTRA_TEXT, "Vê isto https://anotado.invalid"),
        )
    }

    @Test
    fun opensAShortcutWithoutCrashing() {
        // As the icon's shortcuts send it (res/xml/shortcuts.xml).
        launch(
            Intent(context, SetupActivity::class.java)
                .setAction(Intent.ACTION_MAIN)
                .putExtra("path", "/?new=checklist"),
        )
    }

    @Test
    fun showsTheFormWhenNoServerIsSet() {
        context.getSharedPreferences("anotado", Context.MODE_PRIVATE).edit().clear().commit()
        launch(Intent(context, SetupActivity::class.java).setAction(Intent.ACTION_MAIN))
    }
}
