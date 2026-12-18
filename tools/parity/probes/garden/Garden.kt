import garden.crux.home.GardenItem
import garden.crux.home.GardenNavigation
import java.io.File

// Only printable fixture titles reach this adapter.
private fun quoted(text: String) = "\"" + text.replace("\\", "\\\\").replace("\"", "\\\"") + "\""
private fun titles(items: List<GardenItem>) =
    items.joinToString(prefix = "[", postfix = "]") { quoted(it.title) }

fun main(args: Array<String>) {
    val entries = File(args.single()).readLines().map { line ->
        val (id, parent, garden, links, title) = line.split('\t')
        GardenItem(id, title, parent.ifEmpty { null }, garden == "1",
            links.split(',').filter { it.isNotEmpty() })
    }
    val broken = entries.toMutableList()
    broken[6] = broken[6].copy(parent = entries[10].id)
    check(runCatching { GardenNavigation(broken) }.exceptionOrNull() is IllegalArgumentException)
    check(runCatching { GardenNavigation(entries + entries[2]) }.exceptionOrNull() is IllegalArgumentException)
    val nav = GardenNavigation(entries.reversed())
    nav.select("item-2")
    nav.openPreview()
    val opened = nav.previewing
    val film = quoted(nav.current.title)
    nav.back()
    val index = nav.selection.removePrefix("item-").toInt()
    val detail = "[$opened,$film,${nav.previewing},$index]"
    val links = titles(nav.linked)
    nav.select(nav.linked.first().id)
    val route = titles(nav.path(nav.selection))
    nav.back()
    val back = quoted(nav.current.title)
    check(!nav.move("item-0", "item-1"))
    check(!nav.move("item-2", "item-7"))
    val cycle = nav.move("item-6", "item-10")
    check(nav.move("item-2", "item-11"))
    val moved = quoted(nav.path(nav.selection).dropLast(1).last().title)
    nav.undoMove()
    val restored = quoted(nav.path(nav.selection).dropLast(1).last().title)
    val search = titles(nav.search(" estuary "))
    println("""{"links":$links,"path":$route,"back":$back,"preview":$detail,
        "move":[$cycle,$moved,$restored],"search":$search}""")
}
