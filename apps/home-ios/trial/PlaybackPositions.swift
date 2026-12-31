// One in-memory cache per pairing. Only open after Home has authorized the
// original. A Library revision change invalidates every earlier position.
final class PlaybackPositions {
  private var revision: String?
  private var entries: [(id: String, seconds: Double)] = []

  func open(_ id: String, _ revision: String) -> Double {
    if self.revision != revision {
      entries.removeAll()
      self.revision = revision
    }
    return entries.first { $0.id == id }?.seconds ?? 0
  }

  func close(_ id: String, _ revision: String, seconds: Double, duration: Double) {
    guard self.revision == revision, seconds.isFinite, duration.isFinite, duration > 0 else { return }
    entries.removeAll { $0.id == id }
    guard seconds > 0, seconds < duration else { return }
    entries.append((id, seconds))
    if entries.count > 32 { entries.removeFirst() }
  }

  func clear() {
    revision = nil
    entries.removeAll()
  }
}
