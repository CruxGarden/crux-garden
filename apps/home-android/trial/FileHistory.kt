package garden.crux.home

/** One instance per paired connection. Only a successful shelf write can issue a new ticket. */
internal class FileHistory(private val managed: Boolean) {
    enum class Direction(val op: String, val verb: String) {
        UNDO("undo", "Undo"), REDO("redo", "Redo")
    }

    // The menu captures this identity and its labels, never the ticket.
    class Offer(val revision: String, val undo: String?, val redo: String?) {
        fun label(direction: Direction): String? {
            val change = if (direction == Direction.UNDO) undo else redo
            return change?.let { direction.verb + " " + it }
        }
    }

    private var offer: Offer? = null
    private var ticket: String? = null

    fun clear() {
        offer = null
        ticket = null
    }

    fun current(revision: Any?): Offer? {
        if (offer?.revision != revision) clear()
        return offer
    }

    // Consume before the POST. A lost reply cannot be retried as a second Undo.
    fun begin(revision: String, direction: Direction? = null, reviewed: Offer? = null): String? {
        val live = current(revision)
        val previous = ticket
        clear()
        if (direction != null) {
            check(live != null && live === reviewed && live.label(direction) != null)
            return checkNotNull(previous)
        }
        return if (managed) previous ?: "start" else null
    }

    fun received(revision: Any?, field: (String) -> Any?) {
        clear()
        if (!managed || revision !is String || revision.isBlank()) return
        val next = field("ticket") as? String ?: return
        if (next.isEmpty() || next == "start" || next.any { it !in '!'..'~' }) return
        fun change(key: String): String? = when (field(key)) {
            "create" -> "creation"
            "edit" -> "note edit"
            "rename" -> "rename"
            "syncTags" -> "tag change"
            "star" -> "favorite change"
            "move" -> "move"
            "trash" -> "move to Trash"
            "restore" -> "restore"
            else -> null
        }
        val undo = change("undo")
        val redo = change("redo")
        if (undo == null && redo == null) return
        offer = Offer(revision, undo, redo)
        ticket = next
    }
}
