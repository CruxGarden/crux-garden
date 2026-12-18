import garden.crux.home.GardenItem
import garden.crux.home.GardenNavigation

fun main(args: Array<String>) {
    val items = generateSequence(::readLine).map { line ->
        val p = line.split('\t')
        GardenItem(p[0], p[5], p[1].takeUnless { it == "-" }, p[2] == "1", emptyList(),
            p[6].takeUnless { it == "-" }, p[3] == "1", p[4] == "1")
    }.toList()
    val nav = GardenNavigation(items.reversed())
    check(nav.propose("trash", nav.current.id) == null)
    if (args[0] == "find") {
        nav.matches(args[1]).firstOrNull()?.let { note ->
            val local = GardenNavigation(items)
            check(local.move(note.id,local.selection))
            local.undoMove()
            local.select(note.id)
            local.trashCurrent()
            check(local.matches(args[1]).isEmpty() && local.recoverable.single().id == note.id)
            local.restore(note.id)
            check(local.current.id == note.id && local.current.parent == note.parent)
        }
        println(nav.matches(args[1]).joinToString("\t") { it.id })
    } else {
        val cmd = checkNotNull(nav.propose(args[0], args[1], args[2].ifEmpty { null }))
        println(listOf(cmd.op, cmd.id, cmd.parent, cmd.to.orEmpty()).joinToString("\t"))
    }
}
