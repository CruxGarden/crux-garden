import Combine
import CryptoKit
import Foundation
import Network

// The mobile client is a peer. It uses its own identity per contact and never
// calls the paired Home's owner-only endpoints. All socket callbacks use main.
@MainActor
final class VisitExchange: ObservableObject {
  typealias Object = [String: Any]
  typealias Reply = (Int, Object) -> Void
  @Published private(set) var incoming: VisitContact?
  // A dismissed picker, alert or WKWebView can still deliver callbacks as
  // another visit opens. Closing a visit invalidates all of its old UI.
  private(set) var visitID = UUID()
  @Published private(set) var presented = false
  private(set) var inChat = false
  @Published var selectingProfile = false
  @Published private(set) var review: VisitMeetingProfile?
  struct Wait {
    let family: String
    let route: VisitPath
    let endpoint: String?
    let until: Date
    let incoming: Bool
  }
  @Published private(set) var waiting: Wait?
  @Published var waitFailed = false
  private(set) var assisted = false
  private var meeting: VisitMeeting?
  private var introduction: Task<Void, Never>?
  private let meetingPost: VisitMeeting.Post?
  private var front = false
  @Published private(set) var permitted = true
  private var scope: String?
  private(set) var archive = VisitArchive.shared
  private var active: Bool { front && permitted }
  private var watchers: [String: NWListener] = [:]
  private var listener: NWListener?
  private var wire: NWConnection?
  private var deadline: DispatchWorkItem?
  private var pending: Reply?
  private var answer: String?
  private var candidate: VisitContact?
  private var ownerPin: String?
  private var sendAnswer: ((String, @escaping Reply) throws -> Void)?
  private var polling = false
  private var read: () throws -> [VisitContact]
  private var write: ([VisitContact]) throws -> Void
  private let route: (Bool, VisitAddress?) throws -> VisitAddress

  init(
    read: (() throws -> [VisitContact])? = nil,
    write: (([VisitContact]) throws -> Void)? = nil,
    permitted: Bool = true,
    meetingPost: VisitMeeting.Post? = nil,
    route: @escaping (Bool, VisitAddress?) throws -> VisitAddress = VisitAddress.local
  ) {
    self.permitted = permitted
    let contacts = VisitContacts()
    self.read = read ?? contacts.read
    self.write = write ?? contacts.write
    self.route = route
    self.meetingPost = meetingPost
  }

  // Stop listeners and invalidate any old WebView before switching stores.
  func bind(scope: String?, permitted: Bool) {
    guard scope != self.scope || permitted != self.permitted else { return }
    self.permitted = false
    close()
    self.scope = scope
    let contacts = VisitContacts(scope: scope)
    read = contacts.read
    write = contacts.write
    archive = scope.map {
      VisitArchive(folder: URL.applicationSupportDirectory.appending(path: "paired-" + $0, directoryHint: .isDirectory))
    } ?? .shared
    self.permitted = permitted
    monitor()
  }

  func foreground(_ enabled: Bool) {
    front = enabled
    if enabled { monitor() } else { close() }
  }
  func selectProfile() {
    guard active, waiting == nil, !presented, !selectingProfile, review == nil, incoming == nil,
      wire == nil
    else {
      return
    }
    stopWatching()
    selectingProfile = true
  }
  func reviewProfile(_ file: Data, for id: UUID) throws {
    guard active, waiting == nil, visitID == id, !presented, review == nil,
      incoming == nil, wire == nil, watchers.isEmpty
    else {
      throw VisitFailure.denied
    }
    review = try VisitMeetingProfile(file)
    selectingProfile = false
  }
  func approveProfile(for id: UUID, relay: VisitRelay? = nil, listen: VisitPath? = nil) {
    guard active, visitID == id, !presented, let profile = review, incoming == nil, wire == nil
    else { return }
    review = nil
    selectingProfile = false
    guard relay?.valid != false,
      listen == nil || profile.seat == nil,
      listen != .lookup || profile.discovery != nil,
      listen != .relay || relay != nil
    else {
      close()
      waitFailed = true
      return
    }
    assisted = true
    let session = VisitMeeting(profile, relay: relay, post: meetingPost)
    meeting = session
    guard let listen else {
      presented = true
      return
    }
    let endpoint = listen == .relay ? relay?.address : listen == .lookup ? profile.discovery : nil
    let until = Date().addingTimeInterval(300)
    waiting = Wait(
      family: profile.family, route: listen, endpoint: endpoint, until: until, incoming: false)
    waitDeadline(300, id)
    introduction = Task { [weak self] in
      do {
        try await session.listen(listen)
        guard let self, !Task.isCancelled, self.active, self.meeting === session else { return }
        guard Date() < until else { throw VisitFailure.stopped }
        self.introduction = nil
        self.waiting = Wait(
          family: profile.family, route: listen, endpoint: endpoint,
          until: Date().addingTimeInterval(40), incoming: true)
        self.waitDeadline(40, id)
      } catch {
        guard let self, !Task.isCancelled, self.meeting === session else { return }
        self.close(ifCurrent: id)
        self.waitFailed = true
      }
    }
  }
  private func waitDeadline(_ seconds: Int, _ id: UUID) {
    deadline?.cancel()
    let work = DispatchWorkItem { [weak self] in self?.close(ifCurrent: id) }
    deadline = work
    DispatchQueue.main.asyncAfter(deadline: .now() + .seconds(seconds), execute: work)
  }
  func acceptInvitation(for id: UUID) {
    guard active, visitID == id, let waiting, waiting.incoming, Date() < waiting.until,
      meeting != nil, !presented
    else { return }
    deadline?.cancel()
    self.waiting = nil
    presented = true
    limit(15)
  }
  func grant(_ address: String, for id: UUID) -> String? {
    guard active, presented, visitID == id, assisted else { return nil }
    return meeting?.grant(address)
  }
  func open(inChat: Bool = false) {
    guard active, waiting == nil, !presented, review == nil, !selectingProfile else { return }
    stopWatching()
    if incoming == nil { reset() }
    self.inChat = inChat
    presented = true
  }
  func close(ifCurrent id: UUID? = nil) {
    guard id == nil || id == visitID else { return }
    visitID = UUID()
    selectingProfile = false
    review = nil
    waiting = nil
    waitFailed = false
    assisted = false
    stopWatching()
    reset()
    presented = false
    inChat = false
    monitor()
  }
  private func reset() {
    introduction?.cancel()
    introduction = nil
    meeting = nil
    deadline?.cancel()
    deadline = nil
    listener?.cancel()
    listener = nil
    wire?.cancel()
    wire = nil
    incoming = nil
    sendAnswer = nil
    polling = false
    answer = nil
    candidate = nil
    ownerPin = nil
    finish(VisitFailure.stopped.rawValue)
  }
  private func finish(_ status: Int = 200, _ data: Object = [:]) {
    let reply = pending
    pending = nil
    reply?(status, data)
  }
  private func fail() {
    reset()
    monitor()
  }
  private func limit(_ seconds: Int) {
    deadline?.cancel()
    let work = DispatchWorkItem { [weak self] in self?.fail() }
    deadline = work
    DispatchQueue.main.asyncAfter(deadline: .now() + .seconds(seconds), execute: work)
  }
  private func stopWatching() {
    for watch in watchers.values { watch.cancel() }
    watchers.removeAll()
  }
  // No push registration, polling or background audio. These are incoming
  // listeners only, active while using the app outside the visit screen.
  private func monitor() {
    guard active, waiting == nil, !presented, !selectingProfile, review == nil, wire == nil,
      watchers.isEmpty,
      let list = try? read()
    else { return }
    for contact in list where contact.ringing {
      guard let peer = VisitAddress(contact.address),
        let here = try? route(true, peer), let identity = try? VisitTLS(saved: contact),
        let watch = try? NWListener(
          using: identity.parameters(local: here, port: contact.port, expected: contact.pin))
      else { continue }
      watchers[contact.id] = watch
      watch.newConnectionHandler = { [weak self, weak watch] connection in
        MainActor.assumeIsolated {
          guard let self, let watch, self.watchers[contact.id] === watch, self.wire == nil,
            self.trustedRoute(connection, here, true) == peer
          else {
            connection.cancel()
            return
          }
          self.connect(connection, expected: contact.pin, requirePeer: true) { [weak self] _ in
            guard let self, !self.presented, self.active, self.enabled(contact) else {
              self?.fail()
              return
            }
            self.stopWatching()
            self.limit(45)
            self.incoming = contact
          }
        }
      }
      watch.start(queue: .main)
    }
  }
  private func enabled(_ contact: VisitContact) -> Bool {
    (try? read().contains {
      $0.id == contact.id && $0.pin == contact.pin && $0.ringing && $0.address == contact.address
        && $0.port == contact.port && $0.secret == contact.secret && $0.label == contact.label
    }) == true
  }

  func handle(_ data: Object, reply: @escaping Reply) {
    do {
      guard active, presented, let action = data["action"] as? String else {
        throw VisitFailure.denied
      }
      let id = data["id"]
      let code = data["code"] as? String ?? ""
      if action == "stop" {
        reset()
        reply(200, [:])
        return
      }
      if assisted {
        guard let meeting, introduction == nil else { throw VisitFailure.stopped }
        if action == "options", data.count == 1 {
          reply(200, meeting.options)
          return
        }
        pending = reply
        limit(action == "ring" ? 45 : action.hasSuffix("-reply") ? 15 : 85)
        introduction = Task { [weak self] in
          do {
            let result = try await meeting.exchange(data)
            guard let self, !Task.isCancelled, self.meeting === meeting else { return }
            self.introduction = nil
            self.deadline?.cancel()
            if meeting.completed { self.meeting = nil } else { self.limit(40) }
            self.finish(200, result)
          } catch {
            guard let self, !Task.isCancelled, self.meeting === meeting else { return }
            self.reset()
          }
        }
        return
      }
      if let contact = incoming {
        guard enabled(contact), let wire, let peer = VisitAddress(contact.address) else {
          reset()
          throw VisitFailure.stopped
        }
        if action == "options" {
          reply(200, ["incoming": contact.summary])
          return
        }
        guard action == "direct-wait", id as? String == contact.id else {
          throw VisitFailure.denied
        }
        let offer = try VisitSDP.checked(code, "offer", route(true, peer))
        incoming = nil
        polling = true
        transmit(offer, wire, peer)
        reply(200, [:])
        return
      }
      if action == "poll" && polling {
        if let answer {
          self.answer = nil
          polling = false
          reply(200, ["code": answer])
        } else {
          reply(200, [:])
        }
        return
      }
      if action == "reply", let sendAnswer {
        try sendAnswer(code, reply)
        self.sendAnswer = nil
        return
      }
      guard wire == nil, listener == nil, pending == nil, !polling else {
        throw VisitFailure.stopped
      }
      switch action {
      case "options": reply(200, [:])
      case "local": reply(200, ["address": try route(false, nil).text])
      case "direct-status":
        let contacts = try read()
        var status: Object = ["saved": !contacts.isEmpty]
        if !contacts.isEmpty { status["contacts"] = contacts.map(\.summary) }
        if contacts.count == 1 { status["suggestion"] = contacts[0].summary["suggestion"] }
        reply(200, status)
      case "direct-forget", "direct-rename", "direct-ringing":
        var list = try read()
        let contact = try VisitContacts.selected(list, id)
        guard let index = list.firstIndex(where: { $0.id == contact.id }) else {
          throw VisitFailure.invalid
        }
        if action == "direct-forget" {
          list.remove(at: index)
        } else if action == "direct-ringing" {
          guard id != nil, let flag = data["enabled"] as? NSNumber,
            CFGetTypeID(flag) == CFBooleanGetTypeID()
          else { throw VisitFailure.invalid }
          list[index].ringing = flag.boolValue
        } else {
          guard id != nil, let name = data["label"] as? String,
            name.wholeMatch(of: #/[A-Za-z0-9][A-Za-z0-9 ' -]{0,23}/#) != nil, !name.hasSuffix(" "),
            !list.contains(where: {
              $0.id != contact.id && $0.label.caseInsensitiveCompare(name) == .orderedSame
            })
          else { throw VisitFailure.invalid }
          list[index].label = name
        }
        try write(list)
        reply(200, [:])
      case "direct-card":
        reply(200, ["card": ownerPin ?? ""])
      case "direct-save":
        try write(VisitContacts.adding(candidate, card: data["card"] as? String, to: read()))
        candidate = nil
        ownerPin = nil
        reply(200, [:])
      case "host", "direct-host", "direct-wait":
        reset()
        let saved = action == "direct-wait" ? try VisitContacts.selected(read(), id) : nil
        try host(code, direct: action != "host", saved: saved, reply: reply)
      case "join", "direct-join", "direct-call":
        reset()
        if action == "direct-call" {
          let saved = try VisitContacts.selected(read(), id)
          guard let peer = VisitAddress(saved.address) else { throw VisitFailure.invalid }
          try join(peer, saved.port, direct: true, saved: saved, reply: reply)
        } else if action == "direct-join" {
          let (address, port) = try VisitAddress.decode(data["invitation"] as? String ?? "")
          try join(address, port, direct: true, saved: nil, reply: reply)
        } else {
          guard let host = data["address"] as? String, let address = VisitAddress(host),
            address.text == host,
            let value = data["port"] as? Int, let port = UInt16(exactly: value), port >= 49152
          else { throw VisitFailure.invalid }
          try join(address, port, direct: false, saved: nil, reply: reply)
        }
      default: throw VisitFailure.denied
      }
    } catch { reply((error as? VisitFailure ?? .invalid).rawValue, [:]) }
  }

  private func trustedRoute(_ socket: NWConnection, _ here: VisitAddress, _ direct: Bool)
    -> VisitAddress?
  {
    guard case .hostPort(let host, _) = socket.endpoint,
      let peer = VisitAddress(received: host),
      (try? route(direct, peer)) == here
    else { return nil }
    return peer
  }
  private func host(_ code: String, direct: Bool, saved: VisitContact?, reply: @escaping Reply)
    throws
  {
    let peer = saved.flatMap { VisitAddress($0.address) }
    let here = try route(direct, peer)
    let offer = try VisitSDP.checked(code, "offer", here)
    let identity = try VisitTLS(saved: saved)
    let port = saved?.port ?? UInt16.random(in: 49152...65535)
    var result: Object = [:]
    if !direct {
      result = ["address": here.text, "port": Int(port)]
    } else if saved == nil {
      result = ["invitation": try here.invitation(port: port)]
    }
    let watch = try NWListener(
      using: identity.parameters(local: here, port: port, expected: saved?.pin, requirePeer: direct)
    )
    pending = reply
    listener = watch
    limit(8)
    watch.stateUpdateHandler = { [weak self, weak watch] state in
      MainActor.assumeIsolated {
        guard let self, let watch, self.listener === watch else { return }
        switch state {
        case .ready:
          self.limit(300)
          self.polling = true
          self.finish(200, result)
        case .failed: self.fail()
        default: break
        }
      }
    }
    watch.newConnectionHandler = { [weak self, weak watch] socket in
      MainActor.assumeIsolated {
        guard let self, let watch, self.listener === watch, self.wire == nil,
          let remote = self.trustedRoute(socket, here, direct),
          saved == nil || peer == remote
        else {
          socket.cancel()
          return
        }
        self.connect(socket, expected: saved?.pin, requirePeer: direct) {
          [weak self, weak socket] pin in
          guard let self, let socket else { return }
          self.listener?.cancel()
          self.listener = nil
          if direct && saved == nil { self.remember(remote, port, identity, pin, true) }
          self.transmit(offer, socket, remote)
        }
      }
    }
    watch.start(queue: .main)
  }
  private func remember(
    _ peer: VisitAddress, _ port: UInt16, _ identity: VisitTLS, _ pin: String, _ hosted: Bool
  ) {
    let id = SHA256.hash(data: Data(("tv-list:" + pin).utf8)).prefix(12).map {
      String(format: "%02x", $0)
    }.joined()
    candidate = VisitContact(
      id: id, label: "", address: peer.text, port: port, pin: pin,
      secret: identity.secret, hosted: hosted, ringing: false)
    ownerPin = identity.pin
  }
  private func join(
    _ peer: VisitAddress, _ port: UInt16, direct: Bool, saved: VisitContact?, reply: @escaping Reply
  ) throws {
    let here = try route(direct, peer)
    let identity = try VisitTLS(saved: saved)
    let params = try identity.parameters(local: here, expected: saved?.pin)
    let socket = NWConnection(host: peer.host, port: .init(rawValue: port)!, using: params)
    pending = reply
    connect(socket, expected: saved?.pin, requirePeer: true) { [weak self, weak socket] pin in
      guard let self, let socket else { return }
      self.limit(saved == nil ? 15 : 60)
      self.receive(socket) { [weak self, weak socket] line in
        guard let self, let socket, let offer = try? VisitSDP.checked(line, "offer", peer) else {
          self?.fail()
          return
        }
        self.limit(45)
        self.sendAnswer = { [weak self, weak socket] value, reply in
          guard let self, let socket, self.wire === socket else { throw VisitFailure.stopped }
          let answer = try VisitSDP.checked(value, "answer", here)
          self.pending = reply
          self.send(answer, socket)
          self.receive(socket) { [weak self] status in
            guard let self, status == "ok" else {
              self?.fail()
              return
            }
            if direct && saved == nil { self.remember(peer, port, identity, pin, false) }
            self.complete()
          }
        }
        self.finish(200, ["code": offer])
      }
    }
  }

  private func connect(
    _ socket: NWConnection, expected: String?, requirePeer: Bool, ready: @escaping (String) -> Void
  ) {
    wire = socket
    limit(10)
    socket.stateUpdateHandler = { [weak self, weak socket] state in
      MainActor.assumeIsolated {
        guard let self, let socket, self.wire === socket else { return }
        switch state {
        case .ready:
          guard
            let pin = try? VisitTLS.verified(socket, expected: expected, requirePeer: requirePeer)
          else {
            self.fail()
            return
          }
          ready(pin)
        case .failed, .cancelled: self.fail()
        default: break
        }
      }
    }
    socket.start(queue: .main)
  }
  private func transmit(_ offer: String, _ socket: NWConnection, _ peer: VisitAddress) {
    limit(45)
    send(offer, socket)
    receive(socket) { [weak self, weak socket] line in
      guard let self, let socket, let value = try? VisitSDP.checked(line, "answer", peer) else {
        self?.fail()
        return
      }
      self.answer = value
      self.send("ok", socket) { [weak self] in self?.complete() }
    }
  }
  private func complete() {
    deadline?.cancel()
    deadline = nil
    wire?.cancel()
    wire = nil
    finish()
  }
  private func send(_ text: String, _ socket: NWConnection, done: @escaping () -> Void = {}) {
    socket.send(
      content: Data((text + "\n").utf8),
      completion: .contentProcessed { [weak self, weak socket] error in
        MainActor.assumeIsolated {
          guard let self, let socket, self.wire === socket else { return }
          if error != nil { self.fail() } else { done() }
        }
      })
  }
  private func receive(
    _ socket: NWConnection, _ prefix: Data = Data(), _ result: @escaping (String) -> Void
  ) {
    socket.receive(minimumIncompleteLength: 1, maximumLength: 65537 - prefix.count) {
      [weak self, weak socket] data, _, closed, error in
      MainActor.assumeIsolated {
        guard let self, let socket, self.wire === socket else { return }
        guard error == nil, let data, !data.isEmpty else {
          self.fail()
          return
        }
        let bytes = prefix + data
        if let index = bytes.firstIndex(of: 10) {
          guard index == bytes.count - 1,
            let text = String(data: bytes.dropLast(), encoding: .ascii)
          else {
            self.fail()
            return
          }
          result(text)
        } else if !closed && bytes.count < 65537 {
          self.receive(socket, bytes, result)
        } else {
          self.fail()
        }
      }
    }
  }
}

// The bundled page can request a snapshot through the native bridge only.
// Keep those copies out of iCloud, pairing state and all network handlers.
actor VisitArchive {
  static let shared = VisitArchive(folder: URL.applicationSupportDirectory)
  // Distinct actors may briefly point to the same scope while resuming.
  private static let access = NSLock()
  private let directory: URL
  init(folder: URL) {
    directory = folder.appending(path: "saved-visits", directoryHint: .isDirectory)
  }

  func handle(_ input: Data) -> (Int, Data) {
    do { return try apply(input) }
    catch { return (409, Data("{}".utf8)) }
  }

  private typealias Row = VisitGarden.Row
  // The reviewed payload still fits 64 KB. Its private envelope may contain
  // 200 messages, their participants, placements and 200 sender Gates.
  private let maxRecord = 384 * 1024
  private func validSnapshot(_ value: Row) -> Bool {
    guard value.count == 1 else { return false }
    if let lines = value["messages"] as? [[String: Any]] {
      return (1...200).contains(lines.count) && lines.allSatisfy { line in
        let count = 2 + (line["alias"] == nil ? 0 : 1) + (line["at"] == nil ? 0 : 1)
        guard line.count == count, let mine = line["mine"] as? NSNumber,
          CFGetTypeID(mine) == CFBooleanGetTypeID(), let text = line["text"] as? String
        else { return false }
        if let name = line["alias"] {
          guard let alias = name as? String, !alias.hasSuffix(" "),
            alias.wholeMatch(of: #/[a-zA-Z0-9][a-zA-Z0-9 _-]{0,23}/#) != nil else { return false }
        }
        if let at = line["at"] {
          guard let time = at as? NSNumber, CFGetTypeID(time) != CFBooleanGetTypeID(),
            let ms = Int64(exactly: time), (0...8640000000000000).contains(ms) else { return false }
        }
        return (1...2000).contains(text.utf16.count)
      }
    }
    guard let draft = value["creation"] as? [String: Any],
      let title = draft["title"] as? String, title.utf16.count <= 120,
      let body = draft["body"] as? String, body.utf16.count <= 12000,
      let kind = draft["kind"] as? String
    else { return false }
    switch kind {
    case "music": return draft.count == 4 && ["soft", "pluck", "bell"].contains(draft["voice"] as? String ?? "")
    case "app", "art", "file", "quiz", "website": return draft.count == 3
    default: return false
    }
  }

  private struct Speaker: Hashable {
    let mine: Bool
    let alias: String?
  }

  // Speakers are local to the reviewed visit. Never consult the active
  // pairing, private contacts or other visits to identify them.
  private func graph(_ visit: String, _ snapshot: Row) throws -> Row {
    if let draft = snapshot["creation"] as? Row {
      let parent = VisitGarden(visit: visit, kind: "visit-creation")
      return ["creation": try parent.record(VisitGarden.uuid(), draft)]
    }
    guard let lines = snapshot["messages"] as? [Row] else { throw VisitFailure.denied }
    let people = VisitGarden(visit: visit, kind: "visit-participant")
    let messages = VisitGarden(visit: visit, kind: "visit-message")
    var participants = [Row](), entries = [Row](), senders = [Row]()
    var speakers = [Speaker: String]()
    for line in lines {
      guard let mine = line["mine"] as? Bool, let text = line["text"] as? String
      else { throw VisitFailure.denied }
      let key = Speaker(mine: mine, alias: line["alias"] as? String)
      let speaker = speakers[key] ?? VisitGarden.uuid()
      if speakers[key] == nil {
        var value: Row = ["mine": mine]
        value["alias"] = key.alias
        participants.append(try people.record(speaker, value))
        speakers[key] = speaker
      }
      let id = VisitGarden.uuid()
      var value: Row = ["text": text]
      value["at"] = line["at"]
      entries.append(try messages.record(id, value))
      senders.append(["id": VisitGarden.uuid(), "sourceId": id, "targetId": speaker,
                      "type": "gate", "kind": "sender"])
    }
    return ["participants": participants, "messages": entries, "senders": senders]
  }

  private func project(_ visit: String, _ graph: Row, occupied: Set<String>) throws -> Row {
    var ids = occupied
    func child(_ record: Row, _ kind: String) throws -> (String, Row) {
      guard let id = (record["crux"] as? Row)?["id"] as? String,
        let edge = (record["dimension"] as? Row)?["id"] as? String,
        ids.insert(id).inserted, ids.insert(edge).inserted else { throw VisitFailure.denied }
      return (id, try VisitGarden(visit: visit, kind: kind).value(record, id))
    }
    if let draft = graph["creation"] as? Row, graph.count == 1 {
      return ["creation": try child(draft, "visit-creation").1]
    }
    guard graph.count == 3, let people = graph["participants"] as? [Row],
      let messages = graph["messages"] as? [Row], let senders = graph["senders"] as? [[String: String]],
      (1...200).contains(messages.count), senders.count == messages.count,
      (1...messages.count).contains(people.count) else { throw VisitFailure.denied }
    var speakers = [String: Row](), sources = [String: String]()
    for record in people {
      let (id, speaker) = try child(record, "visit-participant")
      guard speaker.count == (speaker["alias"] == nil ? 1 : 2), speaker["mine"] != nil
      else { throw VisitFailure.denied }
      speakers[id] = speaker
    }
    for edge in senders {
      guard edge.count == 5, edge["type"] == "gate", edge["kind"] == "sender",
        let id = edge["id"], VisitGarden.valid(id), ids.insert(id).inserted,
        let source = edge["sourceId"], let target = edge["targetId"],
        speakers[target] != nil, sources[source] == nil else { throw VisitFailure.denied }
      sources[source] = target
    }
    guard Set(sources.values) == Set(speakers.keys) else { throw VisitFailure.denied }
    var lines = [Row]()
    for record in messages {
      let (id, value) = try child(record, "visit-message")
      guard let target = sources[id], var line = speakers[target],
        value.count == (value["at"] == nil ? 1 : 2), let text = value["text"] as? String
      else { throw VisitFailure.denied }
      line["text"] = text
      line["at"] = value["at"]
      lines.append(line)
    }
    return ["messages": lines]
  }

  private func apply(_ input: Data) throws -> (Int, Data) {
    Self.access.lock()
    defer { Self.access.unlock() }
    typealias Object = [String: Any]
    let empty = Data("{}".utf8)
    guard input.count <= 64000, let request = try JSONSerialization.jsonObject(with: input) as? Object,
      let op = request["op"] as? String
    else { throw VisitFailure.denied }
    let fm = FileManager.default
    var folder = directory
    try fm.createDirectory(at: folder, withIntermediateDirectories: true)
    var attributes = URLResourceValues()
    attributes.isExcludedFromBackup = true
    try folder.setResourceValues(attributes)
    func files() throws -> [URL] {
      try fm.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil).filter {
        VisitGarden.valid($0.lastPathComponent)
      }
    }
    func write(_ row: Object, _ url: URL) throws {
      let data = try JSONSerialization.data(withJSONObject: row, options: .withoutEscapingSlashes)
      guard data.count <= maxRecord else { throw VisitFailure.denied }
      #if os(iOS) && !targetEnvironment(simulator)
        try data.write(to: url, options: [.atomic, .completeFileProtection])
      #else
        try data.write(to: url, options: .atomic)
      #endif
    }
    let root = folder.appendingPathComponent(".garden.json")
    var loaded: VisitGarden?
    func garden(create: Bool) throws -> VisitGarden {
      if let loaded { return loaded }
      let result: VisitGarden
      if fm.fileExists(atPath: root.path) {
        let bytes = try Data(contentsOf: root)
        guard bytes.count <= 1024, let row = try JSONSerialization.jsonObject(with: bytes) as? Object
        else { throw VisitFailure.denied }
        result = try VisitGarden.archive(row)
      } else {
        guard create else { throw VisitFailure.denied }
        result = try VisitGarden.archive()
        try write(result.root, root)
      }
      loaded = result
      return result
    }
    func read(_ url: URL) throws -> Object {
      let data = try Data(contentsOf: url)
      guard data.count <= maxRecord, var row = try JSONSerialization.jsonObject(with: data) as? Object
      else { throw VisitFailure.denied }
      let id = url.lastPathComponent
      let legacy = row["id"] != nil
      let edge = (row["dimension"] as? Row)?["id"] as? String
      if legacy {
        guard data.count <= 64000, row.removeValue(forKey: "id") as? String == id
        else { throw VisitFailure.denied }
      } else {
        // Never adopt a foreign placement, including one with a missing root.
        row = try garden(create: false).value(row, id)
      }
      guard row.count == 3, let name = row["name"] as? String, name.utf16.count <= 80,
        !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
        let saved = row["saved"] as? NSNumber, CFGetTypeID(saved) != CFBooleanGetTypeID(),
        let time = Int64(exactly: saved), time >= 0,
        let stored = row["snapshot"] as? Object
      else { throw VisitFailure.denied }
      let migrate = stored.count == 1 &&
        (stored["messages"] != nil || (stored["creation"] as? Row)?["kind"] != nil)
      let snapshot: Row
      if migrate {
        guard data.count <= 65536 else { throw VisitFailure.denied }
        snapshot = stored
      } else {
        guard let edge else { throw VisitFailure.denied }
        snapshot = try project(id, stored, occupied: [id, garden(create: false).id, edge])
      }
      guard validSnapshot(snapshot) else { throw VisitFailure.denied }
      row["snapshot"] = snapshot
      row["id"] = id
      let payload = try JSONSerialization.data(withJSONObject: row, options: .withoutEscapingSlashes)
      guard payload.count <= 64000 else { throw VisitFailure.denied }
      if migrate {
        let value: Row = ["name": name, "saved": saved, "snapshot": try graph(id, snapshot)]
        try write(garden(create: true).record(id, value, edge: edge ?? VisitGarden.uuid()), url)
      }
      return row
    }
    if op == "list" || op == "drafts" {
      let entries = try files().compactMap { url -> Object? in
        var item = try read(url)
        let snapshot = item.removeValue(forKey: "snapshot") as? Object
        if op == "drafts" && snapshot?["creation"] == nil { return nil }
        return item
      }
      return (200, try JSONSerialization.data(withJSONObject: ["items": entries]))
    }
    guard let id = request["id"] as? String, VisitGarden.valid(id) else { throw VisitFailure.denied }
    let url = folder.appending(path: id)
    switch op {
    case "open": return (200, try JSONSerialization.data(withJSONObject: read(url)))
    case "delete": try fm.removeItem(at: url)
    case "save":
      guard let name = request["name"] as? String, name.utf16.count <= 80,
        !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
        let snapshot = request["snapshot"] as? Object, validSnapshot(snapshot)
      else { throw VisitFailure.denied }
      if fm.fileExists(atPath: url.path) {
        let saved = try read(url)
        guard saved["name"] as? String == name, let old = saved["snapshot"] as? NSDictionary,
          old.isEqual(to: snapshot)
        else { throw VisitFailure.denied }
        return (200, empty)
      }
      guard try files().count < 50 else { return (507, empty) }
      var item: Object = [
        "id": id, "name": name, "saved": Int(Date().timeIntervalSince1970 * 1000),
        "snapshot": snapshot
      ]
      let data = try JSONSerialization.data(withJSONObject: item, options: .withoutEscapingSlashes)
      guard data.count <= 64000 else { throw VisitFailure.denied }
      item.removeValue(forKey: "id")
      item["snapshot"] = try graph(id, snapshot)
      try write(garden(create: true).record(id, item), url)
    default: throw VisitFailure.denied
    }
    return (200, empty)
  }
}
