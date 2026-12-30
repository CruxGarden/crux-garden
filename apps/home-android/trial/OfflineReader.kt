package garden.crux.home

/** Keep the last readable page on a transient error. Only its own search
 * can offer the article again, and a refusal clears the entire reader. */
internal class OfflineReader<Editions, Hits, Article> {
    var query = ""
        set(value) { if (field != value) hits = null; field = value }
    var edition = ""
        set(value) { if (field != value) hits = null; field = value }
    var editions: Editions? = null
        private set
    var hits: Hits? = null
        private set
    var article: Article? = null

    fun clear() {
        query = ""
        edition = ""
        editions = null
        hits = null
        article = null
    }

    fun receive(changed: Boolean, selected: String?, books: Editions?, results: Hits?, page: Article?) {
        if (changed) {
            val search = query
            clear()
            query = search
        } else if (selected != null && results != null) {
            edition = selected
            editions = books
            hits = results
            article = null
        } else if (page != null) article = page
    }
}
