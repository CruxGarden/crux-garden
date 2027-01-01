import Foundation

enum SmartHomeIssue: Error { case stale }

struct SharedDevices: Decodable {
  struct Lamp: Decodable, Identifiable {
    let id, name, state: String
    let failed: Bool
    var available: Bool { state == "on" || state == "off" }
    // Home resolves "Hall", "Hall light" and "Hall lamp" as one spoken name.
    var requestName: String {
      var words = name.lowercased().split(whereSeparator: { $0.isWhitespace })
      if words.last == "light" || words.last == "lamp" { words.removeLast() }
      return words.joined(separator: " ")
    }
    func reviewable(in lights: [Lamp]) -> Bool {
      let key = requestName
      return available && !key.isEmpty && !lights.contains { $0.id == name.lowercased() }
        && lights.filter { $0.requestName == key }.count == 1
    }
  }

  struct Thermostat: Decodable, Identifiable {
    let id, name, state, unit: String
    let current, target, min, max, step: Double?
    let adjustable, failed: Bool

    func reading(_ value: Double?) -> String {
      guard let value, unit == "°C" || unit == "°F" else { return "Unavailable" }
      // Keep fine device steps visible on the Set button and the receipt.
      return value.formatted(.number.precision(.fractionLength(0...15))) + unit
    }

    // Home can report a target between steps. That observation remains
    // editable, but each proposed change must land on Home's scale.
    var editable: Bool {
      guard adjustable, state == "heat" || state == "cool", unit == "°C" || unit == "°F",
        let min, let max, let step, let target, min.isFinite, max.isFinite, step.isFinite,
        min < max, step > 0, step <= max - min else { return false }
      return (min...max).contains(target)
    }

    private func position(_ value: Double) -> Double? {
      guard editable, let min, let max, let step, (min...max).contains(value) else { return nil }
      let steps = (value - min) / step
      // Match the owner's safe integer and step tolerance checks.
      guard steps.rounded() <= 9_007_199_254_740_991 else { return nil }
      return abs(steps - steps.rounded()) <= 1e-7 ? steps.rounded() : steps
    }

    func permits(_ value: Double) -> Bool {
      guard let steps = position(value) else { return false }
      return steps == steps.rounded()
    }

    func manualTarget(_ text: String) -> Double? {
      // Check the whole entry. Dropping a localized separator could turn
      // a rejected 2.5 into a valid 25.
      var normalized = ""
      for scalar in text.unicodeScalars {
        switch scalar {
        case ".", ",", "٫": normalized.append(".")
        case "-", "−": normalized.append("-")
        case "+": normalized.append("+")
        default:
          guard scalar.properties.numericType == .decimal,
            let digit = scalar.properties.numericValue else { return nil }
          normalized += String(Int(digit))
        }
      }
      guard let value = Double(normalized), permits(value) else { return nil }
      return value
    }

    func adjacentTarget(from value: Double, raising: Bool) -> Double? {
      guard let steps = position(value), let min, let step,
        let base = Decimal(string: String(min)), let increment = Decimal(string: String(step))
      else { return nil }
      let next = raising ? steps.rounded(.down) + 1 : steps.rounded(.up) - 1
      // Anchor every tap to the minimum. Adding 0.1 repeatedly can drift
      // past a valid maximum and disable the final step.
      let exact = base + Decimal(Int64(next)) * increment
      guard let target = Double(exact.description), permits(target),
        raising ? target > value : target < value else { return nil }
      return target
    }
  }

  var locations: [String: String]?
  let revision: String
  let until: Int64
  let connected: Bool
  let lights: [Lamp]
  let thermostats: [Thermostat]
  let failedIds: [String]
  let applied: Int
  var expiry: Date { Date(timeIntervalSince1970: Double(until) / 1000) }

  // Every completed control request advances Home's revision, even if a
  // lamp did not respond. A write never replaces or renews the grant.
  func followsWrite(from reviewed: SharedDevices) -> Bool {
    until == reviewed.until && !revision.isEmpty && revision != reviewed.revision
  }

  // A repeated ID cannot identify a single control or an observed result.
  var distinctDevices: Bool {
    let ids = lights.map(\.id) + thermostats.map(\.id)
    return !ids.contains { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
      && Set(ids).count == ids.count
  }

  // Friendly names can repeat. Use the shared entity ID whenever the
  // label could also identify another control in this snapshot.
  func displayName(id: String, name: String) -> String {
    let title = name.trimmingCharacters(in: .whitespacesAndNewlines)
    let key = title.lowercased()
    func conflicts(_ other: String, _ label: String) -> Bool {
      other != id && (other == key || label.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == key)
    }
    if title.isEmpty || lights.contains(where: { conflicts($0.id, $0.name) })
      || thermostats.contains(where: { conflicts($0.id, $0.name) }) { return id }
    return title
  }

  // A failed manual switch can also mark a row unconfirmed. Only the
  // grant's Evening failure set is retried, and only as a whole.
  var retryNames: [String]? {
    guard distinctDevices, (1...16).contains(failedIds.count),
      Set(failedIds).count == failedIds.count else { return nil }
    var names: [String] = []
    for id in failedIds {
      let matches = lights.filter { $0.id == id }
      guard matches.count == 1, let lamp = matches.first, lamp.failed, lamp.available else { return nil }
      names.append(displayName(id: id, name: lamp.name))
    }
    return names
  }

  var canAsk: Bool {
    lights.contains(where: { $0.reviewable(in: lights) }) || thermostats.contains(where: { $0.adjustable })
  }

  var example: String {
    if let lamp = lights.first(where: { $0.reviewable(in: lights) }) {
      let name = lamp.name.trimmingCharacters(in: .whitespacesAndNewlines)
      let suffix = name.lowercased().split(whereSeparator: { $0.isWhitespace }).last
      let light = suffix == "light" || suffix == "lamp" ? name : name + " light"
      return "Turn " + (lamp.state == "on" ? "off" : "on") + " the " + light + "."
    }
    let zone = thermostats.first(where: { $0.adjustable })
    return "Set the temperature to " + (zone?.unit == "°C" ? "21" : "70") + " degrees."
  }
}

// Both a refresh and a write advance Home's revision. A status read
// can see the reviewed snapshot or that result, in either arrival order.
// A different advance means another change intervened.
@MainActor final class ApplianceUpdate {
  private let reviewed: String
  private var advanced: String?
  let writing: Bool

  init(_ reviewed: String, writing: Bool) {
    self.reviewed = reviewed
    self.writing = writing
  }

  func acceptsStatus(_ revision: String) -> Bool {
    revision == reviewed || acceptsAdvance(revision)
  }

  func acceptsAdvance(_ revision: String) -> Bool {
    guard !revision.isEmpty, revision != reviewed else { return false }
    if advanced == nil { advanced = revision }
    return revision == advanced
  }
}

// Only Home connects to Home Assistant. Every change carries the exact
// revision that the user saw when they pressed the action.
enum ApplianceChange {
  case light(String, Bool)
  case temperature(String, Double, String)
  case evening([String])
  case retry([String])

  var packet: [String: Any] {
    switch self {
    case let .light(id, on): return ["op": "setLight", "id": id, "on": on]
    case let .temperature(id, target, _): return ["op": "temperature", "id": id, "target": target]
    case let .evening(ids): return ["op": "evening", "ids": ids]
    case .retry: return ["op": "retry"]
    }
  }

  // A nil receipt discards the snapshot. Its retry controls could otherwise
  // target lamps outside the Evening selection the person just made.
  func receipt(_ result: SharedDevices) -> String? {
    let uncertain = "Change unconfirmed. Refresh to check the device."
    guard result.distinctDevices else { return nil }
    switch self {
    case let .light(id, on):
      // Even an unconfirmed individual switch retires its Evening retry.
      guard !result.failedIds.contains(id),
        let lamp = result.lights.first(where: { $0.id == id }) else { return nil }
      guard result.applied == 1, !lamp.failed, lamp.state == (on ? "on" : "off")
      else { return uncertain }
      return "Light verified \(lamp.state)."
    case let .temperature(id, target, unit):
      guard result.applied == 1, unit == "°F" || unit == "°C",
        let zone = result.thermostats.first(where: { $0.id == id }),
        !zone.failed, zone.unit == unit, let observed = zone.target, abs(observed - target) < 1e-7
      else { return uncertain }
      return "Target verified at \(zone.reading(observed))."
    case let .evening(ids), let .retry(ids):
      let failures = Set(result.failedIds)
      guard (1...16).contains(ids.count), Set(ids).count == ids.count,
        failures.count == result.failedIds.count, failures.isSubset(of: ids),
        result.applied == ids.count - failures.count,
        ids.allSatisfy({ id in
          let lamps = result.lights.filter { $0.id == id }
          guard lamps.count == 1, let lamp = lamps.first else { return false }
          return failures.contains(id) ? lamp.failed : !lamp.failed && lamp.state == "on"
        })
      else { return nil }
      return "\(result.applied) verified. \(result.failedIds.count) unconfirmed."
    }
  }
}

struct ApplianceReview: Decodable {
  enum Kind: String, Decodable { case light, temperature }
  let kind: Kind
  let id, revision: String
  let on: Bool?
  let unit: String?
  let target: Double?

  struct Confirmation {
    let question, current, label: String
    let change: ApplianceChange
  }

  // Never trust a display name from a transcript or a response. A change
  // must identify exactly one visible device with an unambiguous name.
  private func unique<T: Identifiable>(_ rows: [T], name: KeyPath<T, String>) -> T?
    where T.ID == String {
    let matches = rows.filter { $0.id == id }
    guard matches.count == 1, let row = matches.first else { return nil }
    let normalized = { (item: T) in
      item[keyPath: name].lowercased().split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
    }
    let label = normalized(row)
    guard !label.isEmpty, !rows.contains(where: { $0.id != id && normalized($0) == label })
    else { return nil }
    return row
  }

  func match(_ snapshot: SharedDevices) -> Confirmation? {
    guard snapshot.connected, snapshot.expiry > Date(), !revision.isEmpty,
      snapshot.revision == revision, !id.isEmpty else { return nil }
    switch kind {
    case .light:
      guard let on, target == nil, unit == nil,
        let lamp = unique(snapshot.lights, name: \.name), lamp.reviewable(in: snapshot.lights) else { return nil }
      let title = snapshot.displayName(id: lamp.id, name: lamp.name)
      let state = on ? "On" : "Off"
      return Confirmation(
        question: "Turn " + title + " " + state.lowercased() + "?",
        current: "Currently " + lamp.state.capitalized,
        label: "Confirm " + title + " " + state,
        change: .light(lamp.id, on))
    case .temperature:
      guard on == nil, let target, let unit,
        let zone = unique(snapshot.thermostats, name: \.name),
        zone.unit == unit, zone.permits(target) else { return nil }
      let title = snapshot.displayName(id: zone.id, name: zone.name)
      return Confirmation(
        question: "Set " + title + " to " + zone.reading(target) + "?",
        current: "Current target " + zone.reading(zone.target),
        label: "Confirm " + title + " " + zone.reading(target),
        change: .temperature(zone.id, target, unit))
    }
  }
}

#if os(iOS)
import SwiftUI

struct PairedSmartHome: View {
  let style: LightingStyle
  let panel: PanelOwner
  var startWithGyro = false
  @State private var didChooseStart = false
  let request: ([String: Any], Date?) async throws -> SharedDevices?
  let review: (String, String, Date) async throws -> ApplianceReview?
  @StateObject private var speech = GyroSpeech()
  @State private var asking = false
  @State private var gyroReview = GyroReview<ApplianceReview>()
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var phase
  @State private var devices: SharedDevices?
  @State private var targets: [String: Double] = [:]
  @State private var entering: String?
  @State private var entry = ""
  @State private var evening: Set<String> = []
  @State private var notice = ""
  @State private var pending: Task<Void, Never>?
  @State private var polling = false
  @State private var update: ApplianceUpdate?
  @State private var accessCheck = PendingAccessCheck()
  private var busy: Bool { pending != nil && !polling }
  private var ink: Color { style.color(\.ink) }
  private let denied = "In Home, open Devices and allow Smart Home for this phone."

  private func closeRequest() {
    if gyroReview.pending != nil {
      accessCheck.cancel()
      pending?.cancel()
      pending = nil
    }
    gyroReview.cancel()
    asking = false
    speech.reset()
  }

  private func clear(_ message: String = "") {
    panel.route.clear()
    accessCheck.cancel()
    closeRequest()
    pending?.cancel()
    pending = nil
    polling = false
    update = nil
    devices = nil
    targets = [:]
    entering = nil
    entry = ""
    evening = []
    notice = message
  }

  // Revision IDs cannot tell us which response is newer. Hide the
  // conflicting controls and read status once without replaying a change.
  private func recheckStatus() {
    clear("Devices changed. Checking Smart Home…")
    send(poll: true)
  }

  private func send(_ change: ApplianceChange? = nil, revision: String? = nil, poll: Bool = false) {
    guard phase == .active, !busy, !(poll && polling) else { return }
    var packet: [String: Any] = ["op": poll ? "status" : "refresh"]
    var expiry: Date?
    if let change {
      guard let devices, devices.revision == revision, devices.expiry > Date() else {
        clear("Access changed. Refresh Smart Home to review the devices.")
        return
      }
      packet = change.packet
      packet["revision"] = devices.revision
      if let id = packet["id"] as? String { packet["address"] = devices.locations?[id] }
      expiry = devices.expiry
    }
    // A foreground request can supersede a status read, never another write.
    accessCheck.cancel()
    pending?.cancel()
    polling = poll
    update = poll ? nil : devices.map { ApplianceUpdate($0.revision, writing: change != nil) }
    if !poll { closeRequest(); notice = "" }
    pending = Task { @MainActor in
      defer {
        if !Task.isCancelled {
          pending = nil
          polling = false
          update = nil
        }
      }
      do {
        guard !Task.isCancelled else { return }
        let response = try await request(packet, expiry)
        guard !Task.isCancelled else { return }
        guard let response, response.connected, !response.revision.isEmpty,
          response.expiry > Date()
        else {
          clear(change == nil ? denied : "Change unconfirmed. " + denied)
          return
        }
        guard response.distinctDevices else { throw SmartHomeIssue.stale }
        // A replacement grant has its own permission checks.
        if response.until != devices?.until {
          accessCheck.cancel()
        } else if let update, !update.writing, !update.acceptsAdvance(response.revision) {
          recheckStatus()
          return
        }
        if response.revision != devices?.revision || response.until != devices?.until || !poll {
          closeRequest()
          targets = [:]
          entering = nil
          entry = ""
          evening = []
          if let change {
            guard let reviewed = devices, response.followsWrite(from: reviewed),
              update?.acceptsAdvance(response.revision) == true,
              let receipt = change.receipt(response) else {
              clear("Change unconfirmed. Refresh to check the device.")
              return
            }
            notice = receipt
          } else {
            notice = poll ? "Devices changed. Review the new settings." : ""
          }
        }
        devices = response
        if startWithGyro && !didChooseStart {
          didChooseStart = true
          asking = response.canAsk
        }
      } catch {
        guard !Task.isCancelled else { return }
        if error is SmartHomeIssue {
          clear("Controls changed. Refresh Smart Home and review the settings before trying again.")
        } else {
          // The write may have arrived. Clear the stale controls and only
          // offer a fresh read. No action is queued or replayed.
          clear(change == nil
            ? "Home is unavailable. Check your connection and refresh."
            : "Change unconfirmed. Refresh to check the device.")
        }
      }
    }
  }

  // A review can only return a proposed setting. Even a valid response
  // must pass through the separate confirmation button below.
  private func requestReview(_ snapshot: SharedDevices) {
    let words = speech.text
    guard phase == .active, !busy, asking, !speech.active, gyroReview.offer == nil, words.utf16.count <= 240,
      !words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
      snapshot.expiry > Date(), devices?.revision == snapshot.revision
    else { return }
    notice = ""
    accessCheck.cancel()
    pending?.cancel()
    polling = false
    let ticket = gyroReview.begin()
    pending = Task { @MainActor in
      var accepted: ApplianceReview?
      defer {
        gyroReview.finish(ticket, with: accepted)
        if !Task.isCancelled { pending = nil }
      }
      guard !Task.isCancelled, gyroReview.pending == ticket, phase == .active, asking,
        snapshot.expiry > Date(), devices?.revision == snapshot.revision else { return }
      do {
        let result = try await review(words, snapshot.revision, snapshot.expiry)
        guard !Task.isCancelled, gyroReview.pending == ticket, asking else { return }
        guard let result else { clear(denied); return }
        guard let devices, result.revision == snapshot.revision, result.match(devices) != nil
        else { clear("Refresh Smart Home to review the latest settings."); return }
        accepted = result
      } catch {
        guard !Task.isCancelled else { return }
        if error is SmartHomeIssue {
          notice = "Check the device name and request, or refresh Smart Home."
        } else { clear("Home is unavailable. Refresh to check your connection.") }
      }
    }
  }

  private func gyro(_ snapshot: SharedDevices) -> some View {
    VStack(alignment: .leading, spacing: 12) {
      if gyroReview.pending != nil {
        Text("Reviewing with Home…")
        Button("Cancel") { closeRequest() }
      } else if let offer = gyroReview.offer, let confirmation = offer.value.match(snapshot) {
        Text(confirmation.question).font(.headline)
        Text(confirmation.current)
        HStack {
          Button("Confirm") {
            guard phase == .active, asking, !busy, let proposal = gyroReview.confirm(offer) else { return }
            guard let current = devices, let checked = proposal.match(current),
              checked.label == confirmation.label else {
              clear("Refresh Smart Home to review the latest settings.")
              return
            }
            send(checked.change, revision: proposal.revision)
          }.accessibilityLabel(confirmation.label)
          Button("Cancel") { closeRequest() }
        }
      } else {
        GyroRequestEditor(
          style: style, speech: speech, prompt: "Smart Home request",
          example: snapshot.example,
          speak: {
            guard phase == .active, asking, !busy, gyroReview.offer == nil, snapshot.expiry > Date(),
              devices?.revision == snapshot.revision else { return }
            speech.start()
          },
          review: { requestReview(snapshot) }, cancel: closeRequest)
      }
    }.buttonStyle(PlasmaButton(style: style)).padding(16)
      .background(style.color(\.field), in: RoundedRectangle(cornerRadius: 20))
  }

  private func targetEntry(_ zone: SharedDevices.Thermostat, title: String, revision: String) -> some View {
    let value = zone.manualTarget(entry)
    return VStack(alignment: .leading, spacing: 10) {
      Text("Choose " + zone.reading(zone.min) + " to " + zone.reading(zone.max)
        + " in " + zone.reading(zone.step) + " steps.")
        .font(.footnote).foregroundStyle(style.color(\.quiet))
      PlasmaInput("New target in " + zone.unit, text: $entry, style: style)
        .keyboardType(.numbersAndPunctuation).autocorrectionDisabled().submitLabel(.done)
      HStack {
        Button(value.map { "Set " + zone.reading($0) } ?? "Set target") {
          guard entering == zone.id, let value, value == zone.manualTarget(entry) else { return }
          send(.temperature(zone.id, value, zone.unit), revision: revision)
        }.disabled(value == nil || value == zone.target).accessibilityValue(title)
        Button("Cancel") { entering = nil; entry = "" }
      }.buttonStyle(PlasmaButton(style: style))
    }
  }

  private func thermostat(_ zone: SharedDevices.Thermostat, title: String, revision: String) -> some View {
    VStack(alignment: .leading, spacing: 10) {
      Text(title).font(.headline)
      Text(zone.state.replacingOccurrences(of: "_", with: " ").capitalized
        + " · Current " + zone.reading(zone.current)).font(.subheadline).foregroundStyle(style.color(\.quiet))
      Text("Target " + zone.reading(zone.target))
      if zone.failed { Text("Target unconfirmed. Refresh to check.").font(.footnote).foregroundStyle(style.color(\.quiet)) }
      if zone.editable && entering == zone.id {
        targetEntry(zone, title: title, revision: revision)
      } else if let target = zone.target, zone.editable {
        let draft = targets[zone.id] ?? target
        let lower = zone.adjacentTarget(from: draft, raising: false)
        let higher = zone.adjacentTarget(from: draft, raising: true)
        HStack {
          Button { if let lower { targets[zone.id] = lower } } label: { Image(systemName: "minus") }
            .accessibilityLabel("Lower " + title).disabled(lower == nil)
          Button("Set " + zone.reading(draft)) {
            send(.temperature(zone.id, draft, zone.unit), revision: revision)
          }.disabled(draft == target || !zone.permits(draft))
            .accessibilityValue(title)
          Button { if let higher { targets[zone.id] = higher } } label: { Image(systemName: "plus") }
            .accessibilityLabel("Raise " + title).disabled(higher == nil)
        }.buttonStyle(PlasmaButton(style: style))
        Button("Enter target") { entry = ""; entering = zone.id }
          .accessibilityLabel("Enter target for " + title)
          .buttonStyle(PlasmaButton(style: style, compact: true))
      } else {
        Text("Read only").font(.footnote).foregroundStyle(style.color(\.quiet))
      }
    }
    .padding(16).frame(maxWidth: .infinity, alignment: .leading)
    .background(style.color(\.field), in: RoundedRectangle(cornerRadius: 20))
  }

  private func light(_ lamp: SharedDevices.Lamp, title: String, revision: String) -> some View {
    let on = lamp.state == "on"
    let selected = evening.contains(lamp.id)
    return VStack(alignment: .leading, spacing: 10) {
      HStack {
        VStack(alignment: .leading) {
          Text(title).font(.headline)
          Text(lamp.state.capitalized).font(.subheadline).foregroundStyle(style.color(\.quiet))
        }
        Spacer()
        if lamp.available {
          Button(on ? "Turn off" : "Turn on") {
            send(.light(lamp.id, !on), revision: revision)
          }.accessibilityLabel((on ? "Turn off " : "Turn on ") + title)
            .buttonStyle(PlasmaButton(style: style))
        }
      }
      if lamp.failed { Text("Unconfirmed. Refresh to check.").font(.footnote).foregroundStyle(style.color(\.quiet)) }
      Toggle("Include in Evening", isOn: Binding(
        get: { evening.contains(lamp.id) },
        set: { include in
          if include && evening.count < 16 { evening.insert(lamp.id) }
          else { evening.remove(lamp.id) }
        }))
        .accessibilityLabel("Include " + title + " in Evening")
        .disabled(!lamp.available || (!selected && evening.count >= 16))
        .tint(style.color(\.action))
    }.padding(16).background(style.color(\.field), in: RoundedRectangle(cornerRadius: 20))
  }

  @ViewBuilder private func controls(_ snapshot: SharedDevices) -> some View {
    Text("Access until " + snapshot.expiry.formatted(date: .abbreviated, time: .shortened))
      .font(.footnote).foregroundStyle(style.color(\.quiet))
    ForEach(snapshot.thermostats) { zone in
      thermostat(zone, title: snapshot.displayName(id: zone.id, name: zone.name), revision: snapshot.revision)
    }
    ForEach(snapshot.lights) { lamp in
      light(lamp, title: snapshot.displayName(id: lamp.id, name: lamp.name), revision: snapshot.revision)
    }
    if !snapshot.lights.isEmpty {
      Text("Evening turns on selected lights with warm white and 35% brightness where supported.")
        .font(.footnote).foregroundStyle(style.color(\.quiet))
      Button("Run Evening (\(evening.count))") {
        send(.evening(evening.sorted()), revision: snapshot.revision)
      }.buttonStyle(PlasmaButton(style: style)).disabled(evening.isEmpty)
    } else if snapshot.thermostats.isEmpty {
      Text("No shared devices are available.")
    }
    if let names = snapshot.retryNames {
      let summary = "Retry applies Evening to " + names.formatted(.list(type: .and)) + "."
      Text(summary)
      Button("Retry failed lights") {
        send(.retry(snapshot.failedIds), revision: snapshot.revision)
      }.buttonStyle(PlasmaButton(style: style)).accessibilityValue(summary)
    } else if !snapshot.failedIds.isEmpty {
      Text("Refresh Smart Home to check unavailable lights before retrying.")
    }
  }

  var body: some View {
    VStack(spacing: 12) {
      HStack {
        Button { clear(); dismiss() } label: { ToolbarIcon("Done", "xmark") }
        Spacer()
        if busy { ProgressView() }
        if !asking, devices != nil { PanelConversation(panel: panel).disabled(busy) }
        if !asking, devices?.canAsk == true {
          Button { notice = ""; asking = true } label: {
            Text("Ask Gyro").padding(.horizontal, 8)
          }.disabled(busy)
        }
        Button { send() } label: {
          ToolbarIcon("Refresh Smart Home", "arrow.clockwise")
        }.disabled(busy)
      }.buttonStyle(PlasmaButton(style: style, compact: true))
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 16) {
          Text("Smart Home").font(.largeTitle.bold())
          if !notice.isEmpty { Text(notice).accessibilityIdentifier("applianceNotice") }
          if let devices {
            if asking { gyro(devices) }
            controls(devices).disabled(busy)
          }
        }
      }.id(asking).scrollDismissesKeyboard(.interactively)
    }
    .padding(20).background(style.color(\.panel)).foregroundStyle(ink).tint(ink)
    .preferredColorScheme(.dark)
    .onChange(of: phase, initial: true) {
      clear()
      if phase == .active { send() }
    }
    .onDisappear { clear() }
    .task(id: phase == .active ? devices?.until : nil) {
      guard phase == .active, let expiry = devices?.expiry else { return }
      while !Task.isCancelled {
        let remaining = expiry.timeIntervalSinceNow
        if remaining <= 0 {
          clear(update?.writing == true ? "Change unconfirmed. " + denied : denied)
          return
        }
        do { try await Task.sleep(for: .seconds(min(15, remaining))) } catch { return }
        guard !Task.isCancelled, devices?.expiry == expiry else { return }
        guard expiry > Date() else { continue }
        // A manual refresh can stall with the last device names on screen.
        if let pending, !polling {
          let attempt = update
          var recheck = false
          var message = denied
          accessCheck.check(during: pending, current: { self.pending }, allowed: {
            guard let status = try await request(["op": "status"], nil),
              status.connected, !status.revision.isEmpty, status.expiry == expiry,
              expiry > Date() else { return false }
            // A proposal cannot advance the revision. A conflicting refresh
            // can recover with a status read under the same grant.
            let reviewing = gyroReview.pending != nil || gyroReview.offer != nil
            if attempt?.acceptsStatus(status.revision) == false
              || (reviewing && status.revision != devices?.revision) {
              recheck = attempt?.writing == false
              message = "Devices changed. Refresh Smart Home to review the latest settings."
              return false
            }
            return true
          }) {
            if recheck { recheckStatus() }
            else { clear(attempt?.writing == true ? "Change unconfirmed. " + message : message) }
          }
        } else { send(poll: true) }
      }
    }
  }
}
#endif
