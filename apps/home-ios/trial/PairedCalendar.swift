import SwiftUI

struct CalendarIssue: Error, Decodable {
  let error: String
}

struct TimerReview: Decodable {
  let seconds: Int
  var valid: Bool { (1...86_400).contains(seconds) }

  // Confirm the exact numeric duration being submitted, never a server label.
  var duration: String {
    [(seconds / 3600, "hour"), (seconds / 60 % 60, "minute"), (seconds % 60, "second")]
      .compactMap { count, unit in
        count == 0 ? nil : "\(count) " + unit + (count == 1 ? "" : "s")
      }.joined(separator: " ")
  }
}

private struct TimerDraft {
  var amount = 1
  var unit = 60
  var limit: Int { unit == 3600 ? 24 : 60 }
  static func packet(seconds: Int) -> [String: Any] {
    let now = Int64(Date().timeIntervalSince1970 * 1000)
    return [
      "op": "timer", "seconds": seconds,
      "nonce": "\(now)-\(UInt32.random(in: .min ... .max))",
    ]
  }
}

private struct ScheduleDraft {
  let original: HomeAgenda.Item?
  private let creationId = "\(Int64(Date().timeIntervalSince1970 * 1000))-\(UInt32.random(in: .min ... .max))"
  var title = ""
  var kind = "reminder"
  var date: Date
  private let seed: Int64?
  var chosenTime: Int64?
  var frequency = "none"
  var condition = "always"
  var missed = "latest"

  init(_ original: HomeAgenda.Item? = nil, month: AgendaMonth? = nil) {
    self.original = original
    guard let original else {
      if let month {
        let suggestion = month.scheduleDate(now: Date())
        date = suggestion
        seed = Int64(suggestion.timeIntervalSince1970 * 1000)
      } else {
        date = Date().addingTimeInterval(3600)
        seed = nil
      }
      return
    }
    seed = original.at
    title = original.title
    kind = original.kind
    date = Date(timeIntervalSince1970: Double(original.at) / 1000)
    frequency = original.repeat
    condition = original.condition
    missed = original.missed
  }

  var trimmed: String { title.trimmingCharacters(in: .whitespacesAndNewlines) }
  var valid: Bool { !trimmed.isEmpty && title.utf16.count <= 160 }
  func packet(at: Int64) -> [String: Any] {
    var fields: [String: Any] = [
      "title": trimmed, "repeat": frequency, "condition": condition, "missed": missed,
    ]
    if let original {
      fields["op"] = "edit"
      fields["id"] = original.id
      fields["occurrence"] = original.occurrence
      fields["revision"] = original.revision
      // A rename must not round a snooze or reset the series anchor.
      if at != original.at { fields["at"] = at }
    } else {
      fields["op"] = "add"
      fields["creationId"] = creationId
      fields["kind"] = kind
      fields["at"] = at
    }
    return fields
  }

  var choices: [Int64] { repeatedMinutes(date, seed: seed) }
  var delivery: Int64 { scheduleTimestamp(date, seed: seed, chosen: chosenTime) }
}

// Only the paired Home owns schedules. A nil response indicates that this
// phone no longer has access to Calendar. Nothing is cached across visits.
struct PairedCalendar: View {
  let style: LightingStyle
  let panel: PanelOwner
  @ObservedObject var filesDue: CalendarDueCount
  var startWithGyro = false
  @State private var didChooseStart = false
  let request: ([String: Any]) async throws -> HomeAgenda?
  let review: (String) async throws -> TimerReview?
  @StateObject private var speech = GyroSpeech()
  @State private var gyroReview = GyroReview<TimerReview>()
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var phase
  @State private var agenda: HomeAgenda?
  // A new schedule or timer may have committed before the reply was lost.
  // Refresh only reads Calendar. The person decides whether to retry.
  @State private var unconfirmed: CalendarRetry?
  @State private var draft = ScheduleDraft()
  private enum Screen { case agenda, schedule, timer, gyro }
  @State private var screen = Screen.agenda
  @State private var timer = TimerDraft()
  private enum Timeline { case agenda, month, activity }
  @State private var timelineView = Timeline.agenda
  @State private var dueOnly = false
  @State private var skippedOnly = false
  @State private var selectedDay = Date()
  @State private var cancellation: HomeAgenda.Item?
  @State private var notice = ""
  @State private var nextDeadline: HomeAgenda.Deadline?
  @State private var deadlineRetryUsed = false
  @State private var polling = false
  @State private var pending: Task<Void, Never>?
  @State private var writing = false
  @State private var change: CalendarChange?
  @State private var accessCheck = PendingAccessCheck()
  private var ink: Color { style.color(\.ink) }
  private func accessDenied(write: Bool = false) {
    clear()
    notice = (write ? "Change unconfirmed. " : "") + "In Home, open Devices and allow Calendar for this phone."
  }

  private func clear() {
    panel.route.clear()
    accessCheck.cancel()
    pending?.cancel()
    pending = nil
    polling = false
    writing = false
    change = nil
    agenda = nil
    nextDeadline = nil
    deadlineRetryUsed = false
    unconfirmed = nil
    cancellation = nil
    notice = ""
    timelineView = .agenda
    dueOnly = false
    skippedOnly = false
    selectedDay = Date()
    closeEditor()
  }

  private func endRequest(recoverDeadline: Bool) {
    pending = nil
    polling = false
    writing = false
    change = nil
    // A proposal or a rejected change can supersede the deadline read
    // without returning a new agenda. Recover only the read, never the write.
    if recoverDeadline, let nextDeadline,
      nextDeadline.checkAt <= Int64(Date().timeIntervalSince1970 * 1000) {
      send(quiet: true)
    }
  }

  private func closeEditor() {
    if gyroReview.pending != nil {
      accessCheck.cancel()
      pending?.cancel()
      endRequest(recoverDeadline: true)
    }
    gyroReview.cancel()
    speech.reset()
    screen = .agenda
    timer = TimerDraft()
    draft = ScheduleDraft()
  }

  private func calendarRequest(_ packet: [String: Any]) async throws -> HomeAgenda? {
    if packet["op"] as? String == "list" {
      return try await filesDue.observingList { try await request(packet) }
    }
    return try await filesDue.observingGrant { try await request(packet) }
  }

  // A manual refresh can replace the scheduled check. Both list paths
  // recover only after a known deadline crosses, while still in focus.
  private func readDeadline(_ deadline: Int64) async throws -> HomeAgenda? {
    func canRetry() -> Bool {
      let now = Int64(Date().timeIntervalSince1970 * 1000)
      return !Task.isCancelled && phase == .active && nextDeadline?.at == deadline &&
        agenda?.canRetryDeadline(deadline, now: now) == true
    }

    do {
      return try await calendarRequest(["op": "list"])
    } catch let error as URLError {
      guard [.networkConnectionLost, .notConnectedToInternet, .cannotConnectToHost, .timedOut]
        .contains(error.code), !deadlineRetryUsed, canRetry() else { throw error }
      // A refresh or Gyro review can replace the retry while it sleeps
      // or waits for Home. Only a fresh agenda renews the allowance.
      deadlineRetryUsed = true
      try await Task.sleep(for: .seconds(1))
      guard canRetry() else { throw error }
      return try await calendarRequest(["op": "list"])
    }
  }

  private func send(
    _ packet: [String: Any] = ["op": "list"], quiet: Bool = false, resumeMonth: Bool = false
  ) {
    guard phase == .active else { return }
    if polling && !quiet { pending?.cancel() }
    else if pending != nil { return }
    accessCheck.cancel()
    polling = quiet
    let write = packet["op"] as? String != "list"
    let followMonth = timelineView == .month || resumeMonth
    writing = write
    change = CalendarChange(packet)
    if write { unconfirmed = nil }
    if !quiet { notice = "" }
    pending = Task { @MainActor in
      var rejectedWrite = false
      defer { if !Task.isCancelled { endRequest(recoverDeadline: rejectedWrite) } }
      do {
        let started = Int64(Date().timeIntervalSince1970 * 1000)
        let response: HomeAgenda?
        if !write, let deadline = nextDeadline?.at {
          response = try await readDeadline(deadline)
        } else {
          response = try await calendarRequest(packet)
        }
        guard !Task.isCancelled else { return }
        guard let response else {
          accessDenied(write: write)
          return
        }
        if change?.accepts(response, receipt: true) == false {
          clear()
          send()
          return
        }
        agenda = response
        if startWithGyro && !didChooseStart {
          didChooseStart = true
          screen = .gyro
        }
        deadlineRetryUsed = false
        nextDeadline = response.nextDeadline(started: started, now: Int64(Date().timeIntervalSince1970 * 1000))
        if let cancellation, !response.items.contains(cancellation) { self.cancellation = nil }
        if write {
          if let op = packet["op"] as? String, op == "add" || op == "timer" { dueOnly = false }
          if followMonth, let at = response.savedDelivery(packet) {
            timelineView = .month
            selectedDay = Date(timeIntervalSince1970: Double(at) / 1000)
          }
          closeEditor()
        }
      } catch {
        guard !Task.isCancelled else { return }
        if let issue = error as? CalendarIssue {
          rejectedWrite = write
          notice = String(issue.error.prefix(200))
        } else {
          let retry = write ? CalendarRetry(packet, fromMonth: followMonth) : unconfirmed
          clear()
          unconfirmed = retry
          notice = write
            ? "Change unconfirmed. Refresh Calendar before trying again."
            : "Home is unavailable. Check your connection and refresh."
        }
      }
    }
  }

  private func act(_ op: String, on item: HomeAgenda.Item) {
    guard agenda?.items.contains(item) == true else { return }
    var packet: [String: Any] = ["op": op, "id": item.id, "occurrence": item.occurrence]
    if let revision = item.revision { packet["revision"] = revision }
    // Home measures the delay even if this phone’s clock is ahead or behind.
    if op == "snooze" { packet["seconds"] = 600 }
    send(packet)
  }

  private func timestamp(_ milliseconds: Int64) -> String {
    let shown = Date(timeIntervalSince1970: Double(milliseconds) / 1000)
      .formatted(date: .abbreviated, time: .shortened)
    return shown + (repeatedTimeLabel(milliseconds).map { " · " + $0 } ?? "")
  }

  @ViewBuilder private var recovery: some View {
    if let retry = unconfirmed {
      if let seconds = retry.timerSeconds {
        Text("Check Calendar for a timer of " + TimerReview(seconds: seconds).duration +
          ". If it wasn’t saved, retrying starts it now.")
      } else {
        Text("Check Calendar for “" + retry.title + "” before retrying.")
      }
      HStack {
        Button(retry.timerSeconds == nil ? "Retry save" : "Retry timer") {
          guard let packet = retry.request(current: unconfirmed,
            authorized: agenda != nil && phase == .active && screen == .agenda) else { return }
          send(packet, resumeMonth: retry.fromMonth)
        }
        Button("Clear retry") { if unconfirmed === retry { unconfirmed = nil } }
      }.buttonStyle(PlasmaButton(style: style))
    }
  }

  private var stale: Bool {
    guard let original = draft.original else { return false }
    guard let latest = agenda?.items.first(where: { $0.id == original.id }) else { return true }
    return original.revision == nil || original.revision != latest.revision
      || original.occurrence != latest.occurrence
  }

  private func begin(_ item: HomeAgenda.Item? = nil) {
    let month = timelineView == .month && item == nil ? AgendaMonth(selected: selectedDay) : nil
    draft = ScheduleDraft(item, month: month)
    screen = .schedule
    if timelineView == .activity { timelineView = .agenda }
    notice = ""
  }

  private func requestReview() {
    let words = speech.text
    guard phase == .active, screen == .gyro, agenda != nil, !speech.active, gyroReview.offer == nil,
      words.utf16.count <= 240, !words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
      pending == nil || polling else { return }
    accessCheck.cancel()
    pending?.cancel()
    polling = false
    notice = ""
    let ticket = gyroReview.begin()
    pending = Task { @MainActor in
      var accepted: TimerReview?
      defer {
        gyroReview.finish(ticket, with: accepted)
        if !Task.isCancelled { endRequest(recoverDeadline: true) }
      }
      guard !Task.isCancelled, gyroReview.pending == ticket, phase == .active,
        screen == .gyro, agenda != nil else { return }
      do {
        let result = try await filesDue.observingGrant { try await review(words) }
        guard !Task.isCancelled, gyroReview.pending == ticket, screen == .gyro else { return }
        guard let result else {
          accessDenied()
          return
        }
        guard result.valid else { notice = "Choose a timer from 1 second to 24 hours."; return }
        accepted = result
      } catch {
        guard !Task.isCancelled else { return }
        if error is CalendarIssue {
          notice = "Ask for one timer from 1 second to 24 hours."
        } else {
          clear()
          notice = "Home is unavailable. Check your connection and refresh."
        }
      }
    }
  }

  private var gyro: some View {
    VStack(alignment: .leading, spacing: 12) {
      if let offer = gyroReview.offer {
        Text("Start a timer for " + offer.value.duration + "?").font(.headline)
        Text("Home keeps the timer running. Check Calendar in the app when it’s due.")
          .font(.footnote).foregroundStyle(style.color(\.quiet))
        Button("Confirm timer") {
          guard phase == .active, screen == .gyro, agenda != nil, pending == nil || polling,
            let proposal = gyroReview.confirm(offer), proposal.valid else { return }
          send(TimerDraft.packet(seconds: proposal.seconds))
        }
      } else {
        GyroRequestEditor(
          style: style, speech: speech, prompt: "Timer request", example: "Set a one-hour timer.",
          speak: {
            guard phase == .active, screen == .gyro, agenda != nil, pending == nil || polling,
              gyroReview.offer == nil else { return }
            speech.start()
          },
          review: requestReview, cancel: nil)
      }
    }.buttonStyle(PlasmaButton(style: style)).padding(16)
      .background(style.color(\.field), in: RoundedRectangle(cornerRadius: 20))
  }

  @ViewBuilder private var timerEditor: some View {
    Text("New timer").font(.largeTitle.bold())
    PlasmaSegments(style: style, selection: $timer.unit,
                   items: [("Seconds", 1), ("Minutes", 60), ("Hours", 3600)])
      .onChange(of: timer.unit) {
        timer.amount = min(timer.amount, timer.limit)
      }
    Picker("Duration", selection: $timer.amount) {
      ForEach(1...timer.limit, id: \.self) { value in Text(String(value)).tag(value) }
    }.pickerStyle(.wheel)
    Text("Home keeps the timer running. Check Calendar in the app when it’s due.")
      .font(.footnote).foregroundStyle(style.color(\.quiet))
    Button("Start timer") {
      guard (1...timer.limit).contains(timer.amount) else { return }
      send(TimerDraft.packet(seconds: timer.amount * timer.unit))
    }.buttonStyle(PlasmaButton(style: style))
  }

  @ViewBuilder private var editor: some View {
    Text(draft.original == nil ? "New schedule" : "Edit " + draft.kind).font(.largeTitle.bold())
    if stale { Text("This schedule changed in Home. Cancel and reopen it to see the latest version.") }
    if let original = draft.original {
      if original.repeat != "none" {
        Text("Changes apply to this and future occurrences.").font(.footnote)
      }
      if original.snoozed {
        Text("Changing the time replaces this snooze.").font(.footnote)
      }
    }
    PlasmaInput("Title", text: $draft.title, style: style).submitLabel(.done)
    if draft.title.utf16.count > 160 { Text("Use up to 160 characters.").font(.footnote).foregroundStyle(style.color(\.quiet)) }
    if draft.original == nil {
      PlasmaSegments(style: style, selection: $draft.kind,
                     items: [("Reminder", "reminder"), ("Task", "task"), ("Event", "event")])
    }
    DatePicker("When", selection: $draft.date)
    let choices = draft.choices
    if !choices.isEmpty {
      Text("This time occurs twice when clocks go back.").font(.footnote)
      PlasmaSegments(
        style: style, selection: Binding(get: { draft.delivery }, set: { draft.chosenTime = $0 }),
        items: choices.map { (repeatedTimeLabel($0) ?? timestamp($0), $0) })
    }
    LabeledContent("Repeat") {
      Picker("Repeat", selection: $draft.frequency) {
        Text("Once").tag("none")
        Text("Daily").tag("daily")
        Text("Weekly").tag("weekly")
      }
    }
    LabeledContent("Days") {
      Picker("Days", selection: $draft.condition) {
        Text("All days").tag("always")
        Text("Weekdays").tag("weekdays")
        Text("Weekends").tag("weekends")
      }
    }
    LabeledContent("If Home was off") {
      Picker("Missed reminders", selection: $draft.missed) {
        Text("Show latest").tag("latest")
        Text("Skip after a minute").tag("skip")
      }
    }
    Text("Times are shown on this phone. Repeating schedules follow Home’s time zone.")
      .font(.footnote).foregroundStyle(style.color(\.quiet))
    if !notice.isEmpty { Text(notice).accessibilityIdentifier("calendarNotice") }
    Button(draft.original == nil ? "Save schedule" : "Save changes") {
      guard draft.valid && !stale else { return }
      let at = draft.delivery
      guard scheduleTimeAllowed(at, original: draft.original?.at,
                                fromMonth: timelineView == .month, now: Date()) else {
        notice = "Choose a future time."
        return
      }
      send(draft.packet(at: at))
    }.buttonStyle(PlasmaButton(style: style)).disabled(!draft.valid || stale)
  }

  private func row(_ item: HomeAgenda.Item) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack(alignment: .firstTextBaseline) {
        Text(item.title).font(.headline)
        Spacer()
        if item.due { Label("Due", systemImage: "bell.fill").font(.subheadline) }
        else if item.snoozed { Label("Snoozed", systemImage: "moon.zzz").font(.subheadline) }
      }
      if item.timerSeconds != nil && !item.due {
        let end = Date(timeIntervalSince1970: Double(item.at) / 1000)
        Text(timerInterval: Date.distantPast...end, countsDown: true)
          .font(.title.monospacedDigit()).accessibilityIdentifier("timerCountdown")
      }
      // A snoozed timer keeps its original occurrence. Show the actual
      // delivery time as well, even after the countdown has disappeared.
      Text((item.timerSeconds == nil ? item.kind.capitalized : "Timer") + " · " + timestamp(item.at))
        .font(.subheadline).foregroundStyle(style.color(\.quiet))
      if item.at != item.occurrence {
        Text("Originally scheduled for " + timestamp(item.occurrence))
          .font(.footnote).foregroundStyle(style.color(\.quiet))
      }
      if item.repeat != "none" {
        Text(item.repeat.capitalized + (item.condition == "always" ? "" : " · " + item.condition))
          .font(.footnote).foregroundStyle(style.color(\.quiet))
      }
      if item.missed == "skip" {
        Text("Skip if more than a minute late").font(.footnote).foregroundStyle(style.color(\.quiet))
      }
      ViewThatFits(in: .horizontal) {
        HStack { actions(item) }
        VStack(alignment: .leading) { actions(item) }
      }.buttonStyle(PlasmaButton(style: style))
    }.padding(16).background(style.color(\.field), in: RoundedRectangle(cornerRadius: 20))
  }

  @ViewBuilder private func actions(_ item: HomeAgenda.Item) -> some View {
    if item.kind == "task" {
      Button("Complete") { act("complete", on: item) }
    } else if item.due {
      Button("Dismiss") { act("dismiss", on: item) }
    }
    if item.due { Button("Snooze 10 min") { act("snooze", on: item) } }
    if item.timerSeconds != nil {
      if !item.due {
        Button("Stop") { act("cancel", on: item) }.accessibilityLabel("Stop " + item.title)
      }
    } else {
      if item.revision != nil {
        Button { begin(item) } label: {
          Image(systemName: "pencil")
        }.accessibilityLabel("Edit " + item.title)
      }
      Button { cancellation = item } label: {
        Image(systemName: "trash")
      }.accessibilityLabel((item.repeat == "none" ? "Cancel " : "Cancel series ") + item.title)
    }
  }

  private func monthButton(_ month: AgendaMonth, _ step: Int) -> some View {
    Button {
      if let next = month.move(step) { selectedDay = next }
    } label: {
      Image(systemName: step < 0 ? "chevron.backward" : "chevron.forward")
        .frame(width: 44, height: 44).contentShape(Rectangle())
    }.accessibilityLabel(step < 0 ? "Previous month" : "Next month")
  }

  @ViewBuilder private func calendarGrid(_ month: AgendaMonth, _ snapshot: HomeAgenda) -> some View {
    let entries = Dictionary(grouping: snapshot.items) { month.day($0.at) }
    let selected = entries[month.selected] ?? []
    HStack {
      monthButton(month, -1)
      Text(month.first, format: .dateTime.month(.wide).year()).font(.headline)
        .frame(maxWidth: .infinity).accessibilityAddTraits(.isHeader)
      monthButton(month, 1)
      Button { selectedDay = Date() } label: { Text("Today").padding(.horizontal, 8) }
    }.buttonStyle(PlasmaButton(style: style, compact: true))
    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 0), count: 7), spacing: 2) {
      ForEach(0..<7, id: \.self) { index in
        Text(month.weekdayLabels[index]).font(.caption.bold()).foregroundStyle(style.color(\.quiet)).accessibilityHidden(true)
      }
      ForEach(0..<month.offset, id: \.self) { _ in Color.clear.frame(height: 1) }
      ForEach(month.dates, id: \.self) { date in
        let count = entries[date]?.count ?? 0
        let chosen = date == month.selected
        Button { selectedDay = date } label: {
          Text(date, format: .dateTime.day())
            .font(.body.monospacedDigit()).underline(month.calendar.isDateInToday(date))
            .lineLimit(1).minimumScaleFactor(0.7)
            .frame(maxWidth: .infinity, minHeight: 44)
            .overlay(alignment: .bottom) {
              if count > 0 { Circle().frame(width: 5, height: 5).padding(.bottom, 4) }
            }
            .contentShape(Rectangle())
        }.buttonStyle(PlasmaButton(style: style, compact: true, chosen: chosen, flat: true))
          .accessibilityLabel(date.formatted(date: .complete, time: .omitted))
          .accessibilityValue(count == 1 ? "1 item" : "\(count) items")
          .accessibilityAddTraits(chosen ? .isSelected : [])
      }
    }
    Text("Dots mark items in this phone’s time zone. Repeating schedules show only the next occurrence from Home.")
      .font(.footnote).foregroundStyle(style.color(\.quiet))
    if snapshot.items.contains(where: { $0.due && month.day($0.at) != month.selected }) {
      Button("View all due items in Agenda") {
        dueOnly = true
        timelineView = .agenda
      }.buttonStyle(PlasmaButton(style: style))
    }
    Text(month.selected, format: .dateTime.weekday(.wide).month(.wide).day())
      .font(.headline).accessibilityAddTraits(.isHeader)
    if selected.isEmpty { Text("No items on this day in the current agenda.") }
    ForEach(selected) { item in row(item) }
  }

  @ViewBuilder private func activity(_ snapshot: HomeAgenda) -> some View {
    let skipped = snapshot.history.filter { $0.state == "skipped" }
    let records = skippedOnly ? skipped : snapshot.history
    if skippedOnly || !skipped.isEmpty {
      Button(skippedOnly ? "Show all activity" : "Show skipped (\(skipped.count))") {
        skippedOnly.toggle()
      }.buttonStyle(PlasmaButton(style: style))
      if skippedOnly {
        Text("Home skips these occurrences when they are more than a minute late. Only recent activity is kept.")
          .font(.footnote).foregroundStyle(style.color(\.quiet))
      }
    }
    if records.isEmpty { Text(skippedOnly ? "No skipped items in recent activity." : "No activity yet.") }
    ForEach(records.indices, id: \.self) { index in
      let event = records[index]
      VStack(alignment: .leading, spacing: 5) {
        Text(event.title).font(.headline)
        Text(event.state.capitalized + " · " + timestamp(event.at)).font(.subheadline).foregroundStyle(style.color(\.quiet))
        Text(event.kind.capitalized + " · Scheduled for " + timestamp(event.occurrence))
          .font(.footnote).foregroundStyle(style.color(\.quiet))
        if let link = snapshot.historyLink(for: event) {
          let delivery = link.item
          if delivery.occurrence != event.occurrence || delivery.at != event.occurrence || delivery.title != event.title {
            let renamed = delivery.title == event.title ? "" : delivery.title + " · "
            Text(link.label + " · " + renamed + timestamp(delivery.at)).font(.subheadline)
          }
          Button("View in Month") {
            guard phase == .active, timelineView == .activity,
              agenda?.historyLink(for: event) == link else { return }
            selectedDay = Date(timeIntervalSince1970: Double(delivery.at) / 1000)
            timelineView = .month
          }.buttonStyle(PlasmaButton(style: style))
            .accessibilityValue(delivery.title + " · " + timestamp(delivery.at))
        }
      }
    }
  }

  @ViewBuilder private func timeline(_ snapshot: HomeAgenda) -> some View {
    PlasmaSegments(style: style, selection: $timelineView,
                   items: [("Agenda", .agenda), ("Month", .month), ("Activity", .activity)])
    if timelineView == .month, let month = AgendaMonth(selected: selectedDay) {
      calendarGrid(month, snapshot)
    } else if timelineView == .activity {
      activity(snapshot)
    } else {
      Toggle(isOn: $filesDue.enabled) {
        VStack(alignment: .leading, spacing: 3) {
          Text("Show due count in Files")
          Text("This visit only, while Files or Atlas is open.")
            .font(.footnote).foregroundStyle(style.color(\.quiet))
        }
      }.tint(style.color(\.action))
        .accessibilityLabel("Show due count in Files")
        .accessibilityHint("This visit only, while Files or Atlas is open.")
      let due = snapshot.dueItems
      let visible = dueOnly ? due : snapshot.items
      if dueOnly || !due.isEmpty {
        Button(dueOnly ? "Show all" : "Show due (\(due.count))") {
          dueOnly.toggle()
        }.buttonStyle(PlasmaButton(style: style))
      }
      if visible.isEmpty { Text(dueOnly ? "Nothing is due right now." : "No upcoming schedules.") }
      ForEach(visible) { item in row(item) }
    }
  }

  var body: some View {
    VStack(spacing: 12) {
      HStack(spacing: 12) {
        Button {
          if screen != .agenda { closeEditor(); notice = "" }
          else { clear(); dismiss() }
        } label: {
          ToolbarIcon(screen == .agenda ? "Done" : "Cancel", "xmark")
        }.disabled(pending != nil && !polling && gyroReview.pending == nil)
        Spacer()
        if pending != nil && !polling { ProgressView() }
        if screen == .agenda {
          if agenda != nil {
            Button { screen = .gyro; timelineView = .agenda; notice = "" } label: {
              Text("Ask Gyro").padding(.horizontal, 8)
            }.disabled(pending != nil && !polling)
          }
          Button { send() } label: {
            ToolbarIcon("Refresh Calendar", "arrow.clockwise")
          }.disabled(pending != nil && !polling)
          if agenda != nil {
            Button { screen = .timer; timelineView = .agenda; notice = "" } label: {
              ToolbarIcon("New timer", "timer")
            }.disabled(pending != nil && !polling)
            Button { begin() } label: {
              ToolbarIcon("New schedule", "plus")
            }.disabled(pending != nil && !polling)
          }
        }
      }.buttonStyle(PlasmaButton(style: style, compact: true))
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 16) {
          if screen == .agenda {
            HStack {
              Text("Calendar").font(.largeTitle.bold())
              Spacer()
              if agenda != nil {
                PanelConversation(panel: panel).buttonStyle(PlasmaButton(style: style, compact: true))
                  .disabled(pending != nil && !polling)
              }
            }
          }
          if screen != .schedule && !notice.isEmpty { Text(notice).accessibilityIdentifier("calendarNotice") }
          if let agenda {
            switch screen {
            case .agenda:
              recovery
              timeline(agenda)
            case .schedule: editor
            case .timer: timerEditor
            case .gyro: gyro
            }
          }
        }.disabled(pending != nil && !polling)
      }.id(screen).id(timelineView).scrollDismissesKeyboard(.interactively)
        .onChange(of: timelineView) {
          skippedOnly = false
          if timelineView != .agenda { dueOnly = false }
        }
    }
    .padding(20).background(style.color(\.panel)).foregroundStyle(ink).tint(ink)
    .preferredColorScheme(.dark)
    .confirmationDialog(
      "Cancel “" + (cancellation?.title ?? "") + "”" +
        (cancellation?.repeat == "none" ? "?" : " and all future occurrences?"),
      isPresented: Binding(get: { cancellation != nil }, set: { if !$0 { cancellation = nil } }),
      titleVisibility: .visible, presenting: cancellation
    ) { item in
      Button(item.repeat == "none" ? "Cancel schedule" : "Cancel series", role: .destructive) { act("cancel", on: item) }
      Button("Keep schedule", role: .cancel) {}
    }
    .onChange(of: phase, initial: true) {
      clear()
      if phase == .active { send() }
    }
    .onDisappear { clear() }
    .task(id: nextDeadline) {
      guard let next = nextDeadline else { return }
      let remaining = Date(timeIntervalSince1970: Double(next.checkAt) / 1000).timeIntervalSinceNow
      do { try await Task.sleep(for: .seconds(max(0, remaining))) } catch { return }
      // An in-flight read or write may already have replaced the deadline.
      await pending?.value
      guard !Task.isCancelled, phase == .active, nextDeadline == next else { return }
      send(quiet: true)
    }
    // A task installed while the scene is inactive would keep that phase
    // across activation. Start each poll loop with a live Calendar visit.
    .task(id: phase == .active && agenda != nil) {
      guard phase == .active, agenda != nil else { return }
      while !Task.isCancelled {
        do { try await Task.sleep(for: .seconds(15)) } catch { return }
        guard !Task.isCancelled, agenda != nil else { return }
        // A stalled manual refresh can still leave private rows visible.
        // Keep the access check alive without overlapping ordinary polls.
        if let pending, !polling {
          // A late refusal still applies after the response fills Calendar,
          // until another request starts or the panel loses focus.
          let checked = change
          var changed = false
          accessCheck.check(during: pending, current: { self.pending }, allowed: {
            guard let snapshot = try await calendarRequest(["op": "list"]) else { return false }
            changed = checked?.accepts(snapshot, receipt: false) == false
            return !changed
          }) {
            if changed {
              // If the receipt already arrived the list must catch up.
              // Otherwise wait for the write and check its response above.
              if self.pending == nil { send(quiet: true) }
            } else { accessDenied(write: writing) }
          }
        } else { send(quiet: true) }
      }
    }
  }
}
