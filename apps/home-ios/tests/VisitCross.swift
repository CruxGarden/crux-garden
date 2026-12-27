import Foundation
import Network

// Partner for apps/home-android/tests/visit-cross. Ephemeral identity, one
// TCP connection, three fixed frames. No Home state or network interfaces.
@main
struct VisitCross {
  static func main() throws {
    let identity = try VisitTLS()
    let address = VisitAddress("127.0.0.1")!
    let host = CommandLine.arguments[1] == "host"
    func announce(_ line: String) {
      FileHandle.standardOutput.write(Data((line + "\n").utf8))
    }
    func connect(_ wire: NWConnection, _ expected: String) {
      func send(_ line: String, then: @escaping () -> Void) {
        wire.send(
          content: Data((line + "\n").utf8),
          completion: .contentProcessed { error in
            if error != nil { exit(3) }
            then()
          })
      }
      func receive(_ line: String, then: @escaping () -> Void) {
        let data = Data((line + "\n").utf8)
        wire.receive(minimumIncompleteLength: data.count, maximumLength: data.count) {
          content, _, _, error in
          guard content == data, error == nil else { exit(4) }
          then()
        }
      }
      wire.stateUpdateHandler = { state in
        switch state {
        case .ready:
          guard (try? VisitTLS.verified(wire, expected: expected)) == expected else { exit(5) }
          if host {
            send("offer") {
              receive("answer") {
                send("ok") {
                  wire.cancel()
                  exit(0)
                }
              }
            }
          } else {
            receive("offer") {
              send("answer") {
                receive("ok") {
                  wire.cancel()
                  exit(0)
                }
              }
            }
          }
        case .failed: exit(6)
        default: break
        }
      }
      wire.start(queue: .main)
    }
    if host {
      let server = try NWListener(using: identity.parameters(local: address))
      var expected = ""
      server.newConnectionHandler = { wire in
        server.cancel()
        connect(wire, expected)
      }
      server.stateUpdateHandler = { state in
        if case .ready = state, let port = server.port {
          announce("\(port.rawValue) \(identity.pin)")
          guard let peer = readLine(), peer.count == 64 else { exit(7) }
          expected = peer
        }
        if case .failed = state { exit(8) }
      }
      server.start(queue: .main)
    } else {
      guard CommandLine.arguments[1] == "join", let value = UInt16(CommandLine.arguments[2]),
        value > 1024
      else { exit(9) }
      let expected = CommandLine.arguments[3]
      announce(identity.pin)
      let params = try identity.parameters(local: address, expected: expected)
      connect(
        NWConnection(host: address.host, port: .init(rawValue: value)!, using: params), expected)
    }
    DispatchQueue.global().asyncAfter(deadline: .now() + 75) { exit(10) }
    dispatchMain()
  }
}
