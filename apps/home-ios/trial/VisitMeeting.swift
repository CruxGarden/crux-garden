import CryptoKit
import Foundation

// Optional, one-session introduction. Accept only the private pair or trio files
// emitted by visit-meeting.cjs, never a server file, Home token or relay pass.
struct VisitMeetingProfile {
  let family: String
  let discovery: String?
  let seat: Int?
  fileprivate let endpoint: URL
  fileprivate let token: String
  fileprivate let local: Curve25519.Signing.PrivateKey
  fileprivate let peers: [Curve25519.Signing.PublicKey]
  fileprivate let roster: String

  var options: [String: Any] {
    var result: [String: Any] = ["family": family]
    if let seat {
      result["groupSeat"] = seat
      result["groupOnly"] = true
      result["temporary"] = true
    } else {
      result["paired"] = true
    }
    if let discovery { result["discovery"] = discovery }
    return result
  }

  init(_ file: Data) throws {
    // All supported values are unescaped ASCII strings or a fixed key array.
    // Count literal keys because JSONSerialization silently merges duplicates.
    guard (1...4096).contains(file.count), let text = String(data: file, encoding: .ascii),
      !text.contains("\\"),
      let values = try JSONSerialization.jsonObject(with: file) as? [String: Any],
      text.matches(of: #/"[^"]*"\s*:/#).count == values.count,
      let origin = values["origin"] as? String,
      let name = origin.wholeMatch(of: #/https:\/\/([a-z0-9.-]{1,253})(?::([1-9][0-9]{0,4}))?/#),
      let endpoint = URL(string: origin + "/v1/meet"), endpoint.host == String(name.1),
      let token = values["token"] as? String,
      token.wholeMatch(of: #/[A-Za-z0-9_-]{43,128}/#) != nil,
      let secret = values["signingKey"] as? String
    else { throw VisitFailure.invalid }
    let host = String(name.1)
    let labels = host.components(separatedBy: ".")
    guard
      labels.allSatisfy({
        $0.wholeMatch(of: #/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?/#) != nil
      }),
      !labels.allSatisfy({ $0.wholeMatch(of: #/(?:[0-9]+|0x[0-9a-f]*)/#) != nil })
        || VisitAddress(host)?.text == host
    else { throw VisitFailure.invalid }
    if let port = name.2, UInt16(port) == nil || port == "443" { throw VisitFailure.invalid }
    var fields: Set<String> = ["origin", "token", "signingKey"]
    let discovery: String?
    if let address = values["discovery"] as? String {
      guard let port = UInt16(address.split(separator: ":").last ?? ""), port > 0,
        address == "stun:\(host):\(port)"
      else { throw VisitFailure.invalid }
      fields.insert("discovery")
      discovery = address
    } else {
      discovery = nil
    }
    let keys: [String]
    if let roster = values["groupKeys"] as? [String], roster.count == 3 {
      keys = roster
      fields.insert("groupKeys")
    } else if let peer = values["peerKey"] as? String {
      keys = [peer]
      fields.insert("peerKey")
    } else {
      throw VisitFailure.invalid
    }
    let all = keys + [secret, token.lowercased()]
    guard fields == Set(values.keys), Set(all).count == all.count,
      !all.contains(where: { origin.contains($0) || discovery?.contains($0) == true })
    else { throw VisitFailure.invalid }

    func decode(_ text: String) throws -> Data {
      guard text.wholeMatch(of: #/[0-9a-f]{64}/#) != nil, text != String(repeating: "0", count: 64)
      else { throw VisitFailure.invalid }
      var hex = text[...]
      var bytes = Data()
      while !hex.isEmpty {
        guard let byte = UInt8(hex.prefix(2), radix: 16) else { throw VisitFailure.invalid }
        bytes.append(byte)
        hex = hex.dropFirst(2)
      }
      return bytes
    }
    let signer = try Curve25519.Signing.PrivateKey(rawRepresentation: decode(secret))
    let raw = try keys.map(decode)
    let index = raw.firstIndex(of: signer.publicKey.rawRepresentation)
    guard (keys.count == 3) == (index != nil) else { throw VisitFailure.invalid }
    seat = index
    roster = Self.hex(SHA256.hash(data: raw.reduce(Data(), +)))
    peers = try raw.map { try Curve25519.Signing.PublicKey(rawRepresentation: $0) }
    local = signer
    self.endpoint = endpoint
    self.discovery = discovery
    self.token = token
    family = String(origin.dropFirst(8))
  }

  fileprivate static func hex<T: Sequence>(_ bytes: T) -> String where T.Element == UInt8 {
    bytes.map { String(format: "%02x", $0) }.joined()
  }
}

// This grant is separate from the meeting file. Only the TURN configuration
// for the selected visit may cross the trusted, one-page WebKit boundary.
struct VisitRelay {
  let address: String
  let expires: Int64
  private let serialized: String
  var valid: Bool { expires > Int64(Date().timeIntervalSince1970) }

  init(_ file: Data) throws {
    let now = Int64(Date().timeIntervalSince1970)
    guard (1...4096).contains(file.count), let text = String(data: file, encoding: .ascii),
      !text.contains("\\"), text.matches(of: #/"[^"]*"\s*:/#).count == 5,
      let fields = try JSONSerialization.jsonObject(with: file) as? [String: Any],
      fields.count == 5, fields["format"] as? String == "crux-family-relay-1",
      let address = fields["address"] as? String,
      let match = address.wholeMatch(
        of:
          #/turns:((?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}):([1-9][0-9]{0,4})/#
      ),
      match.1.count <= 253, UInt16(match.2) != nil,
      let user = fields["user"] as? String, user.wholeMatch(of: #/[0-9a-f]{32}/#) != nil,
      let key = fields["credential"] as? String, key.wholeMatch(of: #/[0-9a-f]{64}/#) != nil,
      let expires = fields["expires"] as? Int64, expires > now, expires <= now + 90 * 86400
    else { throw VisitFailure.invalid }
    self.address = address
    self.expires = expires
    serialized = text
  }

  func grant(for address: String) -> String? {
    valid && address == self.address ? serialized : nil
  }
}

enum VisitPath: String, CaseIterable {
  case direct = "Direct"
  case lookup = "Address lookup"
  case relay = "Family relay"
}

private enum VisitWait: Error { case noCaller }

// A single approved origin, no credentials from other apps or redirects, and
// a bounded response even when the meeting server omits Content-Length.
final class MeetingTransport: NSObject, URLSessionTaskDelegate {
  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void
  ) { completionHandler(nil) }

  static func post(_ request: URLRequest) async throws -> Data {
    let config = URLSessionConfiguration.ephemeral
    config.urlCredentialStorage = nil
    config.httpCookieStorage = nil
    config.urlCache = nil
    config.timeoutIntervalForResource = 50
    let session = URLSession(
      configuration: config, delegate: MeetingTransport(), delegateQueue: nil)
    defer { session.invalidateAndCancel() }
    let (stream, response) = try await session.bytes(for: request)
    guard let http = response as? HTTPURLResponse, [200, 408].contains(http.statusCode),
      http.url == request.url, http.expectedContentLength <= 66000
    else { throw VisitFailure.unavailable }
    var bytes = Data()
    for try await byte in stream {
      guard bytes.count < 66000 else { throw VisitFailure.unavailable }
      bytes.append(byte)
    }
    if http.statusCode == 408 {
      guard bytes.isEmpty else { throw VisitFailure.unavailable }
      throw VisitWait.noCaller
    }
    return bytes
  }
}

// Interoperate with TvMeeting.h and TvPair.h. The browser chooses only the
// reviewed route and sends its SDP. It cannot name URLs, sign arbitrary data,
// skip readiness, switch seats or obtain the private configuration.
@MainActor
final class VisitMeeting {
  typealias Post = (URLRequest) async throws -> Data
  typealias Body = [String: Any]
  private let profile: VisitMeetingProfile
  private let post: Post
  private var round = 0
  private let relay: VisitRelay?
  private var route: VisitPath?
  private var notified = false
  private var guest = false
  private var granted = false
  private var answering: String?
  private var stopped = false
  private var busy = false
  var options: Body {
    if guest {
      var result: Body = ["family": profile.family, "paired": true]
      switch route {
      case .direct: result["answerDirect"] = true
      case .lookup:
        result["discovery"] = profile.discovery
        result["answerDiscovery"] = profile.discovery
      case .relay:
        result["relay"] = relay?.address
        result["answerRelay"] = relay?.address
      case nil: break
      }
      return result
    }
    var result = profile.options
    if profile.seat == nil { result["canRing"] = true }
    if let relay, relay.valid { result["relay"] = relay.address }
    return result
  }
  var completed: Bool { stopped }

  init(_ profile: VisitMeetingProfile, relay: VisitRelay? = nil, post: Post? = nil) {
    self.profile = profile
    self.relay = relay
    self.post = post ?? MeetingTransport.post
  }

  func grant(_ address: String) -> String? {
    guard !stopped, !busy, !granted, round == 0,
      route == nil || route == .relay, let serialized = relay?.grant(for: address)
    else { return nil }
    granted = true
    route = .relay
    return serialized
  }

  private func send(
    _ phase: String, payload: String, other: Int, side: Int, attempt: String, ringing: Bool = false
  ) async throws -> String {
    try Task.checkCancellation()
    var prefix = "crux-tv-auth-1/\(profile.family)/"
    if let seat = profile.seat {
      prefix =
        "crux-tv-group-1/\(profile.family)/\(profile.roster)/\(min(seat,other))-\(max(seat,other))/"
    }
    switch route {
    case .direct: prefix += ringing ? "notify/" : "direct/"
    case .lookup:
      guard let address = profile.discovery else { throw VisitFailure.denied }
      prefix += (ringing ? "notify-lookup/" : "lookup/") + address + "/"
    case .relay:
      guard let relay, relay.valid else { throw VisitFailure.denied }
      prefix += (ringing ? "notify-relay/" : "relay/") + relay.address + "/"
    case nil: throw VisitFailure.denied
    }
    let path = prefix + phase + "/"
    let room = VisitMeetingProfile.hex(
      SHA256.hash(data: Data((path + profile.token + "/" + attempt).utf8)))
    let context = path + room + "/"
    let signed = try profile.local.signature(for: Data("\(context)\(side)/\(payload)".utf8))
    let wire = signed.base64EncodedString() + "." + payload
    guard wire.utf8.count <= 65536 else { throw VisitFailure.invalid }
    var request = URLRequest(url: profile.endpoint, timeoutInterval: 50)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
    request.setValue("Bearer " + profile.token, forHTTPHeaderField: "Authorization")
    request.httpBody = try JSONSerialization.data(
      withJSONObject: ["room": room, "side": side, "data": wire],
      options: .withoutEscapingSlashes)
    let raw = try await post(request)
    try Task.checkCancellation()
    guard route != .relay || relay?.valid == true else { throw VisitFailure.denied }
    guard raw.count <= 66000,
      let response = try JSONSerialization.jsonObject(with: raw) as? [String: String],
      let message = response["data"], message.utf8.count <= 65536,
      message.wholeMatch(of: #/[A-Za-z0-9+\/]{86}==\.[A-Za-z0-9_+.\/=-]*/#) != nil,
      let signature = Data(base64Encoded: String(message.prefix(88))),
      signature.base64EncodedString() == message.prefix(88)
    else { throw VisitFailure.invalid }
    let reply = String(message.dropFirst(89))
    guard
      profile.peers[other].isValidSignature(
        signature, for: Data("\(context)\(1-side)/\(reply)".utf8))
    else { throw VisitFailure.denied }
    return reply
  }

  // Ringing uses separate signed rooms and a fresh challenge. Never send
  // media descriptions or TURN credentials while waiting for an invitation.
  private func notify(listen: Bool) async throws {
    let side = listen ? 1 : 0
    let deadline = ContinuousClock.now + .seconds(listen ? 300 : 45)
    while ContinuousClock.now < deadline {
      let nonce = Self.nonce()
      let expected = listen ? "knock." : "listen."
      let message: String
      do {
        message = try await send(
          "ready", payload: (listen ? "listen." : "knock.") + nonce,
          other: 0, side: side, attempt: "", ringing: true)
      } catch VisitWait.noCaller where listen {
        try await Task.sleep(for: .seconds(1))
        continue
      }
      let peer = String(message.dropFirst(expected.count))
      guard ContinuousClock.now < deadline, message.hasPrefix(expected), peer != nonce,
        peer.wholeMatch(of: #/[0-9a-f]{32}/#) != nil
      else { throw VisitFailure.denied }
      let confirmation = try await send(
        "confirm", payload: "confirm." + peer, other: 0,
        side: side, attempt: listen ? peer + nonce : nonce + peer, ringing: true)
      guard ContinuousClock.now < deadline, confirmation == "confirm." + nonce else {
        throw VisitFailure.denied
      }
      notified = true
      return
    }
    throw VisitFailure.stopped
  }

  static func nonce() -> String {
    var rng = SystemRandomNumberGenerator()
    return VisitMeetingProfile.hex((0..<16).map { _ in UInt8.random(in: 0...255, using: &rng) })
  }

  func listen(_ chosen: VisitPath) async throws {
    guard !busy, !stopped, profile.seat == nil, route == nil else { throw VisitFailure.denied }
    route = chosen
    guest = true
    busy = true
    defer { busy = false }
    do { try await notify(listen: true) } catch {
      stopped = true
      throw error
    }
  }

  func exchange(_ data: Body) async throws -> Body {
    guard !busy, !stopped else { throw VisitFailure.stopped }
    busy = true
    defer { busy = false }
    do { return try await perform(data) } catch {
      stopped = true
      throw error
    }
  }

  private func perform(_ data: Body) async throws -> Body {
    let group = profile.seat != nil
    let prefix = group ? "group-" : "family-"
    var fields: Set<String> = ["action"]
    guard let action = data["action"] as? String else { throw VisitFailure.denied }
    let host = action == prefix + "host"
    let reply = action == prefix + "reply"
    let ring = !group && action == "ring" && !notified
    guard ring || host || reply || action == prefix + "join",
      !notified || reply || host != guest
    else { throw VisitFailure.denied }
    let other: Int
    if let seat = profile.seat {
      let expected = round < seat ? round : round + 1
      guard let index = data["other"] as? NSNumber, CFGetTypeID(index) != CFBooleanGetTypeID(),
        index == NSNumber(value: expected), host == (seat < expected)
      else { throw VisitFailure.denied }
      other = expected
      fields.insert("other")
    } else {
      other = 0
    }
    if host || reply { fields.insert("code") }
    if !reply {
      fields.insert("family")
      let discover = data["discovery"] != nil
      if discover {
        guard let address = profile.discovery, data["discovery"] as? String == address else {
          throw VisitFailure.denied
        }
        fields.insert("discovery")
      }
      let usingRelay = data["relay"] != nil
      if usingRelay {
        guard !discover, let relay, relay.valid, data["relay"] as? String == relay.address
        else { throw VisitFailure.denied }
        fields.insert("relay")
      }
      let chosen: VisitPath = usingRelay ? .relay : discover ? .lookup : .direct
      guard data["family"] as? String == profile.family, route == nil || route == chosen
      else { throw VisitFailure.denied }
      route = chosen
    }
    guard fields == Set(data.keys), reply == (answering != nil) else { throw VisitFailure.denied }
    if ring {
      try await notify(listen: false)
      return [:]
    }
    let lookup = route == .lookup
    let relayOnly = route == .relay
    guard !relayOnly || granted else { throw VisitFailure.denied }
    var result: Body = ["verifiedPair": true]
    if let attempt = answering {
      let answer = try VisitSDP.meeting(data["code"], "answer", lookup: lookup, relay: relayOnly)
      guard
        try await send("answer", payload: answer, other: other, side: 1, attempt: attempt).isEmpty
      else { throw VisitFailure.denied }
      answering = nil
    } else {
      let offer =
        host ? try VisitSDP.meeting(data["code"], "offer", lookup: lookup, relay: relayOnly) : ""
      let side = host ? 0 : 1
      let nonce = Self.nonce()
      let peer = try await send("ready", payload: nonce, other: other, side: side, attempt: "")
      guard peer != nonce, peer.wholeMatch(of: #/[0-9a-f]{32}/#) != nil else {
        throw VisitFailure.denied
      }
      let attempt = host ? nonce + peer : peer + nonce
      guard
        try await send("confirm", payload: "", other: other, side: side, attempt: attempt).isEmpty
      else { throw VisitFailure.denied }
      // Waiting for someone can outlast the local invitation. Never forward
      // an expired description, even to the correctly authenticated peer.
      if host { _ = try VisitSDP.meeting(offer, "offer", lookup: lookup, relay: relayOnly) }
      let sent = try await send("offer", payload: offer, other: other, side: side, attempt: attempt)
      if !host {
        result["code"] = try VisitSDP.meeting(sent, "offer", lookup: lookup, relay: relayOnly)
        answering = attempt
        return result
      }
      guard sent.isEmpty else { throw VisitFailure.denied }
      let answer = try await send("answer", payload: "", other: other, side: side, attempt: attempt)
      result["code"] = try VisitSDP.meeting(answer, "answer", lookup: lookup, relay: relayOnly)
    }
    round += 1
    stopped = round == (group ? 2 : 1)
    return result
  }
}
