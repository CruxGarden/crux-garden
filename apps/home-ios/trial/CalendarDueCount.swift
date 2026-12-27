import Combine
import Foundation

// Owned by a single paired Files visit. A count never requires fetching
// an Agenda snapshot or retaining schedule details.
@MainActor final class CalendarDueCount: ObservableObject {
  struct Reply: Decodable { let count: Int }

  @Published var enabled = false {
    didSet {
      if oldValue != enabled { choice &+= 1 }
      if !enabled { hide() }
    }
  }
  @Published private(set) var count: Int?
  private var choice = 0
  private var visibility = 0
  private var visibleRead: UUID?
  private(set) var pending: Task<Void, Never>?
  private var expiry: Task<Void, Never>?
  private let lifetime: Duration

  init(lifetime: Duration = .seconds(20)) {
    self.lifetime = lifetime
  }

  func hide() {
    // Let a sent read report a refusal after focus loss. Cancelling its
    // URLSession task here could lose the refusal before a quick regrant.
    visibility &+= 1
    visibleRead = nil
    if !enabled { pending?.cancel() }
    clearCount()
  }

  private func clearCount() {
    expiry?.cancel()
    expiry = nil
    count = nil
  }

  // A refusal from any Calendar operation ends this opt-in, even if the
  // panel has closed. Ignore failures and replies for a superseded choice.
  func observingGrant<Value>(_ request: () async throws -> Value?) async rethrows -> Value? {
    let requestedChoice = choice
    let reply = try await request()
    if reply == nil && enabled && requestedChoice == choice { enabled = false }
    return reply
  }

  // Dismissing Calendar cancels the panel task. When the badge is on,
  // let a submitted list finish independently so a late refusal still
  // ends that choice. Writes, reviews and retry delays stay cancellable.
  func observingList<Value: Sendable>(
    _ read: @escaping @MainActor () async throws -> Value?
  ) async throws -> Value? {
    try Task.checkCancellation()
    guard enabled else { return try await read() }
    let reply = try await observingGrant {
      try await Task { @MainActor in try await read() }.value
    }
    try Task.checkCancellation()
    return reply
  }

  // A slow response can outlast the 15-second interval. Wait for that
  // read instead of missing the next poll and leaving the count expired.
  func refreshWhenReady(_ request: @escaping () async throws -> Reply?) async {
    let visit = visibility
    await pending?.value
    guard !Task.isCancelled, visibility == visit else { return }
    refresh(request)
  }

  func refresh(_ request: @escaping () async throws -> Reply?) {
    guard enabled, visibleRead == nil else { return }
    let read = UUID()
    visibleRead = read
    let previous = pending
    pending = Task { @MainActor in
      defer {
        if visibleRead == read {
          visibleRead = nil
          pending = nil
        }
      }
      // On return, wait for any earlier read. Never start a queued read
      // after another interruption or a refusal from that earlier read.
      await previous?.value
      guard visibleRead == read else { return }
      // A stalled request cannot extend the life of a remote observation.
      let deadline = ContinuousClock.now.advanced(by: lifetime)
      do {
        guard let reply = try await observingGrant(request), visibleRead == read else { return }
        clearCount()
        guard ContinuousClock.now < deadline, (1...256).contains(reply.count) else { return }
        count = reply.count
        expiry = Task { @MainActor in
          do { try await Task.sleep(until: deadline, clock: .continuous) } catch { return }
          if !Task.isCancelled { clearCount() }
        }
      } catch {
        if visibleRead == read { clearCount() }
      }
    }
  }
}
