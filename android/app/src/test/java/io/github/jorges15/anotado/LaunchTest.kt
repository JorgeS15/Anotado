package io.github.jorges15.anotado

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LaunchTest {
    @Test
    fun normalizesServerAddresses() {
        assertEquals("https://notas.exemplo.pt", Launch.normalize("notas.exemplo.pt"))
        assertEquals("https://notas.exemplo.pt", Launch.normalize("  https://notas.exemplo.pt/  "))
        assertEquals("https://exemplo.pt:8443/anotado", Launch.normalize("https://exemplo.pt:8443/anotado/"))
    }

    @Test
    fun refusesAddressesThatCannotWork() {
        assertNull(Launch.normalize(""))
        assertNull(Launch.normalize("http://notas.exemplo.pt"))
        assertNull(Launch.normalize("notas exemplo"))
        assertNull(Launch.normalize("https://"))
    }

    @Test
    fun opensShortcutsSharesAndTheHomePage() {
        assertEquals("/?new=checklist", Launch.pathFor("/?new=checklist", false, null, null))
        assertEquals("/share?title=Ol%C3%A1&text=V%C3%AA%20isto%20https%3A%2F%2Fx.pt", Launch.pathFor(null, true, "Olá", "Vê isto https://x.pt"))
        assertEquals("/share?title=&text=", Launch.pathFor(null, true, null, null))
        assertEquals("/", Launch.pathFor(null, false, null, null))
        // Only paths on the server, never another address.
        assertEquals("/", Launch.pathFor("https://outro.site", false, null, null))
    }
}
