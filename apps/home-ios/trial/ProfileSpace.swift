import Foundation

/// A local cursor only. Never persist the invitation, selection or any draft here.
enum PhoneGuide: String, CaseIterable {
  case access, note, atlas, audience
  static let done = "done"
  var paused: String { "later-" + rawValue }
  var optional: Bool { self == .note || self == .atlas }

  static func current(_ value: String, create: Bool) -> Self? {
    guard let step = Self(rawValue: value) else { return nil }
    return step == .note && !create ? .atlas : step
  }
  static func resume(_ value: String) -> Self { allCases.first { $0.paused == value } ?? .access }
  static func menu(_ value: String) -> String {
    if value == done { return "Replay guide" }
    return allCases.contains { $0.paused == value } ? "Resume guide" : "Start guide"
  }

  var title: String {
    switch self {
    case .access: "Your access"
    case .note: "A private note"
    case .atlas: "Find it again"
    case .audience: "Your audience"
    }
  }
  var help: String {
    switch self {
    case .access: "Home checks each action. The owner can change access in Devices. These tips work with AI off."
    case .note: "Write a name and a note, then choose Save. Cancel leaves your Library unchanged."
    case .atlas: "Atlas shows how this item connects to others. Choose Files to return."
    case .audience: "Home checks conversation access separately. Opening a chat keeps your note private."
    }
  }
  func back(create: Bool) -> Self? {
    switch self {
    case .access: nil
    case .note: .access
    case .atlas: create ? .note : .access
    case .audience: .atlas
    }
  }

  enum Action { case stay, write, map, home }
  func advance(create: Bool, skip: Bool = false) -> (String, Action) {
    switch self {
    case .access: ((create ? Self.note : .atlas).rawValue, .stay)
    case .note: (Self.atlas.rawValue, create && !skip ? .write : .stay)
    case .atlas: (Self.audience.rawValue, skip ? .stay : .map)
    case .audience: (Self.done, .home)
    }
  }
}

/// A successful authenticated panel reply identifies a place, never a grant.
/// Global chat and Atlas scopes are owned by their existing routes.
struct PanelLocation: Equatable, Identifiable {
  enum Area: String {
    case calendar = "/api/agenda", lights = "/api/lights", shared = "/api/shared", offline = "/api/offline"
    var title: String {
      switch self {
      case .calendar: "Calendar"
      case .lights: "Smart Home"
      case .shared: "Shared"
      case .offline: "Offline Wikipedia"
      }
    }
  }
  let area: Area
  let parent, id: String

  init?(_ area: Area, _ address: String?) {
    guard let address, address.utf8.count == 86 else { return nil }
    let fields = address.components(separatedBy: "/")
    guard fields.count == 5, fields[0].isEmpty, fields[1] == "garden", fields[3] == "crux",
      UUID(uuidString: fields[2])?.uuidString.lowercased() == fields[2],
      UUID(uuidString: fields[4])?.uuidString.lowercased() == fields[4], fields[2] != fields[4]
    else { return nil }
    self.area = area
    parent = fields[2]
    id = fields[4]
  }
}

/// One instance per presented panel. Discard a late reply after a newer
/// request, denial, scene change or dismissal, even for the same endpoint.
struct PanelRoute {
  let area: PanelLocation.Area
  private var ticket: UUID?
  private(set) var current: PanelLocation?
  var selected: PanelLocation?

  init(_ area: PanelLocation.Area) { self.area = area }

  mutating func begin() -> UUID {
    let next = UUID()
    ticket = next
    return next
  }

  mutating func clear() {
    ticket = nil
    current = nil
    selected = nil
  }

  mutating func finish(_ request: UUID, path: String, address: String?) {
    guard ticket == request else { return }
    ticket = nil
    current = path == area.rawValue ? PanelLocation(area, address) : nil
    if selected != current { selected = nil }
  }

  mutating func open(_ location: PanelLocation) {
    guard location == current else { return }
    selected = location
  }
}

/// Only presentation preferences can be written from a paired phone.
struct PhoneProfile: Decodable, Equatable {
  struct Mood: Decodable, Equatable {
    let light, weather: String?
    var still, soft, slowGyro, pearl, rareCalls: Bool?
    var air, water, leaves, rain, wildlife: Int?
    var levels: [Int] { [air, water, leaves, rain, wildlife].map { min(100, max(0, $0 ?? 100)) } }
  }
  let id, homeName, role: String
  let mood: Mood
  let shared, homeChat, ai, external: Bool
  var visits: Bool { !id.isEmpty && (role == "admin" || role == "member") && external }

  // Do not inherit another pairing’s Mood or permissions during startup.
  static let pending = PhoneProfile(id: "", homeName: "Home", role: "", mood: .init(light: nil, weather: nil),
                                    shared: false, homeChat: false, ai: false, external: false)

  static func name(_ name: String) -> [String: Any]? {
    let value = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard (1...40).contains(value.utf16.count), value.rangeOfCharacter(from: .controlCharacters) == nil
    else { return nil }
    return ["op": "preferences", "homeName": value]
  }

  static func appearance(light: String? = nil, weather: String? = nil) -> [String: Any] {
    ["op": "preferences", "mood": ["light": light, "weather": weather].compactMapValues { $0 }]
  }
}

struct ChatChoice {
  enum Party { case agent, person }
  enum Location { case local, remote }
  let party: Party
  let location: Location?

  static let nearby = ChatChoice(party: .person, location: .local)
  static let connected = ChatChoice(party: .person, location: .remote)
  static func agent(cloud: Bool?) -> Self {
    ChatChoice(party: .agent, location: cloud.map { $0 ? .remote : .local })
  }

  // The paired Home alone resolves this ID. An item chat cannot plan a
  // command, save a reply or forward any display context to a provider.
  static func scopedAgent(_ op: String, id: String) -> [String: String]? {
    guard !id.isEmpty, ["list", "topic", "send"].contains(op) else { return nil }
    return ["op": op, "scope": id]
  }

  static func adding(_ context: String, to draft: String) -> String? {
    let next = draft + (draft.isEmpty ? "" : "\n") + context
    return !context.isEmpty && next.utf16.count <= 2000 ? next : nil
  }

  var title: String {
    switch (party, location) {
    case (.agent, .local): "Local agent"
    case (.agent, .remote): "Remote agent"
    case (.agent, nil): "Agent"
    case (.person, .local): "Local people"
    case (.person, .remote): "Connected people"
    case (.person, nil): "People"
    }
  }
}

/// The owner infers the sender from the pairing. Never include self in a group.
enum LocalAudience: Decodable, Hashable {
  case person(String), group([String])

  init(from decoder: Decoder) throws {
    let value = try decoder.singleValueContainer()
    if let id = try? value.decode(String.self) { self = .person(id) }
    else { self = .group(try value.decode([String].self)) }
  }

  static func selected(_ ids: Set<String>, in directory: ProfileReply) -> Self? {
    guard let me = directory.me, !ids.isEmpty, !ids.contains(me.id), !ids.contains("home"),
      ids.isSubset(of: Set(directory.people?.map(\.id) ?? []))
    else { return nil }
    if ids.count == 1, let id = ids.first { return .person(id) }
    return .group(ids.sorted())
  }

  func label(in people: [ProfileReply.Person]) -> String {
    switch self {
    case .person("home"): return "Everyone at Home"
    case .person(let id): return people.first { $0.id == id }?.name ?? ""
    case .group(let ids): return people.filter { ids.contains($0.id) }.map(\.name).joined(separator: ", ")
    }
  }

  func request(_ text: String? = nil, attachment: UUID? = nil) -> [String: Any]? {
    var body: [String: Any] = ["op": text == nil ? "read" : "send"]
    switch self {
    case .person(let id): body["to"] = id
    case .group(let ids): body["to"] = ids
    }
    if let text {
      guard attachment != nil || !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, text.utf16.count <= 2000
      else { return nil }
      if let attachment { body["attachment"] = attachment.uuidString.lowercased() }
      body["text"] = text
      body["requestId"] = UUID().uuidString.lowercased()
    }
    return body
  }
}

/// New drafts are local. Their first message uses one stable request ID even on
/// retry. Only the paired Home sees the Atlas ID. Existing rooms use room alone.
struct Conversation: Hashable {
  enum Route: Hashable { case global, draft(UUID, String?), room(String) }
  let to: LocalAudience
  let route: Route

  static func start(_ to: LocalAudience, scope: String?) -> Self {
    Self(to: to, route: .draft(UUID(), scope))
  }
  var isDraft: Bool {
    if case .draft = route { return true }
    return false
  }
  var isRoom: Bool {
    if case .room = route { return true }
    return false
  }

  static func list(_ scope: String?, page: Int = 0) -> [String: Any] {
    var packet: [String: Any] = ["op": "list"]
    if page > 0 { packet["page"] = page }
    packet["scope"] = scope
    return packet
  }

  func request(_ text: String? = nil, attachment: UUID? = nil) -> [String: Any]? {
    guard var packet = to.request(text, attachment: attachment) else { return nil }
    switch route {
    case .global: break
    case .draft(let id, let scope):
      guard text != nil else { return nil }
      packet["start"] = true
      packet["requestId"] = id.uuidString.lowercased()
      packet["scope"] = scope
    case .room(let id): packet["room"] = id
    }
    return packet
  }

  func resolved(_ reply: ProfileReply, sent: Bool = false) -> Self? {
    guard reply.to == to, reply.messages != nil, reply.room?.isEmpty != true else { return nil }
    switch route {
    case .global: return reply.room == nil ? self : nil
    case .room(let id): return reply.room == id ? self : nil
    case .draft:
      guard sent, let room = reply.room else { return nil }
      return Self(to: to, route: .room(room))
    }
  }
}

/// New drafts and Shared editors only check access. Never read another
/// conversation, change a read position, or replace an unsaved note.
struct ProfilePoll: Equatable {
  enum Action { case clear, keep, update }
  let me: String?
  let target: Conversation?
  let generation: Int
  var scope: String? = nil
  var page: Int = 0
  var folder: String? = nil

  var packet: [String: Any]? {
    if let folder { return ["op": "list", "id": folder] }
    if let target, !target.isDraft { return target.request() }
    return Conversation.list(scope, page: page)
  }

  // A nil response means explicit denial. Transport errors throw instead.
  func action(_ reply: ProfileReply?) -> Action {
    guard let reply else { return .clear }
    guard reply.error == nil else { return .keep }
    if let folder { return reply.folder?.id == folder ? .keep : .clear }
    if let target, !target.isDraft { return target.resolved(reply) == nil ? .clear : .update }
    guard let me, reply.me?.id == me, reply.people != nil else { return .clear }
    return target == nil ? .update : .keep
  }
}

struct ProfileReply: Decodable {
  let profile: PhoneProfile?
  struct Person: Decodable, Identifiable, Equatable { let id, name: String }
  struct Line: Decodable, Identifiable, Equatable {
    let id, from, name, text: String
    let agent: Bool?
    let attachment: ChatMedia?
    var label: String { agent == true ? "Agent · " + name : name }
    var hasText: Bool { !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
  }
  struct Agent: Decodable, Identifiable, Equatable {
    let id, name: String
    let remote: Bool
    var label: String { name + (remote ? " · Remote" : " · Local") }
  }
  let agents: [Agent]?
  struct Folder: Decodable { let id, title: String; let parent: String? }
  struct Entry: Decodable, Identifiable { let id, title, kind, by: String }
  struct Note: Decodable { let id, title, text, by: String }
  struct Recent: Decodable, Equatable {
    let to: LocalAudience
    let name, text: String
    let room, scopeTitle, subject: String?
    let unread: Int
    var chat: Conversation { Conversation(to: to, route: room.map(Conversation.Route.room) ?? .global) }
    var label: String { [name, scopeTitle].compactMap { $0 }.joined(separator: " · ") }
  }
  let threads: [Recent]?
  let more: Bool?
  let room: String?
  let me: Person?
  let people: [Person]?
  let to: LocalAudience?
  let messages: [Line]?
  let revision, error: String?
  let offset: Int?
  let data: String?
  let folder: Folder?
  let rows: [Entry]?
  let note: Note?

  func write(_ op: String, title: String, text: String) -> [String: Any]? {
    guard let revision, let folder, ["note", "folder", "save"].contains(op),
      !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, title.utf16.count <= 80,
      text.utf16.count <= 16000, op != "save" || note != nil
    else { return nil }
    var body: [String: Any] = ["op": op, "revision": revision, "title": title, "id": folder.id]
    if op == "save" { body["id"] = note?.id }
    if op != "folder" { body["text"] = text }
    return body
  }
}

/// Only MIME type, byte count and bounded binary chunks cross the pairing.
struct ChatMedia: Decodable, Equatable {
  static let limit = 16 * 1024 * 1024
  static let chunk = 48 * 1024
  static let formats = ["image/jpeg":"jpg", "image/png":"png", "audio/mpeg":"mp3",
                        "audio/wav":"wav", "audio/mp4":"m4a", "audio/webm":"webm",
                        "video/webm":"webm", "video/mp4":"mp4", "video/quicktime":"mov"]
  let mime: String
  let bytes: Int
  var valid: Bool { Self.formats[mime] != nil && (1...Self.limit).contains(bytes) }
  var title: String { mime.hasPrefix("image/") ? "Photo" : mime.hasPrefix("audio/") ? "Audio" : "Video" }
  var icon: String { mime.hasPrefix("image/") ? "photo" : mime.hasPrefix("audio/") ? "waveform" : "video" }

  func piece(_ reply: ProfileReply, at offset: Int) throws -> Data {
    let count = min(Self.chunk, bytes - offset)
    guard valid, offset >= 0, count > 0, reply.error == nil, reply.offset == offset + count,
          let encoded = reply.data, encoded.utf8.count == 4 * ((count + 2) / 3),
          let part = Data(base64Encoded: encoded), part.count == count,
          part.base64EncodedString() == encoded else { throw URLError(.badServerResponse) }
    return part
  }
}

final class ChatUpload {
  let media: ChatMedia
  private let bytes: Data
  private let id = UUID()
  private let requestID = UUID()
  private(set) var offset = 0

  init?(mime: String, bytes: Data) {
    media = ChatMedia(mime: mime, bytes: bytes.count)
    guard media.valid else { return nil }
    self.bytes = bytes
  }

  var packet: [String: Any]? {
    guard offset < media.bytes else { return nil }
    let end = min(offset + ChatMedia.chunk, media.bytes)
    return ["op": "upload", "upload": id.uuidString.lowercased(), "mime": media.mime,
            "bytes": media.bytes, "offset": offset, "data": bytes[offset..<end].base64EncodedString()]
  }

  func accept(_ reply: ProfileReply) throws {
    let end = min(offset + ChatMedia.chunk, media.bytes)
    guard end > offset, reply.error == nil, reply.offset == end else { throw URLError(.badServerResponse) }
    offset = end
  }

  func send(in chat: Conversation, caption: String) -> [String: Any]? {
    guard var send = chat.request(caption, attachment: id) else { return nil }
    if !chat.isDraft { send["requestId"] = requestID.uuidString.lowercased() }
    return send
  }
}

/// Build every request from one explicit selection before asking the first
/// agent. New replies cannot become inputs to any remaining agent.
struct AgentSelection {
  let lines: [ProfileReply.Line]
  let agents: [ProfileReply.Agent]
  var prompt: String { lines.map(\.text).joined(separator: "\n\n") }
  var ready: Bool {
    !agents.isEmpty && !lines.isEmpty && lines.allSatisfy(\.hasText) && prompt.utf16.count <= 2000
  }

  func requests(in chat: Conversation) -> [[String: Any]] {
    guard ready, let base = chat.request() else { return [] }
    return agents.map { agent in
      var packet = base
      packet["op"] = "ask"
      packet["agent"] = agent.id
      packet["messageIds"] = lines.map(\.id)
      packet["confirm"] = true
      packet["requestId"] = UUID().uuidString.lowercased()
      return packet
    }
  }
}

#if os(iOS)
import SwiftUI
import UniformTypeIdentifiers
import AVKit
import ImageIO

private struct ChatPreview: View {
  let media: ChatMedia
  let data: Data
  @State private var image: UIImage?
  @State private var player: AVPlayer?
  @State private var file: URL?
  @State private var failed = false

  var body: some View {
    Group {
      if let image { Image(uiImage: image).resizable().scaledToFit() }
      else if let player { VideoPlayer(player: player).frame(minHeight: 240) }
      else if failed { Text("This file cannot be opened on this phone.") }
      else { ProgressView() }
    }
    .onAppear {
      if media.mime.hasPrefix("image/") {
        let options = [kCGImageSourceCreateThumbnailFromImageAlways: true,
                       kCGImageSourceCreateThumbnailWithTransform: true,
                       kCGImageSourceThumbnailMaxPixelSize: 2048] as [CFString: Any]
        if let source = CGImageSourceCreateWithData(data as CFData, nil),
           let thumb = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) {
          image = UIImage(cgImage: thumb)
        } else { failed = true }
      } else if let ext = ChatMedia.formats[media.mime] {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
          .appendingPathExtension(ext)
        file = url
        do {
          try data.write(to: url, options: [.atomic, .completeFileProtection])
          let av = AVPlayer(url: url)
          av.allowsExternalPlayback = false
          player = av
        } catch { failed = true }
      }
    }
    .onDisappear {
      player?.pause()
      player?.replaceCurrentItem(with: nil)
      player = nil
      image = nil
      if let file { try? FileManager.default.removeItem(at: file) }
      file = nil
    }
  }
}

private struct AskAgents: View {
  let lines: [ProfileReply.Line]
  let agents: [ProfileReply.Agent]
  let audience: String
  let cancel: () -> Void
  let send: (AgentSelection) -> Void
  @State private var chosen = Set<String>()
  @State private var recipients = Set<String>()
  @State private var review: AgentSelection?

  private func option(_ label: String, _ id: String, _ set: Binding<Set<String>>) -> some View {
    Toggle(label, isOn: Binding(get: { set.wrappedValue.contains(id) }, set: { on in
      if on { set.wrappedValue.insert(id) } else { set.wrappedValue.remove(id) }
    }))
  }

  var body: some View {
    Button("Cancel", action: cancel)
    if let review {
      Text("Replies to " + audience).font(.headline)
      ForEach(review.agents) { agent in Text(agent.label) }
      if review.agents.contains(where: \.remote) { Text("Provider charges may apply.") }
      Text(verbatim: review.prompt).textSelection(.enabled)
      Button("Send", systemImage: "paperplane") { send(review) }
      Button("Edit selection") { self.review = nil }
    } else {
      Text("Messages").font(.headline)
      ForEach(lines) { line in option(line.label + "\n" + line.text, line.id, $chosen) }
      Text("Agents").font(.headline)
      ForEach(agents) { agent in option(agent.label, agent.id, $recipients) }
      let selection = AgentSelection(lines: lines.filter { chosen.contains($0.id) },
                                     agents: agents.filter { recipients.contains($0.id) })
      if selection.prompt.utf16.count > 2000 { Text("Select up to 2,000 characters.") }
      Button("Review") { review = selection }.disabled(!selection.ready)
    }
  }
}

/// A short-lived sheet. A denied grant clears just this area, never Files.
struct ProfileSpace: View {
  let shared, edit: Bool
  let profileName: String?
  let context, scope: String?
  var onDenied: () -> Void = {}
  let post: ([String: Any]) async throws -> ProfileReply?
  @Environment(\.scenePhase) private var phase
  @State private var pending: Task<Void, Never>?
  @State private var page: ProfileReply?
  @State private var pageIndex = 0
  @State private var generation = 0
  @State private var visibleMessage: String?
  @State private var selected = Set<String>()
  @State private var target: Conversation?
  @State private var lines: [ProfileReply.Line] = []
  @State private var agents: [ProfileReply.Agent] = []
  @State private var asking = false
  @State private var choosingFile = false
  @State private var pickingFor: Conversation?
  @State private var upload: ChatUpload?
  @State private var preview: (ChatMedia, Data)?
  @State private var drafts: [Conversation: String] = [:]
  @State private var editing = ""
  @State private var title = ""
  @State private var text = ""
  @State private var notice = ""

  private func reset() {
    generation += 1
    visibleMessage = nil
    pending?.cancel()
    pending = nil
    page = nil
    pageIndex = 0
    target = nil
    selected.removeAll()
    drafts.removeAll()
    agents = []
    asking = false
    choosingFile = false
    pickingFor = nil
    preview = nil
    upload = nil
    lines = []
    editing = ""
    title = ""
    text = ""
    notice = ""
  }

  private func denied() {
    onDenied()
    reset()
    notice = shared ? "Ask Home for Shared access." : "Ask Home for local chat access."
  }

  private var visibleProfile: ProfilePoll? {
    guard phase == .active, pending == nil, let page else { return nil }
    if shared {
      guard let folder = page.folder else { return nil }
      return ProfilePoll(me: nil, target: nil, generation: generation, folder: folder.id)
    }
    guard let me = page.me else { return nil }
    return ProfilePoll(me: me.id, target: target, generation: generation, scope: scope, page: pageIndex)
  }

  // Keep stable row identities, the editor and the scroll position intact.
  private func observeProfile() async {
    guard let read = visibleProfile, let packet = read.packet else { return }
    while !Task.isCancelled {
      do {
        try await Task.sleep(for: .seconds(5))
        guard visibleProfile == read, !Task.isCancelled else { return }
        let reply = try await post(packet)
        guard !Task.isCancelled, visibleProfile == read else { return }
        switch read.action(reply) {
        case .clear: denied(); return
        case .keep: continue
        case .update: break
        }
        guard let reply else { return }
        if let messages = reply.messages {
          if messages != lines { lines = messages }
        } else if reply.profile != page?.profile || reply.threads != page?.threads || reply.people != page?.people || reply.more != page?.more {
          page = reply
          selected.formIntersection((reply.people ?? []).map(\.id))
        }
      } catch {
        // A missed poll never replays a send or clears an unsent draft.
        if Task.isCancelled { return }
      }
    }
  }

  private func loadAgents() async {
    agents = []
    asking = false
    guard let target, !target.isDraft, !shared, phase == .active else { return }
    do {
      let result = try await post(["op": "agents"])
      guard !Task.isCancelled, phase == .active, self.target == target else { return }
      guard let result else { denied(); return }
      agents = result.agents ?? []
    } catch {
      // Agent discovery is optional. A network error leaves human chat intact.
    }
  }

  private func ask(_ selection: AgentSelection, in chat: Conversation) {
    guard pending == nil, phase == .active, target == chat, asking else { return }
    let packets = selection.requests(in: chat)
    asking = false
    notice = ""
    generation += 1
    pending = Task { @MainActor in
      defer { if !Task.isCancelled { pending = nil } }
      for packet in packets {
        guard !Task.isCancelled, phase == .active, target == chat else { return }
        do {
          let result = try await post(packet)
          guard !Task.isCancelled, phase == .active, target == chat else { return }
          guard let result else { denied(); return }
          if let error = result.error { notice = error; return }
          guard chat.resolved(result) == chat, let messages = result.messages else { denied(); return }
          lines = messages
        } catch {
          if !Task.isCancelled { notice = "Check the conversation before asking again." }
          return
        }
      }
    }
  }

  private static func readFile(_ url: URL) async throws -> ChatUpload {
    let granted = url.startAccessingSecurityScopedResource()
    defer { if granted { url.stopAccessingSecurityScopedResource() } }
    let meta = try url.resourceValues(forKeys: [.fileSizeKey, .contentTypeKey, .isRegularFileKey])
    let type = meta.contentType?.preferredMIMEType ?? ""
    let aliases = ["audio/x-wav": "audio/wav", "audio/vnd.wave": "audio/wav",
                   "audio/x-m4a": "audio/mp4", "video/x-m4v": "video/mp4"]
    let mime = aliases[type] ?? type
    guard meta.isRegularFile == true, let size = meta.fileSize, ChatMedia(mime: mime, bytes: size).valid
    else { throw URLError(.cannotOpenFile) }
    let input = try FileHandle(forReadingFrom: url)
    defer { try? input.close() }
    var bytes = Data()
    while let chunk = try input.read(upToCount: ChatMedia.chunk), !chunk.isEmpty {
      try Task.checkCancellation()
      guard bytes.count + chunk.count <= size else { throw URLError(.dataLengthExceedsMaximum) }
      bytes.append(chunk)
    }
    guard bytes.count == size, let file = ChatUpload(mime: mime, bytes: bytes)
    else { throw URLError(.cannotDecodeContentData) }
    return file
  }

  private func picked(_ result: Result<URL, Error>) {
    defer { pickingFor = nil }
    guard let chat = pickingFor, target == chat, case .success(let url) = result,
          phase == .active, pending == nil, let me = page?.me else { return }
    generation += 1
    notice = ""
    pending = Task { @MainActor in
      defer { if !Task.isCancelled { pending = nil } }
      do {
        let file = try await Self.readFile(url)
        guard !Task.isCancelled, phase == .active, target == chat else { return }
        // Never attach after a slow document read without checking this
        // profile again. The check carries neither file nor caption.
        let check = ProfilePoll(me: me.id, target: nil, generation: generation, scope: scope, page: pageIndex)
        let directory: ProfileReply?
        do { directory = try await post(Conversation.list(scope, page: pageIndex)) }
        catch {
          if !Task.isCancelled { notice = "Check Home and choose the attachment again." }
          return
        }
        guard !Task.isCancelled, phase == .active, target == chat else { return }
        switch check.action(directory) {
        case .clear: denied()
        case .keep: notice = "Check Home and choose the attachment again."
        case .update: upload = file
        }
      } catch {
        if !Task.isCancelled { notice = "Choose a supported photo, audio or video file up to 16 MiB." }
      }
    }
  }

  private func download(_ line: ProfileReply.Line) {
    guard let media = line.attachment, media.valid, pending == nil, phase == .active,
          let target, !target.isDraft else { return }
    generation += 1
    notice = ""
    pending = Task { @MainActor in
      defer { if !Task.isCancelled { pending = nil } }
      do {
        var bytes = Data()
        while bytes.count < media.bytes {
          try Task.checkCancellation()
          let reply = try await post(["op": "download", "message": line.id, "offset": bytes.count])
          guard !Task.isCancelled, phase == .active, self.target == target else { return }
          guard let reply else { denied(); return }
          bytes.append(try media.piece(reply, at: bytes.count))
        }
        preview = (media, bytes)
      } catch {
        if !Task.isCancelled { notice = "Couldn’t open this file. Check Home and try again." }
      }
    }
  }

  private func sendMessage(_ chat: Conversation) {
    if let upload { submit(upload.send(in: chat, caption: text), to: chat, file: upload) }
    else { submit(chat.request(text), to: chat) }
  }

  private func submit(_ packet: [String: Any]?, to audience: Conversation? = nil,
                      file: ChatUpload? = nil) {
    guard pending == nil, let packet, phase == .active else { return }
    generation += 1
    notice = ""
    pending = Task { @MainActor in
      defer { if !Task.isCancelled { pending = nil } }
      do {
        if let file {
          while let part = file.packet {
            try Task.checkCancellation()
            let receipt = try await post(part)
            guard !Task.isCancelled, phase == .active, target == audience else { return }
            guard let receipt else { denied(); return }
            try file.accept(receipt)
          }
        }
        try Task.checkCancellation()
        let reply = try await post(packet)
        guard !Task.isCancelled, phase == .active else { return }
        guard let reply else { denied(); return }
        if let error = reply.error { notice = error; return }
        if let audience {
          let sent = packet["op"] as? String == "send"
          guard let chat = audience.resolved(reply, sent: sent), let messages = reply.messages
          else { throw URLError(.badServerResponse) }
          if target != audience { text = drafts[chat] ?? "" }
          target = chat
          lines = messages
          if sent { text = ""; drafts[audience] = nil; upload = nil }
        } else {
          guard shared ? (reply.folder != nil && reply.revision != nil && reply.rows != nil)
                       : (reply.me != nil && reply.people != nil) else { throw URLError(.badServerResponse) }
          if let target { drafts[target] = text.isEmpty ? nil : text }
          upload = nil
          preview = nil
          page = reply
          pageIndex = packet["page"] as? Int ?? 0
          visibleMessage = nil
          target = nil
          selected.removeAll()
          lines = []
          let opening = packet["op"] as? String == "open"
          editing = opening && reply.note != nil ? "save" : ""
          text = opening ? reply.note?.text ?? "" : ""
          title = opening ? reply.note?.title ?? "" : ""
        }
      } catch {
        if !Task.isCancelled { notice = "Check Home. Refresh before trying again." }
      }
    }
  }

  private func list(_ id: String? = nil, at index: Int? = nil) {
    var packet = Conversation.list(scope, page: index ?? pageIndex)
    if let id { packet["id"] = id }
    submit(packet)
  }

  private func refresh() {
    if let target { submit(target.request(), to: target) }
    else { list(page?.folder?.id) }
  }

  private func open(_ chat: Conversation) {
    if !chat.isDraft { submit(chat.request(), to: chat); return }
    generation += 1
    lines = []
    notice = ""
    target = chat
    text = drafts[chat] ?? ""
  }

  @ViewBuilder private func contacts(_ page: ProfileReply) -> some View {
    let people = (page.people ?? []).filter { $0.id != page.me?.id }
    let eligible = lines.filter(\.hasText)
    if let (media, data) = preview {
      Button("Close", systemImage: "xmark") { preview = nil }
      ChatPreview(media: media, data: data)
    } else if let target, asking {
      AskAgents(lines: eligible, agents: agents, audience: target.to.label(in: people),
                cancel: { asking = false }, send: { ask($0, in: target) })
    } else if let target {
      ForEach(lines) { line in
        VStack(alignment: .leading) {
          Text(line.label).font(.caption.bold())
          if line.hasText { Text(line.text).textSelection(.enabled) }
          if let media = line.attachment, media.valid {
            Button(media.title, systemImage: media.icon) { download(line) }
          }
        }.id(line.id)
      }
      if !target.isDraft && !agents.isEmpty && !eligible.isEmpty {
        Button("Ask agents", systemImage: "sparkles") { asking = true }
      }
      Text("To " + target.to.label(in: people)).font(.headline)
      TextField("Message", text: $text, axis: .vertical).lineLimit(2...6).textFieldStyle(.roundedBorder)
      if let upload {
        Button("Remove " + upload.media.title, systemImage: "xmark.circle") { self.upload = nil }
      }
      HStack {
        if upload == nil {
          Button { pickingFor = target; choosingFile = true } label: { ToolbarIcon("Attach file", "paperclip") }
        }
        if scope == nil, !target.isRoom, let context {
          let next = ChatChoice.adding(context, to: text)
          Button("Add context", systemImage: "scope") { if let next { text = next } }
            .disabled(next == nil).accessibilityHint("Add the current title to this draft")
        }
        Button("Send", systemImage: "paperplane") { sendMessage(target) }
          .disabled(text.utf16.count > 2000 || (upload == nil && text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty))
      }
    } else {
      let threads = (page.threads ?? []).filter { scope == nil || $0.room != nil }
      let unsent = drafts.keys.filter { to in !threads.contains { $0.chat == to } }
        .sorted { $0.to.label(in: people) < $1.to.label(in: people) }
      if !threads.isEmpty || !unsent.isEmpty || pageIndex > 0 || page.more == true {
        HStack {
          Text("Recent").font(.headline)
          Spacer()
          if pageIndex > 0 {
            Button { list(at: pageIndex - 1) } label: { ToolbarIcon("Newer conversations", "chevron.left") }
          }
          if page.more == true {
            Button { list(at: pageIndex + 1) } label: { ToolbarIcon("Older conversations", "chevron.right") }
          }
        }
        ForEach(unsent, id: \.self) { to in
          Button("Draft · " + to.to.label(in: people) + " · " + (drafts[to] ?? "")) { open(to) }
        }
        ForEach(threads, id: \.chat) { thread in
          Button { open(thread.chat) } label: {
            HStack {
              VStack(alignment: .leading) {
                Text(thread.label).lineLimit(1)
                if let subject = thread.subject, subject != thread.text || drafts[thread.chat] != nil {
                  Text(subject).lineLimit(1)
                }
                Text(drafts[thread.chat].map { "Draft · " + $0 } ?? thread.text).lineLimit(1).font(.caption)
              }
              Spacer()
              if thread.unread > 0 {
                Text("\(thread.unread)").font(.caption.bold()).accessibilityLabel("\(thread.unread) unread")
              }
            }
          }
        }
      }
      Text("New chat").font(.headline)
      if page.profile?.homeChat != false {
        Button("Everyone at Home", systemImage: "house") {
          open(.start(.person("home"), scope: scope))
        }
      }
      ForEach(people) { person in
        Toggle(person.name, isOn: Binding(get: { selected.contains(person.id) }, set: {
          if $0 { selected.insert(person.id) } else { selected.remove(person.id) }
        }))
      }
      if let target = LocalAudience.selected(selected, in: page) {
        Button("New chat", systemImage: "bubble.left") { open(.start(target, scope: scope)) }
      }
    }
  }

  @ViewBuilder private func folder(_ page: ProfileReply, _ folder: ProfileReply.Folder) -> some View {
    Text("Everyone at Home").font(.caption)
    Text(folder.title).font(.headline)
    if !edit, let note = page.note {
      Text(note.title).font(.headline)
      Text(note.by).font(.caption)
      Text(note.text).textSelection(.enabled)
      Button("Back", systemImage: "chevron.left") { list(folder.id) }
    } else if !editing.isEmpty {
      TextField("Title", text: $title).textFieldStyle(.roundedBorder)
      if editing != "folder" {
        TextField("Note", text: $text, axis: .vertical).lineLimit(4...14).textFieldStyle(.roundedBorder)
      }
      if editing == "save", let note = page.note { Text(note.by).font(.caption) }
      let packet = page.write(editing, title: title, text: text)
      HStack {
        Button("Cancel") { list(folder.id) }
        Button("Save") { submit(packet) }.disabled(packet == nil)
      }
    } else {
      if let parent = folder.parent { Button("Up", systemImage: "arrow.up") { list(parent) } }
      if edit {
        HStack {
          Button("New folder", systemImage: "folder.badge.plus") { editing = "folder" }
          Button("New note", systemImage: "square.and.pencil") { editing = "note" }
        }
      }
      ForEach(page.rows ?? []) { row in
        if row.kind == "file" { Label(row.title, systemImage: "doc") }
        else {
          Button(row.title, systemImage: row.kind == "folder" ? "folder" : "note.text") {
            if row.kind == "folder" { list(row.id) }
            else { submit(["op": "open", "id": row.id]) }
          }
        }
        Text(row.by).font(.caption)
      }
    }
  }

  var body: some View {
    VStack(alignment: .leading) {
      HStack {
        if target != nil {
          Button { list() } label: { ToolbarIcon("Conversations", "chevron.left") }
        }
        if let name = page?.me?.name ?? profileName { Label(name, systemImage: "person") }
        Spacer()
        if pending != nil { ProgressView() }
        if !asking, preview == nil, editing.isEmpty, target?.isDraft != true {
          Button(action: refresh) { ToolbarIcon("Refresh", "arrow.clockwise") }
        }
      }
      if phase == .active, !shared {
        if scope == nil, let target, target.isRoom {
          let thread = page?.threads?.first { $0.chat == target }
          if let title = thread?.scopeTitle ?? thread?.subject ?? lines.first?.text {
            Label(title, systemImage: "text.bubble").lineLimit(1).font(.caption)
          }
        } else if let context {
          Label(context, systemImage: "scope").lineLimit(1).font(.caption)
        }
      }
      if !notice.isEmpty { Text(notice) }
      ScrollView {
        VStack(alignment: .leading, spacing: 12) {
          if let page {
            if shared, let current = page.folder { folder(page, current) }
            else if !shared { contacts(page) }
          }
        }.frame(maxWidth: .infinity, alignment: .leading)
        .scrollTargetLayout(isEnabled: target != nil)
        .modifier(RouteMotion(page: (page?.folder?.id ?? "") + editing + (target == nil ? "list" : "chat"),
                              authorized: page != nil))
      }.defaultScrollAnchor(target == nil || asking ? .top : .bottom)
        .scrollPosition(id: $visibleMessage)
        .scrollDismissesKeyboard(.interactively)
    }.disabled(pending != nil)
      .fileImporter(isPresented: $choosingFile,
                    allowedContentTypes: ChatMedia.formats.keys.compactMap { UTType(mimeType: $0) }
                      + [.mpeg4Audio, .wav],
                    onCompletion: picked)
      .task(id: target) { await loadAgents() }
      .task(id: visibleProfile) { await observeProfile() }
      .onAppear { list() }
      .onDisappear { reset() }
      .onChange(of: scope) { reset(); list() }
      .onChange(of: phase) { if phase == .active { list() } else { reset() } }
  }
}
#endif
