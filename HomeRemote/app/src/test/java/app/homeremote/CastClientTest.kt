package app.homeremote

import app.homeremote.cast.CastClient
import app.homeremote.cast.CastDevice
import app.homeremote.cast.CastMessage
import app.homeremote.cast.CastState
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.DataInputStream
import java.io.File
import java.net.Socket
import java.security.KeyStore
import java.util.concurrent.CopyOnWriteArrayList
import javax.net.ssl.KeyManagerFactory
import javax.net.ssl.SSLContext
import kotlin.concurrent.thread

/** Runs the client against a stand-in Cast device: the same framing and TLS, with the replies a real one gives. */
@RunWith(RobolectricTestRunner::class)
class CastClientTest {
    private class FakeDevice {
        val received = CopyOnWriteArrayList<Pair<String, JSONObject>>()
        @Volatile var connection: Socket? = null
        var level = 0.4
        var player = "PLAYING"
        var app: String? = "Spotify"

        private val server = SSLContext.getInstance("TLS").apply {
            val file = File.createTempFile("cast", ".p12").apply { delete(); deleteOnExit() }
            val made = ProcessBuilder(
                System.getProperty("java.home")!! + "/bin/keytool", "-genkeypair", "-alias", "a", "-keyalg", "RSA", "-dname", "CN=cast",
                "-storetype", "PKCS12", "-storepass", "secret", "-keystore", file.path,
            ).redirectErrorStream(true).start().run { inputStream.readBytes(); waitFor() }
            check(made == 0)
            val store = KeyStore.getInstance("PKCS12").apply { file.inputStream().use { load(it, "secret".toCharArray()) } }
            val keys = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm()).apply { init(store, "secret".toCharArray()) }
            init(keys.keyManagers, null, null)
        }.serverSocketFactory.createServerSocket(0)
        val port get() = server.localPort

        init {
            thread(isDaemon = true) {
                while (true) {
                    val socket = runCatching { server.accept() }.getOrNull() ?: return@thread
                    connection = socket
                    runCatching {
                        val input = DataInputStream(socket.inputStream)
                        while (true) answer(socket, CastMessage.read(input))
                    }
                }
            }
        }

        fun close() { server.close(); connection?.close() }

        private fun receiver(id: Int): String {
            val apps = when (val a = app) {
                null -> """[{"appId":"E8C28D3C","displayName":"Backdrop","isIdleScreen":true,"sessionId":"i","transportId":"i","namespaces":[]}]"""
                else -> """[{"appId":"${if (a == "Spotify") "CC32E753" else CastClient.DEFAULT_PLAYER}","displayName":"$a","isIdleScreen":false,
                    "sessionId":"s-$a","transportId":"t-$a","statusText":"$a","namespaces":[{"name":"urn:x-cast:com.google.cast.media"}]}]"""
            }
            return """{"requestId":$id,"type":"RECEIVER_STATUS","status":{"applications":$apps,"volume":{"controlType":"attenuation","level":$level,"muted":false}}}"""
        }

        private fun media(id: Int, full: Boolean) = """{"requestId":$id,"type":"MEDIA_STATUS","status":[{"mediaSessionId":7,"playerState":"$player",
            "currentTime":12.5,"supportedMediaCommands":195${if (!full) "" else ""","media":{"contentId":"x","duration":200,
            "metadata":{"title":"Song","artist":"Band","images":[{"url":"http://x/a.jpg"}]}}"""}}]}"""

        private fun answer(socket: Socket, m: CastMessage) {
            val json = JSONObject(m.payload)
            received += m.destination to json
            val id = json.optInt("requestId")
            val toMedia = m.namespace.endsWith("cast.media")
            val reply = when (json.getString("type")) {
                "GET_STATUS" -> if (toMedia) media(id, true) else receiver(id)
                "SET_VOLUME" -> { level = json.getJSONObject("volume").getDouble("level"); receiver(id) }
                "PAUSE" -> { player = "PAUSED"; media(id, false) }
                "QUEUE_UPDATE" -> """{"requestId":$id,"type":"INVALID_REQUEST"}"""
                "STOP" -> { app = null; receiver(id) }
                "LAUNCH" -> { app = "Default Media Receiver"; receiver(id) }
                "LOAD" -> media(id, true)
                else -> return
            }
            val from = if (toMedia) m.destination else "receiver-0"
            socket.outputStream.apply { write(CastMessage(from, "sender-0", m.namespace, reply).encode()); flush() }
        }
    }

    private val fake = FakeDevice()
    private val client = CastClient(CastDevice("1", "Kitchen", "Google Home Mini", "127.0.0.1", fake.port))

    @After fun close() = fake.close()

    private suspend fun until(what: (CastState) -> Boolean) = withTimeout(10_000) { client.state.first(what) }

    @Test fun mirrorsAndControls() = runBlocking {
        val run = launch { client.run() }
        val playing = until { it.media != null }
        assertEquals("Spotify", playing.app)
        assertEquals(0.4f, playing.volume)
        assertEquals("Song", playing.media!!.title)
        assertEquals("Band", playing.media!!.subtitle)
        assertTrue(playing.media!!.run { this.playing && canPause && canSeek && canNext && canPrevious && positionNow() >= 12.5 })
        assertTrue(fake.received.any { (to, json) -> to == "t-Spotify" && json.getString("type") == "CONNECT" })

        client.setVolume(0.29f)
        assertEquals(0.29, fake.level, 1e-6)
        until { it.volume == 0.29f }

        client.pause()
        // The update left the song out; it must not vanish from the screen.
        assertEquals("Song", until { it.media?.playing == false }.media!!.title)

        assertEquals("Spotify doesn't allow that", runCatching { client.next() }.exceptionOrNull()!!.message)

        client.load("http://radio.example/live.mp3")
        val load = fake.received.last { it.second.getString("type") == "LOAD" }
        assertEquals("t-Default Media Receiver", load.first)
        assertEquals("audio/mpeg", load.second.getJSONObject("media").getString("contentType"))

        client.stop()
        until { it.online && it.app == null && it.media == null }
        withTimeout(3000) { run.cancelAndJoin() }
    }

    @Test fun comesBackAfterALostConnection() = runBlocking {
        val run = launch { client.run() }
        until { it.online }
        fake.connection!!.close()
        until { !it.online }
        until { it.online && it.media != null }
        withTimeout(3000) { run.cancelAndJoin() }
    }
}
