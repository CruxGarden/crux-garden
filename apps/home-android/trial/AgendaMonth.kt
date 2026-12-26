package garden.crux.home

import java.io.EOFException
import java.net.SocketException
import java.net.SocketTimeoutException
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.TextStyle
import java.time.temporal.ChronoUnit
import java.time.temporal.WeekFields
import java.util.Locale

// Hold the original creation packet, including the nonce of a confirmed
// timer. A second attempt with the same duration is a different review.
internal class CalendarRetry<Packet : Any> private constructor(
    private val packet: Packet, val timerSeconds: Int?, val title: String,
    // A lost reply clears the grid. Remember its origin outside Home's packet.
    val fromMonth: Boolean
) {
    fun request(current: CalendarRetry<Packet>?, authorized: Boolean): Packet? =
        packet.takeIf { authorized && current === this }

    companion object {
        fun <T : Any> capture(packet: T, field: (String) -> Any?, fromMonth: Boolean = false): CalendarRetry<T>? {
            return when (field("op")) {
                "timer" -> {
                    val seconds = field("seconds") as? Int ?: return null
                    if (seconds !in 1..86400 || (field("nonce") as? String).isNullOrEmpty()) return null
                    CalendarRetry(packet, seconds, "", false)
                }
                "add" -> {
                    val title = field("title") as? String ?: return null
                    if (title.isEmpty() || (field("creationId") as? String).isNullOrEmpty()) return null
                    CalendarRetry(packet, null, title, fromMonth)
                }
                else -> null
            }
        }
    }
}

// A checked change and its parallel access read can finish in either
// order. The read may still show the reviewed row. A different result,
// including removal, must agree with the receipt before we rely on it.
internal class CalendarChange(occurrence: Long, revision: Long) {
    private val reviewed = occurrence to revision
    private var observed: Pair<Long?, Long?>? = null
    private var conflict = false

    fun accepts(occurrence: Long?, revision: Long?, receipt: Boolean): Boolean {
        if (conflict) return false
        val next = occurrence to revision
        if (!receipt && next == reviewed) return true
        if (observed == null) observed = next
        conflict = next != observed
        return !conflict
    }
}

internal data class AgendaDelivery(val title: String, val occurrence: Long, val at: Long)

// Day rules can change the occurrence on a save. Snoozes keep it.
internal fun Map<String, AgendaDelivery>.savedDelivery(
    op: String, id: String, occurrence: Long?, savedId: String
): Long? = when (op) {
    "add" -> get(savedId)?.at
    "edit" -> get(id)?.at
    "snooze" -> get(id)?.takeIf { it.occurrence == occurrence }?.at
    else -> null
}

// A snooze keeps its original occurrence, even if the delivery crosses
// midnight. Finished occurrences can only link to a later one from Home.
internal fun Map<String, AgendaDelivery>.deliveryFor(id: String, state: String, occurrence: Long): AgendaDelivery? {
    val item = this[id] ?: return null
    return when (state) {
        "skipped", "completed", "dismissed" -> item.takeIf { it.occurrence > occurrence }
        "snoozed", "due" -> item.takeIf { it.occurrence == occurrence }
        else -> null
    }
}

internal data class HistoryLink(val item: AgendaDelivery, val label: String)

// Rescheduling keeps the old due or snoozed row in History. Its delivery
// is over, but the same schedule can still be found by ID.
internal fun Map<String, AgendaDelivery>.historyLink(id: String, state: String, occurrence: Long): HistoryLink? {
    deliveryFor(id, state, occurrence)?.let {
        return HistoryLink(it, if (it.occurrence == occurrence) "Delivery" else "Next")
    }
    if (state != "due" && state != "snoozed") return null
    val item = this[id] ?: return null
    return if (item.occurrence > occurrence) HistoryLink(item, "Current schedule") else null
}

/** Only group the actual deliveries returned by Home. A snooze can change the
 * day of delivery without changing the recurrence identity. */
internal class AgendaMonth(
    val selected: LocalDate,
    private val zone: ZoneId = ZoneId.systemDefault(),
    locale: Locale = Locale.getDefault()
) {
    val first = selected.withDayOfMonth(1)
    private val start = WeekFields.of(locale).firstDayOfWeek
    val offset = (first.dayOfWeek.value - start.value + 7) % 7
    val weekdayLabels = (0L..6L).map { start.plus(it).getDisplayName(TextStyle.NARROW_STANDALONE, locale) }
    val weeks = (offset + first.lengthOfMonth() + 6) / 7
    fun move(months: Long): LocalDate = first.plusMonths(months)
    fun day(milliseconds: Long): LocalDate = Instant.ofEpochMilli(milliseconds).atZone(zone).toLocalDate()
    fun scheduleDate(now: Long): Long {
        // Month suggests one elapsed hour, even if the clocks change.
        val defaultTime = (now / 60_000 + 60) * 60_000
        // Preserve the exact instant across a repeated hour. If the usual
        // lead time crosses midnight, use the last minute of Today.
        if (day(defaultTime) == selected) return defaultTime
        if (day(now) == selected) return selected.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli() - 60_000
        val time = Instant.ofEpochMilli(defaultTime).atZone(zone).toLocalTime()
        return selected.atTime(time).atZone(zone).toInstant().toEpochMilli()
    }
}

// A date picker and a time picker can together name a minute that never
// happened. Preserve the seed in a repeated hour, otherwise resolve only
// after both choices are final. A gap needs a different time from the user.
internal fun scheduleChoices(local: LocalDateTime, seed: Long, zone: ZoneId): List<Long> {
    val minute = local.truncatedTo(ChronoUnit.MINUTES)
    val initial = Instant.ofEpochMilli(seed).truncatedTo(ChronoUnit.MINUTES)
    return zone.rules.getValidOffsets(minute).map {
        val instant = minute.toInstant(it)
        if (instant == initial) seed else instant.toEpochMilli()
    }
}

internal fun scheduleInstant(local: LocalDateTime, seed: Long, zone: ZoneId, chosen: Long? = null): Long? {
    val choices = scheduleChoices(local, seed, zone)
    return chosen?.takeIf { it in choices } ?: seed.takeIf { it in choices } ?: choices.firstOrNull()
}

internal fun repeatedTimeLabel(at: Long, zone: ZoneId): String? {
    val instant = Instant.ofEpochMilli(at).atZone(zone)
    val offsets = zone.rules.getValidOffsets(instant.toLocalDateTime())
    if (offsets.size != 2) return null
    val order = if (instant.offset == offsets.first()) "First" else "Second"
    return "$order · UTC" + instant.offset.id.removeSuffix("Z")
}

// Unchanged edits keep Home's exact delivery time, including a snooze.
// Only regular Agenda adds may set a time that has already passed.
internal fun scheduleTimeAllowed(at: Long, original: Long?, fromMonth: Boolean, now: Long): Boolean {
    val minute = at / 60_000
    if (original != null && minute == original / 60_000) return true
    if (original == null && !fromMonth) return true
    return minute * 60_000 > now
}

// Home owns the clock and computes the new delivery time. The occurrence
// and revision still identify the exact schedule the person reviewed.
internal fun occurrenceAction(op: String, id: String, occurrence: Long, revision: Long?) = buildMap<String, Any> {
    put("op", op)
    put("id", id)
    put("occurrence", occurrence)
    if (revision != null) put("revision", revision)
    if (op == "snooze") put("seconds", 600)
}

// Deadlines only advance a foreground read. If a response crossed a deadline,
// check once more soon. A phone clock ahead of Home must not cause a tight loop.
internal data class CalendarPoll(val delay: Long, val deadline: Long? = null, private val isRetry: Boolean = false) {
    fun retry() = copy(delay = 1_000, isRetry = true)

    fun refreshAfterRejectedChange(op: String, status: Int?, now: Long) = when (op) {
        "cancel", "complete", "dismiss", "snooze", "edit" ->
            deadline != null && deadline <= now && (status == 400 || status == 409 || status == 422)
        else -> false
    }

    // Permission, certificate and malformed-response failures must surface
    // immediately. Never retry a write or a poll before the deadline.
    fun mayRetry(op: String, error: Throwable, now: Long, pending: Iterable<Long> = listOfNotNull(deadline)): Boolean {
        if (isRetry || op != "list" || deadline == null) return false
        if (error !is SocketTimeoutException && error !is SocketException && error !is EOFException) return false
        // A slow deadline check can outlast its own retry window while a
        // later reminder falls due. One fresh list checks both deliveries.
        return pending.any { it >= deadline && it in (now - 15_000)..now }
    }
}

internal fun calendarPoll(now: Long, pending: Iterable<Long>, requestStartedAt: Long = now): CalendarPoll {
    var upcoming: Long? = null
    var crossed: Long? = null
    for (at in pending) {
        if (at !in 0L..8_640_000_000_000_000L) continue // Outside Home’s date range.
        if (at > now) {
            upcoming = minOf(upcoming ?: at, at)
        } else if (at > requestStartedAt - 1_000L) {
            // Home can still see a pending item when a check starts just
            // after the phone's deadline. A slow reply must not consume that window.
            crossed = maxOf(crossed ?: at, at)
        }
    }
    // An upcoming item can bring the read forward. Keep the newest crossed
    // deadline for recovery if a refresh fails before that item is due.
    val delay = upcoming?.let { it - now + 100 } ?: 15_000L
    if (crossed != null) return CalendarPoll(minOf(1_000L, delay), crossed)
    // Keep the next deadline even when a periodic list starts first.
    return CalendarPoll(minOf(15_000L, delay), upcoming)
}
