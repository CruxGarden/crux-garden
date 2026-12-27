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
    pendingAccess()
    manualRefresh()
    calendarUploads()
    calendarReplies()
}

private fun manualRefresh() {
    val until = 1_800_000_000_000L
    val changed = mapOf("connected" to true, "until" to until, "revision" to "new")
    val devices = PendingGrant.Devices(until, "shown", writing = false)
    val another = changed + ("revision" to "switched-off")
    val stale = PendingGrant.Devices(until, "shown", writing = false)
    check(stale.observe(null, changed::get, null) == true)
    check(stale.observe(null, another::get, null) == false) {
        "One refresh cannot explain two device revisions"
    }
    check(stale.changed)
    val original = changed + ("revision" to "shown")
    // A slow Refresh may still include an Evening retry removed by a
    // later switch. Check both orders, plus a harmless pre-refresh read.
    val lateStatus = PendingGrant.Devices(until, "shown", writing = false)
    check(lateStatus.acceptsAdvance("new"))
    check(lateStatus.observe(null, original::get, null) == true)
    check(lateStatus.observe(null, changed::get, null) == true)
    check(lateStatus.observe(null, another::get, null) == false && lateStatus.changed)
    val lateRefresh = PendingGrant.Devices(until, "shown", writing = false)
    check(lateRefresh.observe(null, another::get, null) == true)
    check(!lateRefresh.acceptsAdvance("new"))
    check(lateRefresh.observe(403, null, null) == false)
    lateRefresh.interrupt(changed = true)
    check(!lateRefresh.changed && lateRefresh.interruption == lateRefresh.denied)
    check(!needsAccessCheck(null, background = true, hasSnapshot = true))
    check(!needsAccessCheck(null, background = false, hasSnapshot = false))
    for (grant in listOf(PendingGrant.Calendar(), devices)) {
        val timers = mutableListOf<Runnable>()
        val access = PendingAccessCheck({ task, delay ->
            check(delay == 15_000L && timers.isEmpty())
            timers.add(task)
        }, { timers.remove(it) })
        var visible = true
        var denied = false
        if (needsAccessCheck(null, background = false, hasSnapshot = visible)) {
            access.watch({ complete ->
                complete(if (denied) grant.observe(403, null, null)
                         else grant.observe(null, changed::get, null))
            }) { visible = false }
        }
        // A manual refresh with a snapshot still on screen needs its
        // own permission check even though there is no upload to cancel.
        check(timers.size == 1) { "No permission check during ${grant.path} refresh" }
        timers.removeAt(0).run()
        check(visible) { "A state change under the same grant ended a refresh" }
        if (grant is PendingGrant.Devices) check(grant.interruption == null)
        denied = true
        timers.removeAt(0).run()
        check(!visible && timers.isEmpty())
    }
    check(devices.observe(null, (changed + ("until" to until + 1))::get, null) == false)
    check(devices.observe(null, (changed + ("connected" to false))::get, null) == false)
    check(devices.observe(null, (changed - "revision")::get, null) == false)
    check(devices.observe(null, (changed + ("revision" to ""))::get, null) == false)
}

private fun calendarUploads() {
    val access = PendingAccessCheck({ _, _ -> }, {})
    check(PendingGrant.Calendar().uploadFor("list") { error("Review on a read") } == null)
    for (op in listOf("timer", "add", "edit", "snooze", "complete", "dismiss", "cancel", "reviewTimer")) {
        val bytes = op.toByteArray()
        val sink = ByteArrayOutputStream()
        fun begin(calendar: PendingGrant.Calendar): ReviewUpload {
            val review = ReviewUpload()
            val upload = checkNotNull(calendar.uploadFor(op) { review })
            check((upload === review) == (op == "reviewTimer"))
            access.watch({}, upload) { error("The refusal callback is still queued") }
            return upload
        }

        // Return the stream after the panel closed or the permission
        // worker observed withdrawal. A quick regrant cannot revive it.
        for (status in listOf(null, 401, 403)) {
            val calendar = PendingGrant.Calendar()
            val pending = begin(calendar)
            val result = runCatching {
                pending.send(bytes) {
                    if (status == null) access.cancel()
                    else {
                        check(calendar.observe(status, null, pending) == false)
                        check(calendar.observe(null, { true }, pending) == true)
                        check(calendar.refused)
                    }
                    sink
                }
            }
            check(result.exceptionOrNull() is CancellationException)
            check(pending.cancelled && sink.size() == 0)
        }

        val calendar = PendingGrant.Calendar()
        val fresh = begin(calendar)
        fresh.send(bytes) {
            check(calendar.observe(500, null, fresh) == null)
            sink
        }
        access.cancel()
        check(fresh.claimed && !fresh.cancelled)
        check(runCatching { fresh.send(bytes) { sink } }.exceptionOrNull() is CancellationException)
        check(sink.toByteArray().contentEquals(bytes))
    }
}

private fun calendarReplies() {
    for (op in listOf("list", "reviewTimer", "timer", "complete")) {
        for (status in listOf(401, 403)) {
            val grant = PendingGrant.Calendar()
            val upload = grant.uploadFor(op) { ReviewUpload() }
            val bytes = ByteArrayOutputStream()
            upload?.send(byteArrayOf(1)) { bytes }
            check(grant.observe(500, null, upload) == null && !grant.refused)
            // The original success is queued first. Even a sent upload
            // must not yield a confirmation or snapshot after refusal.
            check(grant.observe(status, null, upload) == false)
            check(upload == null || (upload.claimed && !upload.cancelled && bytes.size() == 1))
            check(grant.refused)
            val reconnected = PendingGrant.Calendar()
            check(reconnected.observe(null, { true }, null) == true)
            check(!reconnected.refused && grant.refused)
        }
    }
}

private fun pendingAccess() {
    val calendar = PendingGrant.Calendar()
    check(calendar.path == "/api/agenda" && calendar.op == "list")
    check(calendar.observe(null, { error("A permission check cannot use a schedule") }, null) == true)
    check(calendar.observe(403, null, null) == false)
    val until = 1_800_000_000_000L
    val status = mapOf("connected" to true, "until" to until, "revision" to "shown")
    val updated = status + ("revision" to "updated")
    for (writing in listOf(false, true)) {
        fun newGrant() = PendingGrant.Devices(until, "shown", writing)
        val grant = newGrant()
        check(grant.path == "/api/lights" && grant.op == "status")
        // Hold the connection until the worker sees Home's response, but
        // do not run any UI callback before the upload resumes.
        fun blocked(code: Int?, reply: Map<String, Any>?, changed: Boolean = false) {
            val pending = newGrant()
            val upload = ReviewUpload(until) { until - 1 }
            val output = ByteArrayOutputStream()
            val result = runCatching {
                upload.send(byteArrayOf(1)) {
                    check(pending.observe(code, reply?.let { it::get }, upload) == false)
                    output
                }
            }
            check(result.exceptionOrNull() is CancellationException && output.size() == 0)
            // The upload may finish before the worker's UI callback runs.
            check(!upload.claimed)
            val reason = checkNotNull(pending.interruption)
            check(reason.contains("Change unconfirmed") == writing)
            check(reason.contains("Share devices") == !changed)
            check(reason.contains("Devices changed. Refresh") == changed)
            check(pending.observe(null, updated::get, upload) == false)
        }
        blocked(401, null)
        blocked(403, null)
        blocked(null, status + ("until" to until + 1))
        blocked(null, status + ("connected" to false))
        blocked(null, updated, changed = true)
        val live = ReviewUpload(until) { until - 1 }
        check(grant.observe(500, null, live) == null)
        check(grant.observe(null, status::get, live) == true)
        live.send(byteArrayOf(1)) { ByteArrayOutputStream() }
        // A submitted write can itself change the revision. An in-flight
        // Gyro review has no such effect and must be discarded.
        check(grant.observe(null, updated::get, live) == writing)
        if (writing) {
            check(grant.interruption == null)
            check(grant.observe(403, null, live) == false)
            check(grant.interruption == grant.denied && live.claimed)
        } else check(grant.interruption == "Devices changed. Refresh to review.")
    }

    // A stalled command may explain one changed revision. A second
    // change cannot belong to it, even when the grant stays the same.
    val commandGrant = PendingGrant.Devices(until, "shown", writing = true)
    val sent = ReviewUpload(until) { until - 1 }
    sent.send(byteArrayOf(1)) { ByteArrayOutputStream() }
    val newer = status + ("revision" to "another-device")
    check(commandGrant.observe(null, updated::get, sent) == true)
    check(commandGrant.observe(null, newer::get, sent) == false) { "Accepted two advances for one write" }
    check(commandGrant.interruption?.contains("Change unconfirmed") == true)

    // Match the actual receipt against an overlapping status in either
    // order. A late pre-write read is harmless. A new request starts clean.
    val lateStatus = PendingGrant.Devices(until, "shown", writing = true)
    check(lateStatus.acceptsAdvance("updated"))
    check(lateStatus.observe(null, status::get, sent) == true)
    check(lateStatus.observe(null, updated::get, sent) == true)
    check(lateStatus.observe(null, newer::get, sent) == false)
    val lateReceipt = PendingGrant.Devices(until, "shown", writing = true)
    check(lateReceipt.observe(null, newer::get, sent) == true)
    check(!lateReceipt.acceptsAdvance("updated"))
    val matching = PendingGrant.Devices(until, "shown", writing = true)
    check(matching.observe(null, updated::get, sent) == true)
    check(matching.acceptsAdvance("updated"))
    check(!matching.acceptsAdvance("shown"))

    // Hold the original request and drive the panel timer without sleeping.
    // A lost poll or a valid status must not complete or replay the request.
    val timers = mutableListOf<Runnable>()
    val replies = mutableListOf<(Boolean?) -> Unit>()
    val access = PendingAccessCheck({ timer, ms ->
        check(ms == 15_000L && timers.isEmpty())
        timers.add(timer)
    }, { timers.remove(it) })
    var denials = 0
    fun watch() = access.watch({ replies.add(it) }) { denials++ }
    fun tick() = timers.removeAt(0).run()
    watch()
    check(replies.isEmpty())
    tick()
    tick()
    check(replies.size == 1) // No overlapping checks.
    replies.removeAt(0)(null)
    tick()
    replies.removeAt(0)(true)
    check(denials == 0)
    tick()
    replies.removeAt(0)(false)
    check(denials == 1 && timers.isEmpty())

    // Stop the timer after completion, but still let the one outstanding
    // read withdraw its snapshot. A fresh visit cannot inherit that read.
    for (result in listOf(null, true, false)) {
        watch()
        tick()
        val retired = timers.single()
        access.finish()
        retired.run()
        check(timers.isEmpty() && replies.size == 1)
        replies.removeAt(0)(result)
        check(denials == if (result == false) 2 else 1)
    }
    // A late response cannot clear a new request, even if the same device
    // and revision are shown. Focus loss retires the outstanding read too.
    watch()
    tick()
    val oldTimer = timers.single()
    access.finish()
    watch()
    oldTimer.run()
    tick()
    replies.removeAt(0)(false)
    check(denials == 2 && timers.size == 1)
    access.finish()
    access.cancel()
    replies.removeAt(0)(false)
    check(denials == 2 && timers.isEmpty() && replies.isEmpty())

    // The UI has confirmed a change, but obtaining the connection's output
    // stream is still pending. A fresh grant cannot revive an old command.
    val sink = ByteArrayOutputStream()
    val command = "temperature".toByteArray()
    fun changing() = ReviewUpload(until) { until - 1 }.also { upload ->
        access.watch({ replies.add(it) }, upload) { denials++ }
    }
    val blocked = changing()
    val refused = runCatching {
        blocked.send(command) {
            tick()
            replies.removeAt(0)(false)
            watch()
            sink
        }
    }
    check(refused.exceptionOrNull() is CancellationException && sink.size() == 0 && denials == 3)

    val interrupted = changing()
    val closed = runCatching {
        interrupted.send(command) {
            access.cancel()
            sink
        }
    }
    check(closed.exceptionOrNull() is CancellationException && sink.size() == 0 && timers.isEmpty())

    val approved = changing()
    approved.send(command) {
        tick()
        replies.removeAt(0)(true)
        sink
    }
    access.cancel()
    check(sink.toByteArray().contentEquals(command) && timers.isEmpty() && denials == 3)
}
