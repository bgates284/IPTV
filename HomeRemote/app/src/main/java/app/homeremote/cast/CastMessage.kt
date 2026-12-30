package app.homeremote.cast

import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.IOException

/**
 * One message of the Cast V2 protocol: a 4-byte big-endian length, then a small protobuf
 * (extensions.api.cast_channel.CastMessage). It has seven fields, so it is written by hand here
 * rather than bringing in a protobuf compiler.
 */
data class CastMessage(
    val source: String,
    val destination: String,
    val namespace: String,
    val payload: String,
) {
    fun encode(): ByteArray {
        val body = ByteArrayOutputStream()
        body.varintField(1, 0) // protocol_version = CASTV2_1_0
        body.stringField(2, source)
        body.stringField(3, destination)
        body.stringField(4, namespace)
        body.varintField(5, 0) // payload_type = STRING
        body.stringField(6, payload)
        val size = body.size()
        val out = ByteArrayOutputStream(size + 4)
        for (shift in intArrayOf(24, 16, 8, 0)) out.write(size ushr shift)
        body.writeTo(out)
        return out.toByteArray()
    }

    companion object {
        private const val MAX_SIZE = 1 shl 20 // devices themselves stop at 64 KB

        fun read(input: DataInputStream): CastMessage {
            val size = input.readInt()
            if (size !in 0..MAX_SIZE) throw IOException("Bad Cast message size $size")
            return decode(ByteArray(size).also(input::readFully))
        }

        fun decode(bytes: ByteArray): CastMessage {
            var at = 0
            fun varint(): Long {
                var value = 0L
                var shift = 0
                while (true) {
                    if (at >= bytes.size || shift > 63) throw IOException("Bad Cast message")
                    val b = bytes[at++].toInt()
                    value = value or ((b and 0x7f).toLong() shl shift)
                    if (b and 0x80 == 0) return value
                    shift += 7
                }
            }
            val strings = HashMap<Int, String>()
            while (at < bytes.size) {
                val tag = varint().toInt()
                when (tag and 7) {
                    0 -> varint()
                    1 -> at += 8
                    2 -> {
                        val length = varint()
                        if (length < 0 || length > bytes.size - at) throw IOException("Bad Cast message")
                        strings[tag ushr 3] = String(bytes, at, length.toInt(), Charsets.UTF_8)
                        at += length.toInt()
                    }
                    5 -> at += 4
                    else -> throw IOException("Bad Cast message")
                }
            }
            return CastMessage(strings[2].orEmpty(), strings[3].orEmpty(), strings[4].orEmpty(), strings[6].orEmpty())
        }

        private fun ByteArrayOutputStream.varint(value: Int) {
            var v = value
            while (v and 0x7f.inv() != 0) {
                write(v and 0x7f or 0x80)
                v = v ushr 7
            }
            write(v)
        }

        private fun ByteArrayOutputStream.varintField(number: Int, value: Int) {
            varint(number shl 3)
            varint(value)
        }

        private fun ByteArrayOutputStream.stringField(number: Int, value: String) {
            val bytes = value.toByteArray(Charsets.UTF_8)
            varint(number shl 3 or 2)
            varint(bytes.size)
            write(bytes, 0, bytes.size)
        }
    }
}
