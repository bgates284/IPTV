package app.homeremote

import android.content.Context
import app.homeremote.cast.CastDevice
import app.homeremote.mesh.Mesh
import org.json.JSONArray
import org.json.JSONObject

/** What the app remembers between runs, all of it on the phone. */
class Saved(context: Context) {
    private val prefs = context.getSharedPreferences("home", Context.MODE_PRIVATE)

    /** Names given in this app, by device id. */
    var names by map("names")
    /** Hue bridge address to the key it gave us. */
    var hueKeys by map("hue")
    /** Keys and bulbs of GE Bluetooth meshes. */
    var meshes: List<Mesh>
        get() {
            val list = JSONArray(prefs.getString("meshes", "[]"))
            return (0 until list.length()).map { i ->
                val o = list.getJSONObject(i)
                val names = o.getJSONObject("bulbs")
                Mesh(o.getString("name"), o.getString("password"), names.keys().asSequence().associate { it.toInt() to names.getString(it) })
            }
        }
        set(value) {
            val list = JSONArray()
            for (m in value) list.put(
                JSONObject().put("name", m.name).put("password", m.password)
                    .put("bulbs", JSONObject(m.names.mapKeys { it.key.toString() })),
            )
            prefs.edit().putString("meshes", list.toString()).apply()
        }
    /** The last player link, to save typing it again. */
    var link: String
        get() = prefs.getString("link", "").orEmpty()
        set(value) = prefs.edit().putString("link", value).apply()

    /** Speakers and TVs seen before, so they are there at once instead of after a search. */
    var cast: List<CastDevice>
        get() = runCatching {
            val list = JSONArray(prefs.getString("cast", "[]"))
            (0 until list.length()).map {
                val o = list.getJSONObject(it)
                CastDevice(o.getString("id"), o.getString("name"), o.getString("model"), o.getString("host"), o.getInt("port"))
            }
        }.getOrDefault(emptyList())
        set(value) {
            val list = JSONArray()
            for (d in value) list.put(
                JSONObject().put("id", d.id).put("name", d.name).put("model", d.model).put("host", d.host).put("port", d.port),
            )
            prefs.edit().putString("cast", list.toString()).apply()
        }

    private fun map(key: String) = object : kotlin.properties.ReadWriteProperty<Saved, Map<String, String>> {
        override fun getValue(thisRef: Saved, property: kotlin.reflect.KProperty<*>): Map<String, String> {
            val o = JSONObject(prefs.getString(key, "{}")!!)
            return o.keys().asSequence().associateWith { o.getString(it) }
        }
        override fun setValue(thisRef: Saved, property: kotlin.reflect.KProperty<*>, value: Map<String, String>) =
            prefs.edit().putString(key, JSONObject(value).toString()).apply()
    }
}
