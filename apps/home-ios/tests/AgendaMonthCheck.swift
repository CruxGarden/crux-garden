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
    let observed = [9, 10, 11].map { entries[date(3, $0)]?.count ?? 0 }
    precondition(march.scheduleDate(defaultTime: date(1, 10, 17)) == date(3, 10, 17))
    calendar.timeZone = TimeZone(identifier: "America/Asuncion")!
    let october = AgendaMonth(selected: date(10, 2, year: 2023), calendar: calendar)!
    precondition(october.dates[1] == october.selected)
    print(observed)
  }
}
