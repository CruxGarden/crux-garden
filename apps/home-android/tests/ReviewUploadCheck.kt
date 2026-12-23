package garden.crux.home

import java.io.ByteArrayOutputStream
import java.util.concurrent.CancellationException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit

// Compile with trial/ReviewUpload.kt. Exercise delayed stream acquisition without a socket.
fun main() {
    val payload = byteArrayOf(42)
    val sink = ByteArrayOutputStream()
    fun cancelled(action: () -> Unit) {
        check(runCatching(action).exceptionOrNull() is CancellationException)
    }

    val dismissed = ReviewUpload()
    dismissed.cancel()
    cancelled { dismissed.send(payload) { error("Connected after cancellation") } }

    val connecting = CountDownLatch(1)
    val ready = CountDownLatch(1)
    val old = ReviewUpload()
    val pending = FutureTask {
        cancelled {
            old.send(payload) {
                connecting.countDown()
                check(ready.await(5, TimeUnit.SECONDS))
                sink
            }
        }
    }
    Thread(pending).start()
    check(connecting.await(5, TimeUnit.SECONDS))
    old.cancel()
    val fresh = ReviewUpload()
    ready.countDown()
    pending.get(5, TimeUnit.SECONDS)
    check(sink.size() == 0)

    var now = 99L
    val lease = ReviewUpload(100L) { now }
    cancelled { lease.send(payload) { now = 100L; sink } }
    cancelled { lease.send(payload) { error("Connected after expiry") } }
    check(sink.size() == 0)

    fresh.send(payload) { sink }
    cancelled { fresh.send(payload) { error("Submitted a review twice") } }
    check(sink.toByteArray().contentEquals(payload))
}
