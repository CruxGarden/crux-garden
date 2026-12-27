package garden.crux.home

import java.io.OutputStream
import java.util.concurrent.CancellationException
import java.util.concurrent.atomic.AtomicReference

/** A one-shot review or confirmed device change. A new visit never revives an old upload. */
internal class ReviewUpload(
    private val until: Long = Long.MAX_VALUE,
    private val now: () -> Long = System::currentTimeMillis
) {
    private enum class State { WAITING, CANCELLED, CLAIMED }
    private val state = AtomicReference(State.WAITING)

    fun cancel() { state.compareAndSet(State.WAITING, State.CANCELLED) }

    val claimed get() = state.get() == State.CLAIMED
    val cancelled get() = state.get() == State.CANCELLED

    fun send(bytes: ByteArray, connect: () -> OutputStream) {
        if (state.get() != State.WAITING || now() >= until) throw CancellationException()
        // Getting the stream can block through the TLS handshake. Claim this one upload
        // after it returns. Cancellation cannot retract bytes already handed to the stream.
        connect().use { stream ->
            if (now() >= until || !state.compareAndSet(State.WAITING, State.CLAIMED))
                throw CancellationException()
            stream.write(bytes)
        }
    }
}

/** These reads inspect permission only. Never repeat a pending change or publish a second snapshot. */
internal sealed class PendingGrant(val path: String, val op: String) {
    class Calendar : PendingGrant("/api/agenda", "list") {
        // Per request. A refusal can arrive after the upload has already
        // been sent, or during a refresh that has no upload to cancel.
        @Volatile var refused = false
            private set

        fun interrupt() { refused = true }

        // Reads can still report a late refusal. Reviews and changes belong
        // to this visit until their bytes have reached the output stream.
        fun uploadFor(operation: String, review: () -> ReviewUpload): ReviewUpload? = when (operation) {
            "list" -> null
            "reviewTimer" -> review()
            else -> ReviewUpload()
        }
    }

    class Devices(val until: Long, val reviewed: String, val writing: Boolean) : PendingGrant("/api/lights", "status") {
        private val prefix = if (writing) "Change unconfirmed. " else ""
        val denied = prefix + "Share devices with this phone in Devices on Home."

        // A refresh or a write can explain one new revision. The result and
        // permission worker can arrive in either order on different threads.
        private var advanced: String? = null

        @Synchronized fun acceptsAdvance(revision: String): Boolean {
            if (revision.isEmpty() || revision == reviewed) return false
            if (advanced == null) advanced = revision
            return advanced == revision
        }

        // One grant check belongs to one pending request. Publish the reason
        // before cancellation can deliver the original request's result.
        private enum class Reason { CHANGED, REVOKED }
        @Volatile private var reason: Reason? = null
        val changed get() = reason == Reason.CHANGED
        val interruption get() = when (reason) {
            Reason.CHANGED -> prefix + "Devices changed. Refresh to review."
            Reason.REVOKED -> denied
            null -> null
        }

        @Synchronized fun interrupt(changed: Boolean) {
            if (reason != Reason.REVOKED) reason = if (changed) Reason.CHANGED else Reason.REVOKED
        }
    }

    // Run on the permission worker. A stalled UI must not let a connection
    // open and send a request after Home has already denied it.
    fun observe(status: Int?, field: ((String) -> Any?)?, upload: ReviewUpload?): Boolean? {
        var changed = false
        val allowed = when {
            status == 401 || status == 403 -> false
            field == null -> null // A transport error tells us nothing about permission.
            this is Devices -> {
                val revision = field("revision")
                // A refresh can discover a changed light. A review or an
                // unsent command still requires its exact device revision.
                val refreshing = upload == null && !writing
                val shared = field("connected") == true && field("until") == until &&
                    revision is String && revision.isNotEmpty()
                val canAdvance = refreshing || (writing && upload?.claimed == true)
                changed = shared && revision != reviewed && !(canAdvance && acceptsAdvance(revision))
                shared && !changed
            }
            else -> true
        }
        if (allowed == false) {
            when (this) {
                is Calendar -> interrupt()
                is Devices -> interrupt(changed)
            }
            upload?.cancel()
        }
        return allowed
    }
}

// A manual refresh pauses the ordinary poll while private rows remain
// visible. Do not overlap background polls or the first, empty read.
internal fun needsAccessCheck(upload: ReviewUpload?, background: Boolean, hasSnapshot: Boolean) =
    upload != null || (!background && hasSnapshot)

/** Main-thread timer for one pending refresh, review or write. */
internal class PendingAccessCheck(
    private val schedule: (Runnable, Long) -> Unit,
    private val remove: (Runnable) -> Unit
) {
    private var tick: Runnable? = null
    private var reading: Runnable? = null
    private var upload: ReviewUpload? = null

    fun cancel() {
        finish()
        reading = null
    }

    // Stop polling when the original response arrives. A permission read
    // already in flight can still invalidate the rows or review it displayed.
    fun finish() {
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
            override fun run() {
                if (tick !== this) return
                schedule(this, 15_000)
                if (reading != null) return
                reading = this
                read { allowed ->
                    if (reading !== this) return@read
                    reading = null
                    if (allowed == false) {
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
