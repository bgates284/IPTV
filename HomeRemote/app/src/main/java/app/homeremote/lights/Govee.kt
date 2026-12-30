package app.homeremote.lights

import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONException
import org.json.JSONObject

/** Govee lights with "LAN Control" switched on in the Govee app. They always answer to port 4002. */
class Govee : LightDriver {
    override val brand = "Govee"
    private val port4002 = Mutex()

    override suspend fun scan(known: Set<String>): List<Light> = port4002.withLock {
        val scan = message("scan", JSONObject().put("account_topic", "reserve"))
        val found = Udp.ask(scan, 4001, setOf("239.255.255.250") + known, replyPort = 4002)
            .mapNotNull { data("scan", it.data) }
            .associateBy { it.optString("ip") }
            .filterKeys { it.isNotEmpty() }
        if (found.isEmpty()) return emptyList()
        Udp.ask(message("devStatus", JSONObject()), 4003, found.keys, replyPort = 4002, windowMs = 800)
            .mapNotNull { reply -> data("devStatus", reply.data)?.let { reply.host to it } }
            .toMap()
            .mapNotNull { (host, status) -> found[host]?.let { light(host, it, status) } }
    }

    override suspend fun change(light: Light, change: LightChange) {
        for (packet in encode(change)) Udp.send(light.host, 4003, packet)
    }

    companion object {
        private fun message(command: String, data: JSONObject) =
            JSONObject().put("msg", JSONObject().put("cmd", command).put("data", data)).toString().toByteArray()

        private fun data(command: String, bytes: ByteArray): JSONObject? = try {
            JSONObject(String(bytes)).getJSONObject("msg").takeIf { it.optString("cmd") == command }?.getJSONObject("data")
        } catch (_: JSONException) {
            null
        }

        fun encode(change: LightChange): List<ByteArray> = buildList {
            add(message("turn", JSONObject().put("value", if (change.on != false) 1 else 0)))
            change.brightness?.let { add(message("brightness", JSONObject().put("value", it))) }
            if (change.kelvin != null || change.color != null) {
                val (r, g, b) = change.color?.toRgb() ?: Triple(0, 0, 0)
                val rgb = JSONObject().put("r", r).put("g", g).put("b", b)
                add(message("colorwc", JSONObject().put("color", rgb).put("colorTemInKelvin", change.kelvin ?: 0)))
            }
        }

        fun light(host: String, device: JSONObject, status: JSONObject): Light {
            val kelvin = status.optInt("colorTemInKelvin").takeIf { it > 0 }
            val rgb = status.optJSONObject("color")
            return Light(
                id = "govee-" + device.optString("device", host),
                brand = "Govee",
                name = "Govee " + device.optString("sku", "light"),
                host = host,
                on = status.optInt("onOff") == 1,
                brightness = status.optInt("brightness", 100).coerceAtLeast(1),
                kelvin = kelvin,
                kelvins = 2000..9000,
                color = if (kelvin == null && rgb != null) rgbToHs(rgb.optInt("r"), rgb.optInt("g"), rgb.optInt("b")) else null,
                canColor = true,
            )
        }
    }
}
