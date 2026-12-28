import Foundation

// Test-only peer. Use the native bridge and the real TV meeting server on a
// disposable loopback port. No app storage, device access or external service.
@main @MainActor
struct VisitMeetingCheck {
  static func checkCancellation() async throws {
    // A delayed network completion must not satisfy an exchange after Close.
    var started = false
    var replies = [Int]()
    let waiting = VisitExchange(
      read: { [] }, write: { _ in fatalError() },
      meetingPost: { _ in
        started = true
        try? await Task.sleep(for: .seconds(15))
        return Data()
      })
    waiting.foreground(true)
    waiting.selectProfile()
    let file: [String: String] = [
      "origin": "https://meet.example", "token": String(repeating: "a", count: 64),
      "signingKey": String(repeating: "b", count: 64),
      "peerKey": String(repeating: "c", count: 64),
    ]
    let data = try JSONSerialization.data(withJSONObject: file, options: .withoutEscapingSlashes)
    let old = waiting.visitID
    waiting.foreground(false)
    waiting.foreground(true)
    waiting.selectProfile()
    let current = waiting.visitID
    precondition(current != old)
    // A stale file picker cannot replace a new selection or approve a new visit.
    do {
      try waiting.reviewProfile(data, for: old)
      fatalError("Accepted a stale picker")
    } catch VisitFailure.denied {}
    try waiting.reviewProfile(data, for: current)
    waiting.approveProfile(for: old)
    precondition(!waiting.presented && waiting.review != nil && !started)
    waiting.approveProfile(for: current)
    waiting.close(ifCurrent: old)
    precondition(waiting.presented && waiting.assisted)
    waiting.handle(["action": "family-join", "family": "meet.example"]) { status, _ in
      replies.append(status)
    }
    for _ in 0..<100 where !started { try await Task.sleep(for: .milliseconds(5)) }
    precondition(started)
    waiting.foreground(false)
    waiting.foreground(true)
    waiting.open()
    var direct = false
    waiting.handle(["action": "options"]) { status, body in direct = status == 200 && body.isEmpty }
    try await Task.sleep(for: .milliseconds(20))
    precondition(replies == [409] && direct && !waiting.assisted)
    waiting.close()
    started = false
    waiting.selectProfile()
    try waiting.reviewProfile(data, for: waiting.visitID)
    let invitation = waiting.visitID
    waiting.approveProfile(for: invitation, listen: .direct)
    precondition(!waiting.presented && waiting.waiting?.incoming == false)
    waiting.open()
    precondition(!waiting.presented)
    for _ in 0..<100 where !started { try await Task.sleep(for: .milliseconds(5)) }
    precondition(started)
    waiting.foreground(false)
    waiting.foreground(true)
    waiting.acceptInvitation(for: invitation)
    try await Task.sleep(for: .milliseconds(20))
    precondition(waiting.waiting == nil && !waiting.presented && !waiting.waitFailed)
  }

  static func main() async throws {
    if CommandLine.arguments.dropFirst().first == "--cancel" {
      try await checkCancellation()
      return
    }
    let app = VisitExchange(
      read: { [] }, write: { _ in fatalError("Unexpected write") },
      meetingPost: { request in
        guard let url = request.url, url.host == "127.0.0.1", url.scheme == "https",
          let port = url.port, port > 1024, url.path == "/v1/meet"
        else { throw VisitFailure.denied }
        var test = request
        test.url = URL(string: "http://127.0.0.1:\(port)/v1/meet")
        return try await MeetingTransport.post(test)
      }, route: { _, _ in throw VisitFailure.denied })
    app.foreground(true)
    while let line = readLine() {
      let command = try JSONSerialization.jsonObject(with: Data(line.utf8)) as! VisitExchange.Object
      var response: VisitExchange.Object = ["status": 200, "body": [:]]
      if let source = command["file"] as? String {
        app.close()
        app.selectProfile()
        app.selectingProfile = false
        do { try app.reviewProfile(Data(source.utf8), for: app.visitID) } catch {
          response["status"] = 400
        }
      } else if command["approve"] != nil {
        do {
          let pass = try (command["pass"] as? String).map { try VisitRelay(Data($0.utf8)) }
          let path = (command["listen"] as? String).flatMap(VisitPath.init(rawValue:))
          app.approveProfile(for: app.visitID, relay: pass, listen: path)
          if path != nil {
            for _ in 0..<1200 where app.waiting?.incoming == false {
              try await Task.sleep(for: .milliseconds(10))
            }
            if app.waiting?.incoming != true || app.presented { response["status"] = 409 }
          } else if !app.presented || !app.assisted {
            response["status"] = 403
          }
        } catch {
          app.close()
          response["status"] = 400
        }
      } else if command["accept"] != nil {
        app.acceptInvitation(for: app.visitID)
        if !app.presented || !app.assisted { response["status"] = 403 }
      } else if let grant = command["grant"] as? String {
        if app.grant(grant, for: app.visitID) == nil { response["status"] = 403 }
      } else if command["leave"] != nil {
        app.foreground(false)
        app.foreground(true)
        app.open()
      } else {
        response = await withCheckedContinuation { continuation in
          app.handle(command) { status, body in
            continuation.resume(returning: ["status": status, "body": body])
          }
        }
      }
      let data = try JSONSerialization.data(withJSONObject: response)
      print(String(decoding: data, as: UTF8.self))
      fflush(stdout)
    }
  }
}
