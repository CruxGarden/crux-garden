import CryptoKit
import Foundation
import Network
import Security

// Match the Qt direct helper's certificate public key pin. Security.framework
// owns TLS, certificate parsing and signatures. No CA, resolver or known host
// is involved. New keys are disposable until a two-sided comparison and save.
struct VisitTLS {
  private static let alpn = "crux-tv-visit-1"
  private static let spki = Data([
    0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01,
    0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00,
  ])
  let identity: sec_identity_t
  let secret: Data
  let pin: String

  private static func digest(_ key: Data) -> String {
    SHA256.hash(data: spki + key).map { String(format: "%02x", $0) }.joined()
  }
  private static func peer(_ certificate: SecCertificate) -> String? {
    guard let key = SecCertificateCopyKey(certificate),
      let bytes = SecKeyCopyExternalRepresentation(key, nil) as Data?,
      bytes.count == 65 && bytes.first == 4
    else { return nil }
    return digest(bytes)
  }
  init(saved: VisitContact? = nil) throws {
    let signer =
      try saved.map { try P256.Signing.PrivateKey(rawRepresentation: $0.secret) }
      ?? P256.Signing.PrivateKey()
    let attributes: [String: Any] = [
      kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrKeyClass as String: kSecAttrKeyClassPrivate,
    ]
    let key = signer.publicKey.x963Representation
    let bytes = try Self.certificate(signer)
    guard
      let privateKey = SecKeyCreateWithData(
        signer.x963Representation as CFData, attributes as CFDictionary, nil),
      let cert = SecCertificateCreateWithData(nil, bytes as CFData),
      let pair = SecIdentityCreate(nil, cert, privateKey),
      let identity = sec_identity_create(pair)
    else { throw VisitFailure.unavailable }
    self.identity = identity
    self.secret = signer.rawRepresentation
    self.pin = Self.digest(key)
  }

  // Minimal DER wrapper for an ephemeral P-256 self-signed leaf. Never add a
  // certificate to the system trust store. Only the per-contact key is saved.
  private static func certificate(_ signer: P256.Signing.PrivateKey) throws -> Data {
    func field(_ tag: UInt8, _ value: Data) -> Data {
      let n = value.count
      let length: [UInt8] = n < 128 ? [UInt8(n)] : [0x82, UInt8(n >> 8), UInt8(n & 255)]
      if (128...255).contains(n) { return Data([tag, 0x81, UInt8(n)]) + value }
      return Data([tag] + length) + value
    }
    let algorithm = Data([0x30, 10, 6, 8, 0x2a, 0x86, 0x48, 0xce, 0x3d, 4, 3, 2])
    let cn = field(
      0x30, field(0x31, field(0x30, Data([6, 3, 0x55, 4, 3]) + field(12, Data("Crux TV".utf8)))))
    let format = DateFormatter()
    format.locale = Locale(identifier: "en_US_POSIX")
    format.timeZone = TimeZone(secondsFromGMT: 0)
    format.dateFormat = "yyMMddHHmmss'Z'"
    func stamp(_ offset: Double) -> Data {
      field(23, Data(format.string(from: Date(timeIntervalSinceNow: offset)).utf8))
    }
    let validity = field(0x30, stamp(-60) + stamp(3600))
    var body = Data([0xa0, 3, 2, 1, 2, 2, 1, 1])
    for part in [algorithm, cn, validity, cn, spki, signer.publicKey.x963Representation] {
      body.append(part)
    }
    let tbs = field(0x30, body)
    let signature = try signer.signature(for: tbs).derRepresentation
    return field(0x30, tbs + algorithm + field(3, Data([0]) + signature))
  }

  func parameters(
    local: VisitAddress, port: UInt16 = 0, expected: String? = nil,
    requirePeer: Bool = true
  ) throws -> NWParameters {
    let tls = NWProtocolTLS.Options()
    let options = tls.securityProtocolOptions
    sec_protocol_options_set_min_tls_protocol_version(options, .TLSv13)
    sec_protocol_options_add_tls_application_protocol(options, Self.alpn)
    sec_protocol_options_set_local_identity(options, identity)
    sec_protocol_options_set_peer_authentication_required(options, requirePeer)
    sec_protocol_options_set_tls_resumption_enabled(options, false)
    sec_protocol_options_set_verify_block(
      options,
      { _, trust, complete in
        let value = sec_trust_copy_ref(trust).takeRetainedValue()
        guard let cert = (SecTrustCopyCertificateChain(value) as? [SecCertificate])?.first,
          let actual = Self.peer(cert)
        else {
          complete(false)
          return
        }
        complete(expected == nil || actual == expected)
      }, .main)
    let parameters = NWParameters(tls: tls, tcp: NWProtocolTCP.Options())
    parameters.requiredLocalEndpoint = .hostPort(host: local.host, port: .init(rawValue: port)!)
    parameters.allowLocalEndpointReuse = true
    return parameters
  }

  private static func matchesProtocol(_ metadata: sec_protocol_metadata_t) -> Bool {
    #if compiler(>=6.2)
      if #available(macOS 15.5, iOS 18.5, *) {
        guard let value = sec_protocol_metadata_copy_negotiated_protocol(metadata) else {
          return false
        }
        defer { free(UnsafeMutableRawPointer(mutating: value)) }
        return String(cString: value) == alpn
      }
    #endif
    guard let value = sec_protocol_metadata_get_negotiated_protocol(metadata) else { return false }
    return String(cString: value) == alpn
  }

  static func verified(
    _ connection: NWConnection, expected: String? = nil,
    requirePeer: Bool = true
  ) throws -> String {
    guard
      let tls = connection.metadata(definition: NWProtocolTLS.definition)
        as? NWProtocolTLS.Metadata,
      matchesProtocol(tls.securityProtocolMetadata)
    else { throw VisitFailure.denied }
    if !requirePeer { return "" }
    var first: SecCertificate?
    _ = sec_protocol_metadata_access_peer_certificate_chain(tls.securityProtocolMetadata) { cert in
      if first == nil { first = sec_certificate_copy_ref(cert).takeRetainedValue() }
    }
    guard let first, let pin = peer(first), expected == nil || expected == pin else {
      throw VisitFailure.denied
    }
    return pin
  }
}
