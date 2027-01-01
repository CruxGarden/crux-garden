package garden.crux.home

fun main() {
    val parent = "1d1ae233-1be1-49de-bc61-7a6d75f4f4bf"
    val child = "88730548-a4b8-4b91-aa84-13ec75cd8115"
    val panel = "/garden/$parent/crux/$child"
    val titles = mutableListOf<String>()
    for (area in listOf("agenda", "lights", "shared", "offline")) {
        val path = "/api/$area"
        val place = checkNotNull(PanelLocation.read(path, panel))
        check(place.id == child)
        titles.add(place.title)
        for (bad in listOf(null, "", panel + "?gate=$parent", panel + "#bad", "/garden/$parent",
            panel.replace(child, parent), "https://example.org$panel"))
            check(PanelLocation.read(path, bad) == null)
    }
    check(PanelLocation.read("/api/people", panel) == null)
    check(PanelLocation.read("/api/gyro", panel) == null)
    println("PANEL_SCOPES " + titles.joinToString(prefix = "[", postfix = "]") { "\"$it\"" })
    check(HomeView.META.key == "Meta" && HomeView.META.title == "Details")
    check(HomeView.entries.filter { it != HomeView.META }.all { it.key == it.title })
    val mixedID = "ABCDEFab-1234-4567-8123-abcdEF012345"
    val mixedPath = "/garden/$mixedID/crux/$mixedID?growth=$mixedID&gate=$mixedID&graft=$mixedID"
    check(AtlasTarget.canRequest(mixedPath))
    check(!AtlasTarget("", mixedPath, null).confirmed("home", false, null))
    for (path in listOf("https://example.invalid", "/garden/", "$mixedPath#token", "$mixedPath%20",
                        "$mixedPath\n", "/garden/" + "a".repeat(249))) {
        check(!AtlasTarget.canRequest(path))
    }
    val base = "/garden/library/crux/note"
    val origin = "$base?gate=source"
    val linked = "$origin&graft=related"
    val saved = "$linked&growth=version"
    val viaApps = "$origin&graft=apps"
    val graph = HomeVisit("note", 48, "", "Graph", 6, "folder", front="front", address=linked)

    // A version is a dimension of the original, not a new placement.
    val version = graph.copy(id="version", address=graph.growthAddress("version"))
    check(version.address == saved && version.growthAddress(null) == linked)
    check(version.growthAddress("other") == "$linked&growth=other")
    check(graph.copy(address=null).growthAddress("version") == null)
    check(AtlasTarget.dimensions(saved) == "Location · Origin · Link · Version")
    check(AtlasTarget.dimensions(base) == "Location")
    check(graph.graphAddress(origin, false) == origin)
    check(graph.graphAddress(origin, true) == null)
    check(graph.copy(query="#reading").graphAddress(origin, false) == null)
    check(graph.copy(mode="Browse").graphAddress(origin, false) == null)

    val pin = graph.copy(graft="apps", address=viaApps)
    check(pin.withoutShortcut("apps") == graph.copy(address=origin))
    check(pin.copy(address="$base?graft=apps").withoutShortcut("apps").address == base)
    check(pin.copy(address=null).withoutShortcut("apps") == graph.copy(address=null))
    check(graph.withoutShortcut("apps") == graph)
    check(pin.leavesAtlas(true) && graph.leavesAtlas(true))
    check(!graph.copy(address=null).leavesAtlas(true) && graph.copy(address=null).leavesAtlas(false))
    check(!graph.copy(mode="Files").leavesAtlas(false))

    // A 404 on a named hop is distinct from a failed initial connection.
    check(!AtlasTarget("", null, null).named)
    check(AtlasTarget("note", null, null).named)
    check(!AtlasTarget("note", null, null).confirmed("home", false, null))
    check(!AtlasTarget("note", null, "apps").confirmed("note", false, null))
    check(!AtlasTarget("", linked, null).confirmed("note", false, null))
    val target = AtlasTarget("note", viaApps, "apps")
    check(!target.confirmed("note", true, "other"))
    check(target.confirmed("note", true, "apps"))

    // Replace only the content being navigated. A refresh, a carousel turn,
    // an access boundary and reduced motion must all avoid retaining a page.
    val here = PageRoute("library", graph, "shared")
    val next = here.copy(visit = version)
    check(next.animateFrom(here, true))
    check(!next.animateFrom(null, true))
    check(!next.animateFrom(here, false))
    check(!here.animateFrom(here, true))
    check(!here.copy(visit = graph.copy(front = "other")).animateFrom(here, true))
    check(!next.copy(revision = "changed").animateFrom(here, true))
    check(!here.copy(revision = null).animateFrom(here, true, recolor = true))
    check(here.copy(screen = "trash").animateFrom(here, true))
    check(here.copy(visit = graph.copy(group = 12)).animateFrom(here, true))

    val history = HomeHistory()
    history.follow(graph, pin)
    history.follow(pin, version)
    check(history.back == pin)
    history.arrived(version, version, false)  // Home rejects the now-stale pin.
    check(history.back == graph && history.forward == null)
    history.arrived(version, graph, false)
    check(history.forward == version && history.back == null)
    history.arrived(graph, version, true)
    check(history.back == graph && history.forward == null)
    history.clear()
    check(history.back == null && history.forward == null)
}
