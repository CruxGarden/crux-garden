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

  func scheduleDate(defaultTime: Date) -> Date {
    let time = calendar.dateComponents([.hour, .minute], from: defaultTime)
    return calendar.date(
      bySettingHour: time.hour ?? 9, minute: time.minute ?? 0, second: 0, of: selected) ?? selected
  }
}
