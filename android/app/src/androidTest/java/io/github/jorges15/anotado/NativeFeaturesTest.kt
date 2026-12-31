package io.github.jorges15.anotado

import android.content.Context
import android.view.View
import android.view.ViewGroup
import androidx.test.core.app.ActivityScenario
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONArray
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

class NativeFeaturesTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val settings = context.getSharedPreferences("access", Context.MODE_PRIVATE)
    private val reminders = context.getSharedPreferences("reminders", Context.MODE_PRIVATE)
    private fun agenda() = reminders.getString("schedule", "")!!

    @Before
    fun setup() {
        Crashes.clear(context)
        Server.set(context, "https://anotado.invalid")
        settings.edit().putBoolean("asked", true).commit()
        Reminders.clear(context)
    }

    @After
    fun finish() {
        Reminders.clear(context)
        settings.edit().clear().commit()
        context.getSharedPreferences("anotado", Context.MODE_PRIVATE).edit().clear().commit()
    }

    @Test
    fun changingAndRemovingAnAlarmReplacesTheSavedSchedule() {
        val at = System.currentTimeMillis() + 600000
        fun replace(time: Long) = Reminders.replace(context, JSONArray("""[{"id":"one","at":$time}]"""))
        replace(at)
        assertTrue(Reminders.scheduled(context, "one", at))
        assertTrue(agenda().contains(at.toString()))
        replace(at + 60000)
        assertFalse(Reminders.scheduled(context, "one", at))
        Reminders.restore(context)
        assertFalse(agenda().contains(at.toString()))
        assertTrue(agenda().contains((at + 60000).toString()))
        Reminders.replace(context, JSONArray())
        assertEquals("{}", agenda())
        assertFalse(Reminders.scheduled(context, "one", at + 60000))
        replace(at - 700000)
        assertTrue(agenda().contains((at - 700000).toString()))
        val delivered = org.json.JSONObject(agenda())
        delivered.getJSONObject("one").put("sent", true)
        reminders.edit().putString("schedule", delivered.toString()).commit()
        replace(at - 700000)
        assertTrue(org.json.JSONObject(agenda()).getJSONObject("one").getBoolean("sent"))
        replace(at - 90000000)
        assertEquals("{}", agenda())
    }

    @Test
    fun lockedLaunchHidesWebViewEvenIfBiometricsAreUnavailable() {
        settings.edit().putBoolean("locked", true).commit()
        ActivityScenario.launch(SetupActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                val root = activity.findViewById<ViewGroup>(android.R.id.content)
                assertEquals(View.INVISIBLE, root.getChildAt(0).visibility)
                assertEquals(2, root.childCount)
            }
        }
    }

    @Test
    fun embeddedPageCanScheduleAndCancel() {
        ActivityScenario.launch(SetupActivity::class.java).use { scenario ->
            val results = LinkedBlockingQueue<String>()
            fun evaluate(script: String): String? {
                scenario.onActivity { activity ->
                    val root = activity.findViewById<ViewGroup>(android.R.id.content)
                    val page = root.getChildAt(0) as NotesView
                    page.evaluateJavascript(script) { results.offer(it) }
                }
                return results.poll(2, TimeUnit.SECONDS)
            }
            repeat(40) {
                if (evaluate("!!document.querySelector('#password') && !!window.AnotadoDevice") == "true") {
                    evaluate("""AnotadoDevice.postMessage(JSON.stringify([{id:'test',at:Date.now()+600000}]))""")
                    awaitAgenda { it.contains("test") }
                    evaluate("AnotadoDevice.postMessage('[]')")
                    awaitAgenda { it == "{}" }
                    return
                }
                Thread.sleep(500)
            }
            fail("Native messaging unavailable")
        }
    }

    @Test
    fun rendererRecoveryReplacesThePageOnlyOnce() {
        ActivityScenario.launch(SetupActivity::class.java).use { scenario ->
            lateinit var previous: NotesView
            repeat(2) { attempt ->
                scenario.onActivity { activity ->
                    val root = activity.findViewById<ViewGroup>(android.R.id.content)
                    previous = root.getChildAt(0) as NotesView
                    activity.rendererLost(previous)
                }
                InstrumentationRegistry.getInstrumentation().waitForIdleSync()
                scenario.onActivity { activity ->
                    val root = activity.findViewById<ViewGroup>(android.R.id.content)
                    assertNotSame(previous, root.getChildAt(0))
                    assertEquals(attempt == 0, root.getChildAt(0) is NotesView)
                }
            }
        }
    }

    private fun awaitAgenda(condition: (String) -> Boolean) {
        repeat(50) {
            if (condition(agenda())) return
            Thread.sleep(100)
        }
        fail("Unexpected reminder state")
    }
}
