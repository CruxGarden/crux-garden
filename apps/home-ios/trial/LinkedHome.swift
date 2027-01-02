import AVFoundation
import CryptoKit
import Network
import Security
import SwiftUI

private struct Link: Codable {
  let address: String
  let pin: String
  let token: String
  let edit: Bool
  let manage: Bool?
  let profileName: String?
  var visitScope: String {
    SHA256.hash(data: Data(("visits:" + token).utf8)).map { String(format: "%02x", $0) }.joined()
  }

  init(_ code: String) throws {
    let fields = code.trimmingCharacters(in: .whitespacesAndNewlines).components(separatedBy: ":")
    guard fields.count == 5, fields[0] == "CG1", IPv4Address(fields[1]) != nil,
      let port = UInt16(fields[2]), port > 0,
      fields[3...].allSatisfy({ $0.count == 64 && $0.allSatisfy(\.isHexDigit) })
    else { throw LinkError.code }
    address = "https://" + fields[1] + ":" + String(port)
    pin = fields[3]
    token = fields[4]
    edit = false
    manage = false
    profileName = nil
  }

  init(_ invitation: Link, _ response: Grant) {
    address = invitation.address
    pin = invitation.pin
    token = response.token
    edit = response.edit
    manage = response.manage
    profileName = response.profileName
  }
  private static var query: [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "garden.crux.home",
      kSecAttrAccount as String: "paired-owner",
    ]
  }
  static func load() -> Link? {
    var data: CFTypeRef?
    var request = query
    request[kSecReturnData as String] = true
    guard SecItemCopyMatching(request as CFDictionary, &data) == errSecSuccess,
      let bytes = data as? Data
    else { return nil }
    return try? JSONDecoder().decode(Link.self, from: bytes)
  }
  static func remove() -> Bool {
    let result = SecItemDelete(query as CFDictionary)
    return result == errSecSuccess || result == errSecItemNotFound
  }
  func store() throws {
    var values = Self.query
    values[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    values[kSecValueData as String] = try JSONEncoder().encode(self)
    guard SecItemAdd(values as CFDictionary, nil) == errSecSuccess else { throw LinkError.storage }
  }
  @MainActor func call<T: Decodable & Sendable>(
    _ path: String, body: [String: Any]? = nil, historyTicket: String? = nil,
    applianceExpiry: Date? = nil, namedLocation: Bool = false, panel: PanelOwner? = nil
  ) async throws -> T {
    try Task.checkCancellation()
    let ticket = panel?.route.begin()
    do {
      let (reply, address): (T, String?) = try await response(
        path, body: body, historyTicket: historyTicket, applianceExpiry: applianceExpiry,
        namedLocation: namedLocation)
      if let ticket, let panel, !Task.isCancelled {
        panel.route.finish(ticket, path: path, address: panel.accepts(reply) ? address : nil)
      }
      return reply
    } catch {
      if let ticket, !Task.isCancelled { panel?.route.finish(ticket, path: path, address: nil) }
      throw error
    }
  }

  private func response<T: Decodable & Sendable>(
    _ path: String, body: [String: Any]?, historyTicket: String?,
    applianceExpiry: Date?, namedLocation: Bool
  ) async throws -> (T, String?) {
    guard let url = URL(string: address + path) else { throw LinkError.code }
    var request = URLRequest(url: url, timeoutInterval: path == "/api/gyro" ? 150 : 18)
    request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
    if let body {
      request.httpMethod = "POST"
      request.httpBody = try JSONSerialization.data(withJSONObject: body)
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      if path == "/api/shelf", edit, manage == true {
        request.setValue(historyTicket ?? "start", forHTTPHeaderField: "X-Home-History")
      }
    }
    if path == "/api/lights", body?["revision"] != nil {
      guard let applianceExpiry, applianceExpiry > Date() else { throw LinkError.access }
    }
    let session = URLSession(
      configuration: .ephemeral, delegate: HomeTrust(pin, applianceExpiry: applianceExpiry), delegateQueue: nil)
    defer { session.invalidateAndCancel() }
    for _ in 0..<1800 {
      try Task.checkCancellation()
      let (bytes, response) = try await session.data(for: request)
      if body == nil, let object = try? JSONSerialization.jsonObject(with: bytes) as? [String: Any],
        object["progress"] != nil
      {
        try await Task.sleep(nanoseconds: 150_000_000)
        continue
      }
      switch (response as? HTTPURLResponse)?.statusCode {
      case 200:
        let value = try JSONDecoder().decode(T.self, from: bytes)
        return (value, (response as? HTTPURLResponse)?.value(forHTTPHeaderField: "X-Home-Location"))
      case 422 where path == "/api/atlas-app": throw BuilderIssue.invalid
      case 409 where path == "/api/atlas-app": throw BuilderIssue.conflict
      case 403 where path == "/api/atlas-app": throw BuilderIssue.permission
      case 400 where path == "/api/agenda", 409 where path == "/api/agenda",
           422 where path == "/api/agenda":
        throw (try? JSONDecoder().decode(CalendarIssue.self, from: bytes))
          ?? CalendarIssue(error: "Check the schedule and try again.")
      case 400 where path == "/api/lights": throw SmartHomeIssue.stale
      case 404 where namedLocation:
        throw LinkError.unavailableAddress
      case 401, 403: throw LinkError.access
      case 409: throw LinkError.conflict
      default: throw LinkError.rejected
      }
    }
    throw LinkError.rejected
  }
}
private struct Grant: Decodable {
  let token: String
  let edit: Bool
  let manage: Bool?
  let profileName: String?
}
private enum LinkError: LocalizedError {
  case code, storage, access, conflict, rejected, unavailableAddress
  var errorDescription: String? {
    switch self {
    case .unavailableAddress: return "This Atlas address is unavailable on this Home."
    case .code: return "Paste the full pairing code from Home."
    case .storage: return "Couldn’t save this device in Keychain. Revoke it in Home."
    case .access: return "This code expired or access was revoked. Pair again from Home."
    case .conflict: return "Files changed. Copy your draft, cancel and refresh before retrying."
    case .rejected: return "Home couldn’t complete this request. Check Files on the desktop."
    }
  }
}
private final class HomeTrust: NSObject, URLSessionTaskDelegate {
  let pin: String
  let applianceExpiry: Date?
  init(_ pin: String, applianceExpiry: Date?) {
    self.pin = pin
    self.applianceExpiry = applianceExpiry
  }
  func urlSession(
    _ session: URLSession, task: URLSessionTask, didReceive challenge: URLAuthenticationChallenge,
    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
  ) {
    urlSession(session, didReceive: challenge, completionHandler: completionHandler)
  }
  func urlSession(
    _ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
  ) {
    guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust,
      let trust = challenge.protectionSpace.serverTrust,
      let leaf = (SecTrustCopyCertificateChain(trust) as? [SecCertificate])?.first,
      SHA256.hash(data: SecCertificateCopyData(leaf) as Data).map({ String(format: "%02x", $0) })
        .joined() == pin
    else {
      completionHandler(.cancelAuthenticationChallenge, nil)
      return
    }
    // The connection can outlast the reviewed grant. Check again before
    // releasing the request, independently of the panel's expiry timer.
    if let applianceExpiry, applianceExpiry <= Date() {
      completionHandler(.cancelAuthenticationChallenge, nil)
      return
    }
    completionHandler(.useCredential, URLCredential(trust: trust))
  }
  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
  ) { completionHandler(nil) }
}

struct AtlasPlace: Decodable {
  struct App: Decodable {
    struct Page: Decodable {
      struct Block: Decodable {
        let type, text: String
        let target: Int?
      }
      let title: String
      let blocks: [Block]
    }
    let pages: [Page]
    let pinned: Bool?
  }
  let home, library, apps, address: String
  let graft: String?
  let exact: Bool?
  let shortcuts: [String]
  let app: App?
}

// A sheet owns one play session. A page link never changes the Atlas location.
struct AppPlayer: View {
  let app: AtlasPlace.App
  let title: String
  let style: LightingStyle
  // Builder previews omit this action. Page content never receives a Home credential.
  var openGyro: ((String) -> Void)?
  @Environment(\.dismiss) private var dismiss
  @State private var index = 0
  @State private var trail: [Int] = []
  @State private var values: [Int: Int] = [:]

  @ViewBuilder private func block(_ row: AtlasPlace.App.Page.Block, _ key: Int) -> some View {
    let value = values[key] ?? 0
    switch row.type {
    case "counter":
      HStack(spacing: 12) {
        Text(verbatim: row.text)
        Spacer()
        Button { values[key] = max(0, value - 1) } label: {
          Image(systemName: "minus").frame(minWidth: 44, minHeight: 44)
        }.accessibilityLabel(Text(verbatim: "Decrease \(row.text)")).disabled(value == 0)
        Text(verbatim: String(value)).monospacedDigit().accessibilityIdentifier("app-counter-\(key)")
        Button { values[key] = min(9999, value + 1) } label: {
          Image(systemName: "plus").frame(minWidth: 44, minHeight: 44)
        }.accessibilityLabel(Text(verbatim: "Increase \(row.text)")).disabled(value == 9999)
      }.buttonStyle(PlasmaButton(style: style, compact: true))
    case "task":
      Toggle(isOn: Binding(get: { value == 1 }, set: { values[key] = $0 ? 1 : 0 })) {
        Text(verbatim: row.text)
      }
    case "link":
      if let target = row.target, app.pages.indices.contains(target) {
        Button {
          if trail.last == target { trail.removeLast() }
          else { trail = Array((trail + [index]).suffix(32)) }
          index = target
        } label: { Text(verbatim: row.text) }.buttonStyle(PlasmaButton(style: style))
      }
    default: Text(verbatim: row.text)
    }
  }
  var body: some View {
    NavigationStack {
      if app.pages.indices.contains(index) {
        let page = app.pages[index]
        ScrollView {
          VStack(alignment: .leading, spacing: 20) {
            Text(verbatim: page.title).font(.title2).accessibilityAddTraits(.isHeader)
            ForEach(page.blocks.indices, id: \.self) { i in
              block(page.blocks[i], index * 100 + i)
            }
          }.frame(maxWidth: .infinity, alignment: .leading).padding()
        }.id(index).navigationTitle(title).navigationBarTitleDisplayMode(.inline)
          .toolbar {
            ToolbarItem(placement: .cancellationAction) {
              if !trail.isEmpty { Button("Previous page") { index = trail.removeLast() } }
            }
            if let openGyro {
              ToolbarItem(placement: .topBarTrailing) {
                Button { openGyro(page.title) } label: { ToolbarIcon("Open Gyro", "bubble.left.and.bubble.right") }
              }
            }
            ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
          }
      }
    }
  }
}

private struct NoteDestination: Decodable {
  struct Origin: Decodable { let graftId: String? }
  let id, title, kind, path, location, raw: String?
  let context: Origin?
  var label: String { title ?? "Unavailable link" }
  var icon: String {
    switch kind {
    case "home": return "house"
    case "note": return "note.text"
    case "folder": return "folder"
    case "version": return "clock.arrow.circlepath"
    case "app": return "square.grid.2x2"
    case "settings": return "gearshape"
    case "file": return "doc"
    default: return "link.badge.plus"
    }
  }
  var token: String { raw ?? "[[" + (path ?? "") + "]]" }
}
private struct NoteChoices: Decodable {
  let items: [NoteDestination]
  let more, indexing: Bool?
}

private struct Shelf: Decodable {
  let profileSettings: PhoneProfile?
  struct Page: Decodable {
    let start, total, limit: Int
    let ids: [String]
    let notice, reveal, revealed: String?
  }
  struct Row: Decodable, Identifiable {
    let id, title: String
    let parent, text, displayText, symbol, linkedAddress: String?
    let links: [NoteDestination]?
    let garden, canCreate, modifiable: Bool
    let tags: [String]?
    let star: Bool?
    let openable, linked, original: Bool?
    var pearl: GardenItem {
      GardenItem(id: id, title: title, parent: parent, garden: garden, links: [],
                 symbol: symbol ?? (garden ? "folder" : "file"))
    }
  }
  let revision, focus: String
  let items: [Row]
  let shelf: Page?
  let noteVersions: String?
  let canImport, supportsFavorites: Bool?
  let canBuildApps: Bool?
  let detail: AtlasDetail?
  let place: AtlasPlace?
  var current: Row? { items.first { $0.id == focus } }
  var results: [Row] {
    guard let shelf else { return items.filter { $0.parent == current?.id } }
    let byId = Dictionary(uniqueKeysWithValues: items.map { ($0.id, $0) })
    return shelf.ids.compactMap { byId[$0] }
  }
}
private struct NoteVersionReply: Decodable {
  let snapshotId, id, current, text: String?
  let identical: Bool?
}

private struct NoteVersions: View {
  let link: Link
  let note: String
  let snapshot: String?
  let revision: String
  let canEdit: Bool
  let style: LightingStyle
  let save: ([String: String]) -> Void
  @Environment(\.scenePhase) private var phase
  @State private var naming = false
  @State private var title = ""
  @State private var comparing = false
  @State private var pair: NoteVersionReply?
  @State private var confirming = false
  @State private var failed = false

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      if let snapshot {
        if comparing {
          if let current = pair?.current, let text = pair?.text {
            Text("Saved text").font(.headline)
            Text(verbatim: text.isEmpty ? "Empty note" : text)
            if pair?.identical == true {
              Text("Matches the current note.")
            } else {
              if current == text { Text("The visible text matches, but the links or formatting differ.") }
              Text("Current text").font(.headline)
              Text(verbatim: current.isEmpty ? "Empty note" : current)
              if canEdit {
                Button("Restore this version") { confirming = true }
                  .alert("Replace the current note?", isPresented: $confirming) {
                    Button("Restore", role: .destructive) {
                      save(["op": "restoreVersion", "snapshotId": snapshot])
                    }
                    Button("Cancel", role: .cancel) {}
                  } message: { Text("Home keeps a recovery copy of the current text.") }
              }
            }
          } else if failed {
            Text("Couldn’t compare. Refresh the note and check version sharing on Home.")
          } else { ProgressView() }
          Button("Close comparison") { comparing = false; pair = nil }
        } else {
          Button("Compare with current") { failed = false; comparing = true }
        }
      } else if canEdit {
        if naming {
          PlasmaInput("Version name", text: $title, style: style)
          let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
          Button("Save version") { save(["op": "mark", "title": name]) }
            .disabled(name.isEmpty || name.utf16.count > 120)
          Button("Cancel") { naming = false }
        } else {
          Button("Save version") { naming = true }
        }
      }
    }
    .buttonStyle(PlasmaButton(style: style))
    .onChange(of: phase) {
      if phase != .active { confirming = false; comparing = false; pair = nil }
    }
    .task(id: comparing) {
      guard comparing, let snapshot else { return }
      do {
        let reply: NoteVersionReply = try await link.call("/api/note-version", body: [
          "op": "version", "cruxId": note, "revision": revision, "snapshotId": snapshot,
        ])
        guard !Task.isCancelled, phase == .active else { return }
        pair = reply
      } catch { if !Task.isCancelled { failed = true } }
    }
  }
}

private struct Place: Decodable, Identifiable {
  let id, title: String
  let parent: String?
}
private struct Folders: Decodable {
  struct Directory: Decodable {
    let id, title: String
    let parent: String?
    let items: [Place]
    let start, total: Int
  }
  let directory: Directory
  let revision: String
}
private struct Bin: Decodable {
  let items: [Place]
  let shelf: Shelf.Page
  let revision: String
}
private struct Saved: Decodable {
  struct History: Decodable {
    let ticket: String
    let undo, redo: String?

    func label(redo forward: Bool) -> String? {
      let name: String
      switch forward ? redo : undo {
      case "create": name = "creation"
      case "edit": name = "note edit"
      case "rename": name = "rename"
      case "syncTags": name = "tag change"
      case "star": name = "favorite change"
      case "move": name = "move"
      case "trash": name = "move to Trash"
      case "restore": name = "restore"
      default: return nil
      }
      return (forward ? "Redo " : "Undo ") + name
    }
  }
  let revision: String
  let focus: String?
  let history: History?
}

private extension EnvironmentValues {
  @Entry var plasmaButtonDetail: Color = .primary
}

struct PlasmaButtonDetail: View {
  @Environment(\.plasmaButtonDetail) private var color
  let text: String

  var body: some View { Text(text).font(.footnote).foregroundStyle(color) }
}

struct PlasmaButton: ButtonStyle {
  let style: LightingStyle
  var compact = false
  var chosen = false
  var flat = false

  func makeBody(configuration: Configuration) -> some View {
    Control(options: self, configuration: configuration)
  }

  private struct Control: View {
    let options: PlasmaButton
    let configuration: ButtonStyle.Configuration
    @Environment(\.isEnabled) private var enabled
    @Environment(\.isFocused) private var focused
    @State private var hovered = false

    private var background: Color {
      let palette = options.style
      if focused && enabled { return palette.color(\.active) }
      if configuration.isPressed && enabled { return palette.color(\.pressed) }
      if hovered && enabled { return palette.color(\.hover) }
      if options.chosen { return palette.color(\.action) }
      return options.flat ? .clear : palette.color(\.rest)
    }

    var body: some View {
      configuration.label
        .padding(.horizontal, options.compact ? 0 : 16)
        .frame(minWidth: 44, minHeight: 44)
        .foregroundStyle(options.style.color(!enabled ? \.quiet : focused ? \.activeInk : \.ink))
        .environment(\.plasmaButtonDetail, options.style.color(
          GardenPalette.buttonDetail(enabled: enabled, focused: focused)))
        .background(background, in: Capsule())
        .contentShape(Capsule())
        .onHover { hovered = $0 }
    }
  }
}

struct PlasmaSegments<Choice: Equatable>: View {
  let style: LightingStyle
  @Binding var selection: Choice
  let items: [(String, Choice)]

  var body: some View {
    HStack(spacing: 0) {
      ForEach(items.indices, id: \.self) { index in
        let (title, value) = items[index]
        let selected = value == selection
        Button { selection = value } label: {
          Text(title).multilineTextAlignment(.center).frame(maxWidth: .infinity)
        }.buttonStyle(PlasmaButton(style: style, compact: true, chosen: selected, flat: true))
          .accessibilityAddTraits(selected ? .isSelected : [])
      }
    }.padding(4).background(style.color(\.field), in: Capsule())
  }
}

struct PlasmaInput: View {
  private let label: String
  @Binding private var text: String
  private let style: LightingStyle
  private let axis: Axis
  private let secure: Bool
  @FocusState private var focused: Bool

  init(_ label: String, text: Binding<String>, style: LightingStyle,
       axis: Axis = .horizontal, secure: Bool = false) {
    self.label = label
    _text = text
    self.style = style
    self.axis = axis
    self.secure = secure
  }

  var body: some View {
    let prompt = Text(label).foregroundStyle(style.color(\.quiet))
    Group {
      if secure {
        SecureField(label, text: $text, prompt: prompt)
      } else {
        TextField(label, text: $text, prompt: prompt, axis: axis)
      }
    }.textFieldStyle(.plain).focused($focused).padding(13)
      .foregroundStyle(style.color(\.ink))
      .background(style.color(\.field), in: RoundedRectangle(cornerRadius: 20))
      .overlay {
        if focused {
          RoundedRectangle(cornerRadius: 20).strokeBorder(style.color(\.active), lineWidth: 2)
            .allowsHitTesting(false)
        }
      }
  }
}

extension Link {
  // Use a distinct, capped read. Missing preview permission never revokes Files.
  fileprivate func preview(id: String, revision: String, recheck: Bool) async throws -> PhonePreview? {
    guard var parts = URLComponents(string: address + "/api/preview") else { throw PreviewIssue.unavailable }
    parts.queryItems = [URLQueryItem(name: "id", value: id), URLQueryItem(name: "revision", value: revision)]
    guard let url = parts.url else { throw PreviewIssue.unavailable }
    var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: 5)
    request.httpMethod = recheck ? "HEAD" : "GET"
    request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
    request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
    let config = URLSessionConfiguration.ephemeral
    config.urlCache = nil
    config.httpCookieStorage = nil
    config.timeoutIntervalForResource = 5
    let trust = HomeTrust(pin, applianceExpiry: nil)
    let session = URLSession(configuration: config, delegate: trust, delegateQueue: nil)
    defer { session.invalidateAndCancel() }
    let (stream, response) = try await session.bytes(for: request, delegate: trust)
    guard let http = response as? HTTPURLResponse, http.url == url else { throw PreviewIssue.unavailable }
    switch http.statusCode {
    case 403: throw PreviewIssue.permission
    case 404, 409: throw PreviewIssue.stale
    case 204 where recheck: return nil
    case 200 where !recheck:
      guard http.mimeType == "application/json", http.expectedContentLength <= PhonePreview.limit
      else { throw PreviewIssue.unavailable }
      var data = Data()
      for try await byte in stream {
        guard data.count < PhonePreview.limit else { throw PreviewIssue.unavailable }
        data.append(byte)
      }
      try Task.checkCancellation()
      return try PhonePreview.decode(data)
    default: throw PreviewIssue.unavailable
    }
  }
}

struct LinkedHome: View {
  @EnvironmentObject private var visits: VisitExchange
  @Environment(\.accessibilityReduceMotion) private var reduced
  @StateObject private var forest = ForestAudio()
  private var forestLevels: [Float] {
    zip(style.forest, profile?.mood.levels ?? Array(repeating: 100, count: 5)).map { $0 * Float($1) / 125 }
  }
  @AppStorage("home.light") private var storedMood = "night"
  @AppStorage("home.weather") private var storedWeather = GardenWeather.clear
  @AppStorage("home.guide") private var guide = ""
  @State private var guideHelp = false
  @Binding var profile: PhoneProfile?
  private var mood: String { profile.map { $0.mood.light ?? "night" } ?? storedMood }
  private var weather: GardenWeather {
    guard let profile else { return storedWeather }
    return GardenWeather.allCases.first { $0.rawValue.lowercased() == profile.mood.weather } ?? .clear
  }
  @State private var localHour = LightingStyle.clockHour()
  private var style: LightingStyle { LightingStyle.resolve(mood, weather, localHour: localHour) }
  private var well: Color { style.color(\.field) }
  private var quiet: Color { style.color(\.quiet) }
  private var ink: Color { style.color(\.ink) }
  @State private var searching = false
  private enum Household: String, Identifiable {
    case calendar, appliances, gyroTimer, gyroDevices, gyro, people, conversations, shared, wikipedia
    var id: String { rawValue }
  }
  @State private var household: Household?
  @State private var initialChat = true
  @Environment(\.scenePhase) private var phase
  @StateObject private var due = CalendarDueCount()
  private var showingCount: Bool {
    due.enabled && phase == .active && household == nil && browsing &&
      link != nil && data != nil && interruption == nil
  }
  private var browsing: Bool { !findingInAtlas && op.isEmpty && destination == nil && bin == nil }
  private var canWriteNote: Bool {
    mode == 0 && link?.edit == true && data?.current?.canCreate == true
  }
  private var guideStep: PhoneGuide? {
    guard link != nil, data?.current != nil, interruption == nil, browsing, !searching, query.isEmpty,
      mode == 0 || (mode == HomeView.graph.rawValue && guide == PhoneGuide.audience.rawValue)
    else { return nil }
    return PhoneGuide.current(guide, create: canWriteNote)
  }
  private var route: String {
    if let interruption { return interruption.rawValue }
    if findingInAtlas { return "find-in-atlas" }
    if bin != nil { return "trash" }
    if let destination { return "move-" + destination.id }
    if !op.isEmpty { return op }
    let destination = data?.place?.address ?? data?.focus ?? ""
    return "view-\(mode)-\(destination)-\(query)-\(data?.shelf?.start ?? 0)-\(graphStart)-\(guideStep?.rawValue ?? "")"
  }

  static var paired: Bool { Link.load() != nil }
  static var initialProfile: PhoneProfile? { Link.load()?.profileName == nil ? nil : .pending }
  var startChat: ChatChoice?
  let close: () -> Void
  @State private var link = Link.load()
  @State private var playbackPositions = PlaybackPositions()
  @State private var code = ""
  @State private var data: Shelf?
  @State private var mode = 0
  @State private var op = ""
  @State private var title = ""
  @State private var draft = ""
  @State private var attachments: [NoteDestination] = []
  @State private var pickingLink = false
  @State private var findingInAtlas = false
  @State private var lookup = ""
  @State private var choices: NoteChoices?
  @State private var choiceStart = 0
  @State private var busy = false
  @State private var notice = ""
  private enum Connection: String { case offline, revoked, unavailable }
  @State private var interruption: Connection?
  private var forestBlocked: Bool {
    phase != .active || household != nil || playing || visits.presented || interruption != nil
  }
  @State private var playing = false
  @State private var playerChat = false
  @State private var playerTitle = ""
  @State private var retryVisit: HomeVisit?
  @State private var graphStart = 0
  @State private var front: String?
  @State private var term = ""
  @State private var query = ""
  private var mediaTitle: String? {
    let first = query.prefix { $0 != " " }
    if first == "is:favorite" { return "Favorites" }
    return ["Photos", "Music", "Films", "Books"].first { "media:" + $0.lowercased() == first }
  }
  private func findFiles(in id: String) {
    let text = term.trimmingCharacters(in: .whitespacesAndNewlines)
    let prefix = mediaTitle.map { ($0 == "Favorites" ? "is:favorite" : "media:" + $0.lowercased()) + (text.isEmpty ? "" : " ") } ?? ""
    browse(id, 0, prefix + text, follow: true)
  }
  @State private var destination: Folders.Directory?
  @State private var bin: Bin?
  @State private var confirming = false
  @State private var lastFile = ""
  @State private var openingAddress = false
  @State private var addressText = ""
  @State private var showingAddress = false
  @State private var history = HomeHistory()
  // Independent of Back and Forward. Never persist a save ticket with the pairing.
  @State private var lastSave: Saved?
  private func fileHistory(at revision: String) -> Saved.History? {
    guard link?.edit == true, link?.manage == true, lastSave?.revision == revision else { return nil }
    return lastSave?.history
  }
  private var location: HomeVisit? {
    guard let data else { return nil }
    return HomeVisit(
      id: data.focus, query: query, lastFile: lastFile, page: data.shelf?.start ?? 0, mode: mode,
      group: graphStart, graft: data.place?.graft,
      address: data.place?.exact == true ? data.place?.address : nil, front: front, reveal: data.shelf?.reveal)
  }
  private func readVisit(_ link: Link, _ target: HomeVisit, fromHistory: Bool = false) async throws {
    do {
      try await read(link, target.id, target.page, target.query, target.mode, target.group, restoring: target)
      if target.mode != 0 { lastFile = target.lastFile }
    } catch LinkError.unavailableAddress where !fromHistory {
      // The current visit itself has expired. Hide cached actions and content.
      interruption = .unavailable
      retryVisit = nil
      playing = false
      data = nil
      throw LinkError.unavailableAddress
    }
  }

  private func revisit(forward: Bool) {
    guard let target = forward ? history.forward : history.back, let previous = location, let link else { return }
    perform {
      do {
        try await readVisit(link, target, fromHistory: true)
      } catch LinkError.unavailableAddress {
        // Skip only a confirmed stale entry. Leave the visible selection in place.
        history.arrived(from: previous, at: previous, forward: forward)
        throw LinkError.unavailableAddress
      }
      if let current = location { history.arrived(from: previous, at: current, forward: forward) }
    }
  }

  private func perform(_ task: @escaping () async throws -> Void) {
    guard !busy else { return }
    busy = true
    notice = ""
    Task { @MainActor in
      defer { busy = false }
      do {
        try await task()
      } catch {
        if error as? LinkError != .unavailableAddress { lastSave = nil }
        if link != nil && (error is URLError || error as? LinkError == .access) {
          let rejected = error as? LinkError == .access
          if rejected {
            guide = ""
            guideHelp = false
            household = nil
            renamingHome = false
            homeName = ""
            if profile != nil { profile = .pending }
            playbackPositions.clear()
            due.enabled = false
            history = HomeHistory()
            graphStart = 0
            lastFile = ""
            term = ""
            query = ""
            searching = false
            retryVisit = nil
          } else {
            due.hide()
            if let location { retryVisit = location }
          }
          showingAddress = false
          openingAddress = false
          addressText = ""
          findingInAtlas = false
          choices = nil
          lookup = ""
          playerChat = false
          playing = false
          visits.bind(scope: nil, permitted: false)
          interruption = rejected ? .revoked : .offline
          destination = nil
          bin = nil
          confirming = false
          data = nil
          if !op.isEmpty {
            notice = "Save unconfirmed. Copy your draft and check Home before trying again."
          }
        } else {
          notice = error.localizedDescription
        }
      }
    }
  }
  private func read(
    _ home: Link, _ id: String, _ start: Int = 0, _ filter: String = "", _ view: Int = 0,
    _ group: Int = 0, restoring: HomeVisit? = nil, linkedAddress: String? = nil,
    reveal: String? = nil
  ) async throws {
    let q = filter.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
    let origin = data?.place
    let via = origin?.shortcuts.contains(id) == true ? origin?.apps : (data?.focus == id ? origin?.graft : nil)
    let exact = restoring == nil ? (linkedAddress ?? (data?.focus == id ? location?.address : nil)) : restoring?.address
    let graft = restoring == nil ? via : restoring?.graft
    let context: String
    if let exact, view != 0, filter.isEmpty {
      guard AtlasTarget.canRequest(exact),
        let escaped = exact.addingPercentEncoding(withAllowedCharacters: .alphanumerics)
      else { throw LinkError.unavailableAddress }
      context = "&address=" + escaped
    } else {
      context = graft?.addingPercentEncoding(withAllowedCharacters: .alphanumerics).map { "&graft=" + $0 } ?? ""
    }
    let endpoint = view == 0 || !filter.isEmpty ? "/api/shelf?view=files" : "/api/atlas?compact=1&place=1" + context
    let showing = restoring?.reveal ?? reveal
    var path = endpoint + "&id=" + id + "&start=" + String(showing == nil ? start : 0) + "&query=" + q
    if let showing {
      guard let escaped = showing.addingPercentEncoding(withAllowedCharacters: .alphanumerics)
      else { throw LinkError.unavailableAddress }
      path += "&reveal=" + escaped
    }
    let target = view != 0 && filter.isEmpty && showing == nil
      ? AtlasTarget(id: id, address: exact, graft: exact == nil ? graft : restoring?.graft) : nil
    let next: Shelf = try await home.call(path, namedLocation: target?.named == true || showing != nil)
    guard next.current != nil, Set(next.items.map(\.id)).count == next.items.count else {
      throw LinkError.unavailableAddress
    }
    if let target, target.named {
      guard let place = next.place, target.confirmed(focus: next.focus, exact: place.exact == true, via: place.graft)
      else { throw LinkError.unavailableAddress }
    }
    if let showing {
      guard next.focus == id, let page = next.shelf, page.reveal == showing,
        let selected = page.revealed, page.ids.contains(selected)
      else { throw LinkError.unavailableAddress }
    }
    if next.revision != lastSave?.revision { lastSave = nil }
    interruption = nil
    retryVisit = nil
    let samePlace = data?.focus == next.focus
    // A return from Gyro can retain the running page only after Home
    // confirms the same app, revision and exact visit.
    if restoring == nil || !samePlace || data?.revision != next.revision || next.place?.app == nil {
      playing = false
    }
    applyProfile(next.profileSettings, home: home)
    data = next
    graphStart =
      next.focus == id && (next.shelf?.start ?? 0) == start && group < next.results.count
      ? group : 0
    query = filter
    term = mediaTitle == nil ? filter : String(filter.drop(while: { $0 != " " }).dropFirst())
    // Restore the selected pearl by identity. A stale visit can resolve to a different place.
    let groupRows = next.results.dropFirst(graphStart).prefix(6)
    let preferred = restoring?.front ?? (samePlace ? front : nil)
    front = groupRows.first { $0.id == preferred }?.id ?? groupRows.first?.id
    mode = view >= 3 && next.current?.garden != true ? 2 : view
    if view == 0 { lastFile = next.focus }
  }
  private func browse(
    _ id: String, _ start: Int = 0, _ filter: String = "", _ view: Int = 0, follow: Bool = false,
    group: Int = 0, linkedAddress: String? = nil, reveal: String? = nil,
    onArrival: (() -> Void)? = nil
  ) {
    guard let link else { return }
    let previous = location
    perform {
      try await read(link, id, start, filter, view, group, linkedAddress: linkedAddress, reveal: reveal)
      if follow { history.follow(from: previous, to: location) }
      onArrival?()
    }
  }
  private func folders(_ item: Shelf.Row, _ id: String, _ start: Int = 0) {
    guard let link else { return }
    perform {
      let next: Folders = try await link.call(
        "/api/destinations?id=" + id + "&exclude=" + item.id + "&start=" + String(start))
      guard next.revision == data?.revision else { throw LinkError.conflict }
      destination = next.directory
    }
  }
  private func trash(_ start: Int = 0) {
    guard let link else { return }
    perform {
      let page: Bin = try await link.call("/api/trash?start=" + String(start))
      if page.revision != lastSave?.revision { lastSave = nil }
      bin = page
    }
  }
  private func replay(redo: Bool, revision: String) {
    guard let link, !busy, browsing, mode == 0, !searching, query.isEmpty,
      let data, data.revision == revision, let changes = fileHistory(at: revision),
      changes.label(redo: redo) != nil
    else { return }
    perform {
      let body = ["op": redo ? "redo" : "undo", "revision": revision]
      let saved: Saved
      do {
        saved = try await link.call("/api/shelf", body: body, historyTicket: changes.ticket)
      } catch LinkError.conflict, LinkError.rejected {
        // Recheck the current selection without ever resending the change.
        lastSave = nil
        try await read(link, data.focus)
        notice = "Couldn’t confirm that change. Check Files before continuing."
        return
      }
      lastSave = saved
      try await read(link, saved.focus ?? "")
    }
  }
  @ViewBuilder private func replayButtons(_ changes: Saved.History, _ revision: String) -> some View {
    if let label = changes.label(redo: false) {
      Button(label, systemImage: "arrow.uturn.backward") { replay(redo: false, revision: revision) }
    }
    if let label = changes.label(redo: true) {
      Button(label, systemImage: "arrow.uturn.forward") { replay(redo: true, revision: revision) }
    }
  }
  private func change(_ action: String, _ id: String, _ parent: String?, _ revision: String, favorite: Bool? = nil) {
    guard let link else { return }
    var body: [String: Any] = [
      "op": action == "folder" ? "create" : action, "revision": revision, "id": id,
      "title": title, "garden": action == "folder", "text": ["create", "edit"].contains(action) ? linkedText : draft, "parent": parent ?? "",
      "to": destination?.id ?? "",
    ]
    if let favorite { body["favorite"] = favorite }
    perform {
      let previous = location
      let saved: Saved = try await link.call(
        "/api/shelf", body: body, historyTicket: fileHistory(at: revision)?.ticket)
      lastSave = saved
      op = ""
      title = ""
      draft = ""
      destination = nil
      bin = nil
      data = nil
      let created = action == "create" || action == "folder"
      try await read(link, created ? saved.focus ?? id : action == "trash" ? parent ?? "" : id)
      if created { history.follow(from: previous, to: location) }
    }
  }
  private var linkedText: String {
    draft + attachments.map { "\n" + $0.token }.joined()
  }
  private func beginNote(_ item: Shelf.Row?) {
    op = item == nil ? "create" : "edit"
    draft = item?.text ?? ""
    attachments = []
    pickingLink = false
    choices = nil
    while attachments.count < 64,
      let entry = item?.links?.first(where: { $0.token.hasPrefix("[[") && draft.hasSuffix("\n" + $0.token) }) {
      attachments.insert(entry, at: 0)
      draft.removeLast(1 + entry.token.count)
    }
  }
  private func showFinder(_ visible: Bool) {
    lookup = ""
    choices = nil
    notice = ""
    findingInAtlas = visible
  }
  private func findDestinations(_ start: Int) {
    guard let link, lookup.utf16.count <= 256, let term = lookup.trimmingCharacters(in: .whitespacesAndNewlines)
      .addingPercentEncoding(withAllowedCharacters: .alphanumerics), !term.isEmpty else { return }
    perform {
      choices = nil
      let page: NoteChoices = try await link.call("/api/note-targets?query=\(term)&start=\(start)")
      choices = page
      choiceStart = start
      if page.items.isEmpty {
        notice = page.indexing == true ? "Atlas is indexing. Try again shortly." : "No matching items."
      }
    }
  }
  @ViewBuilder private func notePicker() -> some View {
    ForEach(attachments.indices, id: \.self) { i in
      let entry = attachments[i]
      Button { attachments.remove(at: i) } label: {
        HStack { Label(entry.label, systemImage: entry.icon); Spacer(); Image(systemName: "xmark") }
      }.accessibilityLabel("Remove link to " + entry.label).buttonStyle(PlasmaButton(style: style))
    }
    Button(pickingLink ? "Cancel link" : "Add link", systemImage: "link") {
      pickingLink.toggle()
      lookup = ""
      choices = nil
      notice = ""
    }.buttonStyle(PlasmaButton(style: style))
    if pickingLink { destinationPicker(addingLink: true) }
  }
  private func canSelect(_ entry: NoteDestination, addingLink: Bool) -> Bool {
    guard entry.id != nil, entry.path != nil else { return false }
    if !addingLink { return true }
    return attachments.count < 64 && !attachments.contains { $0.token == entry.token }
      && linkedText.utf16.count + entry.token.utf16.count + 1 <= 12000
  }
  @ViewBuilder private func destinationPicker(addingLink: Bool) -> some View {
    PlasmaInput("Find in Atlas or paste an address", text: $lookup, style: style)
      .onChange(of: lookup) { choices = nil; notice = "" }
      .onSubmit { findDestinations(0) }
    Button("Find", systemImage: "magnifyingglass") { findDestinations(0) }.buttonStyle(PlasmaButton(style: style))
      .disabled(lookup.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || lookup.utf16.count > 256)
    if let choices {
      ForEach(choices.items, id: \.id) { entry in
        Button {
          if addingLink {
            attachments.append(entry)
            pickingLink = false
          } else if let id = entry.id, let path = entry.path {
            showFinder(false)
            browse(id, 0, "", 2, follow: true, linkedAddress: path)
          }
        } label: {
          Label(entry.label + (entry.location.map { " · " + $0 } ?? ""), systemImage: entry.icon)
        }.buttonStyle(PlasmaButton(style: style))
          .disabled(!canSelect(entry, addingLink: addingLink))
      }
      HStack {
        if choiceStart > 0 { Button("Previous") { findDestinations(choiceStart - 6) } }
        if choices.more == true { Button("Next") { findDestinations(choiceStart + 6) } }
      }
    }
  }
  @ViewBuilder private func editor(_ item: Shelf.Row, _ revision: String) -> some View {
    if ["create", "folder", "rename"].contains(op) {
      PlasmaInput("Name", text: $title, style: style)
    }
    if ["create", "edit", "syncTags"].contains(op) {
      PlasmaInput(op == "syncTags" ? "Tags, separated by commas" : "Note",
                  text: $draft, style: style, axis: .vertical)
        .accessibilityIdentifier("liveDraft").lineLimit(3...12)
    }
    if op == "create" || op == "edit" { notePicker() }
    HStack {
      Button("Cancel") {
        op = ""
        title = ""
        draft = ""
      }
      Spacer()
      Button("Save") { change(op, item.id, item.parent, revision) }.buttonStyle(
        PlasmaButton(style: style))
    }
  }
  @ViewBuilder private func organize(_ item: Shelf.Row, _ data: Shelf) -> some View {
    if item.modifiable, data.supportsFavorites == true {
      Button(item.star == true ? "Unfavorite" : "Favorite", systemImage: item.star == true ? "star.fill" : "star") {
        change("star", item.id, item.parent, data.revision, favorite: item.star != true)
      }.buttonStyle(PlasmaButton(style: style))
    }
    if item.canCreate, data.canImport == true, let home = link, home.edit {
      PairedImport(target: item.title, report: { notice = $0 }) { files in
        guard home.token == link?.token, data.revision == self.data?.revision, item.id == self.data?.focus,
          let url = URL(string: home.address + "/api/drop") else { return }
        perform {
          notice = "Importing…"
          var request = URLRequest(url: url, timeoutInterval: 900)
          request.httpMethod = "POST"
          request.setValue("Bearer " + home.token, forHTTPHeaderField: "Authorization")
          request.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
          let session = URLSession(configuration: .ephemeral, delegate: HomeTrust(home.pin, applianceExpiry: nil), delegateQueue: nil)
          defer { session.invalidateAndCancel() }
          let message = await PairedImport.upload(files, folder: item.id, revision: data.revision,
                                                  request: request, session: session)
          lastSave = nil
          try await read(home, item.id)
          notice = message
        }
      }.id(item.id).buttonStyle(PlasmaButton(style: style))
    }
    HStack {
      if item.canCreate {
        Button("New note") { beginNote(nil) }
        Button("New folder") { op = "folder" }
      }
      if item.modifiable && item.text != nil {
        Button("Edit note") {
          beginNote(item)
        }
      }
      if item.modifiable {
        Button("Tags") {
          op = "syncTags"
          draft = (item.tags ?? []).joined(separator: ", ")
        }
      }
      if link?.manage == true && item.modifiable {
        Menu {
          Button("Rename", systemImage: "pencil") {
            op = "rename"
            title = item.title
          }
          Button("Move", systemImage: "folder") { folders(item, data.items.first!.id) }
          Button("Move to Trash", systemImage: "trash", role: .destructive) { confirming = true }
        } label: {
          Image(systemName: "ellipsis").frame(width: 44, height: 44)
        }
        .accessibilityLabel("File options").buttonStyle(PlasmaButton(style: style, compact: true))
        .confirmationDialog(
          "Move " + item.title + " to Trash?", isPresented: $confirming, titleVisibility: .visible
        ) {
          Button("Confirm trash", role: .destructive) {
            change("trash", item.id, item.parent, data.revision)
          }
        }
      }
    }.buttonStyle(PlasmaButton(style: style))
  }
  @ViewBuilder private func picker(
    _ folder: Folders.Directory, _ item: Shelf.Row, _ revision: String
  ) -> some View {
    Text("Move " + item.title).font(.headline)
    if let parent = folder.parent { Button("Up") { folders(item, parent) } }
    Text(folder.title).font(.title)
    Button("Move here") { change("move", item.id, item.parent, revision) }.disabled(
      item.parent == folder.id)
    Button("Cancel") { destination = nil }
    ForEach(folder.items) { row in
      Button {
        folders(item, row.id)
      } label: {
        Label(row.title, systemImage: "folder").padding()
      }
    }
    if folder.start > 0 {
      Button("Previous") { folders(item, folder.id, max(0, folder.start - 24)) }
    }
    if folder.start + folder.items.count < folder.total {
      Button("Next") { folders(item, folder.id, folder.start + 24) }
    }
  }
  @ViewBuilder private func recovery(_ page: Bin) -> some View {
    Text("Trash").font(.title)
    Button("Back to Files") { bin = nil }
    if page.items.isEmpty { Text("Trash is empty") }
    ForEach(page.items) { row in
      HStack {
        Text(row.title)
        Spacer()
        Button("Restore") { change("restore", row.id, row.parent, page.revision) }
      }.id("recover-" + row.id)
        .padding().background(well, in: RoundedRectangle(cornerRadius: 20))
    }
    if page.shelf.start > 0 {
      Button("Previous") { trash(max(0, page.shelf.start - page.shelf.limit)) }
    }
    if page.shelf.start + page.shelf.limit < page.shelf.total {
      Button("Next") { trash(page.shelf.start + page.shelf.limit) }
    }
  }
  @ViewBuilder private func breadcrumbs(_ ancestors: [AtlasDetail.Ancestor]) -> some View {
    ForEach(ancestors) { folder in
      Button {
        browse(folder.id, 0, "", 1, follow: true)
      } label: {
        HStack(spacing: 6) {
          Text(folder.title).fixedSize(horizontal: false, vertical: true)
          if folder.id != ancestors.last?.id { Image(systemName: "chevron.forward").font(.caption) }
        }.frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
      }.accessibilityLabel("Browse " + folder.title + " in Atlas")
    }
  }

  @State private var renamingHome = false
  @State private var homeName = ""
  @State private var policyTicket = 0

  private func applyProfile(_ settings: PhoneProfile?, home: Link) {
    guard home.token == link?.token else { return }
    policyTicket += 1
    profile = settings ?? (home.profileName == nil ? nil : .pending)
    let permitted = settings?.visits ?? (home.profileName == nil)
    visits.bind(scope: home.visitScope, permitted: permitted && phase != .background)
  }

  private func checkVisits() {
    guard let home = link, let profile, !profile.id.isEmpty, interruption == nil else { return }
    policyTicket += 1
    let ticket = policyTicket
    Task { @MainActor in
      do {
        let shelf: Shelf = try await home.call("/api/shelf?view=files")
        guard policyTicket == ticket, home.token == link?.token, phase == .active, interruption == nil else { return }
        guard let current = shelf.profileSettings, current.id == profile.id else { throw LinkError.access }
        applyProfile(current, home: home)
      } catch {
        guard policyTicket == ticket, home.token == link?.token, phase == .active, interruption == nil else { return }
        visits.bind(scope: nil, permitted: false)
        // A temporary outage leaves the editor intact. A rejected Files
        // grant takes the same recovery path as an explicit refresh.
        if error as? LinkError == .access { perform { throw LinkError.access } }
      }
    }
  }

  private func savePreferences(_ packet: [String: Any]) {
    guard let home = link, home.edit, !busy, let profile, !profile.id.isEmpty else { return }
    busy = true
    notice = ""
    Task { @MainActor in
      defer { busy = false }
      do {
        let result: ProfileReply = try await home.call("/api/people", body: packet)
        guard let updated = result.profile, profile.id == updated.id else { throw LinkError.access }
        applyProfile(updated, home: home)
      } catch LinkError.access {
        notice = "Ask Home for Edit and Conversations access."
      } catch { notice = "Check Home and try again." }
    }
  }

  @ViewBuilder private var visitOptions: some View {
    if visits.waiting != nil {
      Button("Stop listening", systemImage: "bell.slash") { visits.close() }
    } else if visits.permitted {
      Button("Visit family", systemImage: "video") { visits.open() }
      Button("Use a visit file…", systemImage: "doc.badge.plus") { visits.selectProfile() }
    }
  }

  private var canChangeMood: Bool {
    if let profile { return !profile.id.isEmpty && link?.edit == true }
    return link?.profileName == nil
  }

  @ViewBuilder private var soundOptions: some View {
    if let profile {
      Menu("Forest", systemImage: "leaf") {
        Toggle("Still", isOn: Binding(get: { profile.mood.still == true }, set: {
          savePreferences(["op": "preferences", "mood": ["still": $0]])
        }))
        Toggle("Slow Gyro", isOn: Binding(get: { profile.mood.slowGyro == true }, set: {
          savePreferences(["op": "preferences", "mood": ["slowGyro": $0]])
        }))
        Toggle("Rare calls", isOn: Binding(get: { profile.mood.rareCalls == true }, set: {
          savePreferences(["op": "preferences", "mood": ["rareCalls": $0]])
        }))
        Toggle("Pearl", isOn: Binding(get: { profile.mood.pearl == true }, set: {
          savePreferences(["op": "preferences", "mood": ["pearl": $0]])
        }))
        Toggle("Soft", isOn: Binding(get: { profile.mood.soft == true }, set: {
          savePreferences(["op": "preferences", "mood": ["soft": $0]])
        }))
      }
    }
    Button(forest.active ? "Mute forest" : "Ambient sound", systemImage: forest.active ? "speaker.slash" : "speaker.wave.2") {
      if forest.active { forest.stop() }
      else if !forest.start(forestLevels, rare: profile?.mood.rareCalls == true) { notice = "Sound unavailable" }
    }
    if forest.active, let profile {
      Menu("Mix", systemImage: "slider.horizontal.3") {
        ForEach(ForestAudio.names.indices, id: \.self) { index in
          let name = ForestAudio.names[index]
          let level = profile.mood.levels[index]
          Button(name.capitalized + " · " + String(level) + "%") {
            savePreferences(["op": "preferences", "mood": [name: (level+25)%125]])
          }
        }
      }
    }
  }

  @ViewBuilder private var moodOptions: some View {
    Menu("Lighting", systemImage: "sun.max") {
      Picker("Lighting", selection: Binding(get: { mood }, set: { next in
        if next == GardenLighting.local.key { localHour = LightingStyle.clockHour() }
        if profile != nil { savePreferences(PhoneProfile.appearance(light: next)) }
        else if link?.profileName == nil { storedMood = next }
      })) {
        ForEach(GardenLighting.allCases, id: \.self) { mode in
          Text(mode.rawValue).tag(mode.key)
        }
      }
    }
    Menu("Weather · " + weather.rawValue, systemImage: "cloud") {
      Picker("Weather", selection: Binding(get: { weather }, set: { next in
        if profile != nil { savePreferences(PhoneProfile.appearance(weather: next.rawValue.lowercased())) }
        else if link?.profileName == nil { storedWeather = next }
      })) {
        ForEach(GardenWeather.allCases, id: \.self) { choice in
          Text(choice.rawValue).tag(choice)
        }
      }
    }
  }

  @ViewBuilder private var phoneOptions: some View {
    if let name = link?.profileName { Label(name, systemImage: "person") }
    if let profile {
      Button("People", systemImage: "person.2") { household = .people }
      if canChangeMood {
        Button("Home name", systemImage: "pencil") { homeName = profile.homeName; renamingHome = true }
      }
    }
    Button("Find in Atlas", systemImage: "magnifyingglass") { showFinder(true) }
    visitOptions
    Button("Smart Home", systemImage: "house") { household = .appliances }
    if canChangeMood { moodOptions; soundOptions }
    Button("Refresh", systemImage: "arrow.clockwise") {
      if let link, let visit = location { perform { try await readVisit(link, visit) } }
    }
    if link?.manage == true { Button("Trash", systemImage: "trash") { trash() } }
    if data?.current != nil, mode == 0, !searching, query.isEmpty {
      Button(guideStep == nil ? PhoneGuide.menu(guide) : "Continue later", systemImage: "questionmark.circle") {
        guideHelp = false
        guide = guideStep?.paused ?? PhoneGuide.resume(guide).rawValue
      }
    }
    Button("Forget on this phone", role: .destructive, action: forget)
  }

  @ViewBuilder private func openTool(_ role: String?) -> some View {
    switch role {
    case "photos", "music", "films", "books":
      if role == "books" { Button("Offline Wikipedia", systemImage: "book") { household = .wikipedia } }
      if let role, let library = data?.place?.library {
        Button("Browse in Library", systemImage: "folder") {
          browse(library, 0, "media:" + role, follow: true)
        }
      }
    case "games":
      Label("Home computer only", systemImage: "desktopcomputer").foregroundStyle(quiet)
    case "migrate":
      Label("Import access · Devices on Home", systemImage: "lock").foregroundStyle(quiet)
      if let place = data?.place {
        Button("Browse Library", systemImage: "folder") { browse(place.library, 0, "", 0, follow: true) }
      }
    case "builder":
      if data?.canBuildApps != true {
        Text("Pair with editing enabled, then choose Share Builder in Devices on Home.").foregroundStyle(quiet)
      }
      if let place = data?.place {
        Button("Browse Apps", systemImage: "square.grid.2x2") { browse(place.apps, 0, "", 4, follow: true) }
      }
    case "gyro":
      if profile?.ai != false {
        Button("Talk to Gyro", systemImage: "bubble.left") { household = .gyro }
        Button("Ask about a timer", systemImage: "timer") { household = .gyroTimer }
        Button("Ask about Smart Home", systemImage: "house") { household = .gyroDevices }
      }
      Button("Offline Wikipedia", systemImage: "book") { household = .wikipedia }
    case "calendar":
      Button("Open Calendar", systemImage: "calendar") { household = .calendar }
    case "smartHome":
      Button("Open Smart Home", systemImage: "house") { household = .appliances }
    case "visit":
      visitOptions
    case "settings":
      Menu("Phone settings", systemImage: "gearshape") { phoneOptions }
    case "mood":
      if canChangeMood { moodOptions; soundOptions }
    default:
      EmptyView()
    }
  }

  @ViewBuilder private func content(_ data: Shelf, _ item: Shelf.Row) -> some View {
    if let meta = data.detail {
      Text(meta.version ? "Saved version" : data.place?.app == nil ? meta.kind(folder: item.garden) : "App").font(.headline)
      if data.place != nil {
        openTool(meta.role).buttonStyle(PlasmaButton(style: style)).disabled(busy)
      }
      if meta.version, let parent = item.parent {
        Button("View current", systemImage: "clock.arrow.circlepath") {
          browse(parent, 0, "", 2, follow: true, linkedAddress: location?.growthAddress(nil))
        }
          .buttonStyle(PlasmaButton(style: style))
      }
      if let link, let access = data.noteVersions, meta.version || meta.note {
        let note = meta.version ? item.parent ?? "" : item.id
        NoteVersions(link: link, note: note, snapshot: meta.version ? item.id : nil,
                     revision: data.revision, canEdit: access == "edit", style: style) { fields in
          let previous = location
          perform {
            do {
              var command = fields
              command["cruxId"] = note
              command["revision"] = data.revision
              let result: NoteVersionReply = try await link.call("/api/note-version", body: command)
              guard let id = result.snapshotId ?? result.id else { throw LinkError.rejected }
              lastSave = nil
              try await read(link, id, 0, "", 2, linkedAddress: previous?.growthAddress(result.snapshotId))
              history.follow(from: previous, to: location)
            } catch LinkError.access {
              try await read(link, note, 0, "", 2, linkedAddress: previous?.growthAddress(nil))
              notice = "Version access changed. Check sharing on Home."
            } catch LinkError.conflict {
              try await read(link, note, 0, "", 2, linkedAddress: previous?.growthAddress(nil))
              notice = "Note changed. Review the latest text."
            }
          }
        }.id(item.id + data.revision)
      } else if meta.version {
        Text("To compare, ask the Home owner to share note versions in Devices.").foregroundStyle(quiet)
      }
      if let ancestors = meta.ancestors, !ancestors.isEmpty {
        VStack(alignment: .leading, spacing: 0) {
          Text("Location").font(.subheadline).foregroundStyle(quiet)
          ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) { breadcrumbs(ancestors) }
            VStack(alignment: .leading, spacing: 0) { breadcrumbs(ancestors) }
          }
        }
      } else if let location = meta.location { Text("In " + location) }
      if item.openable == true {
        if !item.garden, !meta.version, let parent = item.parent, let address = data.place?.address {
          Button("Show in folder", systemImage: "folder") {
            browse(parent, follow: true, reveal: address)
          }.buttonStyle(PlasmaButton(style: style))
        }
        Button("Open in Files", systemImage: "folder") { browse(item.id, follow: true) }.buttonStyle(PlasmaButton(style: style))
      }
      VStack(spacing: 12) {
        ForEach(meta.facts(folder: item.garden)) { fact in
          LabeledContent { Text(fact.value).foregroundStyle(ink) } label: {
            Text(fact.id).foregroundStyle(quiet)
          }
            .accessibilityElement(children: .combine).accessibilityLabel(fact.id)
            .accessibilityValue(fact.value).accessibilityIdentifier("atlas-" + fact.id)
        }
      }
    }
    if let meta = data.detail, meta.note, !meta.version, let count = meta.children, count > 0,
       let page = data.shelf {
      let versions = data.results.dropFirst(graphStart).prefix(6).filter { $0.parent == item.id }
      if versions.isEmpty {
        Button("Show versions") { jump(0, in: page) }.buttonStyle(PlasmaButton(style: style))
      }
      ForEach(versions) { version in
        Button(version.title) {
          browse(version.id, 0, "", 2, follow: true, linkedAddress: location?.growthAddress(version.id))
        }.buttonStyle(PlasmaButton(style: style))
      }
      if count > 6 && !versions.isEmpty { graphPager(page, total: count) }
    }
    ForEach(query.isEmpty ? (item.tags ?? []) : [], id: \.self) { tag in
      Button("#" + tag) {
        if mode == 2, let library = data.place?.library {
          browse(library, 0, "#" + tag, 1, follow: true)
        } else {
          browse(lastFile, 0, "#" + tag, follow: true)
        }
      }
    }
    if query.isEmpty, let text = item.text, let link {
      ForEach(item.links ?? [], id: \.raw) { entry in
        Button {
          if let id = entry.id {
            let view = entry.kind == "note" && entry.context == nil ? 0 : 2
            browse(id, 0, "", view, follow: true, linkedAddress: entry.context == nil ? nil : entry.path)
          }
        } label: {
          Label(entry.label, systemImage: entry.icon)
        }.accessibilityLabel(entry.label).disabled(entry.id == nil).buttonStyle(PlasmaButton(style: style))
      }
      NoteReading(title: item.title, text: text, displayText: item.displayText, style: style) {
        guard let id = item.id.addingPercentEncoding(withAllowedCharacters: .alphanumerics),
          let current: Shelf = try? await link.call("/api/shelf?view=files&id=" + id + "&start=0&query="),
          current.revision == data.revision, current.focus == item.id, let row = current.current,
          row.id == item.id, row.title == item.title, let latest = row.text
        else { return false }
        return latest.utf8.elementsEqual(text.utf8)
      }.id(data.revision)
    }
    if query.isEmpty, item.original == true, item.openable != false, let link {
      if OriginalReader.supports(item.title) {
        OriginalReader(title: item.title, id: item.id, revision: data.revision, address: link.address,
          token: link.token, trust: HomeTrust(link.pin, applianceExpiry: nil), style: style,
          positions: playbackPositions)
          .id("original-\(mode)-\(item.id)-\(data.revision)")
      }
      FilePreview(style: style) { recheck in
        try await link.preview(id: item.id, revision: data.revision, recheck: recheck)
      }.id("\(mode):\(item.id):\(data.revision)")
    }
    if mode == 0 {
      if link?.edit == true && query.isEmpty { organize(item, data) }
      if mediaTitle != nil {
        Button("Clear filter") { searching = false; browse(item.id) }
      } else if data.supportsFavorites == true && query.isEmpty && item.garden {
        Button("Favorites", systemImage: "star") { browse(item.id, 0, "is:favorite", follow: true) }
          .buttonStyle(PlasmaButton(style: style))
      }
      if searching || (!query.isEmpty && (mediaTitle == nil || query.contains(" "))) {
        HStack {
          PlasmaInput(mediaTitle.map { "Search " + $0 } ?? "Search files or #tags", text: $term, style: style)
            .onSubmit { findFiles(in: item.id) }
          Button("Search") { findFiles(in: item.id) }
          if !query.isEmpty && mediaTitle == nil {
            Button("Clear") {
              searching = false
              browse(item.id)
            }
          }
        }
      }
      if !query.isEmpty && data.results.isEmpty { Text("No matches") }
      let places = query.isEmpty ? [:] : Dictionary(uniqueKeysWithValues: data.items.map { ($0.id, $0.pearl) })
      ForEach(item.garden || !query.isEmpty ? data.results : []) { child in
        let shown = data.shelf?.revealed == child.id
        let folders = GardenNavigation.path(to: child.id, in: places).dropLast()
        let path = folders.map(\.title).joined(separator: " › ")
        HStack(spacing: 4) {
          Button {
            browse(child.id, follow: true)
          } label: {
            HStack {
              Pearl(item: child.pearl, diameter: 18, style: style)
              VStack(alignment: .leading, spacing: 3) {
                Text(child.title)
                if !path.isEmpty { PlasmaButtonDetail(text: path) }
              }
              Spacer()
              Image(systemName: "chevron.right")
            }.padding(.horizontal, 12).frame(minHeight: 46).contentShape(Rectangle())
          }.buttonStyle(PlasmaButton(style: style, compact: true, chosen: shown, flat: !shown))
            .accessibilityLabel(child.title).accessibilityValue(path)
            .accessibilityAddTraits(shown ? .isSelected : [])
            .id(child.id)
          if !folders.isEmpty {
            Menu {
              ForEach(folders) { folder in
                Button(folder.title, systemImage: "folder") { browse(folder.id, follow: true) }
              }
            } label: {
              Image(systemName: "folder").frame(width: 44, height: 44)
            }.buttonStyle(PlasmaButton(style: style, compact: true))
              .accessibilityLabel("Folders for " + child.title).accessibilityValue(path)
          }
        }
      }
    }
  }
  // The service returns 24 connections or 96 search hits. Page through
  // either in groups of six, keeping the parent outside the count.
  private func jump(_ offset: Int, in page: Shelf.Page) {
    guard !busy, offset >= 0, offset < page.total else { return }
    let start = offset - offset % page.limit
    if start == page.start {
      graphStart = offset - start
      front = data?.results.dropFirst(graphStart).first?.id
    } else if let data {
      browse(data.focus, start, query, mode, group: offset - start)
    }
  }

  @ViewBuilder private func graphPager(_ page: Shelf.Page, total count: Int? = nil) -> some View {
    let total = count ?? page.total
    let first = page.start + graphStart
    let last = (total - 1) / 6 * 6
    let range = "\(first + 1)–\(min(first + 6, total)) of \(total)"
    HStack {
      Button { jump(first - 6, in: page) } label: { Image(systemName: "chevron.left") }
        .accessibilityLabel("Previous group").disabled(first == 0)
      Spacer(minLength: 0)
      Menu {
        if first > 0 { Button("First group") { jump(0, in: page) } }
        if first > page.limit {
          Button("Back \(page.limit)") { jump(first - page.limit, in: page) }
        }
        if first + page.limit < last {
          Button("Forward \(page.limit)") { jump(first + page.limit, in: page) }
        }
        if first < last { Button("Last group") { jump(last, in: page) } }
      } label: {
        HStack(spacing: 6) {
          Text(range).monospacedDigit()
          Image(systemName: "chevron.down").font(.caption)
        }.frame(minHeight: 44)
      }.buttonStyle(PlasmaButton(style: style))
        .accessibilityLabel("Jump to group").accessibilityValue(range)
      Spacer(minLength: 0)
      Button { jump(first + 6, in: page) } label: { Image(systemName: "chevron.right") }
        .accessibilityLabel("Next group").disabled(first >= last)
    }.disabled(busy)
  }

  @ViewBuilder private func collection(_ data: Shelf) -> some View {
    let rows = Array(data.results.dropFirst(graphStart).prefix(6))
    if rows.isEmpty {
      Text("Nothing here yet").foregroundStyle(quiet)
    } else {
      if mode == 3 {
        // Paging belongs to the collection. Opening the front pearl alone pushes a visit.
        TabView(selection: Binding(get: { front ?? rows[0].id }, set: { front = $0 })) {
          ForEach(rows) { child in
            Button {
              front = child.id
              browse(child.id, 0, "", child.garden ? 3 : 2, follow: true)
            } label: {
              VStack(spacing: 22) {
                Pearl(item: child.pearl, diameter: 84, style: style)
                Text(child.title).font(.headline).lineLimit(2)
              }.frame(maxWidth: .infinity, maxHeight: .infinity).contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityLabel("Open " + child.title).tag(child.id)
          }
        }.tabViewStyle(.page(indexDisplayMode: rows.count > 1 ? .always : .never)).frame(height: 246)
      } else {
        ForEach(rows) { child in
          Button {
            front = child.id
            browse(child.id, 0, "", child.garden ? 4 : 2, follow: true)
          } label: {
            HStack {
              Pearl(item: child.pearl, diameter: 18, style: style)
              Text(child.title).lineLimit(2)
              Spacer()
              Image(systemName: "chevron.forward")
            }.frame(minHeight: 44).contentShape(Rectangle())
          }.buttonStyle(PlasmaButton(style: style, compact: true, flat: true))
            .accessibilityLabel(child.title)
        }
      }
      Button(mode == 3 ? "Browse" : "Orbit") { mode = mode == 3 ? 4 : 3 }
        .accessibilityIdentifier("collection-toggle")
        .buttonStyle(PlasmaButton(style: style, compact: true))
      if let page = data.shelf, page.total > 6 { graphPager(page) }
    }
  }

  @ViewBuilder private func builder(_ data: Shelf, _ item: Shelf.Row, _ place: AtlasPlace) -> some View {
    if data.canBuildApps == true, let link, link.edit, query.isEmpty,
       place.app != nil || data.detail?.role == "builder" || item.id == place.library || item.id == place.apps {
      PairedBuilder(appID: place.app == nil ? nil : item.id, pinned: place.app?.pinned == true,
                    revision: data.revision, style: style) { packet in
        try await link.call("/api/atlas-app", body: packet)
      } changed: { id, action in
        let previous = location
        perform {
          lastSave = nil
          let target = id ?? item.id
          // Drop only the retired shortcut after a confirmed removal.
          var restore = previous
          if action == .removeFromApps, id != nil {
            restore = previous?.withoutShortcut(place.apps)
          }
          let created = action == .create && id != nil
          if !created, let restore {
            try await readVisit(link, restore)
          } else {
            try await read(link, target, 0, "", created ? 2 : mode)
          }
          if created { history.follow(from: previous, to: location) }
          if id == nil {
            notice = "Check this device’s Builder access and the latest copy in Library."
          } else {
            notice = action.receipt
          }
        }
      }
      .id(data.revision)
    }
  }

  @ViewBuilder private func atlasTools(_ data: Shelf, _ place: AtlasPlace) -> some View {
    Menu {
      Button(profile?.homeName ?? "Home", systemImage: "house") { browse(place.home, 0, "", mode, follow: true) }
        .accessibilityIdentifier("atlas-home")
      Button("Library", systemImage: "folder") { browse(place.library, 0, "", mode, follow: true) }
        .accessibilityIdentifier("atlas-library")
      if data.supportsFavorites == true {
        Button("Favorites", systemImage: "star") {
          browse(place.library, 0, "is:favorite", mode == 1 ? 1 : 0, follow: true)
        }
      }
      Button("Apps", systemImage: "square.grid.2x2") { browse(place.apps, 0, "", mode, follow: true) }
      if !place.shortcuts.isEmpty {
        Section("Added to Apps") {
          ForEach(data.items.filter { place.shortcuts.contains($0.id) }) { app in
            Button(app.title, systemImage: "app") { browse(app.id, 0, "", mode, follow: true) }
          }
        }
      }
      Button("Find in Atlas", systemImage: "magnifyingglass") { showFinder(true) }
      Button("Open address", systemImage: "link") { addressText = ""; openingAddress = true }
      Button("Show address", systemImage: "eye") { showingAddress = true }
      Button("Copy address", systemImage: "doc.on.doc") { UIPasteboard.general.string = place.address }
    } label: {
      if place.graft != nil { ToolbarIcon("Via Apps", "link") }
      else { ToolbarIcon("Go to", "globe") }
    }.buttonStyle(PlasmaButton(style: style, compact: true))
    .alert("Atlas address", isPresented: $showingAddress) {
      Button("Copy address", systemImage: "doc.on.doc") { UIPasteboard.general.string = place.address }
      Button("Close", role: .cancel) {}
    } message: {
      Text(verbatim: AtlasTarget.dimensions(place.address) + "\n\n" + place.address)
    }
    .alert("Open Atlas address", isPresented: $openingAddress) {
      TextField("Atlas address", text: $addressText)
        .textInputAutocapitalization(.never).autocorrectionDisabled()
      Button("Open") {
        let path = addressText.trimmingCharacters(in: .whitespacesAndNewlines)
        addressText = ""
        browse("", 0, "", 2, follow: true, linkedAddress: path)
      }
      Button("Cancel", role: .cancel) { addressText = "" }
    }
    if place.app != nil {
      Button {
        guard let link, let visit = location else { return }
        perform {
          // Never launch a cached project after its shortcut disappears.
          try await readVisit(link, visit)
          guard phase == .active, self.data?.focus == visit.id, self.data?.place?.app != nil
          else { throw LinkError.unavailableAddress }
          playing = true
        }
      } label: {
        ToolbarIcon("Run app", "play.fill")
      }.buttonStyle(PlasmaButton(style: style, compact: true))
        .sheet(isPresented: $playing, onDismiss: {
          playerChat = false
          playerTitle = ""
        }) {
          if let current = self.data?.current, let app = self.data?.place?.app, let link {
            AppPlayer(app: app, title: current.title, style: style, openGyro: { page in
              playerTitle = current.title + " · " + page
              playerChat = true
            })
            .disabled(busy)
            .sheet(isPresented: $playerChat, onDismiss: {
              playerTitle = ""
              if playing, let visit = location { perform { try await readVisit(link, visit) } }
            }) {
              PairedReader(link: link, style: style, allowAI: profile?.ai != false, wiki: false, shared: false,
                           local: link.profileName != nil, context: playerTitle, scope: nil) { id in
                playing = false
                playerChat = false
                browse(id, 0, "", 2, follow: true)
              }
            }
          }
        }
    }
  }

  private func advance(_ step: PhoneGuide, _ id: String, skip: Bool = false) {
    guard !busy, step == guideStep, data?.focus == id else { return }
    let (next, action) = step.advance(create: canWriteNote, skip: skip)
    guideHelp = false
    switch action {
    case .stay: guide = next
    case .write:
      guide = next
      beginNote(nil)
    case .map: browse(id, 0, "", HomeView.graph.rawValue, follow: true) { guide = next }
    case .home: browse("", follow: true) { guide = next }
    }
  }

  private func guideCue(_ step: PhoneGuide) -> String {
    switch step {
    case .access:
      if link?.manage == true { return "You can manage files on this phone." }
      return link?.edit == true ? "You can view and edit files." : "You can view files on this phone."
    case .note: return "Next opens a blank note in this folder."
    case .atlas: return "Next opens this item in Atlas."
    case .audience: return "Open Gyro to choose who gets a message."
    }
  }

  private func guidePanel(_ step: PhoneGuide, _ id: String) -> some View {
    let previous = step.back(create: canWriteNote)
    let done = step == .audience
    return VStack(alignment: .leading, spacing: 6) {
      HStack {
        Text("Gyro · " + step.title).font(.headline)
        Spacer()
        Button { guideHelp.toggle() } label: {
          ToolbarIcon(guideHelp ? "Close help" : "Learn more", "questionmark.circle")
        }
        Button { guideHelp = false; guide = step.paused } label: {
          ToolbarIcon("Continue later", "xmark")
        }
      }
      Text(guideHelp ? step.help : guideCue(step)).font(.subheadline)
      HStack {
        Button {
          if let previous { guideHelp = false; guide = previous.rawValue }
        } label: { Text("‹ Back").frame(maxWidth: .infinity) }
          .disabled(previous == nil).accessibilityLabel("Back one step")
        if step.optional {
          Button { advance(step, id, skip: true) } label: { Text("Skip").frame(maxWidth: .infinity) }
        } else {
          Color.clear.frame(maxWidth: .infinity, maxHeight: 1).accessibilityHidden(true)
        }
        Button { advance(step, id) } label: {
          Text(done ? "Done" : "Next ›").frame(maxWidth: .infinity)
        }
        .buttonStyle(PlasmaButton(style: style, compact: true, chosen: true))
        .accessibilityLabel(done ? "Finish guide" : "Next step")
      }
    }.buttonStyle(PlasmaButton(style: style, compact: true))
  }

  @ViewBuilder private func files(_ data: Shelf, _ item: Shelf.Row) -> some View {
    if let bin {
      recovery(bin)
    } else if let destination {
      picker(destination, item, data.revision)
    } else if !op.isEmpty {
      editor(item, data.revision)
    } else {
      if let guideStep { guidePanel(guideStep, item.id) }
      HStack {
        if let parent = item.parent {
          Button {
            browse(parent, 0, "", mode, follow: true)
          } label: {
            ToolbarIcon("Up", "arrow.up")
          }
          .buttonStyle(PlasmaButton(style: style, compact: true))
        }
        Text(query.isEmpty ? item.title : (mediaTitle ?? query)).font(.title.weight(.medium)).lineLimit(2)
        Spacer()
        if mode == 0 {
          if item.garden && item.parent == nil && query.isEmpty && !searching && profile?.shared != false {
            Button { household = .shared } label: { ToolbarIcon("Shared", "folder.badge.person.crop") }
              .buttonStyle(PlasmaButton(style: style, compact: true))
          }
          Button {
            searching.toggle()
          } label: {
            ToolbarIcon("Find", "magnifyingglass")
          }
          .buttonStyle(PlasmaButton(style: style, compact: true))
        } else if let place = data.place {
          if data.detail?.version == false {
            Button { household = .conversations } label: {
              ToolbarIcon("Conversations", "text.bubble")
            }.buttonStyle(PlasmaButton(style: style, compact: true))
          }
          atlasTools(data, place)
        }
      }
      let views: [HomeView] = item.garden && query.isEmpty
        ? [.files, .graph, mode == 4 ? .browse : .orbit, .meta] : [.files, .graph, .meta]
      ViewSelector(style: style, choices: views, selection: HomeView(rawValue: mode)) { view in
        if view == .files {
          browse(
            item.openable == false ? lastFile : item.id,
            query.isEmpty ? 0 : data.shelf?.start ?? 0, query,
            follow: location?.leavesAtlas(openable: item.openable != false) == true, group: graphStart)
        } else if (view == .graph && !query.isEmpty) || data.detail != nil {
          mode = view.rawValue
        } else {
          browse(item.id, 0, "", view.rawValue)
        }
      }
      if mode != 0, let place = data.place {
        builder(data, item, place)
      }
      if mode == 0, !searching, query.isEmpty, let changes = fileHistory(at: data.revision) {
        ViewThatFits(in: .horizontal) {
          HStack { replayButtons(changes, data.revision) }
          VStack(alignment: .leading) { replayButtons(changes, data.revision) }
        }
      }
      if mode == 3 || mode == 4 {
        collection(data)
      } else if mode == 1 {
        let parent = data.detail == nil ? nil : data.items.first { $0.id == item.parent }
        let visible = Array(data.results.dropFirst(graphStart).prefix(6))
        let near = [parent].compactMap { $0 }.filter { row in !visible.contains { $0.id == row.id } } + visible
        let center =
          query.isEmpty
          ? item.pearl
          : GardenItem(id: "search", title: mediaTitle ?? query, parent: nil, garden: true, links: [])
        PearlGraph(
          current: center, neighbors: near.map(\.pearl),
          select: { id in
            guard let row = near.first(where: { $0.id == id }) else { return }
            let path: String?
            if data.detail?.note == true, data.detail?.version == false, row.parent == item.id {
              path = location?.growthAddress(id)
            } else if id == item.parent {
              path = data.detail?.version == true ? location?.growthAddress(nil) : nil
            } else {
              path = location?.graphAddress(row.linkedAddress, shortcut: data.place?.shortcuts.contains(id) == true)
            }
            browse(id, 0, "", 1, follow: true, linkedAddress: path)
          },
          inspect: {
            if !query.isEmpty {
              mode = 0
            } else if data.detail != nil {
              mode = 2
            } else {
              browse(item.id, 0, "", 2)
            }
          }, style: style
        ).id(graphStart).frame(height: 430)
        if let page = data.shelf, page.total > 6 { graphPager(page) }
      } else {
        content(data, item)
      }
      if let page = data.shelf, mode == 0, item.garden || !query.isEmpty {
        if let hint = page.notice { Text(hint) }
        HStack {
          if page.start > 0 {
            Button("Previous") { browse(item.id, max(0, page.start - page.limit), query, mode) }
          }
          if page.start + page.limit < page.total {
            Button("Next") { browse(item.id, page.start + page.limit, query, mode) }
          }
        }
      }
    }
  }
  private func forget() {
    playbackPositions.clear()
    due.enabled = false
    lastSave = nil
    guard Link.remove() else {
      notice = "Couldn’t remove this pairing. Unlock the phone and try again."
      return
    }
    showingAddress = false
    openingAddress = false
    addressText = ""
    household = nil
    guide = ""
    guideHelp = false
    link = nil
    profile = nil
    visits.bind(scope: nil, permitted: false)
    data = nil
    notice = ""
    code = ""
    history = HomeHistory()
    graphStart = 0
    lastFile = ""
    term = ""
    query = ""
    mode = 0
    searching = false
    interruption = nil
    retryVisit = nil
    destination = nil
    bin = nil
    confirming = false
    op = ""
    attachments = []
    choices = nil
    draft = ""
    title = ""
  }

  @ViewBuilder private func recovery(_ reason: Connection) -> some View {
    if reason != .unavailable {
      Text(reason == .revoked ? "Access revoked" : "Home unavailable").font(.title2)
    }
    if reason == .unavailable {
      Button("Return to Library", systemImage: "folder") { browse("") }
    } else if !op.isEmpty {
      // Never replay a write whose response may have been lost.
      if !title.isEmpty { Text(title).textSelection(.enabled) }
      if !draft.isEmpty { Text(draft).textSelection(.enabled) }
      Button("Discard draft", role: .destructive) {
        op = ""
        title = ""
        draft = ""
        notice = ""
      }
    } else if reason == .revoked {
      Text("Get a new code from Devices in Home to reconnect.")
      Button("Pair again", action: forget)
    } else {
      Text("Check that Home is running and connected to your network.")
      Button("Retry connection") {
        if let link, let visit = retryVisit {
          perform { try await readVisit(link, visit) }
        } else {
          browse("")
        }
      }
      if let visit = retryVisit, visit.mode != 0 || visit.reveal != nil {
        Button("Return to Library") { browse("") }
      }
      Button("Forget on this phone", role: .destructive, action: forget)
    }
  }

  @ViewBuilder private var top: some View {
    HStack(spacing: 4) {
      Button {
        policyTicket += 1
        close()
      } label: { ToolbarIcon("Close", "xmark") }
      .buttonStyle(PlasmaButton(style: style, compact: true))
      .disabled(!op.isEmpty || busy || findingInAtlas)
      if interruption == nil && browsing {
        if history.back != nil {
          Button { revisit(forward: false) } label: {
            ToolbarIcon("Back", "arrow.backward")
          }.buttonStyle(PlasmaButton(style: style, compact: true)).accessibilityIdentifier("linkedBack").disabled(busy)
        }
        if history.forward != nil {
          Button { revisit(forward: true) } label: {
            ToolbarIcon("Forward", "arrow.forward")
          }.buttonStyle(PlasmaButton(style: style, compact: true)).accessibilityIdentifier("linkedForward").disabled(busy)
        }
      }
      if let profile, interruption == nil { Text(profile.homeName).font(.headline).lineLimit(1) }
      Spacer()
      if busy { ProgressView() }
      if interruption == nil && link != nil && browsing {
        Button { household = link?.profileName == nil ? .gyro : .people } label: {
          ToolbarIcon("Open Gyro", "bubble.left.and.bubble.right")
        }
          .buttonStyle(PlasmaButton(style: style, compact: true))
          .accessibilityIdentifier("openGyro")
          .disabled(busy)
        let count = showingCount ? due.count : nil
        Button {
          household = .calendar
        } label: {
          VStack(spacing: 1) {
            Image(systemName: "calendar")
            if let count {
              Text("\(count) due").font(.caption2.bold().monospacedDigit())
                .padding(.horizontal, 5).foregroundStyle(style.color(\.activeInk))
                .background(style.color(\.active), in: Capsule())
            }
          }.frame(minWidth: 44, minHeight: 44)
        }
        .accessibilityLabel("Calendar")
        .accessibilityValue(count.map { "\($0) due" } ?? "")
        .buttonStyle(PlasmaButton(style: style, compact: true))
        .disabled(busy)
        Menu {
          phoneOptions
        } label: {
          ToolbarIcon("Home options", "ellipsis")
        }
        .buttonStyle(PlasmaButton(style: style, compact: true))
        .disabled(busy)
      }
    }.padding(.horizontal, 16)
  }
  private var homeContent: some View {
    GeometryReader { box in
      let hero = box.size.height > 540 && browsing && (mode == 0 || mode == 2) && !searching
      let orbit = mode == 3 && browsing && interruption == nil && data?.current?.garden == true
      VStack(spacing: 8) {
        top
        ScrollViewReader { reader in
          ScrollView {
            VStack(alignment: .leading, spacing: 16) {
              if !notice.isEmpty { Text(notice).textSelection(.enabled) }
              if let interruption {
                recovery(interruption)
              } else if link == nil {
                HStack {
                  Text("I’m Gyro. Let’s set up your Home.").font(.headline)
                  Spacer()
                  Button { guideHelp.toggle() } label: {
                    ToolbarIcon(guideHelp ? "Close help" : "Learn more", "questionmark.circle")
                  }.buttonStyle(PlasmaButton(style: style, compact: true))
                }
                Text(guideHelp
                  ? "Check which profile and access you chose in Devices. Keep your PIN on Home. These tips work with AI off."
                  : "On the same Wi-Fi, open Devices in Home and paste your private pairing code here.")
                PlasmaInput("Pairing code", text: $code, style: style, secure: true)
                  .textInputAutocapitalization(.never).autocorrectionDisabled()
                Button("Pair device") {
                  let input = code
                  code = ""
                  perform {
                    let invitation = try Link(input)
                    let grant: Grant = try await invitation.call("/api/pair", body: [:])
                    let home = Link(invitation, grant)
                    try home.store()
                    playbackPositions = PlaybackPositions()
                    link = home
                    if home.profileName != nil { profile = .pending }
                    guideHelp = false
                    guide = PhoneGuide.access.rawValue
                    try await read(home, "")
                  }
                }.buttonStyle(PlasmaButton(style: style))
              } else if findingInAtlas {
                HStack {
                  Text("Find in Atlas").font(.title2.weight(.medium))
                  Spacer()
                  Button("Cancel") { showFinder(false) }
                }
                destinationPicker(addingLink: false)
              } else {
                if let data, let item = data.current { files(data, item) }
              }
            }.frame(maxWidth: .infinity, alignment: .leading).padding(18).background(
              style.color(\.panel),
              in: RoundedRectangle(cornerRadius: 30)
            )
            .padding(.horizontal, 14).padding(.top, hero && guideStep == nil && link != nil ? 164 : 12)
            .disabled(busy)
            .modifier(RouteMotion(page: route, authorized: link != nil && data != nil && interruption == nil))
          }.scrollDismissesKeyboard(.interactively)
            .onChange(of: data?.shelf?.revealed) { _, selected in
              if let selected { reader.scrollTo(selected, anchor: .center) }
            }
        }
      }.preference(key: HomeSceneLayout.self,
                   value: HomeSceneLayout(hero: hero, center: box.safeAreaInsets.top + 132, orbit: orbit))
    }.animation(reduced ? nil : .easeInOut(duration: 0.52), value: mood)
      .animation(reduced ? nil : .easeInOut(duration: 1), value: weather)
      .modifier(LocalLightingClock(mood: mood, hour: $localHour))
      .foregroundStyle(ink).tint(ink).buttonStyle(PlasmaButton(style: style))
      .interactiveDismissDisabled(!op.isEmpty || busy)
      .onChange(of: data?.focus) {
        if initialChat, let startChat, data != nil {
          initialChat = false
          household = startChat.party == .person || profile?.ai == false ? .people : .gyro
        }
      }
  }

  var body: some View {
    homeContent
      .sheet(item: $household) { area in
        if let link, interruption == nil {
          // Each area has its own grant. A denial here never unpairs Files.
          switch area {
          case .conversations:
            if let data, data.place != nil, data.detail?.version == false, let item = data.current {
              PairedReader(link: link, style: style, allowAI: profile?.ai != false, wiki: false, shared: false,
                           local: true, context: item.title, scope: item.id) { _ in }
                .id(item.id)
            }
          case .gyro, .people:
            PairedReader(link: link, style: style, allowAI: profile?.ai != false, wiki: false, shared: false,
                         local: area == .people, context: data?.current?.title, scope: nil) { id in
              household = nil
              browse(id, 0, "", 2, follow: true)
            }
          case .wikipedia, .shared:
            PrivatePanel(area == .shared ? .shared : .offline, link: link, style: style, allowAI: profile?.ai != false) { panel in
              PairedReader(link: link, style: style, allowAI: profile?.ai != false,
                           wiki: area == .wikipedia, shared: area == .shared,
                           local: false, context: nil, scope: nil, panel: panel) { _ in }
            }.id(link.visitScope + area.rawValue)
          case .calendar, .gyroTimer:
            PrivatePanel(.calendar, link: link, style: style, allowAI: profile?.ai != false) { panel in
              PairedCalendar(style: style, panel: panel, filesDue: due, startWithGyro: area == .gyroTimer) { packet in
                do { return try await link.call("/api/agenda", body: packet, panel: panel) }
                catch LinkError.access { return nil }
              } review: { text in
                let packet = ["op": "reviewTimer", "text": text]
                do { return try await link.call("/api/agenda", body: packet, panel: panel) }
                catch LinkError.access { return nil }
              }
            }.id(link.visitScope + area.rawValue)
          case .appliances, .gyroDevices:
            PrivatePanel(.lights, link: link, style: style, allowAI: profile?.ai != false) { panel in
              PairedSmartHome(style: style, panel: panel, startWithGyro: area == .gyroDevices) { packet, expiry in
                do { return try await link.call("/api/lights", body: packet, applianceExpiry: expiry, panel: panel) }
                catch LinkError.access { return nil }
              } review: { text, revision, expiry in
                let packet = ["op": "reviewAppliance", "text": text, "revision": revision]
                do { return try await link.call("/api/lights", body: packet, applianceExpiry: expiry, panel: panel) }
                catch LinkError.access { return nil }
              }
            }.id(link.visitScope + area.rawValue)
          }
        }
      }
      .onChange(of: showingCount) { if !showingCount { due.hide() } }
      .task(id: showingCount) {
        guard showingCount, let link else { return }
        while !Task.isCancelled {
          await due.refreshWhenReady {
            do {
              let reply: CalendarDueCount.Reply = try await link.call("/api/agenda", body: ["op": "dueCount"])
              return reply
            } catch LinkError.access { return nil }
          }
          do { try await Task.sleep(for: .seconds(15)) } catch { return }
        }
      }
      .onChange(of: profile?.mood.rareCalls) { forest.rare = $0 == true }
      .onChange(of: forestLevels) { forest.mix(forestLevels) }
      .onChange(of: forestBlocked) { if forestBlocked { forest.stop() } }
      .onChange(of: profile?.id) { forest.stop() }
      .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.interruptionNotification)) { _ in forest.stop() }
      .onDisappear { due.enabled = false; forest.stop() }
      .onChange(of: link?.token) {
        due.enabled = false
        household = nil
        lastSave = nil
      }
      .onAppear {
        if data == nil {
          visits.bind(scope: nil, permitted: false)
          if link?.profileName != nil { profile = .pending }
          if link != nil && interruption == nil { browse("") }
        }
      }
      .onChange(of: phase) {
        if phase == .background { code = ""; guideHelp = false }
        if phase == .background && profile != nil {
          policyTicket += 1
          visits.bind(scope: nil, permitted: false)
        }
        if phase == .active && !visits.permitted { checkVisits() }
      }
      .alert("Home name", isPresented: $renamingHome) {
        TextField("Home name", text: $homeName)
        Button("Cancel", role: .cancel) {}
        Button("Save") { if let packet = PhoneProfile.name(homeName) { savePreferences(packet) } }
          .disabled(PhoneProfile.name(homeName) == nil)
      }
  }
}

@MainActor final class PanelOwner: ObservableObject {
  @Published var route: PanelRoute
  init(_ area: PanelLocation.Area) { route = PanelRoute(area) }

  // A decoded error or a partial response must not mint a destination.
  func accepts(_ response: Any) -> Bool {
    switch route.area {
    case .shared:
      guard let page = response as? ProfileReply else { return false }
      return page.error == nil && page.folder != nil && page.rows != nil && page.revision != nil
    case .offline:
      guard let result = response as? CompanionReply else { return false }
      return result.error == nil && (result.article != nil || (result.edition != nil && result.hits != nil))
    case .calendar:
      return response is HomeAgenda || (response as? TimerReview)?.valid == true
    case .lights:
      guard let status = response as? SharedDevices else { return response is ApplianceReview }
      return status.connected && !status.revision.isEmpty && status.expiry > Date() && status.distinctDevices
    }
  }
}

struct PanelConversation: View {
  @ObservedObject var panel: PanelOwner
  @Environment(\.scenePhase) private var phase
  var body: some View {
    if phase == .active, let location = panel.route.current {
      Button { panel.route.open(location) } label: { ToolbarIcon("Conversations", "text.bubble") }
    }
  }
}

private struct PrivatePanel<Content: View>: View {
  let link: Link
  let style: LightingStyle
  let allowAI: Bool
  @ViewBuilder let content: (PanelOwner) -> Content
  @StateObject private var panel: PanelOwner
  @Environment(\.scenePhase) private var phase

  init(_ area: PanelLocation.Area, link: Link, style: LightingStyle, allowAI: Bool,
       @ViewBuilder content: @escaping (PanelOwner) -> Content) {
    self.link = link
    self.style = style
    self.allowAI = allowAI
    self.content = content
    _panel = StateObject(wrappedValue: PanelOwner(area))
  }

  var body: some View {
    content(panel)
      .onDisappear { panel.route.clear() }
      .onChange(of: phase) { if phase != .active { panel.route.clear() } }
      .sheet(item: $panel.route.selected) { location in
        if phase == .active, panel.route.current == location {
          PairedReader(link: link, style: style, allowAI: allowAI, wiki: false, shared: false,
                       local: true, context: location.area.title, scope: location.id) { _ in }
            .id(location.id)
        }
      }
  }
}

private struct CompanionReply: Decodable {
  struct Topic: Decodable, Identifiable {
    let id, revision, name: String
    let turns: [String]?
  }
  struct Review: Decodable { let summary, token: String }
  struct Choice: Decodable {
    struct Option: Decodable { let title: String; let folder: String? }
    let token: String
    let options: [Option]
  }
  struct Edition: Decodable, Identifiable { let id, title: String }
  struct Hit: Decodable { let title, token, detail, address: String }
  struct Article: Decodable {
    let title, text, address: String
    let token: String?
    let page, pages: Int?
  }
  let session, provider, model, message, destination, createdId, error, edition: String?
  let cloud, editionChanged: Bool?
  let topics: [Topic]?
  let topic: Topic?
  let review: Review?
  let choice: Choice?
  let editions: [Edition]?
  let hits: [Hit]?
  let article: Article?
}

private struct PairedReader: View {
  let link: Link
  let style: LightingStyle
  let allowAI, wiki, shared: Bool
  @State var local: Bool
  let context, scope: String?
  var panel: PanelOwner? = nil
  @EnvironmentObject private var visits: VisitExchange
  let visit: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var phase
  @State private var pending: Task<Void, Never>?
  @State private var model: CompanionReply?
  @State private var topic: CompanionReply.Topic?
  @State private var proposal: CompanionReply?
  @State private var createdId: String?
  @State private var offline = OfflineReader<[CompanionReply.Edition], [CompanionReply.Hit], CompanionReply.Article>()
  @State private var message = ""
  @State private var text = ""
  @State private var share = false

  private func clear() {
    pending?.cancel()
    pending = nil
    model = nil
    topic = nil
    createdId = nil
    proposal = nil
    offline.clear()
    text = ""
    share = false
    message = ""
  }

  private func send(_ op: String, _ fields: [String: Any] = [:]) {
    guard pending == nil else { return }
    var packet = fields
    if let scope {
      guard !wiki, !shared, !local, let route = ChatChoice.scopedAgent(op, id: scope) else { return }
      for (key, value) in route { packet[key] = value }
    } else { packet["op"] = op }
    if ["plan", "send", "choose", "confirm", "saveReply"].contains(op) { packet["session"] = model?.session }
    proposal = nil
    createdId = nil
    share = false
    message = ""
    pending = Task { @MainActor in
      defer { if !Task.isCancelled { pending = nil } }
      do {
        let reply: CompanionReply = try await link.call(wiki ? "/api/offline" : "/api/gyro", body: packet,
                                                      panel: wiki ? panel : nil)
        guard !Task.isCancelled else { return }
        if wiki {
          offline.receive(changed: reply.editionChanged == true, selected: reply.edition,
                          books: reply.editions, results: reply.hits, page: reply.article)
          message = reply.error ?? ""
          return
        }
        if let error = reply.error { message = error; return }
        if scope == nil, let id = reply.destination { visit(id); return }
        if reply.topics != nil { model = reply; topic = nil; text = "" }
        if let chat = reply.topic { topic = chat; text = "" }
        if let receipt = reply.message {
          createdId = scope == nil ? reply.createdId : nil
          message = receipt
          text = ""
        }
        if scope == nil, reply.review != nil || reply.choice != nil { proposal = reply }
      } catch LinkError.access {
        guard !Task.isCancelled else { return }
        clear()
        message = wiki ? "Ask the owner to share Wikipedia in Devices on Home." : "Ask the owner to share Gyro in Devices on Home."
      } catch {
        if !Task.isCancelled {
          message = wiki ? "Check your connection to Home." : "Check History or Library before trying again."
        }
      }
    }
  }

  @ViewBuilder private var encyclopedia: some View {
    if let article = offline.article {
      Button("Back to results") { offline.article = nil; message = "" }
      Text(article.title).font(.title2)
      if let token = article.token, let page = article.page, let pages = article.pages {
        Text("Page \(page) of \(pages)")
        if page > 1 {
          Button("Previous page") { send("article", ["address": article.address, "token": token, "page": page - 1]) }
        }
      }
      Text(article.text).textSelection(.enabled)
      if let token = article.token, let page = article.page, let pages = article.pages, page < pages {
        Button("Next page") { send("article", ["address": article.address, "token": token, "page": page + 1]) }
      }
    } else {
      TextField("Search Wikipedia", text: $offline.query).textFieldStyle(.roundedBorder)
      if let editions = offline.editions {
        Picker("Edition", selection: $offline.edition) {
          ForEach(editions) { Text($0.title).tag($0.id) }
        }
      }
      Button("Search") { send("search", ["text": offline.query, "edition": offline.edition]) }
        .disabled(offline.query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || offline.query.utf16.count > 160)
      if let hits = offline.hits {
        if hits.isEmpty { Text("No articles found.") }
        ForEach(hits, id: \.token) { hit in
          Button(hit.title) { send("article", ["address": hit.address, "token": hit.token]) }
          Text(hit.detail)
        }
      }
    }
  }

  @ViewBuilder private var composer: some View {
    if let review = proposal?.review {
      Text(review.summary)
      Button("Confirm change") { send("confirm", ["token": review.token]) }
      Button("Cancel") { proposal = nil }
    } else if let choice = proposal?.choice {
      ForEach(choice.options.indices, id: \.self) { index in
        let option = choice.options[index]
        Button([option.title,option.folder].compactMap { $0 }.joined(separator: " · ")) {
          send("choose", ["index": index, "token": choice.token])
        }
      }
      Button("Cancel") { proposal = nil }
    } else if let model, model.session != nil {
      Text([model.provider,model.model].compactMap { $0 }.joined(separator: " · ")).font(.footnote)
      if scope == nil, let topic, text.isEmpty {
        Button("Save reply as note") {
          send("saveReply", ["topicId": topic.id, "revision": topic.revision])
        }
      }
      TextField(scope == nil ? "Message or Library command" : "Message", text: $text, axis: .vertical)
        .accessibilityIdentifier("gyro-message")
        .textFieldStyle(.roundedBorder).lineLimit(2...6).onChange(of: text) { share = false }
      if scope == nil, let context {
        let next = ChatChoice.adding(context, to: text)
        Button("Add context", systemImage: "paperclip") { if let next { text = next; share = false } }
          .disabled(next == nil).accessibilityHint("Add the current title to this draft")
      }
      if model.cloud == true {
        Toggle("Send message and recent conversation to \(model.provider ?? "the cloud"). Charges may apply.", isOn: $share)
      }
      Group {
        Button("Send") {
          send("send", ["text": text, "topicId": topic?.id ?? "", "revision": topic?.revision ?? "", "share": share])
        }.disabled(model.cloud == true && !share)
        if scope == nil { Button("Files & navigation") { send("plan", ["text": text]) } }
      }.disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || text.utf16.count > 2000)
    } else if model != nil {
      Text("Choose a model on Home to start chatting.")
    }
  }

  @ViewBuilder private var conversation: some View {
    HStack {
      Button("History") { send("list") }
      Button("New chat") { topic = nil; text = ""; share = false; proposal = nil; message = ""; createdId = nil }
    }
    if let turns = topic?.turns {
      ForEach(turns.indices, id: \.self) { i in
        Text(i % 2 == 0 ? "You" : "Gyro").font(.headline)
        Text(turns[i]).textSelection(.enabled)
      }
    }
    composer
    if topic == nil {
      ForEach(model?.topics ?? []) { item in
        Button(item.name) { send("topic", ["topicId": item.id, "revision": item.revision]) }
      }
    }
  }

  var body: some View {
    if visits.inChat && visits.presented {
      // The isolated peer sees no paired identity, selection or draft.
      let id = visits.visitID
      VisitSheet(visits: visits, id: id).preferredColorScheme(.dark)
        .interactiveDismissDisabled()
        .onDisappear { visits.close(ifCurrent: id) }
    } else {
      chat
    }
  }

  private var chat: some View {
    VStack {
      HStack {
        if wiki || shared { Text(wiki ? "Offline Wikipedia" : "Shared").font(.title2) }
        else {
          Menu {
            if allowAI {
              Button("Agent", systemImage: "sparkles") {
                if local { local = false; send("list") }
              }
            }
            Button(ChatChoice.nearby.title, systemImage: "person.2") {
              if !local { clear(); local = true }
            }
            if visits.permitted {
              Button(ChatChoice.connected.title, systemImage: "video") { visits.open(inChat: true) }
                .disabled(visits.waiting != nil)
            }
          } label: {
            Label(local ? ChatChoice.nearby.title : ChatChoice.agent(cloud: model?.cloud).title,
                  systemImage: local ? "person.2" : "sparkles")
          }
        }
        Spacer()
        if let panel, wiki || shared {
          PanelConversation(panel: panel).buttonStyle(PlasmaButton(style: style, compact: true))
            .disabled(pending != nil)
        }
        Button { dismiss() } label: { ToolbarIcon("Done", "xmark") }
          .buttonStyle(PlasmaButton(style: style, compact: true))
          .accessibilityIdentifier("readerDone")
      }
      if !wiki && !shared && !local, let context, phase == .active {
        Label(context, systemImage: "scope").lineLimit(1).font(.caption)
      }
      if shared || local {
        ProfileSpace(shared: shared, edit: link.edit, profileName: link.profileName, context: context, scope: scope,
                     onDenied: { panel?.route.clear() }) { packet in
          do { return try await link.call(shared ? "/api/shared" : "/api/people", body: packet,
                                          panel: shared ? panel : nil) }
          catch LinkError.access { return nil }
        }
      } else {
        agentOrReader
      }
    }.padding().foregroundStyle(style.color(\.ink)).background(style.color(\.panel))
      .buttonStyle(PlasmaButton(style: style))
      .onAppear { if !wiki && !shared && !local { send("list") } }
      .onDisappear { clear() }
      .onChange(of: phase) {
        if phase != .active { clear() } else if !wiki && !shared && !local { send("list") }
      }
  }

  @ViewBuilder private var agentOrReader: some View {
      if !wiki {
        if let name = link.profileName { Label(name, systemImage: "person") }
        if let topic { Text(topic.name).font(.headline) }
      }
      if pending != nil { ProgressView() }
      if !message.isEmpty { Text(message) }
      if let createdId {
        Button("Open in Atlas") { visit(createdId) }
      }
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 14) {
          if wiki { encyclopedia } else { conversation }
        }.disabled(pending != nil)
      }.id(offline.article.map { $0.page ?? 1 }).scrollDismissesKeyboard(.interactively)
  }
}

// Only an explicit tap starts sound. Ambient respects Silent Mode and other apps.
@MainActor
private final class ForestAudio: ObservableObject {
  static let names = ["air", "water", "leaves", "rain", "wildlife"]
  @Published private(set) var active = false
  private var players: [AVAudioPlayer] = []

  var rare = false
  private var calling = true
  private var gain: Float = 0
  private var calls: Task<Void, Never>?

  func start(_ levels: [Float], rare: Bool) -> Bool {
    do {
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.ambient)
      try session.setActive(true)
      players = try Self.names.map { name in
        guard let url = Bundle.main.url(forResource: name, withExtension: "wav") else {
          throw CocoaError(.fileNoSuchFile)
        }
        let player = try AVAudioPlayer(contentsOf: url)
        player.numberOfLoops = -1
        player.volume = 0
        guard player.prepareToPlay() else { throw CocoaError(.fileReadUnknown) }
        return player
      }
      for player in players where !player.play() { throw CocoaError(.fileReadUnknown) }
      self.rare = rare
      active = true
      calling = true
      mix(levels)
      calls = Task { [weak self] in
        while !Task.isCancelled {
          let gap = Double.random(in: 45...155) * (self?.rare == true ? 3 : 1)
          let delay = self?.calling == true ? 6.5 : gap
          do { try await Task.sleep(for: .seconds(delay)) } catch { return }
          guard let self, !Task.isCancelled else { return }
          self.calling.toggle()
          self.players.last?.setVolume(self.calling ? self.gain : 0, fadeDuration: 0.35)
        }
      }
      return true
    } catch { stop(); return false }
  }

  func mix(_ levels: [Float]) {
    gain = levels.last ?? 0
    for (player, volume) in zip(players, levels) {
      player.setVolume(!calling && player === players.last ? 0 : volume, fadeDuration: 0.35)
    }
  }

  func stop() {
    calls?.cancel()
    calls = nil
    for player in players { player.stop() }
    players.removeAll()
    if active { active = false }
  }
}
