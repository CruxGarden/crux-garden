import Foundation

/// Paired Atlas sends a compact, read-only projection. Older owners supply
/// only the immediate location and a subset of these facts.
struct AtlasDetail: Decodable {
    struct Ancestor: Decodable, Identifiable {
        let id, title: String
    }
    let ancestors: [Ancestor]?
    let location, type, mimeType, album, role, created, updated: String?
    let size, children, descendants, tracks: Int?
    let captured: Int64?
    let modified: Double?
    let note, version: Bool

    func kind(folder: Bool) -> String {
        if version { return "Version" }
        if note { return "Note" }
        if folder { return role == nil ? "Folder" : "Collection" }
        return type ?? (role == nil ? "File" : "App")
    }

    struct Fact: Identifiable {
        let id, value: String
        init(_ id: String, _ value: String) { self.id = id; self.value = value }
    }
    func facts(folder: Bool) -> [Fact] {
        var rows: [Fact] = []
        if folder, let children {
            rows.append(Fact("Contents", children.formatted()))
            if let descendants, descendants > children {
                rows.append(Fact("Including subfolders", descendants.formatted()))
            }
        } else if note, let children, children > 0 {
            rows.append(Fact("Versions", children.formatted()))
        }
        if let size, size >= 0 { rows.append(Fact("Size", size.formatted() + (size == 1 ? " byte" : " bytes"))) }
        if let mimeType, !mimeType.isEmpty { rows.append(Fact("Media type", mimeType)) }
        if let album, !album.isEmpty { rows.append(Fact("Album", album)) }
        if let tracks { rows.append(Fact("Tracks", tracks.formatted())) }
        if role == nil {
            // An import or tag change can leave distinct instants that
            // display as the same local minute.
            var shown = Set<String>()
            func addDate(_ label: String, _ date: Date) {
                let text = date.formatted(date: .abbreviated, time: .shortened)
                if shown.insert(text).inserted { rows.append(Fact(label, text)) }
            }
            func addStamp(_ label: String, _ value: String?) {
                guard let value, let date = try? Date(
                    value, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: value.contains(".")))
                else { return }
                addDate(label, date)
            }
            if let captured { addDate("Captured", Date(timeIntervalSince1970: Double(captured) / 1000)) }
            if let modified { addDate("Modified", Date(timeIntervalSince1970: modified / 1000)) }
            addStamp(version ? "Saved" : "Created", created)
            if !version && created != updated { addStamp("Updated", updated) }
        }
        return rows
    }
}

struct GardenItem: Identifiable {
    let id: String
    let title: String
    var parent: String?
    let garden: Bool
    let links: [String]
    var text: String? = nil
    var modifiable = false
    var canCreate = false
    var tags: [String] = []
    var symbol: String? = nil  // Artwork only. Navigation uses the item ID.
}

/// Local navigation over a snapshot. Moves are in-memory proposals only.
struct GardenNavigation {
    private let order: [String]
    private var items: [String: GardenItem] = [:]
    private var history: [String] = []
    private var moves: [(id: String, parent: String)] = []
    private(set) var selection: String
    enum AtlasMode { case graph, meta }
    var atlasMode = AtlasMode.graph
    var neighborhood: [GardenItem] {
        let focus = current
        return entries.filter { item in
            item.id != focus.id && (item.id == focus.parent || item.parent == focus.id ||
                focus.links.contains(item.id) || item.links.contains(focus.id))
        }
    }
    var metadata: (item:GardenItem, parent:GardenItem?, connections:Int) {
        (current, path(to:selection).dropLast().last, neighborhood.count)
    }
    private(set) var previewing = false
    var canGoBack: Bool { previewing || !history.isEmpty }

    init?(_ entries: [GardenItem]) {
        let roots = entries.filter { $0.parent == nil }
        guard roots.count == 1, let root = roots.first, root.garden else { return nil }
        selection = root.id
        order = entries.map(\.id)
        for item in entries {
            guard !item.id.isEmpty, items[item.id] == nil else { return nil }
            items[item.id] = item
        }
        for item in entries {
            guard item.links.allSatisfy({ items[$0] != nil }),
                  item.parent.map({ items[$0]?.garden == true }) ?? true,
                  path(to: item.id).first?.id == root.id else { return nil }
        }
    }

    var current: GardenItem { items[selection]! }
    var linked: [GardenItem] { current.links.compactMap { visible($0) ? items[$0] : nil } }
    private var trashed: Set<String> = []
    private func visible(_ id: String) -> Bool {
        items[id] != nil && !path(to:id).contains { trashed.contains($0.id) }
    }
    var recoverable: [GardenItem] {
        order.compactMap { items[$0] }.filter {
            trashed.contains($0.id) && ($0.parent.map(visible) ?? false)
        }
    }

    // The offline trial owns only its sample. Connected clients send proposals
    // to Home and replace their snapshot with the acknowledged state instead.
    mutating func trashCurrent() {
        guard let action = propose("trash", id: selection) else { return }
        trashed.insert(selection)
        history = history.filter { key in !path(to:key).contains { $0.id == action.id } }
        selection = action.parent
        previewing = false
        moves.removeAll()
    }
    mutating func restore(_ id: String) {
        guard recoverable.contains(where: { $0.id == id }) else { return }
        trashed.remove(id)
        select(id)
    }

    func path(to id: String) -> [GardenItem] {
        Self.path(to: id, in: items)
    }

    // A paired Files page supplies the matches and their ancestors, not a
    // complete garden. A missing link or cycle must never form a partial path.
    static func path(to id: String, in items: [String: GardenItem]) -> [GardenItem] {
        var result: [GardenItem] = []
        var cursor: String? = id
        while let key = cursor {
            guard result.count < items.count, let item = items[key] else { return [] }
            result.append(item)
            cursor = item.parent
        }
        return result.reversed()
    }

    // A snapshot carries capabilities. The API checks them again on commit.
    var entries: [GardenItem] { order.filter(visible).compactMap { items[$0] } }

    mutating func updateTags(_ value:String) -> Bool {
        guard current.modifiable, visible(selection) else { return false }
        var labels:[String] = []
        for part in value.split(separator:",") {
            var tag = part.trimmingCharacters(in:.whitespacesAndNewlines).lowercased()
            if tag.isEmpty { continue }
            if tag.first=="#" { tag.removeFirst() }
            guard (1...50).contains(tag.utf8.count),
                  tag.utf8.allSatisfy({ (97...122).contains($0) || (48...57).contains($0) || $0==45 }) else { return false }
            if !labels.contains(tag) { labels.append(tag) }
        }
        items[selection]?.tags=labels
        return true
    }

    func matches(_ text: String) -> [GardenItem] {
        let q = text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return [] }
        if q.hasPrefix("#") {
            return entries.filter { q == "#" ? !$0.tags.isEmpty : $0.tags.contains(String(q.dropFirst())) }
        }
        return entries.filter { $0.parent != nil &&
            ($0.title.lowercased().contains(q) || $0.text?.lowercased().contains(q) == true) }
    }

    struct Placement {
        let op: String
        let id: String
        let parent: String
        let to: String?
    }

    func propose(_ op: String, id: String, destination: String? = nil) -> Placement? {
        if op == "restore" {
            guard !visible(id), let parent = destination, visible(parent), items[parent]?.canCreate == true else { return nil }
            return Placement(op: op, id: id, parent: parent, to: nil)
        }
        guard visible(id), let item = items[id], item.modifiable, let parent = item.parent else { return nil }
        if op == "move" {
            guard let to = destination, visible(to), parent != to, items[to]?.garden == true,
                  items[to]?.canCreate == true, !path(to: to).contains(where: { $0.id == id }) else { return nil }
        } else if op != "trash" || destination != nil { return nil }
        return Placement(op: op, id: id, parent: parent, to: destination)
    }

    func search(_ text: String) -> [GardenItem] {
        let query = text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !query.isEmpty else { return [] }
        var seen: Set<String> = []
        return entries
            .filter { $0.title.lowercased().contains(query) }
            .flatMap { path(to: $0.id) }
            .filter { seen.insert($0.id).inserted }
    }

    mutating func select(_ id: String) {
        guard id != selection, visible(id) else { return }
        history.append(selection)
        selection = id
        previewing = false
    }

    mutating func openPreview() { previewing = true }

    mutating func back() {
        if previewing { previewing = false }
        else if let previous = history.popLast() { selection = previous }
    }

    @discardableResult
    mutating func move(_ id: String, into destination: String) -> Bool {
        guard visible(id), visible(destination), let previous = items[id]?.parent, previous != destination,
              items[destination]?.garden == true,
              !path(to: destination).contains(where: { $0.id == id }) else { return false }
        moves.append((id, previous))
        items[id]?.parent = destination
        return true
    }

    mutating func undoMove() {
        guard let move = moves.popLast() else { return }
        items[move.id]?.parent = move.parent
    }
}

/// Paired visits contain no file content, credentials or write revision. The owner
/// resolves the ID again before either direction consumes a history entry.
struct HomeVisit: Equatable {
    let id, query, lastFile: String
    let page, mode, group: Int
    var graft: String? = nil
    var address: String? = nil
    var front: String? = nil
    var reveal: String? = nil

    // Files can display the same Library item but not a tool or an exact route.
    func leavesAtlas(openable: Bool) -> Bool {
        mode != 0 && (!openable || address != nil || graft != nil)
    }

    // Change a single dimension of an exact visit. Home validates the result.
    private func replacing(_ key: String, with value: String?) -> String? {
        guard let address else { return nil }
        let parts = address.split(separator: "?", maxSplits: 1)
        var fields = parts.dropFirst().flatMap { $0.split(separator: "&") }
            .filter { !$0.hasPrefix(key + "=") }.map(String.init)
        if let value { fields.append(key + "=" + value) }
        return String(parts.first ?? "") + (fields.isEmpty ? "" : "?" + fields.joined(separator: "&"))
    }

    func growthAddress(_ version: String?) -> String? { replacing("growth", with: version) }

    // Only after Home confirms removal. Preserve any independent Gate.
    func withoutShortcut(_ apps: String) -> HomeVisit {
        guard graft == apps else { return self }
        var visit = self
        visit.graft = nil
        visit.address = replacing("graft", with: nil)
        return visit
    }

    // Search hits, Up and dedicated Apps pins follow their own routes.
    func graphAddress(_ linkedAddress: String?, shortcut: Bool) -> String? {
        mode == 1 && query.isEmpty && !shortcut ? linkedAddress : nil
    }
}

/// Exact routes are validated by Home. An ID or Apps shortcut can never
/// be silently replaced with a different focus or a plain Library visit.
struct AtlasTarget {
    let id: String
    let address, graft: String?
    // Filter local transport only. Home checks the full path and permissions.
    static func canRequest(_ path: String) -> Bool {
        path.hasPrefix("/garden/") && (9...256).contains(path.utf8.count) &&
            path.range(of: "[^a-zA-F0-9/?=&-]", options: .regularExpression) == nil
    }

    static func dimensions(_ path: String) -> String {
        let keys = path.split { $0 == "?" || $0 == "&" }.dropFirst()
            .map { String($0.prefix { $0 != "=" }) }
        var labels = ["Location"]
        if keys.contains("gate") { labels.append("Origin") }
        if keys.contains("graft") { labels.append("Link") }
        if keys.contains("growth") { labels.append("Version") }
        return labels.joined(separator: " · ")
    }

    var named: Bool { !id.isEmpty || address != nil || graft != nil }

    func confirmed(focus: String, exact: Bool, via: String?) -> Bool {
        (id.isEmpty || id == focus) && (address == nil || exact) && (graft == nil || via == graft)
    }
}

struct HomeHistory {
    private var past: [HomeVisit] = []
    private var future: [HomeVisit] = []
    var back: HomeVisit? { past.last }
    var forward: HomeVisit? { future.last }

    private static func push(_ visit: HomeVisit, onto stack: inout [HomeVisit]) {
        guard stack.last != visit else { return }
        if stack.count >= 50 { stack.removeFirst() }
        stack.append(visit)
    }

    mutating func follow(from previous: HomeVisit?, to current: HomeVisit?) {
        guard let previous, let current, previous != current else { return }
        future.removeAll()
        Self.push(previous, onto: &past)
    }

    mutating func arrived(from previous: HomeVisit, at current: HomeVisit, forward: Bool) {
        if forward {
            guard future.popLast() != nil else { return }
            if previous != current { Self.push(previous, onto: &past) }
        } else {
            guard past.popLast() != nil else { return }
            if previous != current { Self.push(previous, onto: &future) }
        }
    }
}

/// Keep the paired wire and history values independent of the displayed names.
enum HomeView: Int {
    case files = 0, graph = 1, meta = 2, orbit = 3, browse = 4, atlas = 5

    var title: String {
        switch self {
        case .files: "Files"
        case .graph: "Graph"
        case .meta: "Details"
        case .orbit: "Orbit"
        case .browse: "Browse"
        case .atlas: "Atlas"
        }
    }
}
