package garden.crux.home

import java.io.OutputStream
import java.util.concurrent.CancellationException
import java.util.concurrent.atomic.AtomicBoolean

/** A one-shot review or confirmed device change. A new visit never revives an old upload. */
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

/** These reads inspect permission only. Never repeat a pending change or publish a second snapshot. */
internal sealed class PendingGrant(val path: String, val op: String) {
    object Calendar : PendingGrant("/api/agenda", "list")

    // A write can itself advance the revision. A proposal cannot.
    class Devices(val until: Long, val reviewed: String?) : PendingGrant("/api/lights", "status")

    fun allowed(field: (String) -> Any?) = when (this) {
        Calendar -> true
        is Devices -> field("connected") == true && field("until") == until &&
            (reviewed == null || field("revision") == reviewed)
    }
}

/** Main-thread timer for one pending review or write. Complete reads on the same thread. */
internal class PendingAccessCheck(
    private val schedule: (Runnable, Long) -> Unit,
    private val remove: (Runnable) -> Unit
) {
    private var tick: Runnable? = null
    private var upload: ReviewUpload? = null

    fun cancel() {
        upload?.cancel()
        upload = null
        tick?.let(remove)
        tick = null
    }

    fun watch(
        read: (complete: (Boolean?) -> Unit) -> Unit,
        upload: ReviewUpload? = null,
        denied: () -> Unit
    ) {
        cancel()
        this.upload = upload
        val timer = object : Runnable {
            private var reading = false
            override fun run() {
                if (tick !== this) return
                schedule(this, 15_000)
                if (reading) return
                reading = true
                read { allowed ->
                    reading = false
                    if (tick === this && allowed == false) {
                        cancel()
                        denied()
                    }
                }
            }
        }
        tick = timer
        schedule(timer, 15_000)
    }
}
