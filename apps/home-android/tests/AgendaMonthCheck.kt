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
    println((9..11).map { entries[LocalDate.of(2024, 3, it)].orEmpty().size })
}
