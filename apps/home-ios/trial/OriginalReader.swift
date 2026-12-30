import AVKit
import ImageIO
import PDFKit
import SwiftUI
import UniformTypeIdentifiers

// A new session per reader. No reusable bearer URL, HTTP cache, implicit
// cookies or external file hand-off. Every request uses the paired TLS pin.
private final class OriginalConnection {
  struct Description: Decodable {
    let kind: String
    let size: Int64?
    let mime, text: String?
  }

  let session: URLSession
  private let url: URL
  private let token: String

  init(address: String, token: String, trust: URLSessionTaskDelegate, id: String, revision: String) throws {
    var parts = URLComponents(string: address + "/api/original")
    parts?.queryItems = [URLQueryItem(name: "id", value: id), URLQueryItem(name: "revision", value: revision)]
    guard let url = parts?.url else { throw PreviewIssue.unavailable }
    self.url = url
    self.token = token
    let config = URLSessionConfiguration.ephemeral
    config.urlCache = nil
    config.httpCookieStorage = nil
    config.urlCredentialStorage = nil
    config.timeoutIntervalForResource = 30
    session = URLSession(configuration: config, delegate: trust, delegateQueue: nil)
  }

  private func request(_ url: URL, status: Int, range: String? = nil, length: Int64 = 0) async throws -> Data {
    var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: status == 204 ? 5 : 15)
    req.httpMethod = status == 204 ? "HEAD" : "GET"
    req.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
    req.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
    if let range { req.setValue("bytes=" + range, forHTTPHeaderField: "Range") }
    let (data, response) = try await session.data(for: req)
    try Task.checkCancellation()
    guard let reply = response as? HTTPURLResponse else { throw PreviewIssue.unavailable }
    if reply.statusCode == 403 { throw PreviewIssue.permission }
    if reply.statusCode == 409 { throw PreviewIssue.stale }
    guard reply.statusCode == status else { throw PreviewIssue.unsupported }
    if let range, reply.value(forHTTPHeaderField: "Content-Range") != "bytes \(range)/\(length)" {
      throw PreviewIssue.unavailable
    }
    return data
  }

  func describe() async throws -> Description {
    let data = try await request(url.appending(queryItems: [URLQueryItem(name: "describe", value: "1")]), status: 200)
    guard data.count <= 512 * 1024 else { throw PreviewIssue.unsupported }
    return try JSONDecoder().decode(Description.self, from: data)
  }

  func validate() async throws { _ = try await request(url, status: 204) }

  func chunk(from offset: Int64, to end: Int64, length: Int64) async throws -> Data {
    let next = min(offset + 512 * 1024, end)
    guard offset >= 0, offset < next else { throw PreviewIssue.unavailable }
    let data = try await request(url, status: 206, range: "\(offset)-\(next - 1)", length: length)
    guard data.count == next - offset else { throw PreviewIssue.unavailable }
    return data
  }

  func read(size: Int64, image: Bool) async throws -> Data {
    guard size > 0, size <= (image ? 32 : 64) * 1024 * 1024 else { throw PreviewIssue.unsupported }
    let data = try await request(url, status: 200)
    guard data.count == size else { throw PreviewIssue.unavailable }
    return data
  }
}

// AVPlayer can seek anywhere in the original without receiving a Home
// credential. Ignore the asset's URL and read only the reviewed Library item.
private final class OriginalAsset: NSObject, AVAssetResourceLoaderDelegate {
  private let connection: OriginalConnection
  private let size: Int64
  private let type: String
  private var jobs = [ObjectIdentifier: Task<Void, Never>]()
  let player: AVPlayer

  init(connection: OriginalConnection, size: Int64, mime: String) throws {
    guard size > 0, size <= 9_007_199_254_740_991,
      let type = UTType(mimeType: mime), let ext = type.preferredFilenameExtension,
      let url = URL(string: "garden-media://local/stream." + ext)
    else { throw PreviewIssue.unsupported }
    self.connection = connection
    self.size = size
    self.type = type.identifier
    let asset = AVURLAsset(url: url)
    player = AVPlayer()
    super.init()
    asset.resourceLoader.setDelegate(self, queue: .main)
    player.allowsExternalPlayback = false
    player.replaceCurrentItem(with: AVPlayerItem(asset: asset))
  }

  func stop() {
    jobs.values.forEach { $0.cancel() }
    jobs.removeAll()
    player.pause()
    player.replaceCurrentItem(with: nil)
  }

  func resourceLoader(_ loader: AVAssetResourceLoader, didCancel request: AVAssetResourceLoadingRequest) {
    jobs.removeValue(forKey: ObjectIdentifier(request))?.cancel()
  }

  func resourceLoader(_ loader: AVAssetResourceLoader,
    shouldWaitForLoadingOfRequestedResource request: AVAssetResourceLoadingRequest) -> Bool {
    if let info = request.contentInformationRequest {
      info.contentType = type
      info.contentLength = size
      info.isByteRangeAccessSupported = true
      // AVFoundation uses its first two-byte probe solely for metadata.
      request.finishLoading()
      return true
    }
    guard let bytes = request.dataRequest else { request.finishLoading(); return true }
    let key = ObjectIdentifier(request)
    jobs[key] = Task { @MainActor [weak self, connection, size] in
      defer { self?.jobs.removeValue(forKey: key) }
      do {
        let start = bytes.requestedOffset
        guard start >= 0, start <= size, bytes.requestedLength >= 0 else { throw PreviewIssue.unsupported }
        let end = bytes.requestsAllDataToEndOfResource ? size : start + min(size - start, Int64(bytes.requestedLength))
        var offset = max(start, bytes.currentOffset)
        while offset < end {
          let part = try await connection.chunk(from: offset, to: end, length: size)
          try Task.checkCancellation()
          if request.isCancelled { return }
          bytes.respond(with: part)
          offset += Int64(part.count)
        }
        if !request.isCancelled { request.finishLoading() }
      } catch {
        if !request.isCancelled { request.finishLoading(with: error) }
      }
    }
    return true
  }
}

struct OriginalReader: View {
  let title, id, revision, address, token: String
  let trust: URLSessionTaskDelegate
  let style: LightingStyle
  @Environment(\.scenePhase) private var phase
  @State private var open = false
  @State private var session: OriginalConnection?
  @State private var issue: PreviewIssue?
  @State private var document: PDFDocument?
  @State private var number = 0
  @State private var message: String?
  @State private var image: UIImage?
  @State private var media: OriginalAsset?
  @State private var expiry: Task<Void, Never>?

  static func supports(_ title: String) -> Bool {
    ["jpg","jpeg","png","webp","pdf","docx","pptx","xlsx","ods","odp","odt",
      "mp3","aac","m4a","wav","flac","opus","ogg","oga","mp4","mov","webm","mkv"]
      .contains((title as NSString).pathExtension.lowercased())
  }

  private func close(_ error: PreviewIssue? = nil) {
    expiry?.cancel()
    expiry = nil
    session?.session.invalidateAndCancel()
    session = nil
    media?.stop()
    media = nil
    message = nil
    image = nil
    document = nil
    number = 0
    issue = error
  }

  @MainActor private func load() async {
    guard phase == .active, open else { return }
    do {
      let connection = try OriginalConnection(address: address, token: token, trust: trust, id: id, revision: revision)
      session = connection
      let info = try await connection.describe()
      guard session === connection, !Task.isCancelled else { return }
      let size = info.size ?? 0
      switch info.kind {
      case "audio", "video":
        media = try OriginalAsset(connection: connection, size: size, mime: info.mime ?? "")
      case "image", "pdf":
        let data = try await connection.read(size: size, image: info.kind == "image")
        try await connection.validate()
        guard session === connection, !Task.isCancelled else { return }
        if info.kind == "pdf" {
          guard let pdf = PDFDocument(data: data), !pdf.isLocked, pdf.pageCount > 0 else { throw PreviewIssue.unsupported }
          document = pdf
        } else {
          guard let source = CGImageSourceCreateWithData(data as CFData, nil),
            CGImageSourceGetCount(source) == 1,
            let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
            let w = props[kCGImagePropertyPixelWidth] as? Int, let h = props[kCGImagePropertyPixelHeight] as? Int,
            (1...8192).contains(w), (1...8192).contains(h), w*h <= 20_000_000,
            let photo = UIImage(data: data) else { throw PreviewIssue.unsupported }
          image = photo
        }
      case "document":
        guard let text = info.text else { throw PreviewIssue.unsupported }
        message = text
      default: throw PreviewIssue.unsupported
      }
      while session === connection && !Task.isCancelled {
        expiry?.cancel()
        expiry = Task { @MainActor in
          try? await Task.sleep(for: .seconds(14))
          if !Task.isCancelled && session === connection { close(.unavailable) }
        }
        try await Task.sleep(for: .seconds(8))
        try await connection.validate()
      }
    } catch {
      if !Task.isCancelled && session != nil { close(error as? PreviewIssue ?? .unavailable) }
    }
  }

  var body: some View {
    Button("Open original") { open = true }
      .buttonStyle(PlasmaButton(style: style))
      .onChange(of: phase) { if phase != .active { open = false; close() } }
      .sheet(isPresented: $open, onDismiss: { close() }) {
        NavigationStack {
          VStack {
            if let issue {
              Text(issue == .permission ? "On Home, open Devices → Share originals → Allow originals." : issue.message)
            } else if let media {
              VideoPlayer(player: media.player)
            } else if let message {
              ScrollView { Text(verbatim: message) }
            } else if let image {
              Image(uiImage: image).resizable().scaledToFit()
            } else if let document, let page = document.page(at: number) {
              // Rasterize one page. Embedded links and actions are inert.
              Image(uiImage: page.thumbnail(of: CGSize(width: 1600, height: 2000), for: .cropBox))
                .resizable().scaledToFit()
              HStack {
                Button("Previous") { number -= 1 }.disabled(number == 0)
                Text("\(number + 1) / \(document.pageCount)")
                Button("Next") { number += 1 }.disabled(number + 1 >= document.pageCount)
              }
            } else { ProgressView("Opening…") }
          }
          .padding().frame(maxWidth: .infinity, maxHeight: .infinity)
          .foregroundStyle(style.color(\.ink)).background(style.color(\.panel))
          .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
          .toolbar { Button("Done") { open = false; close() } }
          .task { await load() }
          .onDisappear { close() }
        }
      }
  }
}
