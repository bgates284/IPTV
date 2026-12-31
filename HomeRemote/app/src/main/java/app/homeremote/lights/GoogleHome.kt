package app.homeremote.lights

import android.content.Context
import androidx.activity.ComponentActivity
import com.google.home.ConnectivityState
import com.google.home.DeviceType
import com.google.home.DeviceTypeFactory
import com.google.home.FactoryRegistry
import com.google.home.ForcePermissionFlow
import com.google.home.Home
import com.google.home.HomeClient
import com.google.home.HomeConfig
import com.google.home.HomeDevice
import com.google.home.HomeException
import com.google.home.PermissionsResultStatus
import com.google.home.PermissionsState
import com.google.home.matter.standard.ColorControl
import com.google.home.matter.standard.ColorControlTrait
import com.google.home.matter.standard.ColorTemperatureLightDevice
import com.google.home.matter.standard.DimmableLightDevice
import com.google.home.matter.standard.ExtendedColorLightDevice
import com.google.home.matter.standard.LevelControl
import com.google.home.matter.standard.LevelControlTrait
import com.google.home.matter.standard.OnOff
import com.google.home.matter.standard.OnOffLightDevice
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.roundToInt

/**
 * Lights set up in Google Home, through Google's Home APIs: the way to reach ones that only Google's
 * speakers can talk to. Unlike everything else here it needs the internet and a Google account.
 */
class GoogleHome(context: Context) : LightDriver {
    override val brand = "Google Home"

    /** One thing in the user's home, whether or not it is a light; for working out why one is missing. */
    data class Shared(val name: String, val isLight: Boolean, val online: Boolean)

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val client: HomeClient by lazy {
        Home.getClient(
            context.applicationContext,
            HomeConfig(
                coroutineContext = Dispatchers.IO,
                factoryRegistryProvider = { FactoryRegistry(traits = listOf(OnOff, LevelControl, ColorControl), types = TYPES) },
            ),
        )
    }

    private class Watched(val light: Light, val type: DeviceType)

    private val watched = ConcurrentHashMap<String, Watched>()
    private val latest = MutableStateFlow<List<Light>?>(null)
    private var watching: Job? = null

    val shared = MutableStateFlow<List<Shared>>(emptyList())

    /** What went wrong the last time, in Google's words. */
    val problem = MutableStateFlow<String?>(null)

    /** Google's permission screen is opened from an activity, which has to sign up while it is being created. */
    fun attach(activity: ComponentActivity) = try {
        client.registerActivityResultCallerForPermissions(activity)
    } catch (e: Exception) { // whatever is wrong with Google's side, the rest of the app must still open
        problem.value = e.message ?: e.toString()
    }

    /** Null while Google hasn't said. */
    suspend fun connected(): Boolean? = try {
        when (withTimeoutOrNull(10_000) { client.hasPermissions().first { it != PermissionsState.PERMISSIONS_STATE_UNINITIALIZED } }) {
            PermissionsState.GRANTED -> true
            PermissionsState.NOT_GRANTED -> false
            else -> null
        }
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        problem.value = e.message ?: e.toString()
        null
    }

    /** Asks the user to share their home. False if they decided not to. */
    suspend fun connect(): Boolean {
        val result = try {
            client.requestPermissions(ForcePermissionFlow.FORCE_LAUNCH)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            throw IOException("Google Home: ${e.message ?: e}", e)
        }
        return when (result.status) {
            PermissionsResultStatus.SUCCESS -> true
            PermissionsResultStatus.CANCELLED -> false
            else -> throw IOException("Google Home: ${result.errorMessage ?: "couldn't connect"}")
        }
    }

    override suspend fun scan(known: Set<String>): List<Light> {
        if (watching?.isActive != true) {
            if (connected() != true) return emptyList()
            watching = scope.launch { watch() }
        }
        // From here on Google sends changes by itself; this only waits for the first.
        return latest.value ?: withTimeoutOrNull(10_000) { latest.first { it != null } }.orEmpty()
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    private suspend fun watch() {
        client.devices().flatMapLatest { devices ->
            shared.value = devices.map { d -> Shared(d.name, factory(d) != null, online(d)) }.sortedBy { it.name.lowercase() }
            val lights = devices.mapNotNull { d -> factory(d)?.let { lightOf(d, it) } }
            if (lights.isEmpty()) flowOf(emptyList()) else combine(lights) { it.filterNotNull() }
        }.catch {
            problem.value = it.message ?: "Google Home stopped answering"
        }.collect { now ->
            now.forEach { watched[it.light.id] = it }
            problem.value = null
            latest.value = now.map { it.light }
        }
    }

    private fun factory(device: HomeDevice) = TYPES.firstOrNull { device.has(it) }

    private fun online(device: HomeDevice) = device.sourceConnectivity.connectivityState != ConnectivityState.OFFLINE

    private fun <T : DeviceType> lightOf(device: HomeDevice, factory: DeviceTypeFactory<T>): Flow<Watched?> =
        device.typeOrNull(factory).map { type ->
            type?.let { Watched(light(device.id.id, device.name, online(device), it.trait(OnOff), it.trait(LevelControl), it.trait(ColorControl)), it) }
        }

    override suspend fun change(light: Light, change: LightChange) {
        val type = watched[light.id]?.type ?: throw IOException("Google Home isn't connected")
        try {
            val power = type.trait(OnOff)
            if (change.on == false) {
                power?.off()
                return
            }
            if (change.on == true) power?.on()
            change.brightness?.let { type.trait(LevelControl)?.moveToLevel(level(it), null, LEVEL_OPTIONS, LEVEL_OPTIONS) }
            val color = type.trait(ColorControl) ?: return
            change.kelvin?.let { color.moveToColorTemperature((1_000_000 / it).toUShort(), 0u, COLOR_OPTIONS, COLOR_OPTIONS) }
            change.color?.let {
                if (color.colorCapabilities?.hueSaturation != false) {
                    color.moveToHueAndSaturation((it.hue % 360 * 254 / 360).toUByte(), level(it.saturation), 0u, COLOR_OPTIONS, COLOR_OPTIONS)
                } else {
                    val (x, y) = it.toXy()
                    color.moveToColor(x.toUShort(), y.toUShort(), 0u, COLOR_OPTIONS, COLOR_OPTIONS)
                }
            }
        } catch (e: HomeException) {
            throw IOException(e.message ?: "Google Home refused that", e)
        }
    }

    override fun close() {
        watching?.cancel()
        watching = null
        latest.value = null
    }

    companion object {
        /** Most capable first: a device can count as several. */
        private val TYPES = listOf(ExtendedColorLightDevice, ColorTemperatureLightDevice, DimmableLightDevice, OnOffLightDevice)
        private val LEVEL_OPTIONS = LevelControlTrait.OptionsBitmap()
        private val COLOR_OPTIONS = ColorControlTrait.OptionsBitmap()

        private fun level(percent: Int): UByte = (percent * 2.54).roundToInt().coerceIn(1, 254).toUByte()

        private fun light(id: String, name: String, online: Boolean, power: OnOff?, level: LevelControl?, color: ColorControl?): Light {
            val can = color?.colorCapabilities
            val mireds = color?.colorTemperatureMireds?.toInt()?.takeIf { it > 0 }
            val saturation = color?.currentSaturation?.toInt() ?: 0
            val colored = color?.colorMode == ColorControlTrait.ColorModeEnum.CurrentHueAndCurrentSaturation && saturation > 0
            val warmest = color?.colorTempPhysicalMaxMireds?.toInt()?.takeIf { it in 100..1000 }
            val coolest = color?.colorTempPhysicalMinMireds?.toInt()?.takeIf { it in 100..1000 }
            return Light(
                id = "google-$id",
                brand = "Google Home",
                name = name,
                host = "",
                on = power?.onOff == true,
                brightness = level?.let { ((it.currentLevel?.toInt() ?: 254) / 2.54).roundToInt().coerceIn(1, 100) },
                kelvin = if (colored || mireds == null) null else 1_000_000 / mireds,
                kelvins = if (color == null || can?.colorTemperature == false) null
                else (1_000_000 / (warmest ?: 500))..(1_000_000 / (coolest?.takeIf { it < (warmest ?: 500) } ?: 153)),
                color = if (colored) Hs((color.currentHue?.toInt() ?: 0) * 360 / 254, (saturation / 2.54).roundToInt()) else null,
                canColor = color != null && (can == null || can.hueSaturation || can.xy),
                reachable = online,
            )
        }
    }
}

/** CIE 1931 coordinates, scaled as Matter wants them (1.0 is 65536). */
fun Hs.toXy(): Pair<Int, Int> {
    val (r, g, b) = toRgb().toList().map { c -> (c / 255.0).let { if (it > 0.04045) Math.pow((it + 0.055) / 1.055, 2.4) else it / 12.92 } }
    val x = 0.4124 * r + 0.3576 * g + 0.1805 * b
    val y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    val sum = x + y + 0.0193 * r + 0.1192 * g + 0.9505 * b
    return (x / sum * 65536).roundToInt() to (y / sum * 65536).roundToInt()
}
