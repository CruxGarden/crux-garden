import Foundation

// Compile with trial/AgendaMonth.swift. No simulator or paired owner needed.
@main struct AgendaMonthCheck {
  static func checkRetry() {
    let timer: [String: Any] = ["op": "timer", "seconds": 3601, "nonce": "1234567890123-45"]
    let schedule: [String: Any] = ["op": "add", "title": "Tea", "at": 1234567890123,
                                   "kind": "reminder", "creationId": "1234567890123-46"]
    for packet in [timer, schedule] {
      let retry = CalendarRetry(packet)!
      precondition(retry.timerSeconds == packet["seconds"] as? Int)
      precondition(retry.request(current: retry, authorized: false) == nil)
      precondition(retry.request(current: nil, authorized: true) == nil)
      precondition(retry.request(current: CalendarRetry(packet), authorized: true) == nil)
      let original = retry.request(current: retry, authorized: true)!
      precondition(NSDictionary(dictionary: original).isEqual(to: packet))
    }
    // Two lost replies reset the UI to Agenda. Month is a local choice,
    // never a new field in the idempotent save packet.
    let sunday = Int64(ISO8601DateFormatter().date(from: "2024-03-31T17:00:00Z")!.timeIntervalSince1970 * 1000)
    let monday = Int64(ISO8601DateFormatter().date(from: "2024-04-01T17:00:00Z")!.timeIntervalSince1970 * 1000)
    let draft = schedule.merging(["at": sunday, "repeat": "daily", "condition": "weekdays"]) { _, new in new }
    precondition(!CalendarRetry(draft)!.fromMonth)
    precondition(!CalendarRetry(timer, fromMonth: true)!.fromMonth)
    let first = CalendarRetry(draft, fromMonth: true)!
    let packet = first.request(current: first, authorized: true)!
    let second = CalendarRetry(packet, fromMonth: first.fromMonth)!
    let retried = second.request(current: second, authorized: true)!
    precondition(second.fromMonth && NSDictionary(dictionary: retried).isEqual(to: draft))
    precondition(second.request(current: first, authorized: true) == nil)
    precondition(second.request(current: second, authorized: false) == nil)
    // Sunday, March 31 moves to Monday, April 1. A list without savedId
    // must not jump to a different schedule with the same title.
    let moved = HomeAgenda.Item(id: "saved", title: "Tea", kind: "reminder", condition: "weekdays",
      missed: "latest", at: monday, occurrence: monday, revision: 0, timerSeconds: nil, due: false, repeat: "daily")
    let other = HomeAgenda.Item(id: "other", title: "Tea", kind: "reminder", condition: "always",
      missed: "latest", at: sunday, occurrence: sunday, revision: 0, timerSeconds: nil, due: false, repeat: "none")
    var agenda = HomeAgenda(items: [other, moved], history: [])
    precondition(agenda.savedDelivery(retried) == nil)
    agenda.savedId = "saved"
    precondition(agenda.savedDelivery(retried) == moved.at)

    for op in ["reviewTimer", "snooze", "cancel", "list", "edit"] {
      precondition(CalendarRetry(timer.merging(["op": op]) { _, new in new }) == nil)
    }
    precondition(CalendarRetry(["op": "timer", "seconds": 1]) == nil)
    precondition(CalendarRetry(["op": "timer", "seconds": 86401, "nonce": "123-1"]) == nil)
    precondition(CalendarRetry(["op": "add", "title": "Tea"]) == nil)
  }

  @MainActor static func checkOverlappingChange() {
    let packet: [String: Any] = ["op": "snooze", "id": "fern", "occurrence": Int64(100), "revision": Int64(7)]
    precondition(CalendarChange(["op": "timer"]) == nil)
    func snapshot(_ occurrence: Int64, _ revision: Int64, id: String = "fern") -> HomeAgenda {
      let row = HomeAgenda.Item(id: id, title: "Water", kind: "reminder", condition: "always",
        missed: "latest", at: occurrence, occurrence: occurrence, revision: revision,
        timerSeconds: nil, due: false, repeat: "daily")
      return HomeAgenda(items: [row], history: [])
    }
    let original = snapshot(100, 7)
    let receipt = snapshot(100, 8)
    let removed = snapshot(100, 8, id: "other")
    for receiptFirst in [false, true] {
      // A later edit, repeat or cancellation supersedes the snooze.
      for newer in [snapshot(100, 9), snapshot(200, 9), removed] {
        let change = CalendarChange(packet)!
        precondition(change.accepts(receiptFirst ? receipt : newer, receipt: receiptFirst))
        precondition(!change.accepts(receiptFirst ? newer : receipt, receipt: !receiptFirst))
      }
      // The original, a matching write or a matching cancellation is safe.
      for result in [receipt, snapshot(200, 8), removed] {
        let change = CalendarChange(packet)!
        precondition(change.accepts(result, receipt: receiptFirst))
        precondition(change.accepts(original, receipt: false))
        precondition(change.accepts(result, receipt: !receiptFirst))
      }
    }
  }

  static func main() {
    checkRetry()
    checkOverlappingChange()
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
    let added = HomeAgenda(items: [other, task], history: [], savedId: "fern")
    precondition(added.savedDelivery(["op": "add", "at": start]) == task.at)
    precondition(agenda.savedDelivery(["op": "add", "at": start]) == nil)
    precondition(agenda.savedDelivery(["op": "edit", "id": "fern", "occurrence": start]) == task.at)
    precondition(agenda.savedDelivery(["op": "snooze", "id": "fern", "occurrence": start]) == nil)
    precondition(agenda.savedDelivery(["op": "snooze", "id": "fern", "occurrence": task.occurrence]) == task.at)
    precondition(agenda.savedDelivery(["op": "complete", "id": "fern"]) == nil)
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

    // The historical title has been reused. Follow the moved task's ID
    // and its present snooze, never the title or the old delivery date.
    func history(_ state: String, _ occurrence: Int64, in current: HomeAgenda) -> HomeAgenda.HistoryLink? {
      let event = HomeAgenda.Record(id: "fern", title: "Water plants", state: state,
        kind: "task", at: start, occurrence: occurrence)
      return current.historyLink(for: event)
    }
    for state in ["due", "snoozed"] {
      let moved = history(state, start, in: agenda)!
      precondition(moved == .init(item: task, label: "Current schedule"))
      precondition(march.day(moved.item.at) == date(3, 11))
      precondition(history(state, task.occurrence, in: agenda) == .init(item: task, label: "Delivery"))
      precondition(history(state, end, in: agenda) == nil)
      precondition(history(state, start, in: HomeAgenda(items: [other], history: [])) == nil)
    }
    for state in ["skipped", "completed", "dismissed"] {
      precondition(history(state, start, in: agenda) == .init(item: task, label: "Next"))
    }
    for state in ["cancelled", "unknown"] {
      precondition(history(state, start, in: agenda) == nil)
    }

    // Only the owner's due flag is authoritative. A phone clock ahead of
    // Home must not keep polling the same item or mask a later deadline.
    func snapshot(_ offsets: [Int64], due: Bool = false) -> HomeAgenda {
      let items = offsets.map { delta in
        HomeAgenda.Item(id: String(delta), title: "Tea", kind: "reminder",
          condition: "always", missed: "latest", at: start + delta, occurrence: start + delta,
          revision: 1, timerSeconds: 30, due: due, repeat: "none")
      }
      return HomeAgenda(items: items, history: [])
    }
    func checkAt(_ offsets: [Int64], started: Int64 = 0, due: Bool = false) -> HomeAgenda.Deadline? {
      snapshot(offsets, due: due).nextDeadline(started: start + started, now: start)
    }
    precondition(checkAt([]) == nil)
    precondition(checkAt([Int64.max - start, 300]) == .init(at: start + 300, checkAt: start + 500))
    precondition(checkAt([300], due: true) == nil)
    precondition(checkAt([-200]) == .init(at: start - 200, checkAt: start + 1000))
    precondition(checkAt([-1200]) == nil)
    precondition(checkAt([-1300], started: -1100) == .init(at: start - 1300, checkAt: start + 1000))
    precondition(checkAt([-1200, 3000]) == .init(at: start + 3000, checkAt: start + 3200))
    // The upcoming reminder brings the check forward. If a manual refresh
    // drops before then, the crossed reminder still qualifies for recovery.
    for offsets: [Int64] in [[-1200, 300], [300, -1200]] {
      let together = checkAt(offsets, started: -1100)!
      precondition(together.checkAt == start + 500)
      precondition(snapshot(offsets).canRetryDeadline(together.at, now: start + 100))
      precondition(!snapshot([300]).canRetryDeadline(together.at, now: start + 100))
      let old = checkAt(offsets, started: -200)!
      precondition(!snapshot(offsets).canRetryDeadline(old.at, now: start + 100))
    }
    precondition(checkAt([-200, 300]) == .init(at: start - 200, checkAt: start + 500))
    // A stalled resume read crossed two deadlines. One check covers both.
    precondition(checkAt([-3000, -2500, 6000], started: -4000)
      == .init(at: start - 2500, checkAt: start + 1000))
    precondition(checkAt([-3000, -2500, 6000])
      == .init(at: start + 6000, checkAt: start + 6200))

    let first = start - 16_200
    precondition(snapshot([-16_200, -6200]).canRetryDeadline(first, now: start))
    precondition(snapshot([-15_000]).canRetryDeadline(first, now: start))
    precondition(!snapshot([-16_200, -15_001, 1]).canRetryDeadline(first, now: start))
    precondition(!snapshot([-6200], due: true).canRetryDeadline(first, now: start))
    precondition(!snapshot([-6200]).canRetryDeadline(start + 1, now: start))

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
    let earlier = suggestions[0]
    let later = suggestions[1]
    precondition(repeatedMinutes(repeated, seed: snoozed, calendar: calendar) == [earlier, snoozed])
    precondition(scheduleTimestamp(repeated, seed: snoozed, calendar: calendar, chosen: earlier) == earlier)
    precondition(scheduleTimestamp(repeated, seed: snoozed, calendar: calendar, chosen: snoozed) == snoozed)
    precondition(scheduleTimestamp(repeated, seed: earlier, calendar: calendar, chosen: later) == later)
    precondition(repeatedTimeLabel(earlier, calendar: calendar) == "First · UTC-07:00")
    precondition(repeatedTimeLabel(snoozed, calendar: calendar) == "Second · UTC-08:00")
    precondition(repeatedTimeLabel(later + 3_600_000, calendar: calendar) == nil)
    precondition(scheduleTimestamp(folded.addingTimeInterval(3600), seed: snoozed,
                                   calendar: calendar, chosen: earlier) == later + 3_600_000)
    // Lord Howe turns clocks back only thirty minutes.
    var island = calendar
    island.timeZone = TimeZone(identifier: "Australia/Lord_Howe")!
    let second = ISO8601DateFormatter().date(from: "2024-04-06T15:15:00Z")!
    let secondAt = Int64(second.timeIntervalSince1970 * 1000)
    precondition(repeatedMinutes(second, seed: secondAt, calendar: island) == [secondAt - 1_800_000, secondAt])
    precondition(repeatedTimeLabel(secondAt, calendar: island) == "Second · UTC+10:30")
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
