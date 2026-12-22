import SwiftUI

struct CalendarIssue: Error, Decodable {
  let error: String
}

struct HomeAgenda: Decodable {
  struct Item: Decodable, Identifiable {
    let id, title, kind, condition: String
    let at, occurrence: Int64
    let due: Bool
    let `repeat`: String
  }

  struct Record: Decodable {
    let title, state: String
    let at: Int64
  }

  let items: [Item]
  let history: [Record]
}

private struct ScheduleDraft {
  var title = ""
  var kind = "reminder"
  var date = Date().addingTimeInterval(3600)
  var frequency = "none"
  var condition = "always"
  var missed = "latest"

  var trimmed: String { title.trimmingCharacters(in: .whitespacesAndNewlines) }
  var valid: Bool { !trimmed.isEmpty && title.utf16.count <= 160 }
  var packet: [String: Any] {
    [
      "op": "add", "title": trimmed, "kind": kind,
      "at": Int64(date.timeIntervalSince1970 / 60) * 60_000,
      "repeat": frequency, "condition": condition, "missed": missed,
    ]
  }
}

// Only the paired Home owns schedules. A nil response indicates that this
// phone no longer has access to Calendar. Nothing is cached across visits.
struct PairedCalendar: View {
  let style: LightingStyle
  let request: ([String: Any]) async throws -> HomeAgenda?
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var phase
  @State private var agenda: HomeAgenda?
  @State private var draft = ScheduleDraft()
  @State private var adding = false
  @State private var history = false
  @State private var cancellation: HomeAgenda.Item?
  @State private var notice = ""
  @State private var polling = false
  @State private var pending: Task<Void, Never>?
  private var ink: Color { style.color(\.ink) }

  private func clear() {
    pending?.cancel()
    pending = nil
    polling = false
    agenda = nil
    cancellation = nil
    notice = ""
    adding = false
    history = false
    draft = ScheduleDraft()
  }

  private func send(_ packet: [String: Any] = ["op": "list"], quiet: Bool = false) {
    guard phase == .active else { return }
    if polling && !quiet { pending?.cancel() }
    else if pending != nil { return }
    polling = quiet
    let write = packet["op"] as? String != "list"
    if !quiet { notice = "" }
    pending = Task { @MainActor in
      defer { if !Task.isCancelled { pending = nil; polling = false } }
      do {
        let response = try await request(packet)
        guard !Task.isCancelled else { return }
        guard let response else {
          clear()
          notice = "In Home, open Devices and allow Calendar for this phone."
          return
        }
        agenda = response
        if write {
          adding = false
          draft = ScheduleDraft()
        }
      } catch {
        guard !Task.isCancelled else { return }
        if let issue = error as? CalendarIssue {
          notice = String(issue.error.prefix(200))
        } else {
          // A dropped response may follow a successful write. Only fetch
          // the latest snapshot on retry, never replay the operation.
          clear()
          notice = write
            ? "Change unconfirmed. Refresh Calendar before trying again."
            : "Home is unavailable. Check your connection and refresh."
        }
      }
    }
  }

  private func act(_ op: String, on item: HomeAgenda.Item) {
    var packet: [String: Any] = ["op": op, "id": item.id, "occurrence": item.occurrence]
    if op == "snooze" { packet["at"] = Int64(Date().timeIntervalSince1970 * 1000) + 600_000 }
    send(packet)
  }

  private func timestamp(_ milliseconds: Int64) -> String {
    Date(timeIntervalSince1970: Double(milliseconds) / 1000)
      .formatted(date: .abbreviated, time: .shortened)
  }

  @ViewBuilder private var editor: some View {
    TextField("Title", text: $draft.title)
      .submitLabel(.done).padding(14).background(style.color(\.field), in: Capsule())
    if draft.title.utf16.count > 160 { Text("Use up to 160 characters.").font(.footnote) }
    Picker("Type", selection: $draft.kind) {
      Text("Reminder").tag("reminder")
      Text("Task").tag("task")
      Text("Event").tag("event")
    }.pickerStyle(.segmented)
    DatePicker("When", selection: $draft.date)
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
      .font(.footnote)
    Button("Save schedule") { send(draft.packet) }
      .buttonStyle(PlasmaButton(style: style)).disabled(!draft.valid)
  }

  private func row(_ item: HomeAgenda.Item) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack(alignment: .firstTextBaseline) {
        Text(item.title).font(.headline)
        Spacer()
        if item.due { Label("Due", systemImage: "bell.fill").font(.subheadline) }
      }
      Text(item.kind.capitalized + " · " + timestamp(item.at)).font(.subheadline)
      if item.repeat != "none" {
        Text(item.repeat.capitalized + (item.condition == "always" ? "" : " · " + item.condition))
          .font(.footnote)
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
    Button { cancellation = item } label: {
      Image(systemName: "trash")
    }.accessibilityLabel("Cancel " + item.title)
  }

  @ViewBuilder private func timeline(_ snapshot: HomeAgenda) -> some View {
    Picker("Calendar view", selection: $history) {
      Text("Agenda").tag(false)
      Text("Activity").tag(true)
    }.pickerStyle(.segmented)
    if history {
      if snapshot.history.isEmpty { Text("No activity yet.") }
      ForEach(snapshot.history.indices, id: \.self) { index in
        let event = snapshot.history[index]
        VStack(alignment: .leading, spacing: 5) {
          Text(event.title).font(.headline)
          Text(event.state.capitalized + " · " + timestamp(event.at)).font(.subheadline)
        }
      }
    } else {
      if snapshot.items.isEmpty { Text("No upcoming schedules.") }
      ForEach(snapshot.items) { item in row(item) }
    }
  }

  var body: some View {
    VStack(spacing: 12) {
      HStack(spacing: 12) {
        Button(adding ? "Cancel" : "Done") {
          if adding { adding = false; notice = ""; draft = ScheduleDraft() }
          else { clear(); dismiss() }
        }.frame(minHeight: 44)
        Spacer()
        if pending != nil && !polling { ProgressView() }
        if !adding {
          Button { send() } label: {
            Image(systemName: "arrow.clockwise").frame(width: 44, height: 44)
          }.accessibilityLabel("Refresh Calendar").disabled(pending != nil && !polling)
          if agenda != nil {
            Button { adding = true; draft = ScheduleDraft(); history = false; notice = "" } label: {
              Image(systemName: "plus").frame(width: 44, height: 44)
            }.accessibilityLabel("New schedule").disabled(pending != nil && !polling)
          }
        }
      }.buttonStyle(.plain)
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 16) {
          Text(adding ? "New schedule" : "Calendar").font(.largeTitle.bold())
          if !notice.isEmpty { Text(notice).accessibilityIdentifier("calendarNotice") }
          if let agenda {
            if adding { editor } else { timeline(agenda) }
          }
        }.disabled(pending != nil && !polling)
      }.scrollDismissesKeyboard(.interactively)
    }
    .padding(20).background(style.color(\.panel)).foregroundStyle(ink).tint(ink)
    .preferredColorScheme(style.name == "Daylight" ? .light : .dark)
    .confirmationDialog(
      "Cancel “" + (cancellation?.title ?? "") + "” and all future occurrences?",
      isPresented: Binding(get: { cancellation != nil }, set: { if !$0 { cancellation = nil } }),
      titleVisibility: .visible, presenting: cancellation
    ) { item in
      Button("Cancel schedule", role: .destructive) { act("cancel", on: item) }
      Button("Keep schedule", role: .cancel) {}
    }
    .onChange(of: phase, initial: true) {
      clear()
      if phase == .active { send() }
    }
    .onDisappear { clear() }
    .task {
      while !Task.isCancelled {
        do { try await Task.sleep(for: .seconds(15)) } catch { return }
        if agenda != nil { send(quiet: true) }
      }
    }
  }
}
