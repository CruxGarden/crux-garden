package garden.crux.home

data class GardenItem(
    val id: String,
    val title: String,
    val parent: String?,
    val garden: Boolean,
    val links: List<String>,
    val text: String? = null,
    val modifiable: Boolean = false,
    val canCreate: Boolean = false,
    val tags: List<String> = emptyList(),
)

// Paired search pages include ancestors but omit unrelated items.
// Don't offer a partial path if the owner omits a link or returns a cycle.
internal fun gardenPath(id: String, items: Map<String, GardenItem>): List<GardenItem> {
    var cursor: String? = id
    val result = mutableListOf<GardenItem>()
    while (cursor != null) {
        if (result.size >= items.size) return emptyList()
        val item = items[cursor] ?: return emptyList()
        result.add(item)
        cursor = item.parent
    }
    return result.asReversed()
}

/** Local navigation over a snapshot. Moves are in-memory proposals only. */
class GardenNavigation(entries: List<GardenItem>) {
    private val items = entries.associateByTo(linkedMapOf()) { it.id }
    private val history = ArrayDeque<String>()
    private val moves = ArrayDeque<Pair<String, String>>()
    var selection = entries.single { it.parent == null }.id
        private set
    enum class AtlasMode { GRAPH, META }
    var atlasMode = AtlasMode.GRAPH
    val neighborhood: List<GardenItem> get() {
        val focus = current
        return entries.filter { item -> item.id != focus.id &&
            (item.id == focus.parent || item.parent == focus.id ||
             item.id in focus.links || focus.id in item.links) }
    }
    data class Details(val item: GardenItem, val parent: GardenItem?, val connections: Int)
    val metadata get() = Details(current, current.parent?.let { items[it] }, neighborhood.size)
    var previewing = false
        private set

    init {
        require(items.size == entries.size && current.garden)
        for (item in entries) {
            require(item.id.isNotEmpty() && item.links.all { it in items })
            require(item.parent == null || items[item.parent]?.garden == true)
            require(path(item.id).firstOrNull()?.id == selection)
        }
    }

    val canGoBack get() = previewing || history.isNotEmpty()
    val current get() = items.getValue(selection)
    val linked get() = current.links.filter(::visible).map { items.getValue(it) }
    private val trashed = linkedSetOf<String>()
    private fun visible(id: String) = id in items && path(id).none { it.id in trashed }
    val recoverable get() = trashed.map { items.getValue(it) }.filter { it.parent?.let(::visible) == true }

    // Only the in-memory sample is edited by the offline UI.
    fun trashCurrent() {
        val action = propose("trash", selection) ?: return
        trashed.add(selection)
        history.removeAll { !visible(it) }
        selection = action.parent
        previewing = false
        moves.clear()
    }

    fun restore(id: String) {
        if (recoverable.none { it.id == id }) return
        trashed.remove(id)
        select(id)
    }

    fun path(id: String): List<GardenItem> = gardenPath(id, items)

    val entries get() = items.values.filter { visible(it.id) }

    fun updateTags(value: String): Boolean {
        if (!current.modifiable || !visible(selection)) return false
        val tags = value.split(',').map { it.trim().lowercase() }.filter { it.isNotEmpty() }
            .map { it.removePrefix("#") }.distinct()
        if (!tags.all { it.matches(Regex("[a-z0-9-]{1,50}")) }) return false
        items[selection] = current.copy(tags = tags)
        return true
    }

    fun matches(text: String): List<GardenItem> {
        val query = text.trim()
        if (query.isEmpty()) return emptyList()
        if (query.startsWith("#")) return entries.filter {
            if (query == "#") it.tags.isNotEmpty() else query.drop(1).lowercase() in it.tags
        }
        return entries.filter { it.parent != null &&
            (it.title.contains(query, ignoreCase = true) || it.text?.contains(query, ignoreCase = true) == true) }
    }

    data class Placement(val op: String, val id: String, val parent: String, val to: String?)

    // Proposals only. The owner must recheck placement and revision on commit.
    fun propose(op: String, id: String, destination: String? = null): Placement? {
        if (op == "restore") {
            if (visible(id) || destination == null || !visible(destination) || items[destination]?.canCreate != true) return null
            return Placement(op, id, destination, null)
        }
        val item = items[id]?.takeIf { visible(id) && it.modifiable } ?: return null
        val parent = item.parent ?: return null
        if (op == "move") {
            if (destination == null || !visible(destination) || destination == parent || items[destination]?.garden != true ||
                items[destination]?.canCreate != true || path(destination).any { it.id == id }) return null
        } else if (op != "trash" || destination != null) return null
        return Placement(op, id, parent, destination)
    }

    fun search(text: String): List<GardenItem> {
        val query = text.trim().lowercase()
        if (query.isEmpty()) return emptyList()
        return entries.filter { it.title.lowercase().contains(query) }
            .flatMap { path(it.id) }.distinctBy { it.id }
    }

    fun select(id: String) {
        if (id == selection || !visible(id)) return
        history.addLast(selection)
        selection = id
        previewing = false
    }

    fun openPreview() { previewing = true }

    fun back() {
        if (previewing) previewing = false
        else if (history.isNotEmpty()) selection = history.removeLast()
    }

    fun move(id: String, destination: String): Boolean {
        val item = items[id] ?: return false
        val parent = item.parent ?: return false
        if (!visible(id) || !visible(destination) || parent == destination || items[destination]?.garden != true ||
            path(destination).any { it.id == id }) return false
        moves.addLast(id to parent)
        items[id] = item.copy(parent = destination)
        return true
    }

    fun undoMove() {
        val (id, parent) = moves.removeLastOrNull() ?: return
        items[id] = items.getValue(id).copy(parent = parent)
    }
}

/** A paired route contains no file content, credentials or write revision. */
data class HomeVisit(val id: String, val page: Int, val query: String, val mode: String,
                     val group: Int, val file: String)

class HomeHistory {
    private val past = ArrayDeque<HomeVisit>()
    private val future = ArrayDeque<HomeVisit>()
    val back get() = past.lastOrNull()
    val forward get() = future.lastOrNull()

    private fun push(visit: HomeVisit, stack: ArrayDeque<HomeVisit>) {
        if (stack.lastOrNull() == visit) return
        if (stack.size >= 50) stack.removeFirst()
        stack.addLast(visit)
    }

    fun follow(previous: HomeVisit?, current: HomeVisit?) {
        if (previous == null || current == null || previous == current) return
        future.clear()
        push(previous, past)
    }

    // Only consume an entry after Home resolves it. Offline retries leave both stacks intact.
    fun arrived(previous: HomeVisit, current: HomeVisit, forward: Boolean) {
        val source = if (forward) future else past
        if (source.removeLastOrNull() == null) return
        if (previous != current) push(previous, if (forward) past else future)
    }

    fun clear() {
        past.clear()
        future.clear()
    }
}
