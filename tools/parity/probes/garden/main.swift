import Foundation

let source = try String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8)
let entries = source.split(separator: "\n").map { line -> GardenItem in
    let parts = line.components(separatedBy: "\t")
    return GardenItem(id: parts[0], title: parts[4], parent: parts[1].isEmpty ? nil : parts[1],
                      garden: parts[2] == "1", links: parts[3].split(separator: ",").map(String.init))
}
// Also exercise invalid snapshots and identities independent of list position.
var broken = entries
broken[6].parent = entries[10].id
precondition(GardenNavigation(broken) == nil)
precondition(GardenNavigation(entries + [entries[2]]) == nil)
var nav = GardenNavigation(entries.reversed())!
nav.select("item-2")
nav.openPreview()
var detail: [Any] = [nav.previewing, nav.current.title]
nav.back()
detail += [nav.previewing, Int(nav.selection.dropFirst(5))!]
let links = nav.linked.map(\.title)
nav.select(nav.linked.first!.id)
let route = nav.path(to: nav.selection).map(\.title)
nav.back()
let back = nav.current.title
precondition(!nav.move("item-0", into: "item-1"))
precondition(!nav.move("item-2", into: "item-7"))
let cycle = nav.move("item-6", into: "item-10")
precondition(nav.move("item-2", into: "item-11"))
let moved = nav.path(to: nav.selection).dropLast().last!.title
nav.undoMove()
let restored = nav.path(to: nav.selection).dropLast().last!.title
let report: [String: Any] = [
    "links": links, "path": route, "back": back, "preview": detail,
    "move": [cycle, moved, restored] as [Any],
    "search": nav.search(" estuary ").map(\.title)
]
print(String(decoding: try JSONSerialization.data(withJSONObject: report), as: UTF8.self))
