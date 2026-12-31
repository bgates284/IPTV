package app.homeremote

import app.homeremote.cast.CastMessage
import app.homeremote.lights.*
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.DataInputStream

/** Hex here was produced by PyChromecast, lifxlan and python-kasa, so it checks this app's encoding against theirs. */
@RunWith(RobolectricTestRunner::class)
class ProtocolTest {
    private fun ByteArray.hex() = joinToString("") { "%02x".format(it) }
    private fun String.bytes() = chunked(2).map { it.toInt(16).toByte() }.toByteArray()

    @Test fun castMessage() {
        val hex = "000001360800120873656e6465722d301a0a72656365697665722d30222375726e3a782d636173743a636f6d2e676f6f676c652e636173742e7265636569766572280032f4017b2274797065223a224745545f535441545553222c22726571756573744964223a312c22706164223a22c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9c3a9227d"
        val message = CastMessage(
            "sender-0", "receiver-0", "urn:x-cast:com.google.cast.receiver",
            """{"type":"GET_STATUS","requestId":1,"pad":"${"é".repeat(100)}"}""",
        )
        assertEquals(hex, message.encode().hex())
        assertEquals(message, CastMessage.read(DataInputStream(hex.bytes().inputStream())))
    }

    @Test fun lifxPackets() {
        val key = "d073d50102030000"
        assertEquals("2400003454524d4800000000000000000000000000000000000000000000000065000000", Lifx.packet(Lifx.GET, null).hex())
        assertEquals(
            "2a00001454524d48d073d501020300000000000000000200000000000000000075000000ffff2c010000",
            Lifx.packet(Lifx.SET_POWER, key, Lifx.powerPayload(true)).hex(),
        )
        val state = "5800001454524d48d073d50102030000000000000000000000000000000000006b0000005555ffff0080ac0d0000ffff4465736b" + "0".repeat(72)
        val light = Lifx.parse("10.0.0.5", state.bytes())!!
        assertEquals(Light("lifx-$key", "LIFX", "Desk", "10.0.0.5", true, 50, null, 2500..6500, Hs(120, 100), true, key = key), light)
        assertEquals(
            "3100001454524d48d073d501020300000000000000000200000000000000000066000000005555ffff0080ac0dc8000000",
            Lifx.packet(Lifx.SET_COLOR, key, Lifx.colorPayload(light)).hex(),
        )
    }

    @Test fun kasa() {
        val ask = """{"system":{"get_sysinfo":{}}}"""
        assertEquals("d0f281f88bff9af7d5ef94b6d1b4c09fec95e68fe187e8caf08bf68bf6", Kasa.scramble(ask).hex())
        assertEquals(ask, Kasa.unscramble(Kasa.scramble(ask)))
        val off = """{"system":{"get_sysinfo":{"deviceId":"A1","alias":"Lamp","is_dimmable":1,"is_color":0,"is_variable_color_temp":1,
            "light_state":{"on_off":0,"dft_on_state":{"mode":"normal","hue":0,"saturation":0,"color_temp":2700,"brightness":40}}}}}"""
        val light = Kasa.parse("h", Kasa.scramble(off))!!
        assertEquals(Light("kasa-A1", "Kasa", "Lamp", "h", false, 40, 2700, 2700..6500, key = Kasa.BULB), light)
        fun state(c: LightChange) = JSONObject(Kasa.encode(light, c)).getJSONObject(Kasa.BULB).getJSONObject("transition_light_state")
        assertEquals(0, state(LightChange(on = true)).getInt("ignore_default"))
        assertEquals(1, state(LightChange(brightness = 10)).getInt("ignore_default"))
        assertEquals(0, state(LightChange(on = false)).getInt("on_off"))
    }

    @Test fun hue() {
        val reply = """{"3":{"name":"Hall","uniqueid":"00:17","state":{"on":true,"bri":127,"hue":21845,"sat":254,"ct":366,"colormode":"xy","reachable":false},
            "capabilities":{"control":{"ct":{"min":153,"max":500}}}},"4":{"name":"Plug","uniqueid":"00:18","state":{"on":false,"reachable":true}}}"""
        val (hall, plug) = Hue.parse("b", JSONObject(reply))
        assertEquals(Light("hue-00:17", "Philips Hue", "Hall", "b", true, 50, null, 2001..6500, Hs(120, 100), true, false, "3"), hall)
        assertEquals(Light("hue-00:18", "Philips Hue", "Plug", "b", false, key = "4"), plug)
        assertEquals(370, Hue.encode(LightChange(kelvin = 2700)).getInt("ct"))
    }

    @Test fun colors() {
        assertEquals(Triple(255, 0, 0), Hs(0, 100).toRgb())
        assertEquals(Triple(0, 0, 255), Hs(240, 100).toRgb())
        for (h in 0..355 step 5) assertEquals(h.toDouble(), Hs(h, 100).toRgb().let { (r, g, b) -> rgbToHs(r, g, b).hue }.toDouble(), 1.0)
    }

    @Test fun redInXy() {
        val (x, y) = Hs(0, 100).toXy() // sRGB's red is 0.64, 0.33
        assertEquals(0.64, x / 65536.0, 0.001)
        assertEquals(0.33, y / 65536.0, 0.001)
    }

    @Test fun changes() {
        val light = Light("a", "WiZ", "a", "h", false, 40, 2700, 2200..6500, null, true)
        assertEquals(light.copy(on = true, brightness = 80), LightChange(brightness = 80).applyTo(light))
        assertEquals(light.copy(on = true, kelvin = null, color = Hs(1, 2)), LightChange(color = Hs(1, 2)).applyTo(light))
        assertEquals(light, LightChange(on = false).applyTo(light.copy(on = true)))
    }
}
