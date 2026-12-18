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
)

/** Local navigation over a snapshot. Moves are in-memory proposals only. */
class GardenNavigation(entries: List<GardenItem>) {
    private val items = entries.associateByTo(linkedMapOf()) { it.id }
    private val history = ArrayDeque<String>()
    private val moves = ArrayDeque<Pair<String, String>>()
    var selection = entries.single { it.parent == null }.id
        private set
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

    fun path(id: String): List<GardenItem> {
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

    val entries get() = items.values.filter { visible(it.id) }

    fun matches(text: String): List<GardenItem> {
        val query = text.trim()
        if (query.isEmpty()) return emptyList()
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
