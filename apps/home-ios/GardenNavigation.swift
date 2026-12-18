import Foundation

struct GardenItem: Identifiable {
    let id: String
    let title: String
    var parent: String?
    let garden: Bool
    let links: [String]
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
    var linked: [GardenItem] { current.links.compactMap { items[$0] } }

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

    func search(_ text: String) -> [GardenItem] {
        let query = text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !query.isEmpty else { return [] }
        var seen: Set<String> = []
        return order.compactMap { items[$0] }
            .filter { $0.title.lowercased().contains(query) }
            .flatMap { path(to: $0.id) }
            .filter { seen.insert($0.id).inserted }
    }

    mutating func select(_ id: String) {
        guard id != selection, items[id] != nil else { return }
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
        guard let previous = items[id]?.parent, previous != destination,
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
