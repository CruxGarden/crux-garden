import Foundation

// Group only the active deliveries Home returned. Their "at" values include
// snoozes. The owner alone advances recurring schedules in its own zone.
struct AgendaMonth {
  let calendar: Calendar
  let selected: Date
  let first: Date
  let dates: [Date]
  let weekdayLabels: [String]
  let offset: Int

  init?(selected: Date, calendar: Calendar = .current) {
    guard let interval = calendar.dateInterval(of: .month, for: selected),
      let range = calendar.range(of: .day, in: .month, for: selected)
    else { return nil }
    self.calendar = calendar
    self.selected = calendar.startOfDay(for: selected)
    first = interval.start
    dates = range.compactMap { day in
      // A DST transition can make the month's first instant 01:00. Use
      // each day's own start so the cell and the delivery share a key.
      calendar.date(byAdding: .day, value: day - 1, to: interval.start)
        .map { calendar.startOfDay(for: $0) }
    }
    let symbols = calendar.veryShortStandaloneWeekdaySymbols
    weekdayLabels = (0..<7).map { symbols[(calendar.firstWeekday - 1 + $0) % 7] }
    offset = (calendar.component(.weekday, from: interval.start) - calendar.firstWeekday + 7) % 7
  }

  func move(_ months: Int) -> Date? {
    calendar.date(byAdding: .month, value: months, to: first)
  }

  func day(_ milliseconds: Int64) -> Date {
    calendar.startOfDay(for: Date(timeIntervalSince1970: Double(milliseconds) / 1000))
  }

  func scheduleDate(defaultTime: Date, now: Date) -> Date {
    // Keep the exact instant across a repeated hour. If the usual lead time
    // crosses midnight, offer the last minute of Today on the selected date.
    if calendar.isDate(defaultTime, inSameDayAs: selected) { return defaultTime }
    if calendar.isDate(now, inSameDayAs: selected),
      let day = calendar.dateInterval(of: .day, for: selected) {
      return day.end.addingTimeInterval(-60)
    }
    let time = calendar.dateComponents([.hour, .minute], from: defaultTime)
    return calendar.date(
      bySettingHour: time.hour ?? 9, minute: time.minute ?? 0, second: 0, of: selected) ?? selected
  }
}

// Compare the minute the picker will send. Unchanged edits leave Home's
// exact timestamp alone, even for a due item. Agenda allows backdated adds.
func scheduleTimeAllowed(_ date: Date, original: Int64?, fromMonth: Bool, now: Date) -> Bool {
  let minute = Int64(date.timeIntervalSince1970 / 60)
  if let original, minute == original / 60_000 { return true }
  if original == nil && !fromMonth { return true }
  return Double(minute * 60) > now.timeIntervalSince1970
}
