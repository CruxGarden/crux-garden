// A failed page turn leaves the current article readable. A removed
// edition keeps the query alone. Losing permission clears even the query.
struct OfflineReader<Editions, Hits, Article> {
  var query = "" { didSet { if oldValue != query { hits = nil } } }
  var edition = "" { didSet { if oldValue != edition { hits = nil } } }
  private(set) var editions: Editions?
  private(set) var hits: Hits?
  var article: Article?

  mutating func clear() { self = Self() }

  mutating func receive(changed: Bool, selected: String?, books: Editions?, results: Hits?, page: Article?) {
    if changed {
      let search = query
      clear()
      query = search
    } else if let selected, let results {
      edition = selected
      editions = books
      hits = results
      article = nil
    } else if let page { article = page }
  }
}
