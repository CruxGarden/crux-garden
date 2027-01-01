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
    func call(_ request: Body, _ expected: Int = 200) async throws -> Body {
      let input = try JSONSerialization.data(withJSONObject: request)
      // Reopen a fresh archive each time to verify persistence after closing.
      let (status, output) = await VisitArchive(folder: folder).handle(input)
      precondition(status == expected)
      return try JSONSerialization.jsonObject(with: output) as! Body
    }
    try await call(copy)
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
    var draft = copy
    draft["snapshot"] = ["creation": ["kind": "script", "title": "", "body": ""]]
    try await call(draft, 409)
    draft["snapshot"] = ["creation": ["kind": "file", "title": "Our draft", "body": "Together"]]
    try await call(draft)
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
