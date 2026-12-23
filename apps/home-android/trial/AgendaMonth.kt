package garden.crux.home

import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.TextStyle
import java.time.temporal.ChronoUnit
import java.time.temporal.WeekFields
import java.util.Locale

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
internal fun scheduleInstant(local: LocalDateTime, seed: Long, zone: ZoneId): Long? {
    val minute = local.truncatedTo(ChronoUnit.MINUTES)
    val initial = Instant.ofEpochMilli(seed).atZone(zone).toLocalDateTime()
    if (minute == initial.truncatedTo(ChronoUnit.MINUTES)) return seed
    val offset = zone.rules.getValidOffsets(minute).firstOrNull() ?: return null
    return minute.toInstant(offset).toEpochMilli()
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
internal fun calendarReadDelay(now: Long, pending: Iterable<Long>): Long {
    var wait = 15_000L
    for (at in pending) {
        val remaining = at - now
        if (remaining in 1 until wait) wait = minOf(wait, remaining + 100)
        else if (remaining in -999L..0L) wait = minOf(wait, 1_000L)
    }
    return wait
}
