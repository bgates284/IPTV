package app.homeremote.mesh

import javax.crypto.Cipher
import javax.crypto.spec.SecretKeySpec
import kotlin.experimental.xor

/**
 * The encryption of Telink's Bluetooth mesh, which GE's Bluetooth bulbs use. It is AES-128 with every
 * block and key byte-reversed. [mac] is always a bulb's address, last byte first.
 */
object MeshCrypto {
    fun encrypt(key: ByteArray, data: ByteArray): ByteArray {
        val cipher = Cipher.getInstance("AES/ECB/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key.reversedArray(), "AES"))
        return cipher.doFinal(data.copyOf(16).reversedArray()).reversedArray()
    }

    private fun mix(name: String, password: String): ByteArray {
        val a = name.toByteArray().copyOf(16)
        val b = password.toByteArray().copyOf(16)
        return ByteArray(16) { a[it] xor b[it] }
    }

    /** The first message to a bulb: shows we know the mesh's name and password. [random] is 8 bytes. */
    fun login(name: String, password: String, random: ByteArray): ByteArray =
        byteArrayOf(0x0c) + random + encrypt(random.copyOf(16), mix(name, password)).copyOf(8)

    /** The key for the rest of the connection, or null when the bulb's [reply] turns us down. */
    fun session(name: String, password: String, random: ByteArray, reply: ByteArray): ByteArray? =
        if (reply.size < 9 || reply[0] != 0x0d.toByte()) null
        else encrypt(mix(name, password), random + reply.copyOfRange(1, 9))

    /** A 20-byte command: 3 bytes of sequence, 2 of checksum, then 15 encrypted. */
    fun command(session: ByteArray, mac: ByteArray, sequence: Int, target: Int, command: Int, data: ByteArray): ByteArray {
        val p = ByteArray(20)
        p[0] = sequence.toByte()
        p[1] = (sequence shr 8).toByte()
        p[5] = target.toByte()
        p[6] = (target shr 8).toByte()
        p[7] = command.toByte()
        p[8] = (VENDOR and 0xff).toByte()
        p[9] = (VENDOR shr 8).toByte()
        data.copyInto(p, 10)

        val nonce = mac.copyOf(4) + byteArrayOf(1, p[0], p[1], p[2])
        val check = encrypt(session, nonce + byteArrayOf(15))
        for (i in 0 until 15) check[i] = check[i] xor p[i + 5]
        encrypt(session, check).copyInto(p, 3, 0, 2)
        val stream = encrypt(session, byteArrayOf(0) + nonce)
        for (i in 0 until 15) p[i + 5] = p[i + 5] xor stream[i]
        return p
    }

    fun decryptNotice(session: ByteArray, mac: ByteArray, notice: ByteArray): ByteArray {
        if (notice.size < 8) return notice
        val stream = encrypt(session, byteArrayOf(0) + mac.copyOf(3) + notice.copyOf(5))
        return ByteArray(notice.size) { if (it < 7) notice[it] else notice[it] xor stream[it - 7] }
    }

    const val VENDOR = 0x0211
}

/** What one bulb says about itself. [extra] is a warmth of 0–100, or a packed colour when [isColor]. */
data class BulbStatus(val address: Int, val online: Boolean, val brightness: Int, val isColor: Boolean, val extra: Int) {
    companion object {
        /** A decrypted notice carries up to two bulbs. */
        fun parse(notice: ByteArray): List<BulbStatus> {
            if (notice.size < 18 || notice[7] != 0xdc.toByte()) return emptyList()
            return listOf(10, 14).mapNotNull { at ->
                val b = IntArray(4) { notice[at + it].toInt() and 255 }
                if (b[0] == 0) null
                else BulbStatus(b[0], b[1] != 0, (b[2] and 127).coerceAtMost(100), b[2] and 128 != 0, b[3])
            }
        }
    }
}
