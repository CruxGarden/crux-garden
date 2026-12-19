import CryptoKit
import Network
import Security
import SwiftUI

private struct Link: Codable {
  let address: String
  let pin: String
  let token: String
  let edit: Bool
  let manage: Bool?

  init(_ code: String) throws {
    let fields = code.trimmingCharacters(in: .whitespacesAndNewlines).components(separatedBy: ":")
    guard fields.count == 5, fields[0] == "CG1", IPv4Address(fields[1]) != nil,
      let port = UInt16(fields[2]), port > 0,
      fields[3...].allSatisfy({ $0.count == 64 && $0.allSatisfy(\.isHexDigit) })
    else { throw LinkError.code }
    address = "https://" + fields[1] + ":" + String(port)
    pin = fields[3]
    token = fields[4]
    edit = false
    manage = false
  }

  init(_ invitation: Link, _ response: Grant) {
    address = invitation.address
    pin = invitation.pin
    token = response.token
    edit = response.edit
    manage = response.manage
  }
  private static var query: [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "garden.crux.home",
      kSecAttrAccount as String: "paired-owner",
    ]
  }
  static func load() -> Link? {
    var data: CFTypeRef?
    var request = query
    request[kSecReturnData as String] = true
    guard SecItemCopyMatching(request as CFDictionary, &data) == errSecSuccess,
      let bytes = data as? Data
    else { return nil }
    return try? JSONDecoder().decode(Link.self, from: bytes)
  }
  static func remove() { SecItemDelete(query as CFDictionary) }
  func store() throws {
    var values = Self.query
    values[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    values[kSecValueData as String] = try JSONEncoder().encode(self)
    guard SecItemAdd(values as CFDictionary, nil) == errSecSuccess else { throw LinkError.storage }
  }
  func call<T: Decodable>(_ path: String, body: [String: Any]? = nil) async throws -> T {
    guard let url = URL(string: address + path) else { throw LinkError.code }
    var request = URLRequest(url: url, timeoutInterval: 18)
    request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
    if let body {
      request.httpMethod = "POST"
      request.httpBody = try JSONSerialization.data(withJSONObject: body)
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    }
    let session = URLSession(
      configuration: .ephemeral, delegate: HomeTrust(pin), delegateQueue: nil)
    defer { session.invalidateAndCancel() }
    for _ in 0..<1800 {
      let (bytes, response) = try await session.data(for: request)
      if body == nil, let object = try? JSONSerialization.jsonObject(with: bytes) as? [String: Any],
        object["progress"] != nil
      {
        try await Task.sleep(nanoseconds: 150_000_000)
        continue
      }
      switch (response as? HTTPURLResponse)?.statusCode {
      case 200: return try JSONDecoder().decode(T.self, from: bytes)
      case 403: throw LinkError.access
      case 409: throw LinkError.conflict
      default: throw LinkError.rejected
      }
    }
    throw LinkError.rejected
  }
}
private struct Grant: Decodable {
  let token: String
  let edit: Bool
  let manage: Bool?
}
private enum LinkError: LocalizedError {
  case code, storage, access, conflict, rejected
  var errorDescription: String? {
    switch self {
    case .code: return "Paste the full pairing code from Home."
    case .storage: return "Couldn’t save this device in Keychain. Revoke it in Home."
    case .access: return "This code expired or access was revoked. Pair again from Home."
    case .conflict: return "Files changed. Copy your draft, cancel and refresh before retrying."
    case .rejected: return "Home couldn’t complete this request. Check Files on the desktop."
    }
  }
}
private final class HomeTrust: NSObject, URLSessionTaskDelegate {
  let pin: String
  init(_ pin: String) { self.pin = pin }
  func urlSession(
    _ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
  ) {
    guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust,
      let trust = challenge.protectionSpace.serverTrust,
      let leaf = (SecTrustCopyCertificateChain(trust) as? [SecCertificate])?.first,
      SHA256.hash(data: SecCertificateCopyData(leaf) as Data).map({ String(format: "%02x", $0) })
        .joined() == pin
    else {
      completionHandler(.cancelAuthenticationChallenge, nil)
      return
    }
    completionHandler(.useCredential, URLCredential(trust: trust))
  }
  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
  ) { completionHandler(nil) }
}

private struct Shelf: Decodable {
  struct Page: Decodable {
    let start, total, limit: Int
    let ids: [String]
    let notice: String?
  }
  struct Detail: Decodable {
    let location, type, album, role: String?
    let size, children, descendants: Int?
    let note, version: Bool
  }
  struct Row: Decodable, Identifiable {
    let id, title: String
    let parent, text: String?
    let garden, canCreate, modifiable: Bool
    let tags: [String]?
    let openable, linked: Bool?
    var pearl: GardenItem {
      GardenItem(id: id, title: title, parent: parent, garden: garden, links: [])
    }
  }
  let revision, focus: String
  let items: [Row]
  let shelf: Page?
  let detail: Detail?
  var current: Row? { items.first { $0.id == focus } ?? items.first }
  var results: [Row] {
    if detail != nil { return Array(items.dropFirst()) }
    guard let shelf else { return items.filter { $0.parent == current?.id } }
    let byId = Dictionary(uniqueKeysWithValues: items.map { ($0.id, $0) })
    return shelf.ids.compactMap { byId[$0] }
  }
}
private struct Place: Decodable, Identifiable {
  let id, title: String
  let parent: String?
}
private struct Folders: Decodable {
  struct Directory: Decodable {
    let id, title: String
    let parent: String?
    let items: [Place]
    let start, total: Int
  }
  let directory: Directory
  let revision: String
}
private struct Bin: Decodable {
  let items: [Place]
  let shelf: Shelf.Page
  let revision: String
}
private struct Saved: Decodable { let revision: String }

struct LinkedHome: View {
  static var paired: Bool { Link.load() != nil }
  @Environment(\.dismiss) private var dismiss
  @State private var link = Link.load()
  @State private var code = ""
  @State private var data: Shelf?
  @State private var mode = 0
  @State private var op = ""
  @State private var title = ""
  @State private var draft = ""
  @State private var busy = false
  @State private var notice = ""
  @State private var graphStart = 0
  @State private var term = ""
  @State private var query = ""
  @State private var destination: Folders.Directory?
  @State private var bin: Bin?
  @State private var confirming = false
  @State private var lastFile = ""

  private func perform(_ task: @escaping () async throws -> Void) {
    guard !busy else { return }
    busy = true
    notice = ""
    Task { @MainActor in
      defer { busy = false }
      do { try await task() } catch { notice = error.localizedDescription }
    }
  }
  private func read(
    _ home: Link, _ id: String, _ start: Int = 0, _ filter: String = "", _ view: Int = 0
  ) async throws {
    let q = filter.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
    let endpoint = view == 0 || !filter.isEmpty ? "/api/shelf?view=files" : "/api/atlas?compact=1"
    let path = endpoint + "&id=" + id + "&start=" + String(start) + "&query=" + q
    let next: Shelf = try await home.call(path)
    data = next
    graphStart = 0
    term = filter
    query = filter
    mode = view
    if view == 0 { lastFile = next.focus }
  }
  private func browse(_ id: String, _ start: Int = 0, _ filter: String = "", _ view: Int = 0) {
    guard let link else { return }
    perform { try await read(link, id, start, filter, view) }
  }
  private func folders(_ item: Shelf.Row, _ id: String, _ start: Int = 0) {
    guard let link else { return }
    perform {
      let next: Folders = try await link.call(
        "/api/destinations?id=" + id + "&exclude=" + item.id + "&start=" + String(start))
      guard next.revision == data?.revision else { throw LinkError.conflict }
      destination = next.directory
    }
  }
  private func trash(_ start: Int = 0) {
    guard let link else { return }
    perform { bin = try await link.call("/api/trash?start=" + String(start)) }
  }
  private func change(_ action: String, _ id: String, _ parent: String?, _ revision: String) {
    guard let link else { return }
    let body: [String: Any] = [
      "op": action == "folder" ? "create" : action, "revision": revision, "id": id,
      "title": title, "garden": action == "folder", "text": draft, "parent": parent ?? "",
      "to": destination?.id ?? "",
    ]
    perform {
      let _: Saved = try await link.call("/api/shelf", body: body)
      op = ""
      title = ""
      draft = ""
      destination = nil
      bin = nil
      data = nil
      try await read(link, action == "trash" ? parent ?? "" : id)
    }
  }
  @ViewBuilder private func editor(_ item: Shelf.Row, _ revision: String) -> some View {
    if ["create", "folder", "rename"].contains(op) {
      TextField("Name", text: $title).textFieldStyle(.roundedBorder)
    }
    if ["create", "edit", "syncTags"].contains(op) {
      TextField(
        op == "syncTags" ? "Tags, separated by commas" : "Note", text: $draft, axis: .vertical
      )
      .accessibilityIdentifier("liveDraft").lineLimit(3...12).padding().background(
        glass, in: RoundedRectangle(cornerRadius: 20))
    }
    HStack {
      Button("Cancel") {
        op = ""
        title = ""
        draft = ""
      }
      Spacer()
      Button("Save") { change(op, item.id, item.parent, revision) }.buttonStyle(.borderedProminent)
    }
  }
  @ViewBuilder private func organize(_ item: Shelf.Row, _ data: Shelf) -> some View {
    HStack {
      if item.canCreate {
        Button("New note") { op = "create" }
        Button("New folder") { op = "folder" }
      }
      if item.modifiable && item.text != nil {
        Button("Edit note") {
          op = "edit"
          draft = item.text ?? ""
        }
      }
      if item.modifiable {
        Button("Tags") {
          op = "syncTags"
          draft = (item.tags ?? []).joined(separator: ", ")
        }
      }
    }.buttonStyle(.bordered)
    if link?.manage == true && item.modifiable {
      HStack {
        Button("Rename") {
          op = "rename"
          title = item.title
        }
        Button("Move") { folders(item, data.items.first!.id) }
        Button("Move to Trash", role: .destructive) { confirming = true }
          .confirmationDialog(
            "Move " + item.title + " to Trash?", isPresented: $confirming, titleVisibility: .visible
          ) {
            Button("Confirm trash", role: .destructive) {
              change("trash", item.id, item.parent, data.revision)
            }
          }
      }.buttonStyle(.bordered)
    }
  }
  @ViewBuilder private func picker(
    _ folder: Folders.Directory, _ item: Shelf.Row, _ revision: String
  ) -> some View {
    Text("Move " + item.title).font(.headline)
    if let parent = folder.parent { Button("Up") { folders(item, parent) } }
    Text(folder.title).font(.title)
    Button("Move here") { change("move", item.id, item.parent, revision) }.disabled(
      item.parent == folder.id)
    Button("Cancel") { destination = nil }
    ForEach(folder.items) { row in
      Button {
        folders(item, row.id)
      } label: {
        Label(row.title, systemImage: "folder").padding()
      }
    }
    if folder.start > 0 {
      Button("Previous") { folders(item, folder.id, max(0, folder.start - 24)) }
    }
    if folder.start + folder.items.count < folder.total {
      Button("Next") { folders(item, folder.id, folder.start + 24) }
    }
  }
  @ViewBuilder private func recovery(_ page: Bin) -> some View {
    Text("Trash").font(.title)
    Button("Back to Files") { bin = nil }
    if page.items.isEmpty { Text("Trash is empty") }
    ForEach(page.items) { row in
      HStack {
        Text(row.title)
        Spacer()
        Button("Restore") { change("restore", row.id, row.parent, page.revision) }
      }.id("recover-" + row.id)
        .padding().background(glass, in: RoundedRectangle(cornerRadius: 20))
    }
    if page.shelf.start > 0 {
      Button("Previous") { trash(max(0, page.shelf.start - page.shelf.limit)) }
    }
    if page.shelf.start + page.shelf.limit < page.shelf.total {
      Button("Next") { trash(page.shelf.start + page.shelf.limit) }
    }
  }
  @ViewBuilder private func content(_ data: Shelf, _ item: Shelf.Row) -> some View {
    if let meta = data.detail {
      Text(
        meta.version ? "Version" : meta.note ? "Note" : item.garden ? "Folder" : meta.type ?? "File"
      )
      if let location = meta.location { Text("In " + location) }
      if let size = meta.size {
        Text(ByteCountFormatter.string(fromByteCount: Int64(size), countStyle: .file))
      }
      if let album = meta.album { Text(album) }
      if item.garden { Text(String(meta.children ?? 0) + " items") }
      if item.openable == true { Button("Open in Files") { browse(item.id) } }
    }
    ForEach(query.isEmpty ? (item.tags ?? []) : [], id: \.self) { tag in
      Button("#" + tag) { browse(lastFile, 0, "#" + tag) }
    }
    if query.isEmpty, let text = item.text { Text(text).textSelection(.enabled) }
    if mode == 0 {
      if link?.edit == true && query.isEmpty { organize(item, data) }
      HStack {
        TextField("Search files or #tags", text: $term).textFieldStyle(.roundedBorder)
          .onSubmit { browse(item.id, 0, term) }
        Button("Search") { browse(item.id, 0, term) }
        if !query.isEmpty { Button("Clear") { browse(item.id) } }
      }
      if link?.manage == true { Button("Trash") { trash() } }
      if !query.isEmpty && data.results.isEmpty { Text("No matches") }
      ForEach(item.garden || !query.isEmpty ? data.results : []) { child in
        Button {
          browse(child.id)
        } label: {
          HStack {
            Pearl(item: child.pearl, diameter: 18)
            Text(child.title)
            Spacer()
            Image(systemName: "chevron.right")
          }.padding()
            .background(glass, in: RoundedRectangle(cornerRadius: 20))
        }
      }
    }
  }
  @ViewBuilder private func files(_ data: Shelf, _ item: Shelf.Row) -> some View {
    if let bin {
      recovery(bin)
    } else if let destination {
      picker(destination, item, data.revision)
    } else if !op.isEmpty {
      editor(item, data.revision)
    } else {
      if let parent = item.parent { Button("Up") { browse(parent, 0, "", mode) } }
      Text(query.isEmpty ? item.title : query).font(.largeTitle)
      Picker(
        "View",
        selection: Binding(
          get: { mode },
          set: { view in
            if view == 0 {
              browse(item.openable == false ? lastFile : item.id, 0, query)
            } else if view == 1 && !query.isEmpty {
              mode = view
              graphStart = 0
            } else if data.detail != nil {
              mode = view
            } else {
              browse(item.id, 0, "", view)
            }
          })
      ) {
        Text("Files").tag(0)
        Text("Graph").tag(1)
        Text("Meta").tag(2)
      }.pickerStyle(.segmented)
      if mode == 1 {
        let near = data.results
        let center =
          query.isEmpty
          ? item.pearl
          : GardenItem(id: "search", title: query, parent: nil, garden: true, links: [])
        PearlGraph(
          current: center, neighbors: Array(near.dropFirst(graphStart).prefix(6)).map(\.pearl),
          select: { browse($0, 0, "", 1) }
        ).frame(height: 370)
        HStack {
          if graphStart > 0 { Button("Previous group") { graphStart -= 6 } }
          if graphStart + 6 < near.count { Button("Next group") { graphStart += 6 } }
        }
      } else {
        content(data, item)
      }
      if let page = data.shelf, mode != 2, item.garden || !query.isEmpty || mode == 1 {
        if let hint = page.notice { Text(hint) }
        HStack {
          if page.start > 0 {
            Button("Previous") { browse(item.id, max(0, page.start - page.limit), query, mode) }
          }
          if page.start + page.limit < page.total {
            Button("Next") { browse(item.id, page.start + page.limit, query, mode) }
          }
        }
      }
    }
  }
  var body: some View {
    NavigationStack {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 16) {
          if busy { ProgressView() }
          if !notice.isEmpty { Text(notice).textSelection(.enabled) }
          if link == nil {
            Text(
              "In Home, open Files in your browser and choose Devices. Paste the private code on the same Wi-Fi network."
            )
            SecureField("Pairing code", text: $code).textInputAutocapitalization(.never)
              .autocorrectionDisabled().textFieldStyle(.roundedBorder)
            Button("Pair device") {
              perform {
                let invitation = try Link(code)
                let grant: Grant = try await invitation.call("/api/pair", body: [:])
                let home = Link(invitation, grant)
                try home.store()
                link = home
                code = ""
                try await read(home, "")
              }
            }.buttonStyle(.borderedProminent)
          } else {
            if let data, let item = data.current { files(data, item) }
            if op.isEmpty && destination == nil && bin == nil {
              Button("Refresh") { browse(data?.focus ?? "", data?.shelf?.start ?? 0, query, mode) }
              Button("Forget on this phone", role: .destructive) {
                Link.remove()
                link = nil
                data = nil
                notice = ""
                lastFile = ""
                term = ""
                query = ""
                mode = 0
              }
            }
          }
        }.padding().disabled(busy)
          // A Crux can have different controls in Files, Move and Trash.
          // Do not recycle the navigation button as a recovery row.
          .id(bin != nil ? "trash" : destination?.id ?? (op.isEmpty ? "view-" + String(mode) : op))
      }.background(GardenSky().ignoresSafeArea()).navigationTitle("Home")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { Button("Close") { dismiss() }.disabled(!op.isEmpty || busy) }
    }.interactiveDismissDisabled(!op.isEmpty || busy).tint(ink)
      .onAppear { if link != nil && data == nil { browse("") } }
  }
}
