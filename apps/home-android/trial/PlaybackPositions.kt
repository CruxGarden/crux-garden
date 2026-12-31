package garden.crux.home

// Only the paired reader keeps these positions. The Library revision is
// checked after Home authorizes the original, before seeking or playback.
internal class PlaybackPositions {
    private var revision: String? = null
    private val entries = LinkedHashMap<String, Int>()

    fun open(id: String, revision: String): Int {
        if (this.revision != revision) {
            entries.clear()
            this.revision = revision
        }
        return entries[id] ?: 0
    }

    fun close(id: String, revision: String, millis: Int, duration: Int) {
        if (this.revision != revision || duration <= 0) return
        entries.remove(id)
        if (millis !in 1 until duration) return
        entries[id] = millis
        if (entries.size > 32) entries.remove(entries.keys.first())
    }

    fun clear() {
        revision = null
        entries.clear()
    }
}
