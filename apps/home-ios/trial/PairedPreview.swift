import ImageIO
import SwiftUI
import UniformTypeIdentifiers

enum PreviewIssue: Error {
  case permission, stale, unavailable, unsupported
  var message: String {
    switch self {
    case .permission:
      return
        "Ask your Home owner to choose Devices → Share previews → Allow previews for this phone."
    case .stale: return "This file changed. Refresh Files before trying again."
    case .unavailable: return "Couldn’t verify this preview. Check the connection and try again."
    case .unsupported: return "This file can’t be previewed here. Open it on Home."
    }
  }
}

enum PhonePreview {
  case text(String, truncated: Bool)
  case image(UIImage)
  static let limit = 2 * 1024 * 1024

  static func decode(_ data: Data) throws -> PhonePreview {
    guard data.count <= limit,
      let object = try JSONSerialization.jsonObject(with: data) as? [String: Any]
    else { throw PreviewIssue.unavailable }
    if object.isEmpty { throw PreviewIssue.unsupported }
    if let text = object["text"] as? String {
      guard object.count == 2, text.utf16.count <= 4096,
        let truncated = object["truncated"] as? NSNumber,
        CFGetTypeID(truncated) == CFBooleanGetTypeID()
      else { throw PreviewIssue.unavailable }
      return .text(text, truncated: truncated.boolValue)
    }
    // Inspect the actual encoded image and dimensions before allocating a bitmap.
    // A claimed size or file extension alone does not bound decompression.
    func pixelCount(_ key: String) -> Int? {
      guard let value = object[key] as? NSNumber, CFGetTypeID(value) != CFBooleanGetTypeID() else {
        return nil
      }
      return value as? Int
    }
    guard object.count == 3, let encoded = object["image"] as? String,
      let width = pixelCount("pixelWidth"), let height = pixelCount("pixelHeight"),
      (1...4096).contains(width), (1...4096).contains(height), width * height <= 4_194_304,
      let comma = encoded.firstIndex(of: ","),
      let type = ["data:image/png;base64": UTType.png, "data:image/jpeg;base64": .jpeg][
        String(encoded[..<comma])],
      let bytes = Data(base64Encoded: String(encoded[encoded.index(after: comma)...])),
      bytes.count <= 128 * 1024,
      let source = CGImageSourceCreateWithData(bytes as CFData, nil),
      CGImageSourceGetType(source) as String? == type.identifier,
      CGImageSourceGetCount(source) == 1,
      let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      properties[kCGImagePropertyPixelWidth] as? Int == width,
      properties[kCGImagePropertyPixelHeight] as? Int == height,
      let image = UIImage(data: bytes)
    else { throw PreviewIssue.unavailable }
    return .image(image)
  }
}

struct FilePreview: View {
  let style: LightingStyle
  let request: (Bool) async throws -> PhonePreview?
  @Environment(\.scenePhase) private var phase
  @State private var attempt: UUID?
  @State private var content: PhonePreview?
  @State private var issue: PreviewIssue?
  @State private var expiry: Task<Void, Never>?

  private func clear(_ error: PreviewIssue? = nil) {
    expiry?.cancel()
    expiry = nil
    attempt = nil
    content = nil
    issue = error
  }
  @MainActor private func read() async {
    guard let current = attempt, phase == .active else { return }
    do {
      var recheck = false
      while attempt == current && phase == .active && !Task.isCancelled {
        let start = ContinuousClock.now
        let result = try await request(recheck)
        guard !Task.isCancelled, attempt == current, phase == .active else { return }
        guard ContinuousClock.now < start + .seconds(5) else { throw PreviewIssue.unavailable }
        if !recheck {
          guard let result else { throw PreviewIssue.unavailable }
          content = result
        }
        // No response, including a stalled HEAD, can extend the last approval.
        expiry?.cancel()
        expiry = Task { @MainActor in
          try? await Task.sleep(until: start + .seconds(15), clock: .continuous)
          if !Task.isCancelled && attempt == current { clear(.unavailable) }
        }
        recheck = true
        try await Task.sleep(until: start + .seconds(10), clock: .continuous)
      }
    } catch {
      if !Task.isCancelled && attempt == current {
        clear(error as? PreviewIssue ?? .unavailable)
      }
    }
  }
  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      if attempt == nil {
        Button("Preview", systemImage: "eye") {
          issue = nil
          attempt = UUID()
        }
        if let issue { Text(issue.message).font(.footnote) }
      } else {
        Button("Close preview", systemImage: "eye.slash") { clear() }
        if phase == .active {
          switch content {
          case .text(let text, let truncated):
            if truncated { Text("Excerpt").font(.caption) }
            Text(verbatim: text).lineSpacing(4)
          case .image(let image):
            Image(uiImage: image).resizable().scaledToFit().accessibilityLabel("Photo preview")
          case nil: ProgressView()
          }
        }
      }
    }
    .buttonStyle(PlasmaButton(style: style))
    .task(id: attempt) { await read() }
    .onDisappear { clear() }
    .onChange(of: phase) { if phase != .active { clear() } }
  }
}

// Export only a note already visible through the paired shelf. No fetch,
// original-file privilege, temporary app file or write to Home is required.
struct NoteCopy: FileDocument {
  static let readableContentTypes: [UTType] = [.plainText]
  let bytes: Data
  init(_ text: String) { bytes = Data(text.utf8) }
  init(configuration: ReadConfiguration) throws {
    guard let bytes = configuration.file.regularFileContents else {
      throw CocoaError(.fileReadCorruptFile)
    }
    self.bytes = bytes
  }
  func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
    FileWrapper(regularFileWithContents: bytes)
  }

  static func filename(_ title: String) -> String {
    // A shared title isn't a path. Drop misleading extensions and controls.
    let forbidden = CharacterSet.controlCharacters.union(CharacterSet(charactersIn: "/\\:*?\"<>|."))
    let words = title.components(separatedBy: forbidden.union(.whitespacesAndNewlines))
    let label = words.filter { !$0.isEmpty }.joined(separator: " ")
    let safe = String(String.UnicodeScalarView(label.unicodeScalars.prefix(55)))
    return (safe.isEmpty ? "Note" : safe) + ".txt"
  }
}

struct NoteReading: View {
  let title: String
  let text: String
  let displayText: String?
  let style: LightingStyle
  let validate: () async -> Bool
  @Environment(\.scenePhase) private var phase
  @State private var verifying = false
  @State private var stale = false
  @State private var reading = false
  @State private var exporting = false
  @State private var failed = false
  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(verbatim: displayText ?? text).font(.title3).lineSpacing(5).lineLimit(6).textSelection(.enabled)
      Button("Read note", systemImage: "doc.text") { reading = true }
        .buttonStyle(PlasmaButton(style: style))
    }
    .padding(.vertical, 12)
    .sheet(isPresented: $reading) {
      NavigationStack {
        ScrollView {
          Text(verbatim: displayText ?? text).font(.title3).lineSpacing(5).textSelection(.enabled)
            .frame(maxWidth: .infinity, alignment: .leading).padding()
        }
        .background(style.color(\.panel)).foregroundStyle(style.color(\.ink))
        .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button("Done") { reading = false }
          }
          ToolbarItem(placement: .primaryAction) {
            Button("Save a copy", systemImage: "square.and.arrow.down") { verifying = true }
              .disabled(verifying || exporting)
          }
        }
        .task(id: verifying) {
          guard verifying else { return }
          let allowed = await validate()
          guard !Task.isCancelled, reading, verifying, phase == .active else { return }
          verifying = false
          if allowed { exporting = true } else { stale = true }
        }
        .onChange(of: phase) { if phase != .active { verifying = false } }
        .onDisappear { verifying = false }
        .alert("Couldn’t verify this note", isPresented: $stale) {
          Button("OK", role: .cancel) {}
        } message: {
          Text("Refresh Files and check your access before saving a copy.")
        }
        .fileExporter(
          isPresented: $exporting, document: NoteCopy(text), contentType: .plainText,
          defaultFilename: NoteCopy.filename(title)
        ) { result in
          if case .failure = result { failed = true }
        }
        .alert("Couldn’t save this copy", isPresented: $failed) {
          Button("OK", role: .cancel) {}
        } message: {
          Text("Try another location. Your note in Home is unchanged.")
        }
      }
    }
  }
}
