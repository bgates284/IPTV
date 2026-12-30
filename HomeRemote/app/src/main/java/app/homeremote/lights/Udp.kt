package app.homeremote.lights

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import java.io.IOException
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.SocketTimeoutException

/** The two things the bulbs' UDP protocols need: ask everyone, and ask one until it answers. */
object Udp {
    class Reply(val host: String, val data: ByteArray)

    fun broadcastAddresses(): Set<String> {
        val found = runCatching {
            NetworkInterface.getNetworkInterfaces().asSequence()
                .filter { it.isUp && !it.isLoopback && !it.isPointToPoint }
                .flatMap { it.interfaceAddresses }
                .mapNotNull { it.broadcast?.hostAddress }
                .toSet()
        }.getOrDefault(emptySet())
        return found + "255.255.255.255"
    }

    /** Sends [data] to every target twice (UDP gets lost) and gathers the replies that come in [windowMs]. */
    suspend fun ask(data: ByteArray, port: Int, targets: Set<String>, replyPort: Int = 0, windowMs: Long = 1200): List<Reply> =
        withContext(Dispatchers.IO) {
            DatagramSocket(null).use { socket ->
                socket.reuseAddress = true
                socket.broadcast = true
                socket.bind(InetSocketAddress(replyPort))
                val replies = ArrayList<Reply>()
                val buffer = ByteArray(4096)
                repeat(2) {
                    for (target in targets) {
                        // One unreachable target mustn't stop the others.
                        runCatching { socket.send(DatagramPacket(data, data.size, InetAddress.getByName(target), port)) }
                    }
                    val end = System.nanoTime() + windowMs / 2 * 1_000_000
                    while (true) {
                        ensureActive()
                        val left = (end - System.nanoTime()) / 1_000_000
                        if (left <= 0) break
                        socket.soTimeout = left.toInt()
                        val packet = DatagramPacket(buffer, buffer.size)
                        try {
                            socket.receive(packet)
                        } catch (_: SocketTimeoutException) {
                            break
                        } catch (_: IOException) {
                            continue // e.g. "port unreachable" from a host that has gone
                        }
                        replies += Reply(packet.address.hostAddress.orEmpty(), packet.data.copyOf(packet.length))
                    }
                }
                replies
            }
        }

    /** Sends to one light, again if it stays silent, until a reply [accept]s. */
    suspend fun request(host: String, port: Int, data: ByteArray, accept: (ByteArray) -> Boolean = { true }): ByteArray =
        withContext(Dispatchers.IO) {
            DatagramSocket().use { socket ->
                val address = InetAddress.getByName(host)
                val buffer = ByteArray(4096)
                repeat(4) {
                    ensureActive()
                    socket.send(DatagramPacket(data, data.size, address, port))
                    val end = System.nanoTime() + 500_000_000
                    while (true) {
                        val left = (end - System.nanoTime()) / 1_000_000
                        if (left <= 0) break
                        socket.soTimeout = left.toInt()
                        val packet = DatagramPacket(buffer, buffer.size)
                        try {
                            socket.receive(packet)
                        } catch (_: SocketTimeoutException) {
                            break
                        }
                        val reply = packet.data.copyOf(packet.length)
                        if (packet.address == address && accept(reply)) return@use reply
                    }
                }
                throw IOException("The light didn't answer")
            }
        }

    suspend fun send(host: String, port: Int, data: ByteArray) = withContext(Dispatchers.IO) {
        DatagramSocket().use { it.send(DatagramPacket(data, data.size, InetAddress.getByName(host), port)) }
    }
}
