package app.homeremote.mesh

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import org.json.JSONTokener
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** One group of bulbs that share keys. [names] is by bulb address. */
data class Mesh(val name: String, val password: String, val names: Map<Int, String> = emptyMap())

/**
 * Fetches the bulbs' keys from the GE Cync account they were set up with. It is used once; after that the
 * phone talks to the bulbs alone. The password goes to GE only and isn't kept.
 */
class GeAccount(private val server: String = "https://api.gelighting.com/v2") {
    suspend fun sendCode(email: String) {
        call("POST", "/two_factor/email/verifycode", null, JSONObject().put("corp_id", CORP).put("email", email).put("local_lang", "en-us"))
    }

    suspend fun meshes(email: String, password: String, code: String): List<Mesh> {
        val login = call(
            "POST", "/user_auth/two_factor", null,
            JSONObject().put("corp_id", CORP).put("email", email).put("password", password)
                .put("two_factor", code).put("resource", "homeremoteapp"),
        ) as? JSONObject ?: throw IOException(ODD)
        val token = login.optString("access_token").ifEmpty { throw IOException(ODD) }
        val homes = call("GET", "/user/${login.opt("user_id")}/subscribe/devices", token) as? JSONArray ?: return emptyList()
        return (0 until homes.length()).mapNotNull { homes.optJSONObject(it) }.mapNotNull { home ->
            val name = home.optString("mac")
            val key = home.optString("access_key")
            if (name.isEmpty() || key.isEmpty()) return@mapNotNull null
            val details = try {
                call("GET", "/product/${home.optString("product_id")}/device/${home.optString("id")}/property", token) as? JSONObject
            } catch (_: IOException) {
                null // a home with nothing in it answers with an error
            }
            val bulbs = details?.optJSONArray("bulbsArray") ?: return@mapNotNull null
            Mesh(name, key, names(bulbs)).takeIf { it.names.isNotEmpty() }
        }
    }

    private suspend fun call(method: String, path: String, token: String?, body: JSONObject? = null): Any? = withContext(Dispatchers.IO) {
        val connection = URL(server + path).openConnection() as HttpURLConnection
        try {
            connection.requestMethod = method
            connection.connectTimeout = 10_000
            connection.readTimeout = 15_000
            connection.setRequestProperty("Content-Type", "application/json")
            token?.let { connection.setRequestProperty("Access-Token", it) }
            if (body != null) {
                connection.doOutput = true
                connection.outputStream.use { it.write(body.toString().toByteArray()) }
            }
            val failed = connection.responseCode >= 400
            val text = (if (failed) connection.errorStream else connection.inputStream)?.use { String(it.readBytes()) }.orEmpty()
            val json = try {
                if (text.isBlank()) null else JSONTokener(text).nextValue()
            } catch (_: JSONException) {
                null
            }
            if (failed) {
                val reason = (json as? JSONObject)?.optJSONObject("error")?.optString("msg").orEmpty()
                throw IOException("GE's server said no" + if (reason.isEmpty()) " (${connection.responseCode})" else ": $reason")
            }
            json
        } finally {
            connection.disconnect()
        }
    }

    companion object {
        private const val CORP = "1007d2ad150c4000" // GE's own id with the service, the same for everyone
        private const val ODD = "GE's server gave an answer this app doesn't understand"

        fun names(bulbs: JSONArray): Map<Int, String> = (0 until bulbs.length()).mapNotNull { i ->
            val bulb = bulbs.optJSONObject(i) ?: return@mapNotNull null
            val address = (bulb.optLong("deviceID") % 1000).toInt()
            if (address !in 1..255) null else address to bulb.optString("displayName").ifBlank { "GE light $address" }
        }.toMap()
    }
}
