import SwiftUI

// Substitute the copied app's entry point only on the disposable simulator.
// Hold even a successful response after revocation. Cancellation alone is
// insufficient if a late result can repopulate the panel.
private actor FakeOwner {
  let until = Int64(Date().timeIntervalSince1970 * 1000) + 3_600_000
  var revoked = false
  var attempts = 0
  func delayed() async {
    attempts += 1
    precondition(attempts == 1)
    revoked = true
    try? await Task.sleep(for: .seconds(35))
  }
  func calendar(_ packet: [String: Any]) async throws -> HomeAgenda? {
    if revoked {
      precondition(packet["op"] as? String == "list")
      return nil
    }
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
  func smart(_ packet: [String: Any]) async throws -> SharedDevices? {
    if revoked {
      precondition(packet["op"] as? String == "status")
      return nil
    }
    if packet["op"] as? String == "setLight" { await delayed() }
    return SharedDevices(
      revision: "1", until: until, connected: true,
      lights: [SharedDevices.Lamp(id: "1", name: "Study", state: "off", failed: false)],
      thermostats: [], failedIds: [], applied: 0)
  }
  func reviewTimer() async -> TimerReview? {
    await delayed()
    return TimerReview(seconds: 3600)
  }
  func reviewLight() async -> ApplianceReview? {
    await delayed()
    return ApplianceReview(kind: .light, id: "1", revision: "1", on: true, unit: nil, target: nil)
  }
}
@main
struct PendingAccessTrial: App {
  private let owner = FakeOwner()
  var body: some Scene {
    WindowGroup {
      if CommandLine.arguments.contains("--smart") {
        PairedSmartHome(
          style: .night, request: { try await owner.smart($0) },
          review: { _, _ in await owner.reviewLight() })
      } else {
        PairedCalendar(
          style: .night, request: { try await owner.calendar($0) },
          review: { _ in await owner.reviewTimer() })
      }
    }
  }
}
