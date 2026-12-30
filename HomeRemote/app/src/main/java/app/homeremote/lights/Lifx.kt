package app.homeremote.lights

import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.roundToInt

/** LIFX: the binary LAN protocol on UDP port 56700. */
class Lifx(private val port: Int = 56700) : LightDriver {
    override val brand = "LIFX"

    override suspend fun scan(known: Set<String>): List<Light> =
        Udp.ask(packet(GET, null), port, Udp.broadcastAddresses() + known)
            .mapNotNull { parse(it.host, it.data) }
            .distinctBy { it.id }

    override suspend fun change(light: Light, change: LightChange) {
        if (change.brightness != null || change.kelvin != null || change.color != null) {
            send(light, SET_COLOR, colorPayload(change.applyTo(light)))
        }
        send(light, SET_POWER, powerPayload(change.on ?: true))
    }

    private suspend fun send(light: Light, type: Int, payload: ByteArray) {
        Udp.request(light.host, port, packet(type, light.key, payload)) { typeOf(it) == ACK }
    }

    companion object {
        const val GET = 101
        const val SET_COLOR = 102
        const val STATE = 107
        const val SET_POWER = 117
        const val ACK = 45
        private const val HEADER = 36
        private const val SOURCE = 0x484d5254 // any non-zero number: makes bulbs answer us alone

        /** [target] is the light's 16-digit hex address, or null for every light. */
        fun packet(type: Int, target: String?, payload: ByteArray = ByteArray(0)): ByteArray {
            val b = ByteBuffer.allocate(HEADER + payload.size).order(ByteOrder.LITTLE_ENDIAN)
            b.putShort((HEADER + payload.size).toShort())
            b.putShort((1024 or 0x1000 or if (target == null) 0x2000 else 0).toShort())
            b.putInt(SOURCE)
            b.put(target?.chunked(2)?.map { it.toInt(16).toByte() }?.toByteArray() ?: ByteArray(8))
            b.position(22)
            b.put(if (target == null) 0 else 2) // ask for an acknowledgement
            b.position(32)
            b.putShort(type.toShort())
            b.position(HEADER)
            b.put(payload)
            return b.array()
        }

        fun typeOf(data: ByteArray) = if (data.size < HEADER) -1 else (data[32].toInt() and 255) or (data[33].toInt() and 255 shl 8)

        fun powerPayload(on: Boolean): ByteArray =
            ByteBuffer.allocate(6).order(ByteOrder.LITTLE_ENDIAN).putShort(if (on) -1 else 0).putInt(300).array()

        fun colorPayload(l: Light): ByteArray {
            fun scale(value: Int, max: Int) = (value * 65535.0 / max).roundToInt().toShort()
            return ByteBuffer.allocate(13).order(ByteOrder.LITTLE_ENDIAN)
                .put(0)
                .putShort(scale((l.color?.hue ?: 0) % 360, 360))
                .putShort(scale(l.color?.saturation ?: 0, 100))
                .putShort(scale(l.brightness ?: 100, 100))
                .putShort((l.kelvin ?: 3500).toShort())
                .putInt(200)
                .array()
        }

        fun parse(host: String, data: ByteArray): Light? {
            if (typeOf(data) != STATE || data.size < HEADER + 44) return null
            val b = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN)
            fun u16(at: Int) = b.getShort(at).toInt() and 0xffff
            val key = data.copyOfRange(8, 16).joinToString("") { "%02x".format(it) }
            val saturation = (u16(HEADER + 2) * 100.0 / 65535).roundToInt()
            val label = String(data, HEADER + 12, 32, Charsets.UTF_8).substringBefore('\u0000').trim()
            return Light(
                id = "lifx-$key",
                brand = "LIFX",
                name = label.ifEmpty { "LIFX light" },
                host = host,
                on = u16(HEADER + 10) != 0,
                brightness = (u16(HEADER + 4) * 100.0 / 65535).roundToInt().coerceAtLeast(1),
                kelvin = if (saturation == 0) u16(HEADER + 6) else null,
                kelvins = 2500..6500,
                color = if (saturation == 0) null else Hs((u16(HEADER) * 360.0 / 65535).roundToInt(), saturation),
                canColor = true,
                key = key,
            )
        }
    }
}
