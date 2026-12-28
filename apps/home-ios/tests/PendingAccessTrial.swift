import SwiftUI

// Substitute the copied app's entry point only on the disposable simulator.
// Hold even a successful response after revocation. Cancellation alone is
// insufficient if a late result can repopulate the panel.
private actor FakeOwner {
  let until = Int64(Date().timeIntervalSince1970 * 1000) + 3_600_000
  // The owner is just before midnight at month end. The phone may have
  // a different clock, so advancing a Date() on the phone cannot pass.
  let boundary = Int64(Calendar.current.dateInterval(of: .month, for: Date())!.end.timeIntervalSince1970 * 1000)
  var snoozed = false
  func timer(_ packet: [String: Any]) -> HomeAgenda {
    let occurrence = boundary - 1_500_000
    if packet["op"] as? String != "list" {
      precondition(!snoozed && packet["op"] as? String == "snooze")
      precondition(packet["seconds"] as? Int == 600 && packet["at"] == nil)
      precondition(packet["id"] as? String == "timer" && packet["revision"] as? Int64 == 2)
      precondition(packet["occurrence"] as? Int64 == occurrence)
      snoozed = true
    }
    let item = HomeAgenda.Item(
      id: "timer", title: "Garden timer", kind: "reminder", condition: "always",
      missed: "latest", at: snoozed ? boundary + 300_000 : occurrence + 600_000,
      occurrence: occurrence, revision: snoozed ? 3 : 2, timerSeconds: 60,
      due: !snoozed, repeat: "none")
    return HomeAgenda(items: [item], history: [])
  }

  // This fixture has no network or notification access. Only a successful
  // list response can replace the countdown with Home's due state.
  var deadline: Int64?
  var deadlineReads = 0
  let interruptRetry = CommandLine.arguments.contains("--resume-retry")
  var heldRead: Int { interruptRetry ? 2 : 1 }
  func deadlineRead(_ packet: [String: Any]) async throws -> HomeAgenda? {
    precondition(packet["op"] as? String == "list" && packet.count == 1)
    let now = Int64(Date().timeIntervalSince1970 * 1000)
    let manual = CommandLine.arguments.contains("--manual-refresh")
    let crossing = manual || CommandLine.arguments.contains("--crossed-poll")
    let held = CommandLine.arguments.contains("--held-deadline")
    let replacement = held && CommandLine.arguments.contains("--replace-refresh")
    // A timer appears on Home while the phone is away. On return, lose
    // the initial deadline read and interrupt its retry with a review or refresh.
    if interruptRetry && !opened {
      opened = true
      return HomeAgenda(items: [], history: [])
    }
    let finalRead = replacement || interruptRetry ? 3 : 2
    let seconds = held ? 2 : (manual ? 7 : (crossing ? 18 : 4))
    let first = deadline == nil
    if first { deadline = now + Int64(seconds) * 1000 }
    let at = deadline!
    if now >= at || (crossing && !first) {
      deadlineReads += 1
      precondition(deadlineReads <= finalRead)
      if held && deadlineReads == heldRead {
        // Only a superseding action can unblock this automatic read.
        try await Task.sleep(for: .seconds(30))
        preconditionFailure("The pending deadline read was never cancelled")
      }
      if replacement && deadlineReads == 2 {
        precondition(now > at + 1000)
        throw URLError(.timedOut)
      }
      if deadlineReads == 1 && crossing {
        // A manual refresh or 15-second poll crosses the deadline.
        precondition(now < at)
        try await Task.sleep(for: .milliseconds(at - now + 1000))
        throw URLError(.timedOut)
      }
      if deadlineReads == 1 && CommandLine.arguments.contains("--second-reminder") {
        try await Task.sleep(for: .seconds(15))
        throw URLError(.timedOut)
      }
      if (deadlineReads == 1 && !CommandLine.arguments.contains("--pending")) ||
        CommandLine.arguments.contains("--twice") {
        throw URLError(.networkConnectionLost)
      }
      if deadlineReads == finalRead {
        if CommandLine.arguments.contains("--denied") { return nil }
        if CommandLine.arguments.contains("--removed") { return HomeAgenda(items: [], history: []) }
      }
    }
    let item = HomeAgenda.Item(
      id: "short", title: "Garden timer", kind: "reminder", condition: "always",
      missed: "latest", at: at, occurrence: at, revision: 0, timerSeconds: seconds,
      due: deadlineReads == finalRead, repeat: "none")
    var items = [item]
    if CommandLine.arguments.contains("--second-reminder") {
      items.append(HomeAgenda.Item(
        id: "later", title: "Water fern", kind: "reminder", condition: "always",
        missed: "latest", at: at + 10_000, occurrence: at + 10_000, revision: 0, timerSeconds: nil,
        due: deadlineReads == finalRead, repeat: "none"))
    }
    return HomeAgenda(items: items, history: [])
  }

  // The first read opens the panel. Hold the manual refresh until a
  // separate permission check can observe withdrawal of this grant.
  var opened = false
  var updated = false
  func holdRefresh(_ op: String?, expected: String) async {
    if CommandLine.arguments.contains("--held-refresh") {
      precondition(op == expected)
      if opened { await delayed() }
      opened = true
    }
  }

  var revoked = false
  var attempts = 0
  var heldReply: CheckedContinuation<Void, Never>?
  func holdReply() async {
    if CommandLine.arguments.contains("--late-access") {
      await withCheckedContinuation { heldReply = $0 }
    } else { try? await Task.sleep(for: .seconds(35)) }
  }
  func releaseEarlierReply() async {
    // The original response arrives while this permission read is
    // still in flight. Only the latter has seen the change.
    guard let heldReply else { return }
    self.heldReply = nil
    heldReply.resume()
    try? await Task.sleep(for: .seconds(1))
  }
  func delayed() async {
    attempts += 1
    precondition(attempts == 1)
    revoked = true
    await holdReply()
  }
  func calendar(_ packet: [String: Any]) async throws -> HomeAgenda? {
    if CommandLine.arguments.contains("--deadline") {
      if CommandLine.arguments.contains("--stale-stop"), packet["op"] as? String == "cancel" {
        // Home advanced the revision when this timer became due. The phone
        // still has the older countdown because its deadline read is held.
        precondition(deadlineReads == heldRead && attempts == 0)
        precondition(packet["id"] as? String == "short" && packet["revision"] as? Int64 == 0)
        attempts += 1
        throw CalendarIssue(error: "The schedule changed. Refresh and try again.")
      }
      let snapshot = try await deadlineRead(packet)
      if deadlineReads == 1 && CommandLine.arguments.contains("--pending") {
        try await Task.sleep(for: .milliseconds(1100))
      }
      return snapshot
    }
    if CommandLine.arguments.contains("--month-end") { return timer(packet) }
    if revoked {
      precondition(packet["op"] as? String == "list")
      await releaseEarlierReply()
      return nil
    }
    await holdRefresh(packet["op"] as? String, expected: "list")
    if packet["op"] as? String != "list" {
      precondition(packet["op"] as? String == "complete")
      await delayed()
    }
    let item = HomeAgenda.Item(
      id: "1", title: "Calendar secret", kind: "task", condition: "always",
      missed: "latest", at: 1, occurrence: 1, revision: 1, timerSeconds: nil, due: true,
      repeat: "none")
    return HomeAgenda(items: [item], history: [])
  }
  func smart(_ packet: [String: Any], expiry: Date?) async throws -> SharedDevices? {
    if CommandLine.arguments.contains("--manual-temperature") {
      let op = packet["op"] as? String
      if op == "temperature" {
        precondition(!updated && packet["revision"] as? String == "original")
        precondition(expiry == Date(timeIntervalSince1970: Double(until) / 1000))
        precondition(packet["id"] as? String == "climate.hall" && packet["target"] as? Double == 69.5)
        updated = true
      } else { precondition(op == "refresh" || op == "status") }
      let zone = SharedDevices.Thermostat(id: "climate.hall", name: "Hall", state: "heat", unit: "°F",
        current: 64, target: updated ? 69.5 : 65, min: 60, max: 75, step: 0.01,
        adjustable: true, failed: false)
      return SharedDevices(revision: updated ? "changed" : "original", until: until, connected: true,
        lights: [], thermostats: [zone], failedIds: [], applied: op == "temperature" ? 1 : 0)
    }
    if packet["op"] as? String == "setLight" {
      precondition(expiry == Date(timeIntervalSince1970: Double(until) / 1000))
    } else {
      precondition(expiry == nil)
    }
    if packet["op"] as? String == "status" { await releaseEarlierReply() }
    if revoked {
      precondition(packet["op"] as? String == "status")
      return nil
    }
    if CommandLine.arguments.contains("--changed-refresh") {
      if packet["op"] as? String == "status" {
        precondition(opened)
        updated = true
      } else {
        precondition(packet["op"] as? String == "refresh")
        if opened {
          try await Task.sleep(for: .seconds(17))
          precondition(updated)
        }
        opened = true
      }
    }
    await holdRefresh(packet["op"] as? String, expected: "refresh")
    if packet["op"] as? String == "setLight" { await delayed() }
    return SharedDevices(
      revision: updated ? "2" : "1", until: until, connected: true,
      lights: [SharedDevices.Lamp(id: "1", name: "Study", state: updated ? "on" : "off", failed: false)],
      thermostats: [], failedIds: [], applied: 0)
  }
  func reviewTimer() async -> TimerReview? {
    if CommandLine.arguments.contains("--held-deadline") {
      precondition(deadlineReads == heldRead)
      if CommandLine.arguments.contains("--cancel-pending") {
        try? await Task.sleep(for: .seconds(30))
      }
      return TimerReview(seconds: 3600)
    }
    await delayed()
    return TimerReview(seconds: 3600)
  }
  func reviewLight(expiry: Date) async -> ApplianceReview? {
    precondition(expiry == Date(timeIntervalSince1970: Double(until) / 1000))
    if CommandLine.arguments.contains("--changed-review") {
      updated = true
      await holdReply()
    } else { await delayed() }
    return ApplianceReview(kind: .light, id: "1", revision: "1", on: true, unit: nil, target: nil)
  }
}
private struct FixtureVisits: View {
  @StateObject private var visits = VisitExchange(
    read: { [] }, write: { _ in fatalError() },
    meetingPost: { _ in try await Task.sleep(for: .seconds(40)); throw VisitFailure.stopped })
  var body: some View {
    Button("Review test invitation") {
      let file = [
        "origin": "https://meet.example", "token": String(repeating: "a", count: 64),
        "signingKey": String(repeating: "b", count: 64),
        "peerKey": String(repeating: "c", count: 64)
      ]
      let data = try! JSONSerialization.data(withJSONObject: file, options: .withoutEscapingSlashes)
      try! visits.reviewProfile(data, for: visits.visitID)
    }
    .modifier(VisitPresenter(visits: visits))
    .onAppear { visits.foreground(true) }
  }
}
@main
struct PendingAccessTrial: App {
  private let owner = FakeOwner()
  @StateObject private var filesDue = CalendarDueCount()
  var body: some Scene {
    WindowGroup {
      if CommandLine.arguments.contains("--visit-wait") {
        FixtureVisits()
      } else if CommandLine.arguments.contains("--preview") {
        FilePreview(style: .night) { recheck in
          if recheck { throw PreviewIssue.permission }
          return try PhonePreview.decode(Data(#"{"text":"Private excerpt","truncated":true}"#.utf8))
        }.onAppear {
          let format = UIGraphicsImageRendererFormat()
          format.scale = 1
          let data = UIGraphicsImageRenderer(size: CGSize(width: 2,height: 2), format: format)
            .pngData { $0.fill(CGRect(x: 0,y: 0,width: 2,height: 2)) }
          func payload(_ width: Int, mime: String = "png") -> Data {
            try! JSONSerialization.data(withJSONObject: [
              "image":"data:image/" + mime + ";base64," + data.base64EncodedString(),
              "pixelWidth": width, "pixelHeight":2
            ])
          }
          precondition((try? PhonePreview.decode(payload(2))) != nil)
          precondition((try? PhonePreview.decode(payload(3))) == nil)
          precondition((try? PhonePreview.decode(payload(2, mime:"jpeg"))) == nil)
          func textPayload(_ text: String) -> Data {
            try! JSONSerialization.data(withJSONObject: ["text": text, "truncated": false])
          }
          let full = String(repeating: "x", count: 4096)
          precondition((try? PhonePreview.decode(textPayload(full))) != nil)
          precondition((try? PhonePreview.decode(textPayload(full + "x"))) == nil)
          precondition((try? PhonePreview.decode(textPayload(String(repeating: "🌱", count: 2049)))) == nil)
          precondition((try? PhonePreview.decode(Data(count: PhonePreview.limit + 1))) == nil)
          precondition((try? PhonePreview.decode(Data(#"{"text":"wrong","truncated":0}"#.utf8))) == nil)
        }
      } else if CommandLine.arguments.contains("--note-copy") {
        let note = "First line\n\nRésumé 🌱\nLast line"
        NoteReading(title: "Garden", text: note, style: .night, validate: {
          !CommandLine.arguments.contains("--note-revoked")
        }).onAppear {
          precondition(NoteCopy(note).bytes == Data(note.utf8))
          precondition(NoteCopy.filename("../.\u{202e}/") == "Note.txt")
          precondition(NoteCopy.filename("Day/night: saved") == "Day night saved.txt")
        }
      } else if CommandLine.arguments.contains("--smart") {
        PairedSmartHome(
          style: .night, request: { try await owner.smart($0, expiry: $1) },
          review: { _, _, expiry in await owner.reviewLight(expiry: expiry) })
      } else {
        PairedCalendar(
          style: .night, filesDue: filesDue, request: { try await owner.calendar($0) },
          review: { _ in await owner.reviewTimer() })
      }
    }
  }
}
