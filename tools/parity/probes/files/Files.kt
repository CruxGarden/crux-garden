import garden.crux.home.GardenItem
import garden.crux.home.AtlasDetail
import garden.crux.home.GardenNavigation
import garden.crux.home.HomeHistory
import garden.crux.home.HomeVisit
import garden.crux.home.gardenPath

fun main(args: Array<String>) {
    val items = generateSequence(::readLine).map { line ->
        val p = line.split('\t')
        GardenItem(p[0], p[5], p[1].takeUnless { it == "-" }, p[2] == "1", emptyList(),
            p[6].takeUnless { it == "-" }, p[3] == "1", p[4] == "1")
    }.toList()
    val nav = GardenNavigation(items.reversed())
    check(nav.propose("trash", nav.current.id) == null)
    if (args[0] == "tags") {
        nav.select(args[1])
        check(nav.updateTags("#Dawn, field-notes, dawn"))
        check(!nav.updateTags("bad tag") && nav.current.tags.size==2 && nav.matches("#daw").isEmpty())
        println(nav.matches("#dawn").joinToString("\t") { it.id })
    } else if (args[0] == "atlas") {
        fun detail(vararg fields: Pair<String, Any>) = AtlasDetail(mapOf(*fields)::get)
        val old = detail("location" to "Observatory", "children" to 0)
        check(old.facts(true).map { it.first } == listOf("Contents"))
        val timestamp = "2026-12-23T00:00:00.012Z"
        val media = detail("mimeType" to "audio/flac", "size" to 1, "album" to "Cloud", "tracks" to 7,
            "captured" to 0, "modified" to 1234567890.75, "created" to timestamp, "updated" to timestamp)
        val values = media.facts(false).toMap()
        check(values["Media type"] == "audio/flac" && values["Size"] == "1 byte")
        check(values["Album"] == "Cloud" && values["Tracks"] == "7")
        val dates = java.text.DateFormat.getDateTimeInstance(java.text.DateFormat.MEDIUM, java.text.DateFormat.SHORT)
        check(values["Captured"] == dates.format(java.util.Date(0)))
        check("Modified" in values && "Created" in values && "Updated" !in values)
        val touched = detail("created" to timestamp, "updated" to "2026-12-23T00:00:02.025Z")
        check(touched.facts(false).map { it.first } == listOf("Created"))
        val collection = detail("children" to 2, "descendants" to 5, "created" to timestamp, "role" to "library")
        check(collection.facts(true).map { it.second } == listOf("2", "5"))
        val saved = detail("version" to true, "created" to timestamp, "updated" to "2026-12-24T00:00:00Z")
        check(saved.facts(false).map { it.first } == listOf("Saved"))
        nav.select(args[1])
        nav.atlasMode = GardenNavigation.AtlasMode.META
        val details = nav.metadata
        val history = HomeHistory()
        val parent = checkNotNull(details.parent).id
        val graph = HomeVisit(parent, 96, "#mist", "Graph", 6, parent)
        val meta = HomeVisit(nav.selection, 0, "", "Meta", 0, parent)
        val files = HomeVisit(nav.selection, 0, "", "Files", 0, nav.selection)
        history.follow(graph, meta)
        check(history.back == graph && history.forward == null)
        history.arrived(meta, graph, false)
        check(history.forward == meta && history.back == null)
        history.arrived(graph, meta, true)
        check(history.back == graph && history.forward == null)
        history.arrived(meta, graph, false)
        history.follow(graph, files)
        check(history.forward == null && history.back == graph)
        history.clear()
        // The same Crux in another context is a distinct stop. A stale
        // Forward entry is skipped without adding a copy of the current page.
        val exact = meta.copy(address = "/garden/base/crux/note?gate=origin&growth=version")
        history.follow(graph, meta)
        history.follow(meta, exact)
        check(history.back == meta)
        history.arrived(exact, meta, false)
        check(history.forward == exact)
        history.arrived(meta, meta, true)
        check(history.forward == null && history.back == graph)
        history.clear()
        for (page in 0 until 55) history.follow(graph.copy(page = page * 24), meta)
        for (page in 54 downTo 5) {
            val target = checkNotNull(history.back)
            check(target.page == page * 24)
            history.arrived(meta, target, false)
        }
        check(history.back == null)
        history.clear()
        check(history.forward == null)
        nav.atlasMode = GardenNavigation.AtlasMode.GRAPH
        println(listOf(details.item.id, parent, nav.selection, nav.neighborhood.single().id).joinToString("\t"))
    } else if (args[0] == "find") {
        nav.matches(args[1]).firstOrNull()?.let { note ->
            val local = GardenNavigation(items)
            val root = local.selection
            val folder = checkNotNull(note.parent)
            val duplicate = note.copy(id = "other", parent = root)
            val page = (items + duplicate).associateBy { it.id }.toMutableMap()
            check(gardenPath(note.id, page).map { it.id } == listOf(root, folder, note.id))
            check(gardenPath(duplicate.id, page).map { it.id } == listOf(root, duplicate.id))
            page[folder] = page.getValue(folder).copy(parent = folder)
            check(gardenPath(note.id, page).isEmpty())
            page.remove(folder)
            check(gardenPath(note.id, page).isEmpty())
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
