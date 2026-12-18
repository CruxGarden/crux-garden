import Foundation

struct GardenItem: Identifiable {
    let id: String
    let title: String
    var parent: String?
    let garden: Bool
    let links: [String]
    var text: String? = nil
    var modifiable = false
    var canCreate = false
}

/// Local navigation over a snapshot. Moves are in-memory proposals only.
struct GardenNavigation {
    private let order: [String]
    private var items: [String: GardenItem] = [:]
    private var history: [String] = []
    private var moves: [(id: String, parent: String)] = []
    private(set) var selection: String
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

    func matches(_ text: String) -> [GardenItem] {
        let q = text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return [] }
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
