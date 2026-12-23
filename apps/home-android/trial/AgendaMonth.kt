package garden.crux.home

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.TextStyle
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
    fun scheduleDate(defaultTime: Long): Long {
        val time = Instant.ofEpochMilli(defaultTime).atZone(zone).toLocalTime()
        return selected.atTime(time).atZone(zone).toInstant().toEpochMilli()
    }
}
