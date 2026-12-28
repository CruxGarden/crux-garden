package garden.crux.home

/** Only UTF-8 note text already visible in a paired Files view. Keep the
 * selection in memory while the system picker is open, never in an intent. */
internal class NoteCopy(val id: String, val revision: String, private val title: String, private val text: String) {
    fun filename(): String {
        val clean = title.replace(Regex("""[^\p{L}\p{M}\p{N} _.-]"""), "_")
            .trim(' ', '.').replace(Regex("(?i)\\.txt$"), "")
        val end = clean.offsetByCodePoints(0, minOf(56, clean.codePointCount(0, clean.length)))
        return clean.substring(0, end).trim(' ', '.').ifEmpty { "Note" } + ".txt"
    }

    fun bytes(focus: String, currentRevision: String, currentTitle: String, currentText: Any?): ByteArray {
        check(id == focus && revision == currentRevision && currentTitle == title && currentText == text)
        return text.toByteArray(Charsets.UTF_8)
    }
}
