package app.homeremote.mesh

import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothProfile
import android.content.Context
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import java.io.IOException
import java.security.SecureRandom
import java.util.UUID

/** A connection to one bulb, which passes commands on to the others in its mesh. */
@SuppressLint("MissingPermission") // GeBulbs checks before it gets here
@Suppress("DEPRECATION") // the replacements need Android 13
class MeshLink private constructor(private val device: BluetoothDevice, private val onStatus: (BulbStatus) -> Unit) {
    private val mac = device.address.split(":").map { it.toInt(16).toByte() }.toByteArray().reversedArray()
    private val turn = Mutex()
    @Volatile private var gatt: BluetoothGatt? = null
    @Volatile private var pending: CompletableDeferred<ByteArray>? = null
    @Volatile private var session: ByteArray? = null
    private var sequence = SecureRandom().nextInt(0x7fff) + 1

    @Volatile var open = false
        private set

    private val callback = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(g: BluetoothGatt, status: Int, state: Int) {
            if (state == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) {
                done(status)
            } else {
                open = false
                pending?.completeExceptionally(IOException("The bulb closed the connection"))
                g.close()
            }
        }
        override fun onServicesDiscovered(g: BluetoothGatt, status: Int) = done(status)
        override fun onCharacteristicWrite(g: BluetoothGatt, c: BluetoothGattCharacteristic, status: Int) = done(status)
        @Deprecated("Deprecated in Java")
        override fun onCharacteristicRead(g: BluetoothGatt, c: BluetoothGattCharacteristic, status: Int) = done(status, c.value)
        @Deprecated("Deprecated in Java")
        override fun onCharacteristicChanged(g: BluetoothGatt, c: BluetoothGattCharacteristic) {
            val key = session ?: return
            BulbStatus.parse(MeshCrypto.decryptNotice(key, mac, c.value ?: return)).forEach(onStatus)
        }
    }

    private fun done(status: Int, value: ByteArray? = null) {
        if (status == BluetoothGatt.GATT_SUCCESS) pending?.complete(value ?: ByteArray(0))
        else pending?.completeExceptionally(IOException("Bluetooth error $status"))
    }

    /** Bluetooth allows one operation at a time; [start] begins it and a callback ends it. */
    private suspend fun step(timeout: Long = 5000, start: () -> Boolean): ByteArray = turn.withLock {
        val result = CompletableDeferred<ByteArray>()
        pending = result
        try {
            if (!start()) throw IOException("Bluetooth is busy")
            withTimeoutOrNull(timeout) { result.await() } ?: throw IOException("The bulb didn't answer")
        } finally {
            pending = null
        }
    }

    private fun characteristic(id: Int): BluetoothGattCharacteristic =
        gatt?.getService(uuid(0x1910))?.getCharacteristic(uuid(id)) ?: throw IOException("This isn't a bulb the app knows")

    private suspend fun write(id: Int, data: ByteArray, wait: Boolean = true) {
        val c = characteristic(id)
        step {
            c.writeType = if (wait) BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT else BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
            c.value = data
            gatt?.writeCharacteristic(c) == true
        }
    }

    private suspend fun read(id: Int): ByteArray {
        val c = characteristic(id)
        return step { gatt?.readCharacteristic(c) == true }
    }

    private suspend fun connect(context: Context, name: String, password: String) {
        step(12_000) {
            gatt = device.connectGatt(context, false, callback, BluetoothDevice.TRANSPORT_LE)
            gatt != null
        }
        step { gatt?.discoverServices() == true }
        val random = ByteArray(8).also { SecureRandom().nextBytes(it) }
        write(PAIR, MeshCrypto.login(name, password, random))
        session = MeshCrypto.session(name, password, random, read(PAIR)) ?: throw WrongKeys()
        gatt?.setCharacteristicNotification(characteristic(STATUS), true)
        write(STATUS, byteArrayOf(1)) // these bulbs start sending on this, not on the usual descriptor
        open = true
    }

    suspend fun send(target: Int, command: Int, vararg data: Int) {
        val key = session ?: throw IOException("The bulb isn't connected")
        sequence = sequence % 0xffff + 1
        val bytes = ByteArray(data.size) { data[it].toByte() }
        write(COMMAND, MeshCrypto.command(key, mac, sequence, target, command, bytes), wait = false)
        delay(60) // the mesh loses commands that come any closer together
    }

    /** Moves the connected bulb into another mesh. It then only listens to those who know the new keys. */
    suspend fun join(name: String, password: String, longTermKey: ByteArray) {
        val key = session ?: throw IOException("The bulb isn't connected")
        write(PAIR, byteArrayOf(4) + MeshCrypto.encrypt(key, name.toByteArray()))
        write(PAIR, byteArrayOf(5) + MeshCrypto.encrypt(key, password.toByteArray()))
        write(PAIR, byteArrayOf(6) + MeshCrypto.encrypt(key, longTermKey))
        delay(1000)
        if (read(PAIR).firstOrNull() != 7.toByte()) throw IOException("The bulb wouldn't pair")
    }

    fun close() {
        open = false
        gatt?.disconnect()
        gatt?.close()
        gatt = null
    }

    class WrongKeys : IOException("The bulb didn't accept the keys")

    companion object {
        private const val STATUS = 0x1911
        private const val COMMAND = 0x1912
        private const val PAIR = 0x1914

        fun uuid(id: Int): UUID = UUID.fromString("00010203-0405-0607-0809-0a0b0c0d%04x".format(id))

        suspend fun open(context: Context, device: BluetoothDevice, name: String, password: String, onStatus: (BulbStatus) -> Unit = {}): MeshLink {
            for (attempt in 1..2) {
                val link = MeshLink(device, onStatus)
                var ready = false
                try {
                    link.connect(context, name, password)
                    ready = true
                    return link
                } catch (e: IOException) {
                    // Android's first try at a Bluetooth connection often fails for no reason.
                    if (attempt == 2 || e is WrongKeys) throw e
                } finally {
                    if (!ready) link.close()
                }
                delay(500)
            }
            throw IOException("The bulb didn't answer")
        }
    }
}
