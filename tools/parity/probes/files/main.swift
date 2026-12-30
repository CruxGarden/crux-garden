import Foundation

var entries: [GardenItem] = []
while let line = readLine() {
    let p = line.components(separatedBy: "\t")
    entries.append(GardenItem(id: p[0], title: p[5], parent: p[1] == "-" ? nil : p[1],
        garden: p[2] == "1", links: [], text: p[6] == "-" ? nil : p[6],
        modifiable: p[3] == "1", canCreate: p[4] == "1"))
}
let navigation = GardenNavigation(entries.reversed())!
let args = CommandLine.arguments
precondition(navigation.propose("trash", id: navigation.current.id) == nil)
if args[1] == "tags" {
    var local = navigation
    local.select(args[2])
    precondition(local.updateTags("#Dawn, field-notes, dawn"))
    precondition(!local.updateTags("bad tag") && local.current.tags.count==2 && local.matches("#daw").isEmpty)
    print(local.matches("#dawn").map(\.id).joined(separator:"\t"))
} else if args[1] == "atlas" {
    func detail(_ fields: [String: Any]) -> AtlasDetail {
        let base: [String: Any] = ["note": false, "version": false]
        let data = try! JSONSerialization.data(withJSONObject: base.merging(fields) { _, value in value })
        return try! JSONDecoder().decode(AtlasDetail.self, from: data)
    }
    let old = detail(["location": "Observatory", "children": 0])
    precondition(old.ancestors == nil && old.location == "Observatory")
    precondition(old.facts(folder: true).map(\.id) == ["Contents"])
    let timestamp = "2026-12-23T00:00:00.012Z"
    let media = detail(["mimeType": "audio/flac", "size": 1, "album": "Cloud", "tracks": 7,
                        "captured": 0, "modified": 1234567890.75, "created": timestamp, "updated": timestamp])
    let values = Dictionary(uniqueKeysWithValues: media.facts(folder: false).map { ($0.id, $0.value) })
    precondition(values["Media type"] == "audio/flac" && values["Size"] == "1 byte")
    precondition(values["Album"] == "Cloud" && values["Tracks"] == "7")
    precondition(values["Captured"] == Date(timeIntervalSince1970: 0).formatted(date: .abbreviated, time: .shortened))
    precondition(values["Modified"] != nil && values["Created"] != nil && values["Updated"] == nil)
    let touched = detail(["created": timestamp, "updated": "2026-12-23T00:00:02.025Z"])
    precondition(touched.facts(folder: false).map(\.id) == ["Created"])
    let collection = detail(["children": 2, "descendants": 5, "created": timestamp, "role": "library"])
    precondition(collection.facts(folder: true).map(\.value) == ["2", "5"])
    let saved = detail(["version": true, "created": timestamp, "updated": "2026-12-24T00:00:00Z"])
    precondition(saved.facts(folder: false).map(\.id) == ["Saved"])
    var local = navigation
    local.select(args[2])
    local.atlasMode = .meta
    let info = local.metadata
    var history = HomeHistory()
    let graph = HomeVisit(id: info.parent!.id, query: "#mist", lastFile: info.parent!.id,
                          page: 96, mode: 1, group: 6)
    let meta = HomeVisit(id: local.selection, query: "", lastFile: info.parent!.id,
                         page: 0, mode: 2, group: 0)
    let files = HomeVisit(id: local.selection, query: "", lastFile: local.selection,
                          page: 0, mode: 0, group: 0)
    history.follow(from: graph, to: meta)
    precondition(history.back == graph && history.forward == nil)
    history.arrived(from: meta, at: graph, forward: false)
    precondition(history.forward == meta && history.back == nil)
    history.arrived(from: graph, at: meta, forward: true)
    precondition(history.back == graph && history.forward == nil)
    history.arrived(from: meta, at: graph, forward: false)
    history.follow(from: graph, to: files)
    precondition(history.forward == nil && history.back == graph)
    history = HomeHistory()
    var exact = meta
    exact.address = "/garden/base/crux/note?gate=origin&growth=version"
    history.follow(from: graph, to: meta)
    history.follow(from: meta, to: exact)
    precondition(history.back == meta)
    history.arrived(from: exact, at: meta, forward: false)
    precondition(history.forward == exact)
    history.arrived(from: meta, at: meta, forward: true)
    precondition(history.forward == nil && history.back == graph)
    history = HomeHistory()
    for page in 0..<55 {
        let visit = HomeVisit(id: graph.id, query: "", lastFile: graph.id,
                              page: page * 24, mode: 1, group: 0)
        history.follow(from: visit, to: meta)
    }
    for page in (5..<55).reversed() {
        let target = history.back!
        precondition(target.page == page * 24)
        history.arrived(from: meta, at: target, forward: false)
    }
    precondition(history.back == nil)
    local.atlasMode = .graph
    print([info.item.id, info.parent!.id, local.selection, local.neighborhood.first!.id].joined(separator:"\t"))
} else if args[1] == "find" {
    // Also exercise the trial's offline state transitions through a separate copy.
    if let note = navigation.matches(args[2]).first, let folder = note.parent {
        var local = navigation
        let root = local.selection
        // Search paths follow IDs even when two matches have the same name.
        let duplicate = GardenItem(id: "other", title: note.title, parent: root, garden: false, links: [])
        var page = Dictionary(uniqueKeysWithValues: (entries + [duplicate]).map { ($0.id, $0) })
        precondition(GardenNavigation.path(to: note.id, in: page).map(\.id) == [root, folder, note.id])
        precondition(GardenNavigation.path(to: duplicate.id, in: page).map(\.id) == [root, duplicate.id])
        page[folder]?.parent = folder
        precondition(GardenNavigation.path(to: note.id, in: page).isEmpty)
        page[folder] = nil
        precondition(GardenNavigation.path(to: note.id, in: page).isEmpty)
        precondition(local.move(note.id, into:root))
        local.undoMove()
        local.select(note.id)
        local.trashCurrent()
        precondition(local.matches(args[2]).isEmpty && local.recoverable.first?.id == note.id)
        local.restore(note.id)
        precondition(local.current.id == note.id && local.current.parent == folder)
    }
    print(navigation.matches(args[2]).map(\.id).joined(separator: "\t"))
} else {
    let command = navigation.propose(args[1], id: args[2], destination: args[3].isEmpty ? nil : args[3])!
    print([command.op, command.id, command.parent, command.to ?? ""].joined(separator: "\t"))
}
