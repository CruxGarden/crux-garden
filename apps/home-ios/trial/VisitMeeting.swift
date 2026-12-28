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
    guard let http = response as? HTTPURLResponse, http.statusCode == 200,
      http.url == request.url, http.expectedContentLength <= 66000
    else { throw VisitFailure.unavailable }
    var bytes = Data()
    for try await byte in stream {
      guard bytes.count < 66000 else { throw VisitFailure.unavailable }
      bytes.append(byte)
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
  private var lookup: Bool?
  private var answering: String?
  private var stopped = false
  private var busy = false
  var options: Body { profile.options }
  var completed: Bool { stopped }

  init(_ profile: VisitMeetingProfile, post: Post? = nil) {
    self.profile = profile
    self.post = post ?? MeetingTransport.post
  }

  private func send(
    _ phase: String, payload: String, other: Int, side: Int, attempt: String
  ) async throws -> String {
    try Task.checkCancellation()
    var prefix = "crux-tv-auth-1/\(profile.family)/"
    if let seat = profile.seat {
      prefix =
        "crux-tv-group-1/\(profile.family)/\(profile.roster)/\(min(seat,other))-\(max(seat,other))/"
    }
    if lookup == true, let address = profile.discovery {
      prefix += "lookup/\(address)/"
    } else {
      prefix += "direct/"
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
    guard host || reply || action == prefix + "join" else { throw VisitFailure.denied }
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
      guard data["family"] as? String == profile.family, lookup == nil || lookup == discover else {
        throw VisitFailure.denied
      }
      lookup = discover
    }
    guard fields == Set(data.keys), reply == (answering != nil) else { throw VisitFailure.denied }
    let lookup = self.lookup == true
    var result: Body = ["verifiedPair": true]
    if let attempt = answering {
      let answer = try VisitSDP.meeting(data["code"], "answer", lookup: lookup)
      guard
        try await send("answer", payload: answer, other: other, side: 1, attempt: attempt).isEmpty
      else { throw VisitFailure.denied }
      answering = nil
    } else {
      let offer = host ? try VisitSDP.meeting(data["code"], "offer", lookup: lookup) : ""
      let side = host ? 0 : 1
      var rng = SystemRandomNumberGenerator()
      let nonce = VisitMeetingProfile.hex(
        (0..<16).map { _ in UInt8.random(in: 0...255, using: &rng) })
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
      if host { _ = try VisitSDP.meeting(offer, "offer", lookup: lookup) }
      let sent = try await send("offer", payload: offer, other: other, side: side, attempt: attempt)
      if !host {
        result["code"] = try VisitSDP.meeting(sent, "offer", lookup: lookup)
        answering = attempt
        return result
      }
      guard sent.isEmpty else { throw VisitFailure.denied }
      let answer = try await send("answer", payload: "", other: other, side: side, attempt: attempt)
      result["code"] = try VisitSDP.meeting(answer, "answer", lookup: lookup)
    }
    round += 1
    stopped = round == (group ? 2 : 1)
    return result
  }
}
