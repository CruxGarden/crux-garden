import Foundation
import Network

@main
struct VisitCheck {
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
