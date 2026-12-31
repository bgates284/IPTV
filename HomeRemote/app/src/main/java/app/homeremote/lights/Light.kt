package app.homeremote.lights

data class Hs(val hue: Int, val saturation: Int) // 0–360, 0–100

data class Light(
    val id: String,
    val brand: String,
    val name: String,
    val host: String,
    val on: Boolean,
    /** 1–100, or null for something that only switches, such as a smart plug. */
    val brightness: Int? = null,
    val kelvin: Int? = null,
    val kelvins: IntRange? = null,
    val color: Hs? = null,
    val canColor: Boolean = false,
    val reachable: Boolean = true,
    /** What the driver needs to address it beyond [host]. */
    val key: String = "",
)

/** The fields that are set are the ones to change. */
data class LightChange(val on: Boolean? = null, val brightness: Int? = null, val kelvin: Int? = null, val color: Hs? = null) {
    /** How the light will look once this has been applied. Setting a level or colour also turns it on. */
    fun applyTo(l: Light) = l.copy(
        on = on ?: true,
        brightness = brightness ?: l.brightness,
        kelvin = if (color != null) null else kelvin ?: l.kelvin,
        color = if (kelvin != null) null else color ?: l.color,
    )
}

interface LightDriver {
    val brand: String

    /** Finds lights, and reads their state; [known] are hosts to ask directly as well as broadcasting. */
    suspend fun scan(known: Set<String>): List<Light>
    suspend fun change(light: Light, change: LightChange)

    /** Lets go of any connection when the app leaves the screen. */
    fun close() = Unit
}

/** Full-brightness RGB; brightness travels separately in the protocols that take RGB. */
fun Hs.toRgb(): Triple<Int, Int, Int> {
    val s = saturation / 100.0
    fun channel(offset: Int): Int {
        val k = (offset + hue / 60.0) % 6
        return Math.round(255 * (1 - s * maxOf(0.0, minOf(k, 4 - k, 1.0)))).toInt()
    }
    return Triple(channel(5), channel(3), channel(1))
}

fun rgbToHs(r: Int, g: Int, b: Int): Hs {
    val max = maxOf(r, g, b)
    val range = max - minOf(r, g, b)
    if (range == 0) return Hs(0, 0)
    val h = when (max) {
        r -> (g - b).toDouble() / range
        g -> (b - r).toDouble() / range + 2
        else -> (r - g).toDouble() / range + 4
    }
    return Hs(((Math.round(h * 60) + 360) % 360).toInt(), Math.round(100.0 * range / max).toInt())
}
