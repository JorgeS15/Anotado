package io.github.jorges15.anotado

import androidx.test.platform.app.InstrumentationRegistry
import androidx.work.WorkManager
import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

class SyncWorkerTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext

    @Test
    fun schedulingTwiceKeepsOneJobAndOptOutCancelsIt() {
        val work = WorkManager.getInstance(context)
        fun jobs() = work.getWorkInfosForUniqueWork(SyncWorker.NAME).get(10, TimeUnit.SECONDS)
            .filterNot { it.state.isFinished }

        val initial = SyncWorker.enabled(context)
        try {
            instrumentation.runOnMainSync {
                if (!initial) SyncWorker.toggle(context)
                SyncWorker.schedule(context)
                SyncWorker.schedule(context)
            }
            assertEquals(1, jobs().size)
            instrumentation.runOnMainSync {
                SyncWorker.toggle(context)
                SyncWorker.schedule(context)
            }
            assertTrue(jobs().isEmpty())
        } finally {
            instrumentation.runOnMainSync {
                if (SyncWorker.enabled(context) != initial) SyncWorker.toggle(context)
                SyncWorker.cancel(context)
            }
        }
    }

    @Test
    fun coldPullPreservesOutboxAndUpdatesNotesAndReminders() {
        val messages = LinkedBlockingQueue<String>()
        lateinit var page: NotesView
        fun js(script: String) = instrumentation.runOnMainSync { page.evaluateJavascript(script, null) }
        fun next(): String = messages.poll(30, TimeUnit.SECONDS) ?: error("No reply from sync page")
        instrumentation.runOnMainSync {
            page = NotesView(context, "https://worker-test.invalid")
            page.onPull = { messages.offer(it) }
            page.loadUrl("https://worker-test.invalid/android-sync")
        }
        try {
            assertEquals("ready", next())
            js("""
              (async () => {
                const open = name => new Promise((ok, fail) => {
                  const req = indexedDB.open('anotado-' + name);
                  req.onupgradeneeded = () => req.result.createObjectStore(name);
                  req.onsuccess = () => ok(req.result);
                  req.onerror = () => fail(req.error);
                });
                localStorage.setItem('anotado:authed', '1');
                const notes = await open('notes');
                const queue = await open('outbox');
                const local = {id:'pending',title:'Local',updated_at:3,reminder_at:123};
                const seed = notes.transaction('notes','readwrite').objectStore('notes');
                seed.put(local,'pending');
                seed.put({id:'removed',title:'Old',updated_at:2},'removed');
                seed.put({id:'edited',title:'Old',updated_at:2},'edited');
                queue.transaction('outbox','readwrite').objectStore('outbox')
                  .put({kind:'put',note:local},'pending');
                window.fetch = async (path,options) => {
                  if (options.method && options.method !== 'GET') throw Error('unexpected write');
                  return new Response(JSON.stringify(path === '/api/notes' ? {notes:[
                    {...local,title:'Server',updated_at:4},
                    {id:'edited',title:'Updated',updated_at:5},
                    {id:'new',title:'New',updated_at:6,reminder_at:456}
                  ]} : {color_names:{green:'Work'},templates:[],order:[]}));
                };
                window.readBack = () => {
                  const req = notes.transaction('notes').objectStore('notes').getAll();
                  req.onsuccess = () => AnotadoDevice.postMessage(JSON.stringify(req.result.map(n=>n.title)));
                };
                await window.anotadoPull('test');
              })().catch(() => AnotadoDevice.postMessage('failed'))
            """.trimIndent())
            val reply = next()
            assertTrue(reply.startsWith("pull:test:"))
            val agenda = JSONArray(reply.removePrefix("pull:test:"))
            assertEquals(setOf("Local", "New"), (0 until agenda.length()).map {
                agenda.getJSONObject(it).getString("title")
            }.toSet())
            js("window.readBack()")
            assertEquals("""["Updated","New","Local"]""", next())
            js("window.fetch = async () => new Response('', {status:401}); window.anotadoPull('expired')")
            assertEquals("pull:expired:logout", next())
        } finally {
            instrumentation.runOnMainSync { page.destroy() }
        }
    }
}
