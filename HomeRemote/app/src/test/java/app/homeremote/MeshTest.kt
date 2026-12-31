package app.homeremote

import app.homeremote.lights.Hs
import app.homeremote.lights.LightChange
import app.homeremote.mesh.*
import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import kotlin.experimental.xor

/** The bulb's side here is written from the same description of the protocol, not taken from a real bulb. */
@RunWith(RobolectricTestRunner::class)
class MeshTest {
    private val mac = byteArrayOf(0x66, 0x55, 0x44, 0x33, 0x22, 0x11)
    private val key = ByteArray(16) { (it * 7).toByte() }

    @Test fun cipherIsReversedAes() {
        // FIPS-197, appendix C.1
        fun hex(s: String) = s.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
        assertArrayEquals(
            hex("69c4e0d86a7b0430d8cdb78070b4c55a").reversedArray(),
            MeshCrypto.encrypt(hex("000102030405060708090a0b0c0d0e0f").reversedArray(), hex("00112233445566778899aabbccddeeff").reversedArray()),
        )
    }

    @Test fun login() {
        val random = ByteArray(8) { it.toByte() }
        assertEquals(17, MeshCrypto.login("telink_mesh1", "123", random).size)
        assertNull(MeshCrypto.session("telink_mesh1", "123", random, ByteArray(17).also { it[0] = 0x0e }))
        assertEquals(16, MeshCrypto.session("telink_mesh1", "123", random, ByteArray(17).also { it[0] = 0x0d })!!.size)
    }

    @Test fun aBulbCanReadACommand() {
        val sent = MeshCrypto.command(key, mac, 0x1234, 5, 0xd2, byteArrayOf(40))
        val nonce = byteArrayOf(0x66, 0x55, 0x44, 0x33, 1, 0x34, 0x12, 0)
        val stream = MeshCrypto.encrypt(key, byteArrayOf(0) + nonce)
        val plain = ByteArray(15) { sent[it + 5] xor stream[it] }
        assertArrayEquals(byteArrayOf(5, 0, 0xd2.toByte(), 0x11, 2, 40) + ByteArray(9), plain)
        val check = MeshCrypto.encrypt(key, nonce + byteArrayOf(15))
        val mic = MeshCrypto.encrypt(key, ByteArray(16) { if (it < 15) check[it] xor plain[it] else check[it] })
        assertArrayEquals(mic.copyOf(2), sent.copyOfRange(3, 5))
    }

    @Test fun status() {
        val notice = ByteArray(20)
        notice[7] = 0xdc.toByte()
        byteArrayOf(3, 9, 60, 50, 4, 0, 0x80.toByte(), 0xe0.toByte()).copyInto(notice, 10)
        val scrambled = MeshCrypto.decryptNotice(key, mac, notice) // the cipher undoes itself
        val (a, b) = BulbStatus.parse(MeshCrypto.decryptNotice(key, mac, scrambled))
        assertEquals(BulbStatus(3, true, 60, false, 50), a)
        assertEquals(BulbStatus(4, false, 0, true, 0xe0), b)
        val light = GeBulbs.light("m", 3, "Lamp", a)
        assertTrue(light.on && light.reachable)
        assertEquals(4500, light.kelvin)
        assertEquals(Hs(0, 100), GeBulbs.light("m", 4, "Lamp", b).color)
    }

    @Test fun commandsAndNames() {
        assertArrayEquals(intArrayOf(5, 50), GeBulbs.commands(LightChange(kelvin = 4500)).single().second)
        assertEquals(listOf(0xd0), GeBulbs.commands(LightChange(on = false)).map { it.first })
        assertEquals(mapOf(7 to "Desk"), GeAccount.names(JSONArray("""[{"deviceID":123456007,"displayName":"Desk"},{"displayName":"x"}]""")))
    }
}
