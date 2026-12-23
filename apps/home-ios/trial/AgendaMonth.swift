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

  func scheduleDate(now: Date) -> Date {
    // One elapsed hour from the current minute, even if the clocks change.
    let defaultTime = Date(timeIntervalSince1970: floor(now.timeIntervalSince1970 / 60) * 60 + 3600)
    // Keep the exact instant across a repeated hour. If the usual lead time
    // crosses midnight, offer the last minute of Today on the selected date.
    if calendar.isDate(defaultTime, inSameDayAs: selected) { return defaultTime }
    if calendar.isDate(now, inSameDayAs: selected),
      let day = calendar.dateInterval(of: .day, for: selected) {
      return day.end.addingTimeInterval(-60)
    }
    // Setting an hour directly snaps a skipped 02:30 to 03:00. Resolve the
    // suggested date and time together to advance by the gap instead.
    var proposed = calendar.dateComponents([.era, .year, .month, .day], from: selected)
    proposed.hour = calendar.component(.hour, from: defaultTime)
    proposed.minute = calendar.component(.minute, from: defaultTime)
    return calendar.date(from: proposed) ?? selected
  }
}

// The picker shows only local minutes. Reselecting 01:30 during the
// repeated hour must not move a snooze or suggestion to the other 01:30.
func scheduleTimestamp(_ date: Date, seed: Int64?, calendar: Calendar = .current) -> Int64 {
  if let seed {
    let previous = Date(timeIntervalSince1970: Double(seed) / 1000)
    let shown: Set<Calendar.Component> = [.era, .year, .month, .day, .hour, .minute]
    if calendar.dateComponents(shown, from: previous) == calendar.dateComponents(shown, from: date) {
      return seed
    }
  }
  return Int64(date.timeIntervalSince1970 / 60) * 60_000
}

// Unchanged edits and ordinary Agenda adds may keep a time in the past.
func scheduleTimeAllowed(_ at: Int64, original: Int64?, fromMonth: Bool, now: Date) -> Bool {
  if original == nil && !fromMonth { return true }
  return at == original || Double(at) > now.timeIntervalSince1970 * 1000
}
