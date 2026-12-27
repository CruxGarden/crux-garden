package garden.crux.home

import garden.crux.home.FileHistory.Direction.REDO
import garden.crux.home.FileHistory.Direction.UNDO

// Compile with trial/FileHistory.kt. All values here are synthetic.
fun main() {
    val phone = FileHistory(true)
    val newPairing = FileHistory(true)
    val reader = FileHistory(false)
    val saved = mapOf("ticket" to "receipt-one", "undo" to "edit")
    check(reader.begin("1") == null)
    reader.received("2", saved::get)
    check(reader.current("2") == null)
    check(phone.begin("1") == "start")
    phone.received("2", saved::get)
    val first = checkNotNull(phone.current("2"))
    check(first.label(UNDO) == "Undo note edit" && first.label(REDO) == null)
    check(runCatching { newPairing.begin("2", UNDO, first) }.isFailure)
    check(phone.begin("2", UNDO, first) == "receipt-one")
    check(runCatching { phone.begin("2", UNDO, first) }.isFailure)
    phone.received("3", mapOf("ticket" to "receipt-two", "redo" to "edit")::get)
    val second = checkNotNull(phone.current("3"))
    check(second.label(REDO) == "Redo note edit" && second.label(UNDO) == null)
    check(phone.begin("3", REDO, second) == "receipt-two")
    check(phone.current("3") == null) // no reply

    phone.received("4", saved::get)
    check(phone.current("5") == null && phone.current("4") == null)
    check(phone.begin("5") == "start")
    phone.received("6", saved::get)
    check(phone.begin("6") == "receipt-one")
    phone.received("7", saved::get)
    phone.clear()
    check(phone.current("7") == null)
    for (bad in listOf("", "start", "a\r\nb", "a b", "é", 123)) {
        phone.received("8", mapOf("ticket" to bad, "undo" to "edit")::get)
        check(phone.current("8") == null)
    }
    phone.received("8", mapOf("ticket" to "other", "undo" to "unknown")::get)
    check(phone.current("8") == null)
    for ((op, label) in mapOf("create" to "creation", "rename" to "rename", "syncTags" to "tag change",
            "trash" to "move to Trash", "restore" to "restore", "move" to "move")) {
        phone.received("9", mapOf("ticket" to "receipt", "undo" to op, "redo" to "edit")::get)
        val offer = checkNotNull(phone.current("9"))
        check(offer.label(UNDO) == "Undo " + label && offer.label(REDO) == "Redo note edit")
    }
    // Identical labels and revision must never reauthorize an old menu.
    phone.received("10", saved::get)
    val obsolete = checkNotNull(phone.current("10"))
    phone.received("10", (saved + ("ticket" to "new-receipt"))::get)
    check(runCatching { phone.begin("10", UNDO, obsolete) }.isFailure)
}
