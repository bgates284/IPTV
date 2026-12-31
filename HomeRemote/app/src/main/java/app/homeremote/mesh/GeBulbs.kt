package app.homeremote.mesh

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import app.homeremote.lights.Light
import app.homeremote.lights.LightChange
import app.homeremote.lights.LightDriver
import app.homeremote.lights.rgbToHs
import app.homeremote.lights.toRgb
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import java.io.IOException
import java.security.SecureRandom
import java.util.concurrent.ConcurrentHashMap

/** Something heard over Bluetooth. [isBulb]: it announces itself the way these bulbs do. */
data class Nearby(val name: String, val signal: Int, val isBulb: Boolean, val device: BluetoothDevice? = null) {
    /** Fresh from the box or reset: still on the maker's well-known keys. */
    val isNew get() = isBulb && name in GeBulbs.NEW
}

/** GE / C by GE Bluetooth bulbs, spoken to straight from the phone. */
@SuppressLint("MissingPermission") // every use of the radio goes through ready()
class GeBulbs(
    private val context: Context,
    private val load: () -> List<Mesh>,
    private val save: (List<Mesh>) -> Unit,
) : LightDriver {
    override val brand = "GE"
    private val links = ConcurrentHashMap<String, MeshLink>()
    private val status = ConcurrentHashMap<String, ConcurrentHashMap<Int, BulbStatus>>()
    private val connecting = Mutex()
    private var lookedAt = 0L

    fun allowed() = PERMISSIONS.all { context.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }

    private fun adapter() = context.getSystemService(BluetoothManager::class.java)?.adapter

    private fun ready() {
        if (!allowed()) throw IOException("Allow Home Remote to use nearby devices")
        if (adapter()?.isEnabled != true) throw IOException("Turn on Bluetooth")
    }

    /** Listens for [time] ms, or until [enough]. Strongest signal first. */
    suspend fun nearby(time: Long, enough: (Nearby) -> Boolean = { false }): List<Nearby> {
        ready()
        val scanner = adapter()?.bluetoothLeScanner ?: throw IOException("Turn on Bluetooth")
        val heard = ConcurrentHashMap<String, Nearby>()
        val finished = CompletableDeferred<Unit>()
        val callback = object : ScanCallback() {
            override fun onScanResult(type: Int, result: ScanResult) {
                val record = result.scanRecord
                val name = record?.deviceName ?: heard[result.device.address]?.name ?: ""
                val isBulb = name in NEW || record?.getManufacturerSpecificData(MeshCrypto.VENDOR) != null ||
                    heard[result.device.address]?.isBulb == true
                val found = Nearby(name, result.rssi, isBulb, result.device)
                heard[result.device.address] = found
                if (enough(found)) finished.complete(Unit)
            }
            override fun onScanFailed(error: Int) {
                finished.completeExceptionally(IOException("Bluetooth search failed ($error). Wait half a minute and try again"))
            }
        }
        scanner.startScan(null, ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), callback)
        try {
            withTimeoutOrNull(time) { finished.await() }
        } finally {
            runCatching { scanner.stopScan(callback) } // throws if Bluetooth was switched off meanwhile
        }
        return heard.values.sortedByDescending { it.signal }
    }

    private suspend fun link(mesh: Mesh): MeshLink = connecting.withLock {
        links[mesh.name]?.takeIf { it.open }?.let { return it }
        links.remove(mesh.name)?.close()
        // Android refuses apps that start more than five searches in half a minute.
        val wait = lookedAt + 8000 - System.nanoTime() / 1_000_000
        if (lookedAt != 0L && wait > 0) delay(wait)
        lookedAt = System.nanoTime() / 1_000_000
        val bulb = nearby(5000) { it.name == mesh.name && it.signal > -75 }.firstOrNull { it.name == mesh.name }?.device
            ?: throw IOException("No bulb in Bluetooth range")
        val seen = status.getOrPut(mesh.name) { ConcurrentHashMap() }
        MeshLink.open(context, bulb, mesh.name, mesh.password) { seen[it.address] = it }.also { links[mesh.name] = it }
    }

    override suspend fun scan(known: Set<String>): List<Light> {
        if (!allowed() || adapter()?.isEnabled != true) return load().flatMap { lights(it, false) }
        // A mesh without bulbs is one whose pairing hasn't finished.
        return load().filter { it.names.isNotEmpty() }.flatMap { mesh ->
            val connected = try {
                link(mesh).send(EVERYONE, ASK_STATUS)
                delay(800)
                true
            } catch (_: IOException) {
                links.remove(mesh.name)?.close()
                false
            }
            // Bulbs we hadn't heard of, such as ones just paired, are remembered from their first answer.
            val new = status[mesh.name].orEmpty().keys - mesh.names.keys
            val updated = if (new.isEmpty()) mesh else mesh.copy(names = mesh.names + new.associateWith { "GE light $it" })
            if (new.isNotEmpty()) save(load().map { if (it.name == mesh.name) updated else it })
            lights(updated, connected)
        }
    }

    private fun lights(mesh: Mesh, connected: Boolean) = mesh.names.map { (address, name) ->
        light(mesh.name, address, name, status[mesh.name]?.get(address).takeIf { connected })
    }

    override suspend fun change(light: Light, change: LightChange) {
        val mesh = load().firstOrNull { it.name == light.host } ?: throw IOException("Set the bulbs up again")
        val link = link(mesh)
        for ((command, data) in commands(change)) link.send(light.key.toInt(), command, *data)
    }

    override fun close() {
        links.values.forEach { it.close() }
        links.clear()
    }

    /** Gives every new or reset bulb in range keys of our own. Returns how many it paired. */
    suspend fun pairNew(progress: (String) -> Unit): Int = connecting.withLock { // keeps scan() off the radio meanwhile
        val bulbs = nearby(8000).filter { it.isNew }
        if (bulbs.isEmpty()) return@withLock 0
        val mesh = load().firstOrNull { it.name.startsWith(OURS) } ?: Mesh(OURS + random(6), random(12)).also { save(load() + it) }
        val used = mesh.names.keys.toMutableSet()
        var paired = 0
        var failure: IOException? = null
        for ((index, bulb) in bulbs.withIndex()) {
            progress("Pairing bulb ${index + 1} of ${bulbs.size}…")
            try {
                val link = open(bulb)
                try {
                    val address = (1..254).first { it !in used }
                    link.send(THIS_ONE, SET_ADDRESS, address, 0)
                    delay(1000)
                    link.join(mesh.name, mesh.password, ByteArray(16).also { SecureRandom().nextBytes(it) })
                    used += address
                    paired++
                } finally {
                    link.close()
                }
            } catch (e: IOException) {
                failure = e
            }
            delay(500)
        }
        // Keep the addresses given out, so that bulbs paired later don't get the same.
        save(load().map { m -> if (m.name == mesh.name) m.copy(names = used.associateWith { m.names[it] ?: "GE light $it" }) else m })
        if (paired == 0) failure?.let { throw it }
        paired
    }

    private suspend fun open(bulb: Nearby): MeshLink {
        val passwords = NEW.getValue(bulb.name)
        for (password in passwords) try {
            return MeshLink.open(context, bulb.device!!, bulb.name, password)
        } catch (e: MeshLink.WrongKeys) {
            if (password == passwords.last()) throw IOException("The bulb uses starting keys this app doesn't know")
        }
        throw IOException("The bulb didn't answer")
    }

    companion object {
        /** Names and passwords bulbs with this chip start out with. */
        val NEW = mapOf("telink_mesh1" to listOf("123", "1234"), "out_of_mesh" to listOf("123456", "123"))
        private const val OURS = "home-"
        private const val EVERYONE = 0xffff
        private const val THIS_ONE = 0
        private const val ASK_STATUS = 0xda
        private const val SET_ADDRESS = 0xe0
        private val KELVINS = 2000..7000

        val PERMISSIONS: List<String> =
            if (Build.VERSION.SDK_INT >= 31) listOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT)
            else listOf(Manifest.permission.ACCESS_FINE_LOCATION)

        private fun random(length: Int): String {
            val letters = "abcdefghijkmnpqrstuvwxyz23456789"
            return String(CharArray(length) { letters[SecureRandom().nextInt(letters.length)] })
        }

        fun commands(change: LightChange): List<Pair<Int, IntArray>> = buildList {
            if (change.on == false) {
                add(0xd0 to intArrayOf(0))
                return@buildList
            }
            if (change.on == true) add(0xd0 to intArrayOf(1))
            change.brightness?.let { add(0xd2 to intArrayOf(it.coerceIn(1, 100))) }
            change.kelvin?.let { add(0xe2 to intArrayOf(5, (it.coerceIn(KELVINS) - KELVINS.first) * 100 / (KELVINS.last - KELVINS.first))) }
            change.color?.toRgb()?.let { (r, g, b) -> add(0xe2 to intArrayOf(4, r, g, b)) }
        }

        fun light(mesh: String, address: Int, name: String, s: BulbStatus?) = Light(
            id = "ge-$mesh-$address",
            brand = "GE",
            name = name,
            host = mesh,
            on = s != null && s.brightness > 0,
            brightness = s?.brightness?.takeIf { it > 0 } ?: 100,
            kelvin = if (s == null || s.isColor) null else KELVINS.first + s.extra.coerceIn(0, 100) * (KELVINS.last - KELVINS.first) / 100,
            // Bulbs don't say which model they are. White-only ones ignore the rest.
            kelvins = KELVINS,
            color = s?.takeIf { it.isColor }?.extra?.let { rgbToHs((it shr 5 and 7) * 255 / 7, (it shr 2 and 7) * 255 / 7, (it and 3) * 85) },
            canColor = true,
            reachable = s?.online == true,
            key = address.toString(),
        )
    }
}
