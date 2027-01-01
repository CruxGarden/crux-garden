import Foundation
import Network

// Real sockets, ephemeral keys and in-memory contacts. The injected route
// policy permits only loopback. No interface enumeration, media or Keychain.
@main @MainActor
struct VisitExchangeCheck {
  typealias Body = VisitExchange.Object
  static func request(
    _ app: VisitExchange, _ action: String, _ body: Body = [:], _ expected: Int = 200
  ) async -> Body {
    await withCheckedContinuation { continuation in
      var envelope = body
      envelope["action"] = action
      app.handle(envelope) { status, result in
        precondition(status == expected, "\(action) \(status)")
        continuation.resume(returning: result)
      }
    }
  }
  static func checkArchive() async throws {
    let fm = FileManager.default
    let folder = fm.temporaryDirectory.appending(path: UUID().uuidString)
    try fm.createDirectory(at: folder, withIntermediateDirectories: true)
    defer { try? fm.removeItem(at: folder) }
    let id = UUID().uuidString.lowercased()
    let copy: Body = ["op": "save", "id": id, "name": "A visit",
      "snapshot": ["messages": [["mine": true, "text": "hello"]]]]
    @discardableResult
    func call(_ request: Body, _ expected: Int = 200, in scope: URL? = nil) async throws -> Body {
      let input = try JSONSerialization.data(withJSONObject: request)
      // Reopen a fresh archive each time to verify persistence after closing.
      let (status, output) = await VisitArchive(folder: scope ?? folder).handle(input)
      precondition(status == expected)
      return try JSONSerialization.jsonObject(with: output) as! Body
    }
    let archive = folder.appendingPathComponent("saved-visits")
    try fm.createDirectory(at: archive, withIntermediateDirectories: false)
    let vector = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
      .appendingPathComponent("../../../tools/home-runtime/portable-content.json")
    let fixture = try JSONSerialization.jsonObject(with: Data(contentsOf: vector)) as! Body
    let fixtureGarden = fixture["garden"] as! Body
    var known = fixture["record"] as! Body
    let gardenURL = archive.appendingPathComponent(".garden.json")
    try JSONSerialization.data(withJSONObject: fixtureGarden).write(to: gardenURL)
    let knownID = (known["crux"] as! Body)["id"] as! String
    let imported = archive.appendingPathComponent(knownID)
    let original = try JSONSerialization.data(withJSONObject: known)
    try original.write(to: imported)
    let opened = try await call(["op": "open", "id": knownID])
    precondition(opened.count == 4 && opened["name"] as? String == "Seed exchange")
    precondition(((opened["snapshot"] as! Body)["messages"] as! [Body]).count == 2)
    // The prior portable format retains the visit and first placement.
    let upgraded = try JSONSerialization.jsonObject(with: Data(contentsOf: imported)) as! Body
    precondition(upgraded["dimension"] as! [String: String] == known["dimension"] as! [String: String])
    let content = (upgraded["value"] as! Body)["snapshot"] as! Body
    let message = (content["messages"] as! [Body])[0]
    let speaker = (content["participants"] as! [Body])[0]
    let sender = (content["senders"] as! [[String: String]])[0]
    precondition((message["crux"] as! Body)["kind"] as? String == "visit-message")
    precondition((message["dimension"] as! Body)["sourceId"] as? String == knownID)
    precondition((message["value"] as! Body).count == 1 && sender["type"] == "gate")
    precondition(sender["sourceId"] == (message["crux"] as! Body)["id"] as? String)
    precondition(sender["targetId"] == (speaker["crux"] as! Body)["id"] as? String)

    let fixtureURL = vector.deletingLastPathComponent().appendingPathComponent("portable-transcript.json")
    let transcript = try JSONSerialization.jsonObject(with: Data(contentsOf: fixtureURL)) as! Body
    var placed = transcript["record"] as! Body
    let portable = try JSONSerialization.data(withJSONObject: placed)
    try portable.write(to: imported)
    let projected = try await call(["op": "open", "id": knownID])
    let bytes = try Data(contentsOf: imported)
    precondition(bytes == portable && (projected as NSDictionary).isEqual(to: opened))
    var payload = placed["value"] as! Body
    var graph = payload["snapshot"] as! Body
    var senders = graph["senders"] as! [[String: String]]
    senders[0]["targetId"] = VisitGarden.uuid()
    graph["senders"] = senders
    payload["snapshot"] = graph
    placed["value"] = payload
    let broken = try JSONSerialization.data(withJSONObject: placed)
    try broken.write(to: imported)
    try await call(["op": "open", "id": knownID], 409)
    let rejected = try Data(contentsOf: imported)
    precondition(broken == rejected)
    var foreign = known["dimension"] as! Body
    foreign["sourceId"] = VisitGarden.uuid()
    known["dimension"] = foreign
    let wrong = try JSONSerialization.data(withJSONObject: known)
    try wrong.write(to: imported)
    try await call(["op": "open", "id": knownID], 409)
    let unchanged = try Data(contentsOf: imported)
    precondition(unchanged == wrong)
    try original.write(to: imported)
    try await call(["op": "delete", "id": knownID])

    try fm.removeItem(at: gardenURL)
    let entry = archive.appendingPathComponent(id)
    var legacy = copy
    legacy.removeValue(forKey: "op")
    legacy["saved"] = 1234
    let invalid = try JSONSerialization.data(withJSONObject: legacy.merging(["id": knownID]) { _, new in new })
    try invalid.write(to: entry)
    try await call(["op": "list"], 409)
    let unmodified = try Data(contentsOf: entry)
    precondition(unmodified == invalid && !fm.fileExists(atPath: gardenURL.path))
    try JSONSerialization.data(withJSONObject: legacy).write(to: entry)
    let restored = try await call(["op": "open", "id": id])
    precondition(restored["saved"] as? Int == 1234)
    let migrated = try Data(contentsOf: entry)
    let record = try JSONSerialization.jsonObject(with: migrated) as! Body
    let garden = try JSONSerialization.jsonObject(with: Data(contentsOf: gardenURL)) as! Body
    precondition(garden["id"] as? String != fixtureGarden["id"] as? String)
    let value = try VisitGarden.archive(garden).value(record, id)
    precondition(value["name"] as? String == "A visit")
    precondition(record["address"] as? String == "/garden/" + (garden["id"] as! String) + "/crux/" + id)
    // Matching filenames in different pairings never share a placement.
    let other = folder.appendingPathComponent("paired-other")
    try await call(copy.merging(["name": "Second"]) { _, new in new }, in: other)
    let second = other.appendingPathComponent("saved-visits").appendingPathComponent(id)
    let separate = try Data(contentsOf: second)
    let otherRecord = try JSONSerialization.jsonObject(with: separate) as! Body
    precondition(otherRecord["address"] as? String != record["address"] as? String)
    try migrated.write(to: second)
    try separate.write(to: entry)
    try await call(["op": "open", "id": id], 409)
    try await call(["op": "open", "id": id], 409, in: other)
    let firstBytes = try Data(contentsOf: entry)
    let secondBytes = try Data(contentsOf: second)
    precondition(firstBytes == separate && secondBytes == migrated)
    try migrated.write(to: entry)
    try await call(copy)
    let retried = try Data(contentsOf: entry)
    precondition(retried == migrated)
    try await call(copy)
    var changed = copy
    changed["name"] = "Another visit"
    try await call(changed, 409)
    let list = try await call(["op": "list"])["items"] as! [Body]
    precondition(list.count == 1 && list[0]["snapshot"] == nil)
    let item = try await call(["op": "open", "id": id])["snapshot"] as! Body
    let messages = item["messages"] as! [Body]
    precondition(messages[0]["text"] as? String == "hello")
    try await call(["op": "delete", "id": "../" + id], 409)
    try await call(["op": "delete", "id": id])
    try await call(["op": "open", "id": id], 409)
    var huge = copy
    huge["snapshot"] = ["messages": [String(repeating: "z", count: 65000)]]
    try await call(huge, 409)
    // A full transcript can outgrow the old single-record ceiling.
    var lines = (0..<200).map { index -> Body in
      ["at": 1798761600000 + index, "alias": "Peer \(index)", "mine": false, "text": String(repeating: "x", count: 200)]
    }
    func saveLines() -> Body { copy.merging(["snapshot": ["messages": lines]]) { _, new in new } }
    try await call(saveLines())
    let complete = try Data(contentsOf: entry)
    try await call(saveLines())
    let afterRetry = try Data(contentsOf: entry)
    precondition(complete.count > 65536 && complete == afterRetry)
    let returned = try await call(["op": "open", "id": id])["snapshot"] as! Body
    let received = returned["messages"] as! [Body]
    precondition(received.count == 200 && received[199]["at"] as? Int == 1798761600199)
    precondition(received[199]["alias"] as? String == "Peer 199")
    try await call(["op": "delete", "id": id])
    lines[0]["alias"] = "Peer 1"
    try await call(saveLines())
    let repeated = try JSONSerialization.jsonObject(with: Data(contentsOf: entry)) as! Body
    let saved = (repeated["value"] as! Body)["snapshot"] as! Body
    precondition((saved["participants"] as! [Body]).count == 199)
    try await call(["op": "delete", "id": id])
    lines[0]["alias"] = "Invalid/"
    try await call(saveLines(), 409)
    lines[0]["alias"] = "Peer 1"
    lines[0]["at"] = -1
    try await call(saveLines(), 409)

    var draft = copy
    draft["snapshot"] = ["creation": ["kind": "script", "title": "", "body": ""]]
    try await call(draft, 409)
    draft["snapshot"] = ["creation": ["kind": "file", "title": "Our draft", "body": "Together"]]
    try await call(draft)
    let built = try JSONSerialization.jsonObject(with: Data(contentsOf: entry)) as! Body
    let creation = ((built["value"] as! Body)["snapshot"] as! Body)["creation"] as! Body
    precondition((creation["crux"] as! Body)["kind"] as? String == "visit-creation")
    precondition((creation["dimension"] as! Body)["sourceId"] as? String == id)
    let restoredDraft = try await call(["op": "open", "id": id])["snapshot"] as! Body
    precondition((restoredDraft as NSDictionary).isEqual(to: draft["snapshot"] as! Body))
    var chat = copy
    chat["id"] = UUID().uuidString.lowercased()
    try await call(chat)
    let choices = try await call(["op": "drafts"])["items"] as! [Body]
    precondition(choices.count == 1 && choices[0]["id"] as? String == id && choices[0]["snapshot"] == nil)
  }
  static func main() async throws {
    try await checkArchive()
    let local = VisitAddress("127.0.0.1")!
    let port = UInt16.random(in: 49152...65535)
    let host = try VisitTLS()
    let guest = try VisitTLS()
    func entry(
      _ id: String, _ identity: VisitTLS, _ remote: VisitTLS, _ hosted: Bool, _ port: UInt16
    ) -> VisitContact {
      VisitContact(
        id: id, label: id, address: local.text, port: port, pin: remote.pin,
        secret: identity.secret, hosted: hosted, ringing: false)
    }
    var contacts = [
      entry("Family", host, guest, true, port),
      entry("Other", host, try VisitTLS(), true, port == 65535 ? 49152 : port + 1),
    ]
    let callers = [entry("Home", guest, host, false, port)]
    func route(_: Bool, _ peer: VisitAddress?) throws -> VisitAddress {
      guard peer == nil || peer == local else { throw VisitFailure.denied }
      return local
    }
    let receiver = VisitExchange(read: { contacts }, write: { contacts = $0 }, route: route)
    let caller = VisitExchange(read: { callers }, write: { _ in fatalError() }, route: route)
    receiver.foreground(true)
    caller.foreground(true)
    receiver.open()
    caller.open()
    _ = await request(receiver, "direct-forget", [:], 409)
    _ = await request(receiver, "direct-rename", ["id": "Family", "label": "Other"], 400)
    _ = await request(receiver, "direct-rename", ["id": "Family", "label": "Kai's TV"])
    _ = await request(receiver, "direct-ringing", ["id": "Family", "enabled": 1], 400)
    _ = await request(receiver, "direct-ringing", ["enabled": true], 409)
    _ = await request(receiver, "direct-ringing", ["id": "Family", "enabled": true])
    let status = await request(receiver, "direct-status")
    let armed = contacts.filter { $0.ringing }.count
    precondition(
      (status["contacts"] as? [Body])?.count == 2 && contacts[0].ringing && !contacts[1].ringing)
    _ = await request(receiver, "direct-save", ["card": guest.pin], 403)
    _ = await request(receiver, "join", ["address": "192.0.2.8", "port": 55000], 403)
    receiver.close()
    try await Task.sleep(for: .milliseconds(250))
    let invite = Task { await request(caller, "direct-call", ["id": "Home"]) }
    for _ in 0..<100 where receiver.incoming == nil { try await Task.sleep(for: .milliseconds(30)) }
    precondition(receiver.incoming?.label == "Kai's TV")
    receiver.open()
    let options = await request(receiver, "options")
    precondition((options["incoming"] as? Body)?["id"] as? String == "Family")
    _ = await request(receiver, "direct-wait", ["id": "Other"], 403)
    func code(_ type: String) throws -> String {
      let fields: Body = [
        "type": type, "until": Date().timeIntervalSince1970 * 1000 + 60000,
        "sdp": "v=0\r\na=candidate:1 1 udp 100 127.0.0.1 54000 typ host\r\n",
      ]
      return "crux-visit-1."
        + (try JSONSerialization.data(withJSONObject: fields)).base64EncodedString()
    }
    let offer = try code("offer")
    let answer = try code("answer")
    _ = await request(receiver, "direct-wait", ["id": "Family", "code": offer])
    let received = await invite.value
    _ = try VisitSDP.checked(received["code"] as! String, "offer", local)
    _ = await request(caller, "reply", ["code": answer])
    let result = await request(receiver, "poll")
    _ = try VisitSDP.checked(result["code"] as! String, "answer", local)
    // Contact consent withdrawn while an authenticated invitation is pending.
    receiver.close()
    try await Task.sleep(for: .milliseconds(250))
    let revoked = Task { await request(caller, "direct-call", ["id": "Home"], 409) }
    for _ in 0..<100 where receiver.incoming == nil { try await Task.sleep(for: .milliseconds(30)) }
    precondition(receiver.incoming?.id == "Family")
    contacts[0].ringing = false
    receiver.open()
    _ = await request(receiver, "direct-wait", ["id": "Family", "code": offer], 409)
    _ = await revoked.value
    precondition(receiver.incoming == nil)
    _ = await request(receiver, "direct-forget", ["id": "Family"])
    precondition(contacts.count == 1 && contacts[0].id == "Other")
    let before = (status["contacts"] as! [Body]).count
    let remaining = contacts.filter { $0.ringing }.count
    print("DIRECT_CONTACTS \(before) \(armed) \(contacts.count) \(remaining)")
    let localInvite = await request(receiver, "host", ["code": offer])
    _ = await request(caller, "join", localInvite)
    _ = await request(caller, "reply", ["code": answer])
    _ = await request(receiver, "poll")
    // A paired profile cannot inherit the previous listener, WebView or archive.
    let oldVisit = receiver.visitID
    let oldArchive = receiver.archive
    receiver.bind(scope: "restricted", permitted: false)
    precondition(receiver.visitID != oldVisit && !receiver.presented && receiver.archive !== oldArchive)
    receiver.open()
    receiver.selectProfile()
    precondition(!receiver.presented && !receiver.selectingProfile)
    _ = await request(receiver, "direct-status", [:], 403)
    receiver.foreground(false)
    receiver.foreground(true)
    _ = await request(receiver, "direct-status", [:], 403)
    receiver.foreground(false)
    caller.foreground(false)
    _ = await request(receiver, "direct-status", [:], 403)
    print(
      "Ringing, explicit open, two contacts, rename, forget, pinned return and LAN exchange passed")
  }
}
