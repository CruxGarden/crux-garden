package garden.crux.home

data class GardenItem(
    val id: String,
    val title: String,
    val parent: String?,
    val garden: Boolean,
    val links: List<String>,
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
    val linked get() = current.links.map { items.getValue(it) }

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

    fun search(text: String): List<GardenItem> {
        val query = text.trim().lowercase()
        if (query.isEmpty()) return emptyList()
        return items.values.filter { it.title.lowercase().contains(query) }
            .flatMap { path(it.id) }.distinctBy { it.id }
    }

    fun select(id: String) {
        if (id == selection || id !in items) return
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
        if (parent == destination || items[destination]?.garden != true ||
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
