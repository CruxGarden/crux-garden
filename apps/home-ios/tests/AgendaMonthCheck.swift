import Foundation

// Compile with trial/AgendaMonth.swift. No simulator or paired owner needed.
@main struct AgendaMonthCheck {
  static func main() {
    var calendar = Calendar(identifier: .gregorian)
    calendar.locale = Locale(identifier: "en_US")
    calendar.timeZone = TimeZone(identifier: "America/Los_Angeles")!
    func date(_ month: Int, _ day: Int, _ hour: Int = 0, year: Int = 2024) -> Date {
      calendar.date(from: DateComponents(year: year, month: month, day: day, hour: hour))!
    }
    func grid(_ month: Int, _ day: Int) -> AgendaMonth {
      AgendaMonth(selected: date(month, day), calendar: calendar)!
    }
    precondition(grid(1, 31).move(1) == date(2, 1))
    precondition(grid(12, 31).move(1) == date(1, 1, year: 2025))
    precondition(grid(1, 1).move(-1) == date(12, 1, year: 2023))
    precondition(grid(2, 29).dates.count == 29)
    precondition(grid(2, 29).dates.last == date(2, 29))
    precondition(grid(9, 1).offset == 0)
    calendar.firstWeekday = 2
    precondition(grid(9, 1).offset == 6)
    precondition(grid(9, 1).weekdayLabels.first == "M")
    let march = grid(3, 10)
    let start = Int64(ISO8601DateFormatter().date(from: "2024-03-10T08:00:00Z")!.timeIntervalSince1970 * 1000)
    let end = start + 23 * 3_600_000
    let entries = Dictionary(grouping: [start - 1, start, end - 1, end], by: march.day)
    precondition(entries[date(3, 9)] == [start - 1])
    precondition(entries[march.selected] == [start, end - 1])
    precondition(entries[date(3, 11)] == [end])
    // The same task was renamed and snoozed across midnight on the short day.
    // Another schedule reuses its previous title. Only Home's ID can identify it.
    let task = HomeAgenda.Item(id: "fern", title: "Water seedlings", kind: "task",
      condition: "always", missed: "latest", at: end + 300_000, occurrence: end - 300_000,
      revision: 5, timerSeconds: nil, due: false, repeat: "daily")
    let other = HomeAgenda.Item(id: "other", title: "Water plants", kind: "task",
      condition: "always", missed: "latest", at: end, occurrence: end,
      revision: 0, timerSeconds: nil, due: false, repeat: "none")
    let agenda = HomeAgenda(items: [other, task], history: [])
    func link(_ state: String, _ occurrence: Int64, id: String = "fern") -> HomeAgenda.Item? {
      let event = HomeAgenda.Record(id: id, title: "Water plants", state: state,
        kind: "task", at: start, occurrence: occurrence)
      return agenda.delivery(for: event)
    }
    for state in ["completed", "dismissed", "skipped"] {
      precondition(link(state, start) == task)
      precondition(link(state, task.occurrence) == nil)
      precondition(link(state, end) == nil)
      precondition(link(state, start, id: "removed") == nil)
    }
    for state in ["snoozed", "due"] {
      guard let current = link(state, task.occurrence) else { preconditionFailure("Missing " + state) }
      precondition(current == task && march.day(current.at) == date(3, 11))
      precondition(link(state, start) == nil)
      precondition(link(state, end) == nil)
    }
    precondition(link("cancelled", start) == nil)
    precondition(link("cancelled", task.occurrence) == nil)
    let observed = [9, 10, 11].map { entries[date(3, $0)]?.count ?? 0 }
    precondition(march.scheduleDate(now: date(1, 10, 16)) == date(3, 10, 17))
    func allowed(_ date: Date, original: Int64?, fromMonth: Bool, now: Date) -> Bool {
      let at = scheduleTimestamp(date, seed: original, calendar: calendar)
      return scheduleTimeAllowed(at, original: original, fromMonth: fromMonth, now: now)
    }
    // On the 23-hour day a new item at 23:55 must not jump to tomorrow.
    let late = date(3, 11).addingTimeInterval(-300)
    let last = march.scheduleDate(now: late)
    precondition(last == date(3, 11).addingTimeInterval(-60))
    precondition(allowed(last, original: nil, fromMonth: true, now: late))
    precondition(!allowed(last, original: nil, fromMonth: true, now: last))
    precondition(!allowed(last.addingTimeInterval(30), original: nil, fromMonth: true,
                          now: last.addingTimeInterval(1)))
    precondition(!allowed(march.selected, original: nil, fromMonth: true, now: late))
    precondition(allowed(march.selected, original: nil, fromMonth: false, now: late))
    precondition(allowed(march.selected, original: start + 17_000, fromMonth: true, now: late))
    precondition(!allowed(march.selected, original: start + 60_000, fromMonth: false, now: late))
    // AC-calendar-12. Round-trip the same picker minute after each suggestion.
    let folded = ISO8601DateFormatter().date(from: "2024-11-03T09:30:00Z")!
    let repeated = folded.addingTimeInterval(-3600)
    let suggestions = ["2024-11-03T07:30:27Z", "2024-11-03T08:30:27Z"].map { stamp in
      let now = ISO8601DateFormatter().date(from: stamp)!
      let seed = grid(11, 3).scheduleDate(now: now)
      precondition(calendar.component(.hour, from: seed) == 1 && calendar.component(.minute, from: seed) == 30)
      let at = scheduleTimestamp(repeated, seed: Int64(seed.timeIntervalSince1970 * 1000), calendar: calendar)
      precondition(scheduleTimeAllowed(at, original: nil, fromMonth: true, now: now))
      precondition(!scheduleTimeAllowed(at, original: nil, fromMonth: true, now: seed))
      return at
    }
    precondition(suggestions == [repeated, folded].map { Int64($0.timeIntervalSince1970 * 1000) })
    let snoozed = Int64(folded.timeIntervalSince1970 * 1000) + 17_123
    precondition(scheduleTimestamp(repeated, seed: snoozed, calendar: calendar) == snoozed)
    precondition(allowed(repeated, original: snoozed, fromMonth: true, now: folded.addingTimeInterval(60)))
    precondition(scheduleTimestamp(folded.addingTimeInterval(3600), seed: snoozed,
                                   calendar: calendar) == snoozed - 17_123 + 3_600_000)
    // For a suggested time in a spring gap, preserve its minutes as in Qt.
    let yesterday = ISO8601DateFormatter().date(from: "2024-03-09T10:30:00Z")!
    let corrected = ISO8601DateFormatter().date(from: "2024-03-10T10:30:00Z")!
    precondition(march.scheduleDate(now: yesterday.addingTimeInterval(-3600)) == corrected)
    calendar.timeZone = TimeZone(identifier: "America/Asuncion")!
    let october = AgendaMonth(selected: date(10, 2, year: 2023), calendar: calendar)!
    precondition(october.dates[1] == october.selected)
    print(observed)
  }
}
