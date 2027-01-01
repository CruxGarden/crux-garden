@main
struct AtlasNavigationCheck {
    static func main() {
        precondition(HomeView(rawValue: 2) == .meta && HomeView.meta.title == "Details")
        precondition([HomeView.files, .graph, .orbit, .browse].map(\.rawValue) == [0, 1, 3, 4])
        let mixedID = "ABCDEFab-1234-4567-8123-abcdEF012345"
        let mixedPath = "/garden/\(mixedID)/crux/\(mixedID)?growth=\(mixedID)&gate=\(mixedID)&graft=\(mixedID)"
        precondition(AtlasTarget.canRequest(mixedPath))
        precondition(!AtlasTarget(id: "", address: mixedPath, graft: nil).confirmed(focus: "home", exact: false, via: nil))
        for path in ["https://example.invalid", "/garden/", mixedPath + "#token", mixedPath + "%20",
                     mixedPath + "\n", "/garden/" + String(repeating: "a", count: 249)] {
            precondition(!AtlasTarget.canRequest(path))
        }
        let base = "/garden/library/crux/note"
        let origin = base + "?gate=source"
        let linked = origin + "&graft=related"
        let saved = linked + "&growth=version"
        let viaApps = origin + "&graft=apps"
        func visit(_ address: String?, id: String = "note", graft: String? = nil,
                   query: String = "", mode: Int = 1) -> HomeVisit {
            HomeVisit(id: id, query: query, lastFile: "folder", page: 48, mode: mode, group: 6,
                      graft: graft, address: address, front: "front")
        }
        let graph = visit(linked)
        let version = visit(graph.growthAddress("version"), id: "version")
        precondition(version.address == saved && version.growthAddress(nil) == linked)
        precondition(version.growthAddress("other") == linked + "&growth=other")
        precondition(visit(nil).growthAddress("version") == nil)
        precondition(AtlasTarget.dimensions(saved) == "Location · Origin · Link · Version")
        precondition(AtlasTarget.dimensions(base) == "Location")
        precondition(graph.graphAddress(origin, shortcut: false) == origin)
        precondition(graph.graphAddress(origin, shortcut: true) == nil)
        precondition(visit(linked, query: "#reading").graphAddress(origin, shortcut: false) == nil)
        precondition(visit(linked, mode: 4).graphAddress(origin, shortcut: false) == nil)

        let pin = visit(viaApps, graft: "apps")
        precondition(pin.withoutShortcut("apps") == visit(origin))
        precondition(visit(base + "?graft=apps", graft: "apps").withoutShortcut("apps") == visit(base))
        precondition(visit(nil, graft: "apps").withoutShortcut("apps") == visit(nil))
        precondition(graph.withoutShortcut("apps") == graph)
        precondition(pin.leavesAtlas(openable: true) && graph.leavesAtlas(openable: true))
        precondition(!visit(nil).leavesAtlas(openable: true) && visit(nil).leavesAtlas(openable: false))
        precondition(!visit(nil, mode: 0).leavesAtlas(openable: false))

        precondition(!AtlasTarget(id: "", address: nil, graft: nil).named)
        let named = AtlasTarget(id: "note", address: nil, graft: nil)
        precondition(named.named && !named.confirmed(focus: "home", exact: false, via: nil))
        precondition(!AtlasTarget(id: "note", address: nil, graft: "apps").confirmed(focus: "note", exact: false, via: nil))
        precondition(!AtlasTarget(id: "", address: linked, graft: nil).confirmed(focus: "note", exact: false, via: nil))
        let target = AtlasTarget(id: "note", address: viaApps, graft: "apps")
        precondition(!target.confirmed(focus: "note", exact: true, via: "other"))
        precondition(target.confirmed(focus: "note", exact: true, via: "apps"))

        var history = HomeHistory()
        history.follow(from: graph, to: pin)
        history.follow(from: pin, to: version)
        precondition(history.back == pin)
        history.arrived(from: version, at: version, forward: false) // Home rejects the stale pin.
        precondition(history.back == graph && history.forward == nil)
        history.arrived(from: version, at: graph, forward: false)
        precondition(history.forward == version && history.back == nil)
        history.arrived(from: graph, at: version, forward: true)
        precondition(history.back == graph && history.forward == nil)
        history = HomeHistory()
        precondition(history.back == nil && history.forward == nil)
    }
}
