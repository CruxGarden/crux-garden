import CryptoKit
import Foundation
import Network
import Security

// The decimal invitation and direct exchange use the same format as TvDirect.h.
// Host names, service discovery, cellular, multicast and tunnels aren't routes.
enum VisitFailure: Int, Error {
  case invalid = 400
  case denied = 403
  case stopped = 409
  case route = 422
  case unavailable = 503
}

struct VisitAddress: Equatable {
  let host: NWEndpoint.Host
  let bytes: Data
  var text: String { host.debugDescription }
  init?(_ text: String) {
    guard !text.contains("%") else { return nil }
    if let v4 = IPv4Address(text) {
      host = .ipv4(v4)
      bytes = v4.rawValue
    } else if let v6 = IPv6Address(text) {
      host = .ipv6(v6)
      bytes = v6.rawValue
    } else {
      return nil
    }
  }
  // Network.framework can attach a Wi-Fi scope to the observed endpoint.
  // Compare the numeric address independently of debug descriptions.
  init?(received: NWEndpoint.Host) {
    switch received {
    case .ipv4(let v4):
      bytes = v4.rawValue
      host = .ipv4(IPv4Address(bytes)!)
    case .ipv6(let v6):
      bytes = v6.rawValue
      host = .ipv6(IPv6Address(bytes)!)
    default: return nil
    }
  }

  var isLAN: Bool {
    bytes.count == 4
      && (bytes[0] == 10 || (bytes[0] == 172 && (16...31).contains(bytes[1]))
        || (bytes[0] == 192 && bytes[1] == 168))
  }
  var isDirect: Bool {
    if bytes.count == 16 {
      return bytes[0] >> 5 == 1 && !bytes.starts(with: [32, 2])
        && !(bytes.starts(with: [32, 1]) && bytes[2] <= 1) && !bytes.starts(with: [32, 1, 13, 184])
        && !(bytes.starts(with: [63, 255]) && bytes[2] < 16)
    }
    let a = bytes[0]
    let b = bytes[1]
    return !isLAN && ![0, 127].contains(a) && a < 224 && !(a == 100 && (64...127).contains(b))
      && !(a == 169 && b == 254) && !(a == 198 && (18...19).contains(b))
      && ![[192, 0, 0], [192, 0, 2], [192, 88, 99], [198, 51, 100], [203, 0, 113]]
        .contains(where: { bytes.starts(with: $0 as [UInt8]) })
  }
  func invitation(port: UInt16) throws -> String {
    guard isDirect, port >= 49152 else { throw VisitFailure.invalid }
    var code = bytes.count == 4 ? "4" : "6"
    for index in stride(from: 0, to: bytes.count, by: 4) {
      let number = bytes[index..<index + 4].reduce(UInt32(0)) { ($0 << 8) | UInt32($1) }
      code += String(format: "%010u", number)
    }
    code += String(port)
    let check = code.utf8.reduce(0) { ($0 * 10 + Int($1) - 48) % 97 }
    return code + String(format: "%02d", check)
  }
  static func decode(_ code: String) throws -> (VisitAddress, UInt16) {
    guard code.count == 18 && code.first == "4" || code.count == 48 && code.first == "6",
      code.utf8.allSatisfy({ (48...57).contains($0) }),
      let port = UInt16(code.suffix(7).prefix(5))
    else { throw VisitFailure.invalid }
    var values = code.dropFirst().dropLast(7)
    var bytes = Data()
    while !values.isEmpty {
      guard let word = UInt32(values.prefix(10)) else { throw VisitFailure.invalid }
      withUnsafeBytes(of: word.bigEndian) { bytes.append(contentsOf: $0) }
      values = values.dropFirst(10)
    }
    guard let ip = IPv4Address(bytes)?.debugDescription ?? IPv6Address(bytes)?.debugDescription,
      let address = VisitAddress(ip), try address.invitation(port: port) == code
    else {
      throw VisitFailure.invalid
    }
    return (address, port)
  }

  static func local(direct: Bool, peer: VisitAddress? = nil) throws -> VisitAddress {
    var entries: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&entries) == 0 else { throw VisitFailure.route }
    defer { freeifaddrs(entries) }
    func ip(_ address: UnsafeMutablePointer<sockaddr>?) -> VisitAddress? {
      guard let address, [AF_INET, AF_INET6].contains(Int32(address.pointee.sa_family)) else {
        return nil
      }
      var name = [CChar](repeating: 0, count: Int(NI_MAXHOST))
      guard
        getnameinfo(
          address, socklen_t(address.pointee.sa_len), &name, socklen_t(name.count),
          nil, 0, NI_NUMERICHOST) == 0
      else { return nil }
      return VisitAddress(String(cString: name))
    }
    var route: VisitAddress?
    var it = entries
    while let node = it {
      it = node.pointee.ifa_next
      let entry = node.pointee
      guard let here = ip(entry.ifa_addr) else { continue }
      if here == peer { throw VisitFailure.route }
      guard String(cString: entry.ifa_name) == "en0", entry.ifa_flags & UInt32(IFF_UP) != 0,
        entry.ifa_flags & UInt32(IFF_RUNNING) != 0
      else { continue }
      if let peer, peer.bytes.count != here.bytes.count || (direct && !peer.isDirect) { continue }
      if here.bytes.count == 16 {
        if direct && here.isDirect { route = here }
        continue
      }
      guard direct ? here.isDirect : here.isLAN, let netmask = entry.ifa_netmask else { continue }
      // Darwin may omit trailing zeros in a netmask's sockaddr and leave
      // sa_family unset. Avoid treating that shortened mask as an IP address.
      let raw = UnsafeRawBufferPointer(start: netmask, count: Int(netmask.pointee.sa_len))
      let octets = raw.dropFirst(4).prefix(4)
      let mask = Array(octets) + Array(repeating: UInt8(0), count: 4 - octets.count)
      let bits = mask.reduce(0) { $0 + $1.nonzeroBitCount }
      guard (direct ? 1 : 8)...30 ~= bits else { continue }
      if let peer {
        func subnet(_ ip: VisitAddress) -> [UInt8] { zip(ip.bytes, mask).map { $0 & $1 } }
        if subnet(peer) == subnet(here) {
          let host = zip(peer.bytes, mask).map { $0 & ~$1 }
          guard host.contains(where: { $0 != 0 }), host != mask.map({ ~$0 }) else { continue }
        } else if !direct {
          continue
        }
      }
      if route == nil { route = here }
    }
    guard let route else { throw VisitFailure.route }
    return route
  }
}

// Device-local counterparts of the portable private graph. Only a garden
// and its placements are addressable. Transport credentials stay separate.
struct VisitGarden {
  typealias Row = [String: Any]
  let id: String
  private let title, kind: String
  static func uuid() -> String { UUID().uuidString.lowercased() }
  static func valid(_ id: String) -> Bool { UUID(uuidString: id)?.uuidString.lowercased() == id }
  static func archive(_ row: Row? = nil) throws -> VisitGarden {
    try VisitGarden("Saved visits", "saved-visit", row)
  }
  static func contacts(_ row: Row? = nil) throws -> VisitGarden {
    try VisitGarden("Contacts", "visit-contact", row)
  }

  init(visit: String, kind: String) {
    id = visit
    title = ""
    self.kind = kind
  }

  private init(_ title: String, _ kind: String, _ row: Row?) throws {
    self.title = title
    self.kind = kind
    if let row {
      guard row.count == 5, row["title"] as? String == title else { throw VisitFailure.denied }
      id = try Self.nodeId(row, "garden")
    } else { id = Self.uuid() }
  }

  private static func nodeId(_ row: Row, _ kind: String) throws -> String {
    guard let id = row["id"] as? String, valid(id), row["kind"] as? String == kind,
      row["visibility"] as? String == "private", let flag = row["discoverable"] as? NSNumber,
      CFGetTypeID(flag) == CFBooleanGetTypeID(), !flag.boolValue
    else { throw VisitFailure.denied }
    return id
  }

  private func node(_ key: String, _ kind: String) -> Row {
    ["id": key, "kind": kind, "visibility": "private", "discoverable": false]
  }
  var root: Row { node(id, "garden").merging(["title": title]) { _, new in new } }
  private func address(_ child: String) -> String { "/garden/\(id)/crux/\(child)" }
  func record(_ child: String, _ value: Row, edge: String = uuid()) throws -> Row {
    guard Self.valid(child), Self.valid(edge), child != id, edge != id, edge != child
    else { throw VisitFailure.denied }
    let dimension = ["id": edge, "sourceId": id, "targetId": child,
                     "type": "garden", "kind": "private-content"]
    return ["crux": node(child, kind), "dimension": dimension, "address": address(child), "value": value]
  }

  func value(_ row: Row, _ child: String) throws -> Row {
    guard row.count == 4, row["address"] as? String == address(child),
      let crux = row["crux"] as? Row, crux.count == 4, try Self.nodeId(crux, kind) == child, child != id,
      let edge = row["dimension"] as? [String: String], edge.count == 5,
      let key = edge["id"], Self.valid(key), key != id, key != child,
      edge["sourceId"] == id, edge["targetId"] == child, edge["type"] == "garden",
      edge["kind"] == "private-content", let value = row["value"] as? Row
    else { throw VisitFailure.denied }
    return value
  }
}

struct VisitContact: Codable {
  let id: String
  var label: String
  let address: String
  let port: UInt16
  let pin: String
  let secret: Data
  let hosted: Bool
  var ringing: Bool
  var summary: [String: Any] {
    ["id": id, "label": label, "ringing": ringing, "suggestion": hosted ? "wait" : "call"]
  }
}

// Serialized only inside the same device-only Keychain item. Contact
// metadata is addressable, credentials stay on the original transport.
struct VisitContactIndex {
  private typealias Row = VisitGarden.Row
  private var garden: VisitGarden?
  private var slots: [String: (String, String)] = [:]

  mutating func decode(_ data: Data) throws -> ([VisitContact], Bool) {
    let raw = try JSONSerialization.jsonObject(with: data)
    var placements: [String: (String, String)] = [:]
    let root: VisitGarden
    let payload: Data
    if let legacy = raw as? [Row] {
      guard legacy.count <= 16, legacy.allSatisfy({ $0.count == 8 }) else { throw VisitFailure.denied }
      root = try VisitGarden.contacts()
      payload = data
    } else {
      guard let directory = raw as? Row, directory.count == 2, let parent = directory["garden"] as? Row,
        let entries = directory["entries"] as? [Row], entries.count <= 16 else { throw VisitFailure.denied }
      root = try VisitGarden.contacts(parent)
      var ids: Set<String> = [root.id]
      var list = [Row]()
      for entry in entries {
        guard entry.count == 2, var route = entry["transport"] as? Row, route.count == 6,
          let id = route["id"] as? String, let record = entry["record"] as? Row,
          let child = (record["crux"] as? Row)?["id"] as? String,
          let edge = (record["dimension"] as? Row)?["id"] as? String,
          ids.insert(child).inserted, ids.insert(edge).inserted
        else { throw VisitFailure.denied }
        let value = try root.value(record, child)
        guard value.count == 2, let label = value["label"] as? String, let ringing = value["ringing"]
        else { throw VisitFailure.denied }
        route["label"] = label
        route["ringing"] = ringing
        placements[id] = (child, edge)
        list.append(route)
      }
      payload = try JSONSerialization.data(withJSONObject: list)
    }
    let contacts = try JSONDecoder().decode([VisitContact].self, from: payload)
    guard Set(contacts.map(\.id)).count == contacts.count, Set(contacts.map(\.pin)).count == contacts.count
    else { throw VisitFailure.denied }
    garden = root
    slots = placements
    return (contacts, raw is [Row])
  }

  mutating func encode(_ contacts: [VisitContact]) throws -> Data {
    guard contacts.count <= 16, Set(contacts.map(\.pin)).count == contacts.count,
      Set(contacts.map(\.id)).count == contacts.count else { throw VisitFailure.invalid }
    let root = try garden ?? VisitGarden.contacts()
    var entries = [Row]()
    var placements: [String: (String, String)] = [:]
    for row in contacts {
      let slot = slots[row.id] ?? (VisitGarden.uuid(), VisitGarden.uuid())
      let transport: Row = ["id": row.id, "address": row.address, "port": row.port, "pin": row.pin,
                            "secret": row.secret.base64EncodedString(), "hosted": row.hosted]
      let value: Row = ["label": row.label, "ringing": row.ringing]
      let record = try root.record(slot.0, value, edge: slot.1)
      entries.append(["record": record, "transport": transport])
      placements[row.id] = slot
    }
    let data = try JSONSerialization.data(withJSONObject: ["garden": root.root, "entries": entries])
    slots = placements
    garden = root
    return data
  }
}

// Independent of the paired Home access token. No key, address or private
// phone contact list is sent to Home or supplied by the WebView.
final class VisitContacts {
  private let scope: String?
  private var index = VisitContactIndex()
  init(scope: String? = nil) { self.scope = scope }

  static private func query(_ scope: String?) -> [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "garden.crux.home", kSecAttrAccount as String: scope.map { "direct-visits." + $0 } ?? "direct-visits",
    ]
  }
  func read() throws -> [VisitContact] {
    var request = Self.query(scope)
    request[kSecReturnData as String] = true
    var value: CFTypeRef?
    let status = SecItemCopyMatching(request as CFDictionary, &value)
    if status == errSecItemNotFound { return [] }
    guard status == errSecSuccess, let data = value as? Data,
      let (contacts, legacy) = try? index.decode(data)
    else { throw VisitFailure.denied }
    if legacy { try write(contacts) }
    return contacts
  }

  func write(_ contacts: [VisitContact]) throws {
    let query = Self.query(scope)
    let values: [String: Any] = [
      kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
      kSecValueData as String: try index.encode(contacts),
    ]
    var status = SecItemUpdate(query as CFDictionary, values as CFDictionary)
    if status == errSecItemNotFound {
      status = SecItemAdd(query.merging(values) { _, new in new } as CFDictionary, nil)
    }
    guard status == errSecSuccess else { throw VisitFailure.denied }
  }

  static func adding(_ candidate: VisitContact?, card: String?, to list: [VisitContact]) throws
    -> [VisitContact]
  {
    guard var entry = candidate, entry.pin == card else {
      throw VisitFailure.denied
    }
    guard list.count < 16,
      !list.contains(where: { $0.pin == entry.pin || $0.port == entry.port }),
      let title = (1...16).map({ "TV \($0)" }).first(where: { title in
        !list.contains(where: { $0.label.caseInsensitiveCompare(title) == .orderedSame })
      })
    else { throw VisitFailure.stopped }
    entry.label = title
    return list + [entry]
  }

  static func selected(_ list: [VisitContact], _ id: Any?) throws -> VisitContact {
    if id == nil && list.count == 1 { return list[0] }
    guard let id = id as? String, let contact = list.first(where: { $0.id == id }) else {
      throw VisitFailure.stopped
    }
    return contact
  }
}

enum VisitSDP {
  static func checked(_ raw: String, _ kind: String, _ ip: VisitAddress) throws -> String {
    try filter(raw, kind, ip: ip, lookup: false)
  }
  static func meeting(_ raw: Any?, _ kind: String, lookup: Bool, relay: Bool = false) throws
    -> String
  {
    guard let raw = raw as? String else { throw VisitFailure.invalid }
    return try filter(raw, kind, ip: nil, lookup: lookup, relay: relay)
  }
  private static func filter(
    _ raw: String, _ kind: String, ip: VisitAddress?, lookup: Bool, relay: Bool = false
  ) throws
    -> String
  {
    let prefix = "crux-visit-1."
    let payload = String(raw.dropFirst(prefix.count))
    guard raw.utf8.count <= 65536, raw.hasPrefix(prefix), let data = Data(base64Encoded: payload),
      data.base64EncodedString() == payload,
      var fields = try JSONSerialization.jsonObject(with: data) as? [String: Any],
      fields["meeting"] == nil, fields["contact"] == nil, fields["type"] as? String == kind,
      let until = fields["until"] as? Double, let sdp = fields["sdp"] as? String,
      sdp.hasPrefix("v=0\r\n"), !sdp.contains("\0")
    else { throw VisitFailure.invalid }
    let delta = until - Date().timeIntervalSince1970 * 1000
    guard delta > 0 && delta <= 360000 else { throw VisitFailure.stopped }
    var lines: [String] = []
    var found = false
    for line in sdp.components(separatedBy: "\r\n") {
      let lower = line.lowercased()
      if lower.hasPrefix("a=remote-candidates:") { continue }
      guard !line.contains("\r"), !line.contains("\n") else { throw VisitFailure.invalid }
      if lower.hasPrefix("a=candidate:") {
        guard
          line.wholeMatch(
            of:
              #/a=candidate:[A-Za-z0-9+\/]{1,32} [12] (?i:udp) [0-9]{1,10} [a-zA-Z0-9.:-]+ [0-9]{1,5} typ (?:host|srflx|relay)(?: raddr [0-9A-Fa-f:.]+ rport [0-9]{1,5})?(?: (?:generation|network-cost|network-id|ufrag) [0-9A-Za-z+\/._-]+)*/#
          ) != nil
        else { continue }
        var parts = line.components(separatedBy: " ")
        guard let port = UInt16(parts[5]), port > 0 else { continue }
        let name = parts[4]
        let masked = name.hasSuffix(".local") && UUID(uuidString: String(name.dropLast(6))) != nil
        // ICE extension values can also be the literal string "raddr".
        // Only slot 8 introduces the optional address and port pair.
        let related = parts.count >= 12 && parts[8] == "raddr"
        guard (parts[7] == "relay") == relay else { continue }
        if parts[7] == "host" {
          guard !related else { continue }
          if let ip {
            guard VisitAddress(name) == ip || masked else { continue }
            parts[4] = ip.text
          } else if !masked {
            guard let candidate = VisitAddress(name), candidate.isDirect || candidate.isLAN else {
              continue
            }
          }
        } else {
          // Only relay-only WebRTC can use the private TURN allocator's loopback.
          guard ip == nil, lookup || relay,
            (relay && name == "127.0.0.1") || VisitAddress(name)?.isDirect == true
          else { continue }
          // The related interface is unnecessary for connectivity.
          if related {
            parts[9] = name.contains(":") ? "::" : "0.0.0.0"
            parts[11] = "0"
          }
        }
        lines.append(parts.joined(separator: " "))
        found = true
      } else if lower.hasPrefix("c=in ip") {
        lines.append("c=IN IP4 0.0.0.0")
      } else if lower.hasPrefix("a=rtcp:") {
        lines.append("a=rtcp:9 IN IP4 0.0.0.0")
      } else {
        lines.append(line)
      }
    }
    guard found else { throw VisitFailure.route }
    fields["sdp"] = lines.joined(separator: "\r\n")
    let result = prefix + (try JSONSerialization.data(withJSONObject: fields)).base64EncodedString()
    guard result.utf8.count <= 65536 else { throw VisitFailure.invalid }
    return result
  }
}
