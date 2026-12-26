import Foundation

// Keep the exact confirmed creation until the user retries or leaves.
// A new confirmation with the same duration must have its own identity.
final class CalendarRetry {
  private let packet: [String: Any]
  let timerSeconds: Int?
  let title: String

  init?(_ packet: [String: Any]) {
    switch packet["op"] as? String {
    case "timer":
      guard let nonce = packet["nonce"] as? String, !nonce.isEmpty,
        let seconds = packet["seconds"] as? Int, (1...86_400).contains(seconds) else { return nil }
      timerSeconds = seconds
      title = ""
    case "add":
      guard let id = packet["creationId"] as? String, !id.isEmpty,
        let title = packet["title"] as? String, !title.isEmpty else { return nil }
      timerSeconds = nil
      self.title = title
    default: return nil
    }
    self.packet = packet
  }

  func request(current: CalendarRetry?, authorized: Bool) -> [String: Any]? {
    authorized && current === self ? packet : nil
  }
}

struct HomeAgenda: Decodable {
  struct Item: Decodable, Identifiable, Equatable {
    let id, title, kind, condition, missed: String
    let at, occurrence: Int64
    let revision: Int64?
    let timerSeconds: Int?
    let due: Bool
    let `repeat`: String

    var snoozed: Bool { !due && at != occurrence }
  }

  struct Record: Decodable {
    let id, title, state, kind: String
    let at, occurrence: Int64
  }

  let items: [Item]
  let history: [Record]

  // The phone's clock can prompt a read. Only Home decides what is due.
  var dueItems: [Item] { items.filter(\.due) }

  struct Deadline: Equatable {
    let at, checkAt: Int64
  }

  // A successful list can still show a timer pending just after its deadline.
  // Check once more after a second, then let later items take their turn if
  // this phone's clock is ahead of Home. One list covers all elapsed items.
  func nextDeadline(started: Int64, now: Int64) -> Deadline? {
    var upcoming: Int64?
    var crossed: Int64?
    // Ignore timestamps outside the range Home can express as a JS Date.
    for item in items where !item.due && item.at <= 8_640_000_000_000_000 {
      if item.at > now {
        upcoming = min(upcoming ?? item.at, item.at)
      } else if item.at > started - 1000 {
        // Home evaluated the list near the start of the request. Its reply
        // can arrive well outside this window, especially just after resume.
        crossed = max(crossed ?? item.at, item.at)
      }
    }
    // An upcoming item can bring the read forward. Keep the newest crossed
    // deadline for recovery if a refresh fails before that item is due.
    if let crossed {
      return Deadline(at: crossed, checkAt: min(now + 1000, upcoming.map { $0 + 200 } ?? .max))
    }
    return upcoming.map { Deadline(at: $0, checkAt: $0 + 200) }
  }

  // A slow deadline check can outlast its own retry window while another
  // item becomes due. One fresh list covers every pending item in the window.
  func canRetryDeadline(_ deadline: Int64, now: Int64) -> Bool {
    items.contains { !$0.due && $0.at >= deadline && (now - 15_000...now).contains($0.at) }
  }

  // A snooze keeps its original occurrence, even if the delivery crosses
  // midnight. Finished occurrences can only link to a later one from Home.
  func delivery(for event: Record) -> Item? {
    guard let item = items.first(where: { $0.id == event.id }) else { return nil }
    switch event.state {
    case "skipped", "completed", "dismissed":
      return item.occurrence > event.occurrence ? item : nil
    case "snoozed", "due":
      return item.occurrence == event.occurrence ? item : nil
    default:
      return nil
    }
  }
}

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
