package app.homeremote

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import app.homeremote.cast.CastClient
import app.homeremote.cast.CastDevice
import app.homeremote.cast.CastState
import androidx.activity.ComponentActivity
import app.homeremote.lights.GoogleHome
import app.homeremote.lights.Govee
import app.homeremote.lights.Hue
import app.homeremote.lights.Kasa
import app.homeremote.lights.Lifx
import app.homeremote.lights.Light
import app.homeremote.lights.LightChange
import app.homeremote.lights.LightDriver
import app.homeremote.lights.Wiz
import app.homeremote.mesh.GeAccount
import app.homeremote.mesh.GeBulbs
import app.homeremote.mesh.Nearby
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.io.IOException

data class Speaker(val device: CastDevice, val name: String, val state: CastState)

/** Where setting up GE Bluetooth bulbs has got to. */
data class GeState(
    val busy: String? = null,
    val nearby: List<Nearby>? = null,
    val result: String? = null,
    val codeSent: Boolean = false,
)

/** The link to Google Home, for lights only it can reach. */
data class GoogleState(
    /** Null until Google has said. */
    val connected: Boolean? = null,
    val problem: String? = null,
    val devices: List<GoogleHome.Shared> = emptyList(),
)

data class HomeState(
    val speakers: List<Speaker> = emptyList(),
    val lights: List<Light> = emptyList(),
    /** Hue bridges found that haven't given us a key. */
    val unpaired: Set<String> = emptySet(),
    val found: List<Found> = emptyList(),
    /** False until the first search has had time to turn things up. */
    val searched: Boolean = false,
    val message: String? = null,
    val ge: GeState = GeState(),
    val google: GoogleState = GoogleState(),
)

/** Everything the screen can ask for. */
interface HomeActions {
    fun setVolume(id: String, level: Float)
    fun setMuted(id: String, muted: Boolean)
    fun playPause(id: String)
    fun next(id: String)
    fun previous(id: String)
    fun seek(id: String, seconds: Double)
    fun stop(id: String)
    fun load(id: String, url: String)
    fun change(light: Light, change: LightChange)
    fun allLights(on: Boolean)
    fun rename(id: String, name: String)
    fun pairHue(host: String)
    fun connectGoogle()
    fun findGe()
    fun pairGe()
    fun sendGeCode(email: String)
    fun signInGe(email: String, password: String, code: String)
    fun messageShown()
    val lastLink: String
}

class HomeViewModel(app: Application) : AndroidViewModel(app), HomeActions {
    private val saved = Saved(app)
    private val _state = MutableStateFlow(HomeState())
    val state: StateFlow<HomeState> = _state

    private val hue = Hue { saved.hueKeys }
    private val ge = GeBulbs(app, { saved.meshes }, { saved.meshes = it })
    private val google = GoogleHome(app)
    private val account = GeAccount()
    private val drivers: List<LightDriver> = listOf(hue, Wiz(), Lifx(), Kasa(), Govee(), ge, google)
    private val bridges = saved.hueKeys.keys.toMutableSet()

    private class Connection(val client: CastClient, val job: Job)
    private val connections = HashMap<String, Connection>()
    private var running: Job? = null

    // All on the main thread, as is everything here outside the clients and drivers.
    private val missed = HashMap<String, Int>()
    private val changedAt = HashMap<String, Long>()
    private val latest = HashMap<String, Channel<suspend () -> Unit>>()

    /** Connects and keeps watch while the app is on screen; nothing runs when it isn't. */
    fun start() {
        if (running?.isActive == true) return
        running = viewModelScope.launch {
            val scope = this
            saved.cast.forEach { connect(scope, it) }
            launch { discover(getApplication()).collect { found(scope, it) } }
            for (driver in drivers) launch {
                while (true) {
                    poll(driver)
                    delay(5000)
                }
            }
            launch { google.shared.collect { all -> _state.update { it.copy(google = it.google.copy(devices = all)) } } }
            launch { google.problem.collect { why -> _state.update { it.copy(google = it.google.copy(problem = why)) } } }
            launch { checkGoogle() }
            launch {
                delay(6000)
                _state.update { it.copy(searched = true) }
            }
        }
    }

    fun stop() {
        running?.cancel()
        running = null
        connections.clear()
        drivers.forEach { it.close() }
    }

    private fun found(scope: CoroutineScope, f: Found) {
        _state.update { s -> s.copy(found = s.found.filterNot { it.type == f.type && it.name == f.name } + f) }
        when (f.type) {
            "_googlecast._tcp" -> {
                val device = CastDevice(
                    id = f.details["id"] ?: f.name,
                    name = f.details["fn"] ?: f.name,
                    model = f.details["md"].orEmpty(),
                    host = f.host,
                    port = f.port,
                )
                saved.cast = saved.cast.filterNot { it.id == device.id } + device
                connect(scope, device)
            }
            "_hue._tcp" -> {
                bridges += f.host
                if (f.host !in saved.hueKeys) _state.update { it.copy(unpaired = it.unpaired + f.host) }
            }
        }
    }

    private fun connect(scope: CoroutineScope, device: CastDevice) {
        val old = connections[device.id]
        if (old?.client?.device == device) return
        old?.job?.cancel()
        val client = CastClient(device)
        connections[device.id] = Connection(client, scope.launch {
            launch { client.run() }
            client.state.collect { show(device, it) }
        })
    }

    private fun show(device: CastDevice, state: CastState) = _state.update { s ->
        val speaker = Speaker(device, saved.names[device.id] ?: device.name, state)
        s.copy(speakers = (s.speakers.filterNot { it.device.id == device.id } + speaker)
            .sortedWith(compareBy({ it.device.isGroup }, { it.name.lowercase() })))
    }

    private suspend fun poll(driver: LightDriver) {
        val began = System.nanoTime()
        val known = if (driver === hue) bridges.toSet()
        else _state.value.lights.filter { it.brand == driver.brand }.map { it.host }.toSet()
        val seen = try {
            driver.scan(known)
        } catch (e: IOException) {
            emptyList()
        }.associateBy { it.id }
        val names = saved.names
        _state.update { s ->
            val updated = s.lights.map { light ->
                if (light.brand != driver.brand) return@map light
                val now = seen[light.id]
                val misses = if (now != null) 0 else (missed[light.id] ?: 0) + 1
                missed[light.id] = misses
                when {
                    // One lost reply isn't news.
                    now == null -> if (misses >= 3) light.copy(reachable = false) else light
                    // A reply asked for before (or just after) a change would undo it on screen.
                    (changedAt[light.id] ?: Long.MIN_VALUE) > began - 1_500_000_000 -> light.copy(host = now.host, reachable = now.reachable)
                    else -> now.copy(name = light.name)
                }
            }
            val new = seen.values.filter { n -> s.lights.none { it.id == n.id } }.map { it.copy(name = names[it.id] ?: it.name) }
            s.copy(lights = (updated + new).sortedBy { it.name.lowercase() })
        }
    }

    private fun attempt(action: suspend () -> Unit) = viewModelScope.launch { guarded(action) }

    private suspend fun guarded(action: suspend () -> Unit) = try {
        action()
    } catch (e: CancellationException) {
        throw e
    } catch (e: IOException) {
        _state.update { it.copy(message = e.message ?: "That didn't work") }
    }

    /** For sliders: runs one [action] per [key] at a time, dropping all but the newest of those waiting. */
    private fun latest(key: String, action: suspend () -> Unit) {
        latest.getOrPut(key) {
            Channel<suspend () -> Unit>(Channel.CONFLATED).also { channel ->
                viewModelScope.launch {
                    for (next in channel) {
                        guarded(next)
                        delay(80)
                    }
                }
            }
        }.trySend(action)
    }

    private fun client(id: String) = connections[id]?.client

    override fun setVolume(id: String, level: Float) = latest("volume-$id") { client(id)?.setVolume(level) }
    override fun setMuted(id: String, muted: Boolean) { attempt { client(id)?.setMuted(muted) } }
    override fun playPause(id: String) {
        attempt { client(id)?.let { if (it.state.value.media?.playing == true) it.pause() else it.play() } }
    }
    override fun next(id: String) { attempt { client(id)?.next() } }
    override fun previous(id: String) { attempt { client(id)?.previous() } }
    override fun seek(id: String, seconds: Double) { attempt { client(id)?.seek(seconds) } }
    override fun stop(id: String) { attempt { client(id)?.stop() } }
    override fun load(id: String, url: String) {
        saved.link = url
        attempt { client(id)?.load(url) }
    }

    override fun change(light: Light, change: LightChange) {
        changedAt[light.id] = System.nanoTime()
        _state.update { s -> s.copy(lights = s.lights.map { if (it.id == light.id) change.applyTo(it) else it }) }
        val driver = drivers.first { it.brand == light.brand }
        // Kinds of change queue apart, so a switch isn't dropped for a level that comes right after it.
        val kind = when {
            change.brightness != null -> "level"
            change.on != null -> "power"
            else -> "color"
        }
        latest("$kind-${light.id}") {
            try {
                driver.change(light, change)
            } catch (e: IOException) {
                changedAt.remove(light.id) // let the next poll put the truth back on screen
                throw IOException("${light.name}: ${e.message}", e)
            }
            changedAt[light.id] = System.nanoTime()
        }
    }

    override fun allLights(on: Boolean) =
        _state.value.lights.filter { it.reachable }.forEach { change(it, LightChange(on = on)) }

    override fun rename(id: String, name: String) {
        val given = name.trim()
        saved.names = if (given.isEmpty()) saved.names - id else saved.names + (id to given)
        _state.update { s ->
            s.copy(
                speakers = s.speakers.map { if (it.device.id == id) it.copy(name = given.ifEmpty { it.device.name }) else it },
                lights = s.lights.map { if (it.id == id && given.isNotEmpty()) it.copy(name = given) else it },
            )
        }
    }

    override fun pairHue(host: String) {
        attempt {
            saved.hueKeys += host to Hue.pair(host)
            _state.update { it.copy(unpaired = it.unpaired - host) }
            poll(hue)
        }
    }

    /** Runs one step of the GE setup, with what it's doing and how it ended shown on that screen. */
    private fun geStep(doing: String, step: suspend () -> Unit) {
        if (_state.value.ge.busy != null) return
        geShow { it.copy(busy = doing, result = null) }
        viewModelScope.launch {
            try {
                step()
            } catch (e: IOException) {
                geShow { it.copy(result = e.message ?: "That didn't work") }
            } finally {
                geShow { it.copy(busy = null) }
            }
        }
    }

    private fun geShow(change: (GeState) -> GeState) = _state.update { it.copy(ge = change(it.ge)) }

    fun attach(activity: ComponentActivity) = google.attach(activity)

    private suspend fun checkGoogle() {
        val connected = google.connected()
        _state.update { it.copy(google = it.google.copy(connected = connected)) }
    }

    override fun connectGoogle() {
        attempt {
            if (google.connect()) {
                checkGoogle()
                poll(google)
            }
        }
    }

    override fun findGe() = geStep("Looking for bulbs…") {
        val found = ge.nearby(8000)
        geShow { it.copy(nearby = found) }
    }

    override fun pairGe() = geStep("Pairing…") {
        val paired = ge.pairNew { text -> geShow { it.copy(busy = text) } }
        geShow {
            it.copy(nearby = null, result = if (paired == 0) "No bulbs to pair were in range." else "Paired $paired. They'll be on the main screen in a few seconds.")
        }
    }

    override fun sendGeCode(email: String) = geStep("Asking GE for a code…") {
        account.sendCode(email)
        geShow { it.copy(codeSent = true, result = "GE has emailed you a code.") }
    }

    override fun signInGe(email: String, password: String, code: String) = geStep("Signing in…") {
        val meshes = account.meshes(email, password, code)
        val names = meshes.map { it.name }
        saved.meshes = saved.meshes.filterNot { it.name in names } + meshes
        val bulbs = meshes.sumOf { it.names.size }
        geShow {
            it.copy(codeSent = false, result = if (bulbs == 0) "Signed in, but that account has no bulbs. They were probably set up in Google Home instead, so they need a reset."
            else "Found $bulbs in your account. They'll be on the main screen in a few seconds.")
        }
    }

    override fun messageShown() = _state.update { it.copy(message = null) }
    override val lastLink get() = saved.link
}
