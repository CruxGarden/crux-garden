package garden.crux.home

// Compile alongside trial/NoteCopy.kt. No storage or personal data.
fun main() {
    val text = "Iris 🍃\n\nNew芽\n"
    val selection = NoteCopy("a", "v1", "Crème.TXT", text)
    check(selection.filename() == "Crème.txt")
    check(selection.bytes("a", "v1", "Crème.TXT", text).decodeToString() == text)
    check(runCatching { selection.bytes("b", "v1", "Crème.TXT", text) }.isFailure)
    check(runCatching { selection.bytes("a", "v2", "Crème.TXT", text) }.isFailure)
    check(runCatching { selection.bytes("a", "v1", "Crème.TXT", null) }.isFailure)
    check(runCatching { selection.bytes("a", "v1", "Crème.TXT", "other") }.isFailure)
    check(runCatching { selection.bytes("a", "v1", "Renamed", text) }.isFailure)
    val name = NoteCopy("a", "v1", "../item\n\u202e.doc", "").filename()
    check('/' !in name && '\n' !in name && '\u202e' !in name && name.endsWith(".txt"))
    check(NoteCopy("a", "v1", "芽".repeat(300), "").filename().toByteArray().size <= 255)
    check(NoteCopy("a", "v1", "....", "").filename() == "Note.txt")
}
