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
    var local = navigation
    local.select(args[2])
    local.atlasMode = .meta
    let info = local.metadata
    local.atlasMode = .graph
    print([info.item.id, info.parent!.id, local.selection, local.neighborhood.first!.id].joined(separator:"\t"))
} else if args[1] == "find" {
    // Also exercise the trial's offline state transitions through a separate copy.
    if let note = navigation.matches(args[2]).first, let folder = note.parent {
        var local = navigation
        let root = local.selection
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
