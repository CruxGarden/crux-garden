import SwiftUI
import UniformTypeIdentifiers

struct PairedImport: View {
  let target: String
  let report: (String) -> Void
  let send: ([URL]) -> Void
  @State private var picking = false
  @State private var reviewing = false
  @State private var selection: [URL] = []

  var body: some View {
    Button("Import files", systemImage: "square.and.arrow.down") { picking = true }
      .fileImporter(isPresented: $picking, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
        do {
          let urls = try result.get()
          guard !urls.isEmpty else { return }
          guard urls.count <= 500 else { report("Choose up to 500 files."); return }
          selection = urls
          reviewing = true
        } catch { report("Couldn’t read the selection.") }
      }
      .confirmationDialog("Import into " + target + "?", isPresented: $reviewing, titleVisibility: .visible) {
        Button("Import") { send(selection); selection = [] }
        Button("Cancel", role: .cancel) { selection = [] }
      } message: { Text("Send a copy to Home. Files selected: " + String(selection.count)) }
  }

  // Upload only after every file has matched its manifest size.
  nonisolated static func stage(_ source: FileHandle, size: Int, into output: FileHandle) throws -> Bool {
    var left = size
    while let chunk = try source.read(upToCount: 65536), !chunk.isEmpty {
      try Task.checkCancellation()
      left -= chunk.count
      guard left >= 0 else { return false }
      try output.write(contentsOf: chunk)
    }
    return left == 0
  }

  // URLSession can stream a request from disk. Stage the manifest and bytes privately
  // so retrying a provider read never results in replaying a write on Home.
  nonisolated static func upload(_ urls: [URL], folder: String, revision: String,
                                 request: URLRequest, session: URLSession) async -> String {
    let body = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: body) }
    do {
      var files = [[String: Any]](), names = Set<String>(), sizes = [Int]()
      var remaining = 4 * 1024 * 1024 * 1024
      for url in urls {
        guard url.isFileURL, url.startAccessingSecurityScopedResource() else {
          return "Choose a file you can open in Files."
        }
        defer { url.stopAccessingSecurityScopedResource() }
        let values = try url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey, .isSymbolicLinkKey])
        let name = url.lastPathComponent
        guard values.isRegularFile == true, values.isSymbolicLink != true,
          !name.isEmpty, !name.hasPrefix("."), names.insert(name.lowercased()).inserted,
          name.rangeOfCharacter(from: .controlCharacters.union(CharacterSet(charactersIn: "/\\:"))) == nil
        else { return "Choose individual files with unique, visible names." }
        guard let size = values.fileSize, (0...remaining).contains(size) else {
          return "Choose up to 4 GB of files with known sizes."
        }
        remaining -= size
        sizes.append(size)
        files.append(["path": name, "size": size])
      }
      var header = try JSONSerialization.data(withJSONObject: ["id": folder, "revision": revision, "files": files])
      guard header.count <= 65535 else { return "Select fewer files." }
      header.append(10)
      try header.write(to: body, options: [.withoutOverwriting, .completeFileProtection])
      let output = try FileHandle(forWritingTo: body)
      defer { try? output.close() }
      try output.seekToEnd()
      for (url, size) in zip(urls, sizes) {
        guard url.startAccessingSecurityScopedResource() else { return "Choose the files again." }
        defer { url.stopAccessingSecurityScopedResource() }
        let source = try FileHandle(forReadingFrom: url)
        defer { try? source.close() }
        guard try stage(source, size: size, into: output) else { return "The file changed. Choose it again." }
      }
      try output.synchronize()
    } catch { return "Check file access and free space on this phone." }
    do {
      let (_, response) = try await session.upload(for: request, fromFile: body)
      switch (response as? HTTPURLResponse)?.statusCode {
      case 201: return "Imported into Library."
      case 403: return "Ask the owner to enable imports in Devices on Home."
      case 409: return "The folder changed. Check it before trying again."
      case 413: return "Select fewer files, up to 4 GB."
      case 507: return "Home needs more space."
      default: return "Check the file names and folder before trying again."
      }
    } catch { return "Import unconfirmed. Check the folder before trying again." }
  }
}
