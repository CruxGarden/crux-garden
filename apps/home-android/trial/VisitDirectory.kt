package garden.crux.home

import java.net.InetAddress

/** A key and port identify exactly one saved contact. Background ringing
 * requires the same record and opt-in at authentication and again on open. */
internal data class PhoneContact(
    val id: String, val peer: InetAddress, val port: Int, val pin: String, val hosted: Boolean,
    val label: String = "", val ringing: Boolean = false
)

internal object VisitDirectory {
    private val name = Regex("[a-zA-Z0-9][a-zA-Z0-9 '-]{0,23}")
    const val MAX = 16

    fun select(rows: List<PhoneContact>, id: String) = rows.single { id.isEmpty() || it.id == id }

    fun rings(rows: List<PhoneContact>, expected: PhoneContact) =
        expected.ringing && rows.singleOrNull { it.id == expected.id } == expected

    fun add(rows: List<PhoneContact>, contact: PhoneContact): List<PhoneContact> {
        require(rows.size < MAX && rows.none { it.id == contact.id || it.pin == contact.pin || it.port == contact.port })
        val label = (1..MAX).map { "TV $it" }.first { label -> rows.none { it.label.equals(label, true) } }
        return rows + contact.copy(label = label, ringing = false)
    }

    fun change(rows: List<PhoneContact>, id: String, action: String, value: Any?): List<PhoneContact> {
        require(id.isNotEmpty() || action == "direct-forget")
        val target = select(rows, id)
        val next = when (action) {
            "direct-rename" -> {
                require(value is String && value == value.trim() && name.matches(value) &&
                    rows.none { it != target && it.label.equals(value, true) })
                target.copy(label = value)
            }
            "direct-ringing" -> target.copy(ringing = value as Boolean)
            "direct-forget" -> null
            else -> error("Unknown contact action")
        }
        return rows.mapNotNull { if (it == target) next else it }
    }
}
