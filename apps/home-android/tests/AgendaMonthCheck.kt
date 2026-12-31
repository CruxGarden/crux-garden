package garden.crux.home

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale

private fun checkRetry() {
    val timer = mapOf<String, Any>("op" to "timer", "seconds" to 3601, "nonce" to "1234567890123-45")
    val schedule = mapOf<String, Any>("op" to "add", "title" to "Tea", "at" to 1234567890123,
        "kind" to "reminder", "creationId" to "1234567890123-46")
    fun capture(packet: Map<String, Any>) = CalendarRetry.capture(packet, packet::get)
    for (packet in listOf(timer, schedule)) {
        val retry = checkNotNull(capture(packet))
        check(retry.timerSeconds == packet["seconds"])
        check(retry.request(retry, authorized = false) == null)
        check(retry.request(null, authorized = true) == null)
        check(retry.request(capture(packet), authorized = true) == null)
        check(retry.request(retry, authorized = true) === packet)
    }
    // A Weekdays save on Sunday, March 31 lands on Monday, April 1.
    // Two lost replies reset the UI to Agenda but must not lose Month
    // or leak the navigation choice into the idempotent save packet.
    val sunday = Instant.parse("2024-03-31T17:00:00Z").toEpochMilli()
    val monday = Instant.parse("2024-04-01T17:00:00Z").toEpochMilli()
    val draft = schedule + mapOf("at" to sunday, "repeat" to "daily", "condition" to "weekdays")
    check(!checkNotNull(capture(draft)).fromMonth)
    check(!checkNotNull(CalendarRetry.capture(timer, timer::get, fromMonth = true)).fromMonth)
    val first = checkNotNull(CalendarRetry.capture(draft, draft::get, fromMonth = true))
    val packet = checkNotNull(first.request(first, authorized = true))
    val second = checkNotNull(CalendarRetry.capture(packet, packet::get, fromMonth = first.fromMonth))
    check(second.fromMonth && second.request(second, authorized = true) === draft)
    check(second.request(first, authorized = true) == null && second.request(second, authorized = false) == null)
    val moved = AgendaDelivery("Tea", monday, monday)
    val agenda = mapOf("other" to AgendaDelivery("Tea", sunday, sunday), "saved" to moved)
    check(agenda.savedDelivery("add", "", null, "") == null)
    val target = checkNotNull(agenda.savedDelivery("add", "", null, "saved"))
    check(AgendaMonth(LocalDate.of(2024, 3, 31), ZoneId.of("America/Los_Angeles")).day(target) ==
        LocalDate.of(2024, 4, 1))

    for (op in listOf("reviewTimer", "snooze", "cancel", "list", "edit"))
        check(capture(timer + ("op" to op)) == null)
    check(capture(timer - "nonce") == null)
    check(capture(timer + ("seconds" to 86401)) == null)
    check(capture(schedule - "creationId") == null)
}

private fun checkOverlappingChange() {
    // Snoozing keeps the occurrence. A later edit or cancellation
    // cannot be undone by the delayed snooze receipt.
    for (receiptFirst in listOf(false, true)) {
        for ((at, rev) in listOf(100L to 9L, 200L to 9L, null to null)) {
            val change = CalendarChange(100, 7)
            if (receiptFirst) {
                check(change.accepts(100, 8, receipt = true))
                check(!change.accepts(at, rev, receipt = false))
            } else {
                check(change.accepts(at, rev, receipt = false))
                check(!change.accepts(100, 8, receipt = true))
            }
        }
        // The permission check may see the original or the same
        // successful write, including cancellation or the next repeat.
        for ((at, rev) in listOf(100L to 8L, 200L to 8L, null to null)) {
            val change = CalendarChange(100, 7)
            check(change.accepts(at, rev, receipt = receiptFirst))
            check(change.accepts(100, 7, receipt = false))
            check(change.accepts(at, rev, receipt = !receiptFirst))
        }
    }
}

private fun checkRejectedChange(now: Long) {
    // A task and timer fall due together. Home can reject Complete
    // because the task is now due. Both still need a fresh list.
    val at = now + 2_000
    val poll = calendarPoll(now, listOf(at, at))
    val idle = calendarPoll(now, emptyList())
    for (op in listOf("complete", "cancel", "dismiss", "snooze", "edit")) {
        for (status in listOf(400, 409, 422)) {
            check(poll.refreshAfterRejectedChange(op, status, at))
            check(!poll.refreshAfterRejectedChange(op, status, at - 1))
            check(!idle.refreshAfterRejectedChange(op, status, at))
        }
        for (status in listOf(null, 401, 403, 500))
            check(!poll.refreshAfterRejectedChange(op, status, at + 100))
    }
    for (op in listOf("list", "timer", "add", "reviewTimer", "chime"))
        check(!poll.refreshAfterRejectedChange(op, 400, at + 100))
}

private fun checkDirectoryRecovery() {
    for (path in listOf("/api/shelf?view=files", "/api/atlas?compact=1")) {
        var attempts = 0
        val response = readDirectoryPage(path) {
            check(it == path)
            if (++attempts == 1) throw java.io.EOFException()
            "Library"
        }
        check(attempts == 2 && response == "Library")
        for ((failure, limit) in listOf(
            java.net.SocketException() to 2, java.net.SocketTimeoutException() to 2,
            java.io.IOException() to 1, javax.net.ssl.SSLHandshakeException("refused") to 1,
            SecurityException() to 1, IllegalArgumentException() to 1
        )) {
            attempts = 0
            val result = runCatching {
                readDirectoryPage<String>(path) { attempts++; throw failure }
            }
            check(result.exceptionOrNull() === failure && attempts == limit)
        }
    }
    check(runCatching { readDirectoryPage("/api/agenda") { error("unexpected") } }
        .exceptionOrNull() is IllegalArgumentException)
}

// Compile with trial/AgendaMonth.kt and trial/ReadRecovery.kt. No emulator or paired owner needed.
fun main() {
    checkDirectoryRecovery()
    checkRetry()
    checkOverlappingChange()
    val zone = ZoneId.of("America/Los_Angeles")
    fun grid(month: Int, day: Int, locale: Locale = Locale.US) =
        AgendaMonth(LocalDate.of(2024, month, day), zone, locale)
    check(grid(1, 31).move(1) == LocalDate.of(2024, 2, 1))
    check(grid(12, 31).move(1) == LocalDate.of(2025, 1, 1))
    check(grid(1, 1).move(-1) == LocalDate.of(2023, 12, 1))
    check(grid(2, 29).first.lengthOfMonth() == 29)
    check(grid(9, 1).offset == 0)
    check(grid(9, 1).weeks == 5)
    val monday = grid(9, 1, Locale.UK)
    check(monday.offset == 6 && monday.weeks == 6)
    check(monday.weekdayLabels.first() == "M")
    val march = grid(3, 10)
    val start = Instant.parse("2024-03-10T08:00:00Z").toEpochMilli()
    val end = start + 23 * 3_600_000L
    val entries = listOf(start - 1, start, end - 1, end).groupBy(march::day)
    check(entries[march.selected.minusDays(1)] == listOf(start - 1))
    check(entries[march.selected] == listOf(start, end - 1))
    check(entries[march.selected.plusDays(1)] == listOf(end))

    // The renamed task's snooze crossed midnight. Another schedule has its old title.
    val task = AgendaDelivery("Water seedlings", end - 300_000, end + 300_000)
    val deliveries = mapOf("other" to AgendaDelivery("Water plants", end, end), "fern" to task)
    check(deliveries.savedDelivery("add", "", null, "fern") == task.at)
    check(deliveries.savedDelivery("add", "other", null, "") == null)
    check(deliveries.savedDelivery("edit", "fern", start, "") == task.at)
    check(deliveries.savedDelivery("snooze", "fern", start, "") == null)
    check(deliveries.savedDelivery("snooze", "fern", task.occurrence, "") == task.at)
    check(deliveries.savedDelivery("complete", "fern", task.occurrence, "") == null)
    for (state in listOf("completed", "dismissed", "skipped")) {
        check(deliveries.deliveryFor("fern", state, start) == task)
        check(deliveries.deliveryFor("fern", state, task.occurrence) == null)
        check(deliveries.deliveryFor("fern", state, end) == null)
        check(deliveries.deliveryFor("removed", state, start) == null)
    }
    for (state in listOf("snoozed", "due")) {
        val current = deliveries.deliveryFor("fern", state, task.occurrence)
        check(current == task && march.day(current.at) == LocalDate.of(2024, 3, 11))
        check(deliveries.deliveryFor("fern", state, start) == null)
        check(deliveries.deliveryFor("fern", state, end) == null)
    }
    check(deliveries.deliveryFor("fern", "cancelled", start) == null)
    check(deliveries.deliveryFor("fern", "cancelled", task.occurrence) == null)

    // A moved schedule retains its historical title and occurrence. The
    // active task now has a different name and its own overnight snooze.
    for (state in listOf("due", "snoozed")) {
        val moved = checkNotNull(deliveries.historyLink("fern", state, start))
        check(moved == HistoryLink(task, "Current schedule"))
        check(march.day(moved.item.at) == LocalDate.of(2024, 3, 11))
        check(deliveries.historyLink("fern", state, task.occurrence) == HistoryLink(task, "Delivery"))
        check(deliveries.historyLink("fern", state, end) == null)
        check((deliveries - "fern").historyLink("fern", state, start) == null)
    }
    for (state in listOf("skipped", "completed", "dismissed"))
        check(deliveries.historyLink("fern", state, start) == HistoryLink(task, "Next"))
    for (state in listOf("cancelled", "unknown"))
        check(deliveries.historyLink("fern", state, start) == null)

    val defaultTime = LocalDate.of(2024, 1, 10).atTime(17, 0).atZone(zone).toInstant().toEpochMilli()
    check(march.scheduleDate(defaultTime - 3_600_000) ==
        march.selected.atTime(17, 0).atZone(zone).toInstant().toEpochMilli())
    // On the 23-hour day a new item at 23:55 must not jump to tomorrow.
    val late = end - 5 * 60_000
    val last = march.scheduleDate(late)
    check(last == end - 60_000)
    check(scheduleTimeAllowed(last, null, true, late))
    check(!scheduleTimeAllowed(last, null, true, last))
    check(!scheduleTimeAllowed(last + 30_000, null, true, last + 1))
    check(!scheduleTimeAllowed(start, null, true, late))
    check(scheduleTimeAllowed(start, null, false, late))
    check(scheduleTimeAllowed(start, start + 17_000, true, late))
    check(!scheduleTimeAllowed(start, start + 60_000, false, late))
    // AC-calendar-12. Today offers 01:30 twice. The picker displays only
    // local minutes, but the saved instants must be an hour apart.
    val folded = Instant.parse("2024-11-03T09:30:00Z").toEpochMilli()
    val repeated = LocalDate.of(2024, 11, 3).atTime(1, 30)
    val suggestions = listOf("2024-11-03T07:30:27Z", "2024-11-03T08:30:27Z").map {
        val now = Instant.parse(it).toEpochMilli()
        val seed = grid(11, 3).scheduleDate(now)
        check(Instant.ofEpochMilli(seed).atZone(zone).toLocalDateTime() == repeated)
        val at = checkNotNull(scheduleInstant(repeated, seed, zone))
        check(scheduleTimeAllowed(at, null, true, now))
        check(!scheduleTimeAllowed(at, null, true, at))
        at
    }
    check(suggestions == listOf(folded - 3_600_000, folded))
    val snoozed = folded + 17_123
    check(scheduleInstant(repeated, snoozed, zone) == snoozed)
    val earlier = folded - 3_600_000
    check(scheduleChoices(repeated, snoozed, zone) == listOf(earlier, snoozed))
    check(scheduleInstant(repeated, snoozed, zone, earlier) == earlier)
    check(scheduleInstant(repeated, snoozed, zone, snoozed) == snoozed)
    check(scheduleInstant(repeated, earlier, zone, folded) == folded)
    check(repeatedTimeLabel(earlier, zone) == "First · UTC-07:00")
    check(repeatedTimeLabel(snoozed, zone) == "Second · UTC-08:00")
    check(repeatedTimeLabel(folded + 3_600_000, zone) == null)
    check(scheduleInstant(repeated.plusHours(1), snoozed, zone, earlier) == folded + 3_600_000)
    // Lord Howe turns clocks back only thirty minutes.
    val island = ZoneId.of("Australia/Lord_Howe")
    val second = Instant.parse("2024-04-06T15:15:00Z").toEpochMilli()
    val islandTime = Instant.ofEpochMilli(second).atZone(island).toLocalDateTime()
    check(scheduleChoices(islandTime, second, island) == listOf(second - 1_800_000, second))
    check(repeatedTimeLabel(second, island) == "Second · UTC+10:30")
    check(scheduleInstant(repeated, start, zone) == folded - 3_600_000)
    check(scheduleInstant(repeated.plusHours(1), snoozed, zone) == folded + 3_600_000)
    // Changing just the date must not silently change 02:30 to 03:30.
    val yesterday = Instant.parse("2024-03-09T10:30:00Z").toEpochMilli()
    val gap = march.selected.atTime(2, 30)
    check(scheduleInstant(gap, yesterday, zone) == null)
    val corrected = Instant.parse("2024-03-10T10:30:00Z").toEpochMilli()
    check(scheduleInstant(gap.plusHours(1), yesterday, zone) == corrected)
    check(march.scheduleDate(yesterday - 3_600_000) == corrected)

    val now = 1_800_000_000_000L
    fun poll(vararg offsets: Long) = calendarPoll(now, offsets.map { now + it }, requestStartedAt = now)
    fun delay(vararg offsets: Long) = poll(*offsets).delay

    check(delay() == 15_000L)
    check(calendarPoll(now, listOf(Long.MAX_VALUE), now) == CalendarPoll(15_000))
    check(delay(20_000, 14_999) == 15_000L)
    check(delay(9_000, 3_000, 8_000) == 3_100L)
    check(delay(1) == 101L)
    // A read can land just after a deadline. Retry soon without spinning
    // on old times when the phone clock is ahead of Home's.
    check(delay(0) == 1_000L)
    check(delay(-500) == 1_000L)
    check(delay(-2_000, 2_000) == 2_100L)
    check(delay(-2_000) == 15_000L)

    // On resume, Home may still have seen the timer pending when it
    // answered. A later timer must not postpone the fresh list read.
    val elapsed = now - 2_500
    val later = now + 6_500
    val resumed = calendarPoll(now, listOf(elapsed, later), requestStartedAt = now - 3_500)
    check(resumed == CalendarPoll(1_000, elapsed))
    check(calendarPoll(now, listOf(elapsed, now - 15_500), now - 16_000) == resumed)
    check(calendarPoll(now, emptyList(), now - 3_500) == CalendarPoll(15_000))
    // If Home still reports pending, do not loop on a fast phone clock.
    val recheck = now + resumed.delay
    check(calendarPoll(recheck, listOf(elapsed), recheck) == CalendarPoll(15_000))
    check(calendarPoll(recheck, listOf(elapsed, later), recheck) == CalendarPoll(5_600, later))

    // The phone starts its scheduled check 100 ms after the deadline.
    // Home still sees the timer pending and the response takes 1.1 seconds.
    val deadlineAt = now - 1_200
    val started = deadlineAt + 100
    check(calendarPoll(now, listOf(deadlineAt), started) == CalendarPoll(1_000, deadlineAt))
    check(calendarPoll(now, listOf(later, deadlineAt), started) == CalendarPoll(1_000, deadlineAt))
    // An earlier check for another item covers both. Once the original
    // deadline was already a second old at submission, stop rechecking it.
    val timeout = java.net.SocketTimeoutException()
    for (pending in listOf(listOf(deadlineAt, now + 300), listOf(now + 300, deadlineAt))) {
        val together = calendarPoll(now, pending, started)
        check(together.delay == 400L)
        // Refresh loses its reply before the upcoming reminder. The earlier
        // reminder still needs its check, provided it remains pending.
        check(together.mayRetry("list", timeout, now + 100, pending))
        check(!together.mayRetry("list", timeout, now + 100, listOf(now + 300)))
        check(!together.retry().mayRetry("list", timeout, now + 1_100, pending))
        val old = calendarPoll(now, pending, deadlineAt + 1_000)
        check(!old.mayRetry("list", timeout, now + 100, pending))
    }
    check(calendarPoll(now, listOf(deadlineAt), deadlineAt + 1_000) == CalendarPoll(15_000))
    check(calendarPoll(now + 1_000, listOf(deadlineAt, later), now + 1_000) == CalendarPoll(5_600, later))

    checkRejectedChange(now)
    // Refresh at +1.6 seconds replaces the seven-second timer check.
    val manual = calendarPoll(now + 1_600, listOf(now + 7_000))
    check(!manual.mayRetry("list", timeout, now + 6_999))
    check(manual.mayRetry("list", timeout, now + 8_000))
    check(!manual.mayRetry("list", timeout, now + 8_000, emptyList()))
    check(!calendarPoll(now + 1_600, emptyList()).mayRetry("list", timeout, now + 8_000))
    check(resumed.mayRetry("list", timeout, recheck))
    check(!resumed.mayRetry("list", timeout, elapsed + 15_001))
    check(!resumed.mayRetry("timer", timeout, recheck))
    val deadline = poll(-2_000, 2_000, 9_000)
    check(deadline.deadline == now + 2_000)
    check(!poll().mayRetry("list", timeout, now + 15_000))
    // A routine poll starts at +15 seconds. If it times out after a
    // pending reminder crosses, allow a single fresh deadline check.
    val routine = poll(70_000, 18_000, 30_000)
    check(routine.delay == 15_000L)
    check(!routine.mayRetry("list", timeout, now + 17_999))
    check(routine.mayRetry("list", timeout, now + 19_000))
    check(!routine.mayRetry("list", timeout, now + 19_000, listOf(now + 30_000)))
    check(!routine.mayRetry("list", timeout, now + 33_001))
    check(!routine.mayRetry("add", timeout, now + 19_000))
    check(!routine.mayRetry("list", Exception("denied"), now + 19_000))
    check(!poll(15_001).mayRetry("list", timeout, now + 15_000))
    check(poll(15_001).mayRetry("list", timeout, now + 16_000))
    check(!deadline.mayRetry("list", timeout, now + 1_999))
    check(deadline.mayRetry("list", timeout, now + 2_100))
    val recovery = deadline.retry()
    check(recovery.deadline == deadline.deadline && recovery.delay == 1_000L)
    check(!recovery.copy(delay = 0).mayRetry("list", timeout, now + 3_100))
    check(deadline.mayRetry("list", java.net.ConnectException(), now + 3_100))
    check(deadline.mayRetry("list", java.io.EOFException(), now + 17_000))
    check(!deadline.mayRetry("list", timeout, now + 17_001))
    check(!deadline.mayRetry("list", javax.net.ssl.SSLHandshakeException("pin"), now + 3_100))
    check(!deadline.mayRetry("list", Exception("denied"), now + 3_100))
    for (op in listOf("timer", "add", "snooze", "dismiss", "cancel", "reviewTimer", "chime"))
        check(!deadline.mayRetry(op, timeout, now + 3_100))

    // The first check timed out. Only the second delivery is recent enough
    // for a retry, and the same limit still applies after the one-second wait.
    val targets = listOf(now + 4000, now + 14_000)
    val checking = calendarPoll(now, targets, now)
    val lost = now + 19_200
    check(checking.mayRetry("list", timeout, lost, targets))
    check(checking.mayRetry("list", timeout, lost + 1000, targets))
    check(checking.mayRetry("list", timeout, now + 29_000, targets))
    check(!checking.mayRetry("list", timeout, now + 29_001, targets))
    check(!checking.mayRetry("list", timeout, lost, listOf(targets.first(), lost + 1)))
    check(!checking.mayRetry("list", timeout, lost, emptyList()))
    check(!checking.mayRetry("timer", timeout, lost, targets))
    check(!checking.mayRetry("list", Exception("denied"), lost, targets))
    check(!poll().mayRetry("list", timeout, lost, targets))

    val reference = mapOf("id" to "fern", "occurrence" to start, "revision" to 7L)
    check(occurrenceAction("snooze", "fern", start, 7L) ==
        reference + mapOf("op" to "snooze", "seconds" to 600))
    check(occurrenceAction("dismiss", "fern", start, 7L) == reference + ("op" to "dismiss"))
    check(occurrenceAction("complete", "fern", start, null) ==
        reference - "revision" + ("op" to "complete"))

    println((9..11).map { entries[LocalDate.of(2024, 3, it)].orEmpty().size })
}
