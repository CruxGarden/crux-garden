import Foundation
import Network

@main
struct VisitCheck {
  static func checkContacts(_ contact: VisitContact) throws {
    typealias Row = VisitGarden.Row
    func unpack(_ data: Data) throws -> Row {
      try JSONSerialization.jsonObject(with: data) as! Row
    }
    var index = VisitContactIndex()
    let (rows, legacy) = try index.decode(JSONEncoder().encode([contact]))
    precondition(legacy)
    let encoded = try index.encode(rows)
    let directory = try unpack(encoded)
    let entry = (directory["entries"] as! [Row])[0]
    let record = entry["record"] as! Row
    let route = entry["transport"] as! Row
    precondition(route["label"] == nil && route["ringing"] == nil)
    let json = String(decoding: try JSONSerialization.data(withJSONObject: record, options: [.withoutEscapingSlashes]), as: UTF8.self)
    precondition(!json.contains(contact.secret.base64EncodedString()) && !json.contains(contact.address)
                 && !json.contains(contact.pin) && (record["crux"] as! Row)["kind"] as? String == "visit-contact")
    var reopened = VisitContactIndex()
    let (saved, old) = try reopened.decode(encoded)
    var row = saved[0]
    precondition(!old && row.secret == contact.secret && row.address == contact.address && row.pin == contact.pin &&
                 row.port == contact.port && row.id == contact.id && row.hosted == contact.hosted)
    row.label = "Ash"
    row.ringing = true
    let changed = try unpack(reopened.encode([row]))
    let renamed = (changed["entries"] as! [Row])[0]["record"] as! Row
    let value = renamed["value"] as! Row
    precondition(value["label"] as? String == "Ash" && value["ringing"] as? Bool == true)
    precondition(renamed["address"] as? String == record["address"] as? String &&
                 renamed["dimension"] as? [String: String] == record["dimension"] as? [String: String])
    let empty = try unpack(reopened.encode([]))
    precondition((empty["entries"] as! [Row]).isEmpty &&
                 (empty["garden"] as! Row)["id"] as? String == (directory["garden"] as! Row)["id"] as? String)
    var foreign = record
    foreign["address"] = "other"
    let invalid: Row = ["garden": directory["garden"]!, "entries": [["record": foreign, "transport": route]]]
    let data = try JSONSerialization.data(withJSONObject: invalid)
    precondition((try? reopened.decode(data)) == nil)
  }

  static func main() throws {
    for host in ["192.31.196.10", "2600::1"] {
      let ip = VisitAddress(host)!
      let code = try ip.invitation(port: 55001)
      let (decoded, port) = try VisitAddress.decode(code)
      precondition(decoded == ip && port == 55001)
      precondition(
        (try? VisitAddress.decode(String(code.dropLast()) + (code.last == "0" ? "1" : "0"))) == nil)
    }
    for host in ["127.0.0.1", "::1", "192.168.1.1", "fe80::1", "2001:db8::1"] {
      precondition(VisitAddress(host)?.isDirect == false)
    }
    let first = try VisitTLS()
    let second = try VisitTLS()
    let entry = VisitContact(
      id: "first", label: "Home", address: "192.31.196.10", port: 55001,
      pin: second.pin, secret: first.secret, hosted: true, ringing: false)
    let other = VisitContact(
      id: "other", label: "Family", address: "192.31.196.14", port: 55002,
      pin: first.pin, secret: second.secret, hosted: false, ringing: false)
    try checkContacts(entry)
    let saved = try VisitContacts.adding(entry, card: second.pin, to: [])
    let both = try VisitContacts.adding(other, card: first.pin, to: saved)
    precondition(both.map(\.label) == ["TV 1", "TV 2"] && !both[0].ringing && !both[1].ringing)
    precondition((try? VisitContacts.adding(other, card: entry.pin, to: saved)) == nil)
    precondition((try? VisitContacts.adding(entry, card: entry.pin, to: saved)) == nil)
    let restored = try VisitTLS(saved: entry)
    precondition(restored.pin == first.pin && first.pin != second.pin)
    precondition((try? VisitContacts.selected([entry, other], nil)) == nil)
    precondition((try? VisitContacts.selected([entry, other], "other"))?.pin == first.pin)
    precondition((try? VisitContacts.selected([entry], "other")) == nil)
    precondition(entry.summary["address"] == nil && entry.summary["secret"] == nil)
    let ip = VisitAddress("127.0.0.1")!
    func code(_ addr: String) throws -> String {
      let payload: [String: Any] = [
        "type": "offer", "until": Date().timeIntervalSince1970 * 1000 + 30000,
        "sdp": "v=0\r\nc=IN IP4 192.0.2.1\r\na=candidate:1 1 UDP 999 \(addr) 55000 typ host\r\n",
      ]
      return "crux-visit-1."
        + (try JSONSerialization.data(withJSONObject: payload)).base64EncodedString()
    }
    let filtered = try VisitSDP.checked(code("127.0.0.1"), "offer", ip)
    let json = String(decoding: Data(base64Encoded: String(filtered.dropFirst(13)))!, as: UTF8.self)
    precondition(!json.contains("192.0.2.1"))
    precondition((try? VisitSDP.checked(code("192.0.2.2"), "offer", ip)) == nil)
    print("Invitations, contacts and SDP passed")
    let server = try NWListener(using: restored.parameters(local: ip, expected: entry.pin))
    var connections: [NWConnection] = []
    var verified = 0
    func connect(_ wire: NWConnection, _ pin: String) {
      connections.append(wire)
      wire.stateUpdateHandler = { state in
        switch state {
        case .ready:
          guard (try? VisitTLS.verified(wire, expected: pin)) == pin,
            (try? VisitTLS.verified(wire, expected: "invalid")) == nil
          else { exit(3) }
          verified += 1
          if verified == 2 {
            print("Two private TLS endpoints verified both pins and ALPN")
            exit(0)
          }
        case .failed: exit(4)
        default: break
        }
      }
      wire.start(queue: .main)
    }
    server.newConnectionHandler = { connect($0, second.pin) }
    server.stateUpdateHandler = { state in
      if case .ready = state, let port = server.port {
        let params = try! second.parameters(local: ip, expected: restored.pin)
        connect(NWConnection(host: ip.host, port: port, using: params), restored.pin)
      }
      if case .failed = state { exit(5) }
    }
    server.start(queue: .main)
    DispatchQueue.main.asyncAfter(deadline: .now() + 10) { exit(6) }
    dispatchMain()
  }
}
