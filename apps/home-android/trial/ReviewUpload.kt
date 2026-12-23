package garden.crux.home

import java.io.OutputStream
import java.util.concurrent.CancellationException
import java.util.concurrent.atomic.AtomicBoolean

/** Only for the text sent by Review. A new panel visit never revives an old upload. */
internal class ReviewUpload(
    private val until: Long = Long.MAX_VALUE,
    private val now: () -> Long = System::currentTimeMillis
) {
    private val pending = AtomicBoolean(true)

    fun cancel() { pending.set(false) }

    fun send(bytes: ByteArray, connect: () -> OutputStream) {
        if (!pending.get() || now() >= until) throw CancellationException()
        // Getting the stream can block through the TLS handshake. Claim this one upload
        // after it returns. Cancellation cannot retract bytes already handed to the stream.
        connect().use { stream ->
            if (now() >= until || !pending.compareAndSet(true, false))
                throw CancellationException()
            stream.write(bytes)
        }
    }
}
