// Compile with trial/OfflineReader.swift. No device or running Kiwix service.
@main struct OfflineReaderCheck {
  static func main() {
    var reader = OfflineReader<String, String, String>()
    func search() { reader.receive(changed: false, selected: "A", books: "A,B", results: "Lake A", page: nil) }
    func open() { reader.receive(changed: false, selected: nil, books: nil, results: nil, page: "Page one") }

    reader.query = "Lake"
    search()
    reader.query = "Tree"
    precondition(reader.hits == nil && reader.editions == "A,B")
    reader.query = "Lake"
    precondition(reader.hits == nil)
    search()
    reader.edition = "B"
    precondition(reader.hits == nil)
    reader.receive(changed: true, selected: nil, books: nil, results: nil, page: nil)
    precondition(reader.edition.isEmpty && reader.editions == nil && reader.query == "Lake")

    search()
    open()
    reader.receive(changed: false, selected: nil, books: nil, results: nil, page: nil) // transient error
    precondition(reader.article == "Page one" && reader.hits == "Lake A")
    reader.receive(changed: false, selected: nil, books: nil, results: nil, page: "Page two")
    precondition(reader.article == "Page two")
    reader.article = nil
    precondition(reader.hits == "Lake A" && reader.query == "Lake")
    open()
    reader.receive(changed: true, selected: nil, books: nil, results: nil, page: nil) // edition removed
    precondition(reader.article == nil && reader.hits == nil && reader.edition.isEmpty)
    precondition(reader.query == "Lake" && reader.editions == nil)

    reader.receive(changed: false, selected: "C", books: "C", results: "Lake C", page: nil)
    precondition(reader.edition == "C" && reader.hits == "Lake C")
    open()
    reader.clear() // permission denied or reader dismissed
    precondition(reader.article == nil && reader.hits == nil && reader.editions == nil)
    precondition(reader.edition.isEmpty && reader.query.isEmpty)
  }
}
