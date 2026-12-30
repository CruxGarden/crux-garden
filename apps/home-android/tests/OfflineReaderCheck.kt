package garden.crux.home

// Compile with trial/OfflineReader.kt. No device or running Kiwix service.
fun main() {
    val reader = OfflineReader<String, String, String>()
    fun search() = reader.receive(false, "A", "A,B", "Lake A", null)
    fun open() = reader.receive(false, null, null, null, "Page one")

    reader.query = "Lake"
    search()
    reader.query = "Tree"
    check(reader.hits == null && reader.editions == "A,B")
    reader.query = "Lake"
    check(reader.hits == null)
    search()
    reader.edition = "B"
    check(reader.hits == null)
    reader.receive(true, null, null, null, null)
    check(reader.edition.isEmpty() && reader.editions == null && reader.query == "Lake")

    search()
    open()
    reader.receive(false, null, null, null, null) // transient error
    check(reader.article == "Page one" && reader.hits == "Lake A")
    reader.receive(false, null, null, null, "Page two")
    check(reader.article == "Page two")
    reader.article = null
    check(reader.hits == "Lake A" && reader.query == "Lake")
    open()
    reader.receive(true, null, null, null, null) // edition removed between pages
    check(reader.article == null && reader.hits == null && reader.edition.isEmpty())
    check(reader.query == "Lake" && reader.editions == null)

    reader.receive(false, "C", "C", "Lake C", null)
    check(reader.edition == "C" && reader.hits == "Lake C")
    open()
    reader.clear() // permission denied or reader dismissed
    check(reader.article == null && reader.hits == null && reader.editions == null)
    check(reader.edition.isEmpty() && reader.query.isEmpty())
}
