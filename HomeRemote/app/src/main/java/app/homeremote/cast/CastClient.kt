package app.homeremote.cast

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.DataInputStream
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Socket
import java.security.SecureRandom
import java.security.cert.X509Certificate
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger
import javax.net.ssl.SSLContext
import javax.net.ssl.X509TrustManager
import kotlin.math.roundToInt

data class CastDevice(val id: String, val name: String, val model: String, val host: String, val port: Int) {
    val isGroup get() = model == "Google Cast Group"
    val hasScreen get() = !isGroup && listOf("chromecast", "tv", "hub", "display").any { it in model.lowercase() } &&
        !model.equals("Chromecast Audio", ignoreCase = true)
}

data class Media(
    val sessionId: Int,
    val state: String,
    val title: String?,
    val subtitle: String?,
    val image: String?,
    val duration: Double?,
    val position: Double,
    /** [System.nanoTime] when [position] was reported. */
    val positionAt: Long,
    val commands: Int,
) {
    val playing get() = state == "PLAYING" || state == "BUFFERING"
    val canPause get() = commands and 1 != 0
    val canSeek get() = commands and 2 != 0 && duration != null
    val canNext get() = commands and 64 != 0
    val canPrevious get() = commands and 128 != 0

    fun positionNow(now: Long = System.nanoTime()): Double {
        val p = if (state == "PLAYING") position + (now - positionAt) / 1e9 else position
        return p.coerceIn(0.0, duration ?: Double.MAX_VALUE)
    }
}

data class CastState(
    val online: Boolean = false,
    val volume: Float = 0f,
    val muted: Boolean = false,
    val volumeFixed: Boolean = false,
    /** The running app's name; null when only the idle screen is up. */
    val app: String? = null,
    val statusText: String? = null,
    val appId: String? = null,
    val sessionId: String? = null,
    val transportId: String? = null,
    val media: Media? = null,
)

/** Keeps a connection to one Cast device and mirrors its state for as long as [run] is running. */
class CastClient(val device: CastDevice) {
    private val _state = MutableStateFlow(CastState())
    val state: StateFlow<CastState> = _state

    @Volatile private var socket: Socket? = null
    private val writeLock = Any()
    private val nextRequest = AtomicInteger(1)
    private val replies = ConcurrentHashMap<Int, CompletableDeferred<JSONObject>>()

    suspend fun run() {
        var wait = 1000L
        while (true) {
            try {
                session()
            } catch (_: IOException) {
            } finally {
                socket = null
                replies.values.forEach { it.cancel() }
                replies.clear()
            }
            // A session that got as far as a status was a working one: retry it soon.
            wait = if (_state.value.online) 1000L else (wait * 2).coerceAtMost(15_000L)
            _state.value = CastState()
            delay(wait)
        }
    }

    private suspend fun session() = withContext(Dispatchers.IO) {
        coroutineScope {
            val s = tls.socketFactory.createSocket()
            // Cancelling this coroutine closes the socket, which is what ends the blocking read below.
            val heartbeat = launch {
                try {
                    while (true) {
                        delay(5000)
                        send(PLATFORM, HEARTBEAT, JSONObject().put("type", "PING"))
                    }
                } finally {
                    s.close()
                }
            }
            try {
                s.connect(InetSocketAddress(device.host, device.port), 5000)
                s.soTimeout = 15_000
                socket = s
                send(PLATFORM, CONNECTION, JSONObject().put("type", "CONNECT"))
                request(PLATFORM, RECEIVER, JSONObject().put("type", "GET_STATUS"))
                val input = DataInputStream(s.inputStream.buffered())
                while (true) {
                    val message = CastMessage.read(input)
                    try {
                        handle(message)
                    } catch (_: JSONException) {
                        // Some apps send payloads of their own shape; they say nothing we need.
                    }
                }
            } finally {
                heartbeat.cancel()
                s.close()
            }
        }
    }

    private fun handle(message: CastMessage) {
        if (message.namespace !in HANDLED) return
        val json = JSONObject(message.payload)
        when (json.optString("type")) {
            "PING" -> send(message.source, HEARTBEAT, JSONObject().put("type", "PONG"))
            "CLOSE" ->
                if (message.source == PLATFORM) throw IOException("Closed by device")
                else if (message.source == _state.value.transportId) _state.update { it.copy(media = null) }
            "RECEIVER_STATUS" -> json.optJSONObject("status")?.let(::receiverStatus)
            "MEDIA_STATUS" ->
                if (message.source == _state.value.transportId) mediaStatus(json.optJSONArray("status"))
        }
        val id = json.optInt("requestId")
        if (id != 0) replies.remove(id)?.complete(json)
    }

    private fun receiverStatus(status: JSONObject) {
        val before = _state.value
        val volume = status.optJSONObject("volume")
        val app = status.optJSONArray("applications")?.optJSONObject(0)
        val idle = app == null || app.optBoolean("isIdleScreen")
        val transport = app?.text("transportId")?.takeIf { !idle && app.hasNamespace(MEDIA) }
        _state.value = before.copy(
            online = true,
            volume = volume?.optDouble("level", before.volume.toDouble())?.toFloat() ?: before.volume,
            muted = volume?.optBoolean("muted", before.muted) ?: before.muted,
            volumeFixed = volume?.optString("controlType") == "fixed",
            app = if (idle) null else app?.text("displayName"),
            statusText = if (idle) null else app?.text("statusText"),
            appId = if (idle) null else app?.text("appId"),
            sessionId = if (idle) null else app?.text("sessionId"),
            transportId = transport,
            media = before.media.takeIf { transport != null && transport == before.transportId },
        )
        if (transport != null && transport != before.transportId) {
            send(transport, CONNECTION, JSONObject().put("type", "CONNECT"))
            request(transport, MEDIA, JSONObject().put("type", "GET_STATUS"))
        }
    }

    private fun mediaStatus(list: JSONArray?) {
        val status = list?.optJSONObject(0)
        if (status == null || status.optString("playerState") == "IDLE") {
            _state.update { it.copy(media = null) }
            return
        }
        val session = status.optInt("mediaSessionId")
        val before = _state.value.media?.takeIf { it.sessionId == session }
        // "media" is left out of an update when it hasn't changed.
        val info = status.optJSONObject("media")
        val meta = info?.optJSONObject("metadata")
        val media = Media(
            sessionId = session,
            state = status.text("playerState") ?: before?.state ?: "UNKNOWN",
            title = if (info == null) before?.title else meta?.text("title"),
            subtitle = if (info == null) before?.subtitle
            else meta?.let { it.text("artist") ?: it.text("subtitle") ?: it.text("seriesTitle") ?: it.text("albumName") },
            image = if (info == null) before?.image else meta?.optJSONArray("images")?.optJSONObject(0)?.text("url"),
            duration = if (info == null) before?.duration else info.optDouble("duration", 0.0).takeIf { it > 0 },
            position = status.optDouble("currentTime", before?.positionNow() ?: 0.0),
            positionAt = System.nanoTime(),
            commands = status.optInt("supportedMediaCommands", before?.commands ?: 0),
        )
        _state.update { it.copy(media = media) }
    }

    suspend fun setVolume(level: Float) = platform(
        JSONObject().put("type", "SET_VOLUME")
            .put("volume", JSONObject().put("level", (level.coerceIn(0f, 1f) * 100).roundToInt() / 100.0)),
    )

    suspend fun setMuted(muted: Boolean) = platform(
        JSONObject().put("type", "SET_VOLUME").put("volume", JSONObject().put("muted", muted)),
    )

    /** Closes whatever app is running, which stops the sound and takes a TV back to its idle screen. */
    suspend fun stop() {
        val session = _state.value.sessionId ?: return
        platform(JSONObject().put("type", "STOP").put("sessionId", session))
    }

    suspend fun play() = media("PLAY")
    suspend fun pause() = media("PAUSE")
    suspend fun next() = media("QUEUE_UPDATE") { put("jump", 1) }
    suspend fun previous() = media("QUEUE_UPDATE") { put("jump", -1) }
    suspend fun seek(seconds: Double) = media("SEEK") { put("currentTime", seconds.coerceAtLeast(0.0)) }

    /** Plays a web address (radio stream, mp3, mp4…) in Google's standard player. */
    suspend fun load(url: String) = withContext(Dispatchers.IO) {
        if (_state.value.appId != DEFAULT_PLAYER || _state.value.transportId == null) {
            platform(JSONObject().put("type", "LAUNCH").put("appId", DEFAULT_PLAYER))
        }
        val transport = withTimeoutOrNull(15_000) {
            state.first { it.appId == DEFAULT_PLAYER && it.transportId != null }.transportId
        } ?: throw IOException("The player didn't start")
        val media = JSONObject().put("contentId", url).put("contentType", contentType(url)).put("streamType", "BUFFERED")
        val reply = await(
            request(transport, MEDIA, JSONObject().put("type", "LOAD").put("media", media).put("autoplay", true)),
            20_000,
        )
        if (reply.optString("type") != "MEDIA_STATUS") throw IOException("${device.name} can't play that link")
    }

    private suspend fun platform(payload: JSONObject) = withContext(Dispatchers.IO) {
        val reply = await(request(PLATFORM, RECEIVER, payload))
        if (reply.optString("type") != "RECEIVER_STATUS") throw IOException("${device.name} refused that")
    }

    private suspend fun media(type: String, extra: JSONObject.() -> Unit = {}) {
        val now = _state.value
        val transport = now.transportId ?: return
        val session = now.media?.sessionId ?: return
        withContext(Dispatchers.IO) {
            val payload = JSONObject().put("type", type).put("mediaSessionId", session).apply(extra)
            val reply = await(request(transport, MEDIA, payload))
            if (reply.optString("type") != "MEDIA_STATUS") throw IOException("${now.app ?: device.name} doesn't allow that")
        }
    }

    private suspend fun await(reply: CompletableDeferred<JSONObject>, timeout: Long = 5000): JSONObject =
        withTimeoutOrNull(timeout) {
            reply.join()
            if (reply.isCancelled) null else reply.await()
        } ?: throw IOException("${device.name} didn't answer")

    private fun request(to: String, namespace: String, payload: JSONObject): CompletableDeferred<JSONObject> {
        val id = nextRequest.getAndIncrement()
        val reply = CompletableDeferred<JSONObject>()
        replies[id] = reply
        send(to, namespace, payload.put("requestId", id))
        return reply
    }

    private fun send(to: String, namespace: String, payload: JSONObject) {
        val bytes = CastMessage(SENDER, to, namespace, payload.toString()).encode()
        val out = socket ?: throw IOException("${device.name} is offline")
        synchronized(writeLock) {
            out.getOutputStream().apply { write(bytes); flush() }
        }
    }

    companion object {
        const val DEFAULT_PLAYER = "CC1AD845"
        private const val SENDER = "sender-0"
        private const val PLATFORM = "receiver-0"
        private const val CONNECTION = "urn:x-cast:com.google.cast.tp.connection"
        private const val HEARTBEAT = "urn:x-cast:com.google.cast.tp.heartbeat"
        private const val RECEIVER = "urn:x-cast:com.google.cast.receiver"
        private const val MEDIA = "urn:x-cast:com.google.cast.media"
        private val HANDLED = setOf(CONNECTION, HEARTBEAT, RECEIVER, MEDIA)

        // Cast devices present a certificate they made themselves, so there is no authority to check it against.
        private val tls: SSLContext = SSLContext.getInstance("TLS").apply {
            init(null, arrayOf(object : X509TrustManager {
                override fun checkClientTrusted(chain: Array<X509Certificate>?, authType: String?) = Unit
                override fun checkServerTrusted(chain: Array<X509Certificate>?, authType: String?) = Unit
                override fun getAcceptedIssuers() = emptyArray<X509Certificate>()
            }), SecureRandom())
        }

        fun contentType(url: String) = when (url.substringBefore('?').substringBefore('#').substringAfterLast('.').lowercase()) {
            "mp4", "m4v" -> "video/mp4"
            "webm" -> "video/webm"
            "mkv" -> "video/x-matroska"
            "m3u8" -> "application/x-mpegurl"
            "mpd" -> "application/dash+xml"
            "aac", "m4a" -> "audio/mp4"
            "ogg", "opus" -> "audio/ogg"
            "flac" -> "audio/flac"
            "wav" -> "audio/wav"
            "jpg", "jpeg" -> "image/jpeg"
            "png" -> "image/png"
            else -> "audio/mpeg"
        }

        private fun JSONObject.text(key: String) = if (isNull(key)) null else optString(key).takeIf { it.isNotBlank() }

        private fun JSONObject.hasNamespace(name: String): Boolean {
            val list = optJSONArray("namespaces") ?: return false
            return (0 until list.length()).any { list.optJSONObject(it)?.optString("name") == name }
        }
    }
}
