package app.homeremote

import app.homeremote.lights.*
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.IOException
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import kotlin.concurrent.thread

@RunWith(RobolectricTestRunner::class)
class UdpLightTest {
    /** A bulb on this machine that ignores the first [deaf] packets. */
    private fun bulb(deaf: Int = 0, answer: (ByteArray) -> ByteArray): DatagramSocket {
        val socket = DatagramSocket(0, InetAddress.getByName("127.0.0.1"))
        thread(isDaemon = true) {
            var heard = 0
            runCatching {
                while (true) {
                    val p = DatagramPacket(ByteArray(2048), 2048)
                    socket.receive(p)
                    if (heard++ < deaf) continue
                    val reply = answer(p.data.copyOf(p.length))
                    socket.send(DatagramPacket(reply, reply.size, p.socketAddress))
                }
            }
        }
        return socket
    }

    @Test fun wizIsFoundAndChangedDespiteLostPackets() = runBlocking {
        var last = JSONObject()
        bulb(deaf = 1) {
            last = JSONObject(String(it))
            if (last.getString("method") == "getPilot")
                """{"method":"getPilot","env":"pro","result":{"mac":"a8bb50aabbcc","rssi":-60,"state":true,"sceneId":0,"temp":2700,"dimming":75}}""".toByteArray()
            else """{"method":"setPilot","env":"pro","result":{"success":true}}""".toByteArray()
        }.use { socket ->
            val wiz = Wiz(socket.localPort)
            val light = wiz.scan(setOf("127.0.0.1")).single()
            assertEquals("WiZ light BBCC", light.name)
            assertEquals(75, light.brightness)
            wiz.change(light, LightChange(brightness = 3))
            assertEquals(10, last.getJSONObject("params").getInt("dimming"))
        }
    }

    @Test fun wizRefusalIsReported() = runBlocking {
        bulb { """{"method":"setPilot","error":{"code":-32602,"message":"Invalid params"}}""".toByteArray() }.use { socket ->
            val light = Light("wiz-1", "WiZ", "Lamp", "127.0.0.1", true)
            val error = runCatching { Wiz(socket.localPort).change(light, LightChange(color = Hs(0, 100))) }.exceptionOrNull()
            assertEquals("this bulb can't do that", (error as IOException).message)
        }
    }
}
