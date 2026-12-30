package app.homeremote.lights

import org.json.JSONException
import org.json.JSONObject
import java.io.IOException

/** WiZ (and Philips "Smart LED" bulbs made by WiZ): JSON over UDP port 38899. */
class Wiz(private val port: Int = 38899) : LightDriver {
    override val brand = "WiZ"

    override suspend fun scan(known: Set<String>): List<Light> {
        val ask = """{"method":"getPilot","params":{}}""".toByteArray()
        return Udp.ask(ask, port, Udp.broadcastAddresses() + known)
            .mapNotNull { parse(it.host, it.data) }
            .distinctBy { it.id }
    }

    override suspend fun change(light: Light, change: LightChange) {
        val reply = Udp.request(light.host, port, encode(change))
        refusal(reply)?.let { throw IOException(it) }
    }

    companion object {
        fun encode(change: LightChange): ByteArray {
            val params = JSONObject()
            if (change.on == false) {
                params.put("state", false)
            } else {
                params.put("state", true)
                change.brightness?.let { params.put("dimming", it.coerceIn(10, 100)) } // 10 is as low as they go
                change.kelvin?.let { params.put("temp", it) }
                change.color?.toRgb()?.let { (r, g, b) -> params.put("r", r).put("g", g).put("b", b) }
            }
            return JSONObject().put("method", "setPilot").put("params", params).toString().toByteArray()
        }

        fun refusal(reply: ByteArray): String? {
            val error = try {
                JSONObject(String(reply)).optJSONObject("error") ?: return null
            } catch (_: JSONException) {
                return null
            }
            // Newer firmware only obeys requests signed with a key from the WiZ app, which isn't supported here.
            return if (error.optInt("code") == -32602) "this bulb can't do that"
            else "refused (${error.optString("message", "no reason given")}). Its firmware may need a key from the WiZ app."
        }

        fun parse(host: String, data: ByteArray): Light? = try {
            val result = JSONObject(String(data)).getJSONObject("result")
            val mac = result.getString("mac")
            val color = if (result.has("r")) rgbToHs(result.optInt("r"), result.optInt("g"), result.optInt("b")) else null
            Light(
                id = "wiz-$mac",
                brand = "WiZ",
                name = "WiZ light ${mac.takeLast(4).uppercase()}", // bulbs don't know the name given in an app
                host = host,
                on = result.optBoolean("state"),
                brightness = if (result.has("dimming")) result.getInt("dimming") else null,
                kelvin = if (result.has("temp")) result.getInt("temp") else null,
                // The state doesn't say what the bulb can do. White-only ones refuse the rest.
                kelvins = 2200..6500,
                color = color,
                canColor = true,
            )
        } catch (_: JSONException) {
            null
        }
    }
}
