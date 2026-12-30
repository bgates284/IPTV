package app.homeremote.lights

import org.json.JSONException
import org.json.JSONObject
import java.io.IOException

/**
 * TP-Link Kasa bulbs, plugs and switches: scrambled JSON over UDP port 9999. Tapo devices, and Kasa ones
 * whose newer firmware wants a TP-Link sign-in, don't answer here.
 */
class Kasa(private val port: Int = 9999) : LightDriver {
    override val brand = "Kasa"

    override suspend fun scan(known: Set<String>): List<Light> =
        Udp.ask(scramble("""{"system":{"get_sysinfo":{}}}"""), port, Udp.broadcastAddresses() + known)
            .mapNotNull { parse(it.host, it.data) }
            .distinctBy { it.id }

    override suspend fun change(light: Light, change: LightChange) {
        val reply = unscramble(Udp.request(light.host, port, scramble(encode(light, change))))
        if (Regex("\"err_code\":-").containsMatchIn(reply)) throw IOException("${light.name} refused that")
    }

    companion object {
        fun scramble(text: String): ByteArray {
            var key = 171
            return text.toByteArray().map { b -> key = key xor (b.toInt() and 255); key.toByte() }.toByteArray()
        }

        fun unscramble(data: ByteArray): String {
            var key = 171
            return String(data.map { b -> val c = b.toInt() and 255; (key xor c).toByte().also { key = c } }.toByteArray())
        }

        fun encode(light: Light, change: LightChange): String {
            if (light.key != BULB) {
                val on = if (change.on != false) 1 else 0
                val root = JSONObject().put("system", JSONObject().put("set_relay_state", JSONObject().put("state", on)))
                if (change.brightness != null) root.put(
                    "smartlife.iot.dimmer", JSONObject().put("set_brightness", JSONObject().put("brightness", change.brightness)),
                )
                return root.toString()
            }
            // Just switching on brings back how the bulb last looked; anything more says how it should look.
            val onlySwitch = change.brightness == null && change.kelvin == null && change.color == null
            val state = JSONObject().put("ignore_default", if (onlySwitch && change.on != false) 0 else 1).put("transition_period", 200)
            state.put("on_off", if (change.on != false) 1 else 0)
            change.brightness?.let { state.put("brightness", it) }
            change.kelvin?.let { state.put("color_temp", it).put("hue", 0).put("saturation", 0) }
            change.color?.let { state.put("color_temp", 0).put("hue", it.hue).put("saturation", it.saturation) }
            return JSONObject().put(BULB, JSONObject().put("transition_light_state", state)).toString()
        }

        const val BULB = "smartlife.iot.smartbulb.lightingservice"

        fun parse(host: String, data: ByteArray): Light? = try {
            val info = JSONObject(unscramble(data)).getJSONObject("system").getJSONObject("get_sysinfo")
            val id = "kasa-" + info.optString("deviceId", host)
            val name = info.optString("alias").ifBlank { info.optString("model", "Kasa device") }
            val state = info.optJSONObject("light_state")
            if (state == null) {
                if (!info.has("relay_state")) null
                else Light(id, "Kasa", name, host, info.getInt("relay_state") == 1,
                    brightness = if (info.has("brightness")) info.getInt("brightness") else null)
            } else {
                // A bulb that is off reports what it will come back to in here.
                val look = state.optJSONObject("dft_on_state") ?: state
                val kelvin = look.optInt("color_temp")
                val canColor = info.optInt("is_color") == 1
                Light(
                    id, "Kasa", name, host,
                    on = state.optInt("on_off") == 1,
                    brightness = if (info.optInt("is_dimmable", 1) == 1) look.optInt("brightness", 100).coerceAtLeast(1) else null,
                    kelvin = kelvin.takeIf { it > 0 },
                    kelvins = if (info.optInt("is_variable_color_temp") == 1) 2700..6500 else null,
                    color = if (canColor && kelvin == 0) Hs(look.optInt("hue"), look.optInt("saturation")) else null,
                    canColor = canColor,
                    key = BULB,
                )
            }
        } catch (_: JSONException) {
            null
        }
    }
}
