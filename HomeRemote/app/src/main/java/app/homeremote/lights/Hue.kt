package app.homeremote.lights

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import org.json.JSONTokener
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import kotlin.math.roundToInt

/**
 * Philips Hue through its bridge's local API. The bridge hands out a key once, within 30 seconds of its
 * button being pressed. (Hue bulbs used over Bluetooth, without a bridge, can't be reached this way.)
 */
class Hue(private val keys: () -> Map<String, String>) : LightDriver {
    override val brand = "Philips Hue"

    class ButtonNotPressed : IOException("Press the round button on the Hue bridge, then try again")

    /** Here [known] is the bridges' addresses. */
    override suspend fun scan(known: Set<String>): List<Light> = known.flatMap { host ->
        val key = keys()[host] ?: return@flatMap emptyList()
        val reply = call("GET", "http://$host/api/$key/lights")
        (reply as? JSONObject)?.let { parse(host, it) } ?: emptyList()
    }

    override suspend fun change(light: Light, change: LightChange) {
        val key = keys()[light.host] ?: throw IOException("Pair the Hue bridge again")
        check(call("PUT", "http://${light.host}/api/$key/lights/${light.key}/state", encode(change)))
    }

    companion object {
        suspend fun pair(host: String): String {
            val reply = call("POST", "http://$host/api", JSONObject().put("devicetype", "home_remote#android"))
            check(reply)
            return (reply as? JSONArray)?.optJSONObject(0)?.optJSONObject("success")?.optString("username")
                ?.takeIf { it.isNotEmpty() } ?: throw IOException("The Hue bridge gave an answer this app doesn't understand")
        }

        private fun check(reply: Any) {
            val error = (reply as? JSONArray)?.let { list ->
                (0 until list.length()).firstNotNullOfOrNull { list.optJSONObject(it)?.optJSONObject("error") }
            } ?: return
            if (error.optInt("type") == 101) throw ButtonNotPressed()
            throw IOException("Hue bridge: " + error.optString("description", "error"))
        }

        private suspend fun call(method: String, url: String, body: JSONObject? = null): Any = withContext(Dispatchers.IO) {
            val connection = URL(url).openConnection() as HttpURLConnection
            try {
                connection.requestMethod = method
                connection.connectTimeout = 3000
                connection.readTimeout = 5000
                if (body != null) {
                    connection.doOutput = true
                    connection.outputStream.use { it.write(body.toString().toByteArray()) }
                }
                JSONTokener(connection.inputStream.use { String(it.readBytes()) }).nextValue()
            } catch (e: JSONException) {
                throw IOException("The Hue bridge gave an answer this app doesn't understand", e)
            } finally {
                connection.disconnect()
            }
        }

        fun encode(change: LightChange): JSONObject {
            val state = JSONObject().put("on", change.on != false)
            change.brightness?.let { state.put("bri", (it * 2.54).roundToInt().coerceIn(1, 254)) }
            change.kelvin?.let { state.put("ct", (1_000_000.0 / it).roundToInt()) }
            change.color?.let {
                state.put("hue", (it.hue % 360 * 65535.0 / 360).roundToInt()).put("sat", (it.saturation * 2.54).roundToInt())
            }
            return state
        }

        fun parse(host: String, lights: JSONObject): List<Light> = lights.keys().asSequence().mapNotNull { number ->
            val light = lights.optJSONObject(number) ?: return@mapNotNull null
            val state = light.optJSONObject("state") ?: return@mapNotNull null
            val mode = state.optString("colormode")
            val range = light.optJSONObject("capabilities")?.optJSONObject("control")?.optJSONObject("ct")
            Light(
                id = "hue-" + light.optString("uniqueid", "$host-$number"),
                brand = "Philips Hue",
                name = light.optString("name", "Hue light"),
                host = host,
                on = state.optBoolean("on"),
                brightness = if (state.has("bri")) (state.getInt("bri") / 2.54).roundToInt().coerceAtLeast(1) else null,
                kelvin = if (mode == "ct") (1_000_000.0 / state.optInt("ct", 366).coerceAtLeast(1)).roundToInt() else null,
                kelvins = if (!state.has("ct")) null
                else (1_000_000 / (range?.optInt("max") ?: 0).let { if (it in 154..1000) it else 454 } + 1)..6500,
                color = if (mode == "hs" || mode == "xy") Hs((state.optInt("hue") * 360.0 / 65535).roundToInt(), (state.optInt("sat") / 2.54).roundToInt()) else null,
                canColor = state.has("hue"),
                reachable = state.optBoolean("reachable", true),
                key = number,
            )
        }.toList()
    }
}
