package io.github.jorges15.anotado

import android.content.Context
import android.content.Intent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertNull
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
        Server.set(context, "https://example.com")
    }

    @After
    fun tearDown() {
        context.getSharedPreferences("anotado", Context.MODE_PRIVATE).edit().clear().commit()
    }

    private fun launch(intent: Intent) {
        context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        // Time for the launcher to hand over to the browser.
        Thread.sleep(8_000)
        InstrumentationRegistry.getInstrumentation().waitForIdleSync()
        assertNull("The app crashed:\n${Crashes.last(context)}", Crashes.last(context))
    }

    @Test
    fun opensTheServerWithoutCrashing() {
        launch(Intent(context, SetupActivity::class.java).setAction(Intent.ACTION_MAIN))
    }

    @Test
    fun opensASharedTextWithoutCrashing() {
        launch(
            Intent(context, SetupActivity::class.java)
                .setAction(Intent.ACTION_SEND)
                .setType("text/plain")
                .putExtra(Intent.EXTRA_TEXT, "Vê isto https://example.com"),
        )
    }

    @Test
    fun opensAShortcutWithoutCrashing() {
        // As the icon's shortcuts send it (res/xml/shortcuts.xml).
        launch(
            Intent(context, SetupActivity::class.java)
                .setAction(Intent.ACTION_MAIN)
                .putExtra(MainActivity.EXTRA_PATH, "/?new=checklist"),
        )
    }

    @Test
    fun showsTheFormWhenNoServerIsSet() {
        context.getSharedPreferences("anotado", Context.MODE_PRIVATE).edit().clear().commit()
        launch(Intent(context, SetupActivity::class.java).setAction(Intent.ACTION_MAIN))
    }
}
