import Combine
import Foundation

// Owned by a single paired Files visit. A count never requires fetching
// an Agenda snapshot or retaining schedule details.
@MainActor final class CalendarDueCount: ObservableObject {
  struct Reply: Decodable { let count: Int }

  @Published var enabled = false {
    didSet {
      if !enabled {
        choice &+= 1
        hide()
      }
    }
  }
  @Published private(set) var count: Int?
  private var choice = 0
  private(set) var pending: Task<Void, Never>?
  private var expiry: Task<Void, Never>?
  private let lifetime: Duration

  init(lifetime: Duration = .seconds(20)) {
    self.lifetime = lifetime
  }

  func hide() {
    pending?.cancel()
    clearCount()
  }

  private func clearCount() {
    expiry?.cancel()
    expiry = nil
    count = nil
  }

  // A nil reply means the Calendar grant was denied. A failed read only
  // removes the badge. Files keeps its own, independent connection state.
  func refresh(_ request: @escaping () async throws -> Reply?) {
    guard enabled else { return }
    if let pending, !pending.isCancelled { return }
    let previous = pending
    let requestedChoice = choice
    pending = Task { @MainActor in
      defer { if !Task.isCancelled { pending = nil } }
      // A fast hide and return can outpace cancellation of a network read.
      await previous?.value
      guard !Task.isCancelled else { return }
      // A stalled request cannot extend the life of a remote observation.
      let deadline = ContinuousClock.now.advanced(by: lifetime)
      do {
        // Hiding invalidates the number, but an explicit refusal still
        // ends this opt-in. Never turn off a newer choice or pairing.
        guard let reply = try await request() else {
          if requestedChoice == choice { enabled = false }
          return
        }
        guard !Task.isCancelled else { return }
        clearCount()
        guard ContinuousClock.now < deadline, (1...256).contains(reply.count) else { return }
        count = reply.count
        expiry = Task { @MainActor in
          do { try await Task.sleep(until: deadline, clock: .continuous) } catch { return }
          if !Task.isCancelled { clearCount() }
        }
      } catch {
        if !Task.isCancelled { clearCount() }
      }
    }
  }
}
