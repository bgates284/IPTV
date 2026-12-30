package app.homeremote

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import java.net.Inet4Address
import kotlin.coroutines.resume

/** Something that announced itself on the network. */
data class Found(val type: String, val name: String, val host: String, val port: Int, val details: Map<String, String>)

/** Announcements worth looking for: the ones this app uses, and ones that help tell what a light is. */
val SERVICES = linkedMapOf(
    "_googlecast._tcp" to "Google Cast",
    "_hue._tcp" to "Philips Hue bridge",
    "_hap._tcp" to "HomeKit accessory",
    "_matter._tcp" to "Matter device",
    "_matterc._udp" to "Matter device waiting to be set up",
    "_meshcop._udp" to "Thread border router",
    "_nanoleafapi._tcp" to "Nanoleaf light",
    "_wled._tcp" to "WLED light",
    "_shelly._tcp" to "Shelly device",
    "_esphomelib._tcp" to "ESPHome device",
    "_miio._udp" to "Xiaomi / Yeelight device",
)

/** Listens for announcements for as long as it is collected. */
@Suppress("DEPRECATION") // the replacements for resolveService and host need Android 14
fun discover(context: Context): Flow<Found> = callbackFlow {
    val nsd = context.getSystemService(NsdManager::class.java)
    // Without this, many phones drop multicast replies to save power.
    val lock = context.applicationContext.getSystemService(WifiManager::class.java)
        .createMulticastLock("homeremote").apply { setReferenceCounted(false); acquire() }
    val queue = Channel<Pair<String, NsdServiceInfo>>(Channel.UNLIMITED)

    // Older Androids look up one service at a time and refuse a second, so take turns.
    launch {
        for ((type, service) in queue) {
            for (attempt in 1..3) {
                val info = nsd.resolve(service)
                if (info != null) {
                    toFound(type, info)?.let { send(it) }
                    break
                }
                delay(300L * attempt)
            }
        }
    }

    val listeners = SERVICES.keys.map { type ->
        object : NsdManager.DiscoveryListener {
            override fun onServiceFound(service: NsdServiceInfo) { queue.trySend(type to service) }
            override fun onServiceLost(service: NsdServiceInfo) = Unit // unreliable; the connection itself tells
            override fun onDiscoveryStarted(type: String) = Unit
            override fun onDiscoveryStopped(type: String) = Unit
            override fun onStartDiscoveryFailed(type: String, error: Int) = Unit
            override fun onStopDiscoveryFailed(type: String, error: Int) = Unit
        }.also { runCatching { nsd.discoverServices(type, NsdManager.PROTOCOL_DNS_SD, it) } }
    }
    awaitClose {
        // Throws for one that never got started.
        listeners.forEach { runCatching { nsd.stopServiceDiscovery(it) } }
        lock.release()
    }
}

@Suppress("DEPRECATION")
private suspend fun NsdManager.resolve(service: NsdServiceInfo): NsdServiceInfo? = suspendCancellableCoroutine { done ->
    resolveService(service, object : NsdManager.ResolveListener {
        override fun onServiceResolved(info: NsdServiceInfo) { if (done.isActive) done.resume(info) }
        override fun onResolveFailed(info: NsdServiceInfo, error: Int) { if (done.isActive) done.resume(null) }
    })
}

@Suppress("DEPRECATION")
private fun toFound(type: String, info: NsdServiceInfo): Found? {
    val address = if (Build.VERSION.SDK_INT >= 34) {
        info.hostAddresses.firstOrNull { it is Inet4Address } ?: info.hostAddresses.firstOrNull()
    } else {
        info.host
    }
    return Found(
        type, info.serviceName.orEmpty(), address?.hostAddress ?: return null, info.port,
        info.attributes.mapValues { (_, value) -> value?.let { String(it) }.orEmpty() },
    )
}
