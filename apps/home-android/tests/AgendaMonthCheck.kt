package garden.crux.home

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale

// Compile with trial/AgendaMonth.kt. No emulator or paired owner needed.
fun main() {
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
    val defaultTime = LocalDate.of(2024, 1, 10).atTime(17, 0).atZone(zone)
    check(march.scheduleDate(defaultTime.toInstant().toEpochMilli()) ==
        march.selected.atTime(17, 0).atZone(zone).toInstant().toEpochMilli())

    val now = 1_800_000_000_000L
    fun delay(vararg offsets: Long) = calendarReadDelay(now, offsets.map { now + it })

    check(delay() == 15_000L)
    check(delay(20_000, 14_999) == 15_000L)
    check(delay(9_000, 3_000, 8_000) == 3_100L)
    check(delay(1) == 101L)
    // A read can land just after a deadline. Retry soon without spinning
    // on old times when the phone clock is ahead of Home's.
    check(delay(0) == 1_000L)
    check(delay(-500) == 1_000L)
    check(delay(-2_000, 2_000) == 2_100L)
    check(delay(-2_000) == 15_000L)

    val reference = mapOf("id" to "fern", "occurrence" to start, "revision" to 7L)
    check(occurrenceAction("snooze", "fern", start, 7L) ==
        reference + mapOf("op" to "snooze", "seconds" to 600))
    check(occurrenceAction("dismiss", "fern", start, 7L) == reference + ("op" to "dismiss"))
    check(occurrenceAction("complete", "fern", start, null) ==
        reference - "revision" + ("op" to "complete"))

    println((9..11).map { entries[LocalDate.of(2024, 3, it)].orEmpty().size })
}
