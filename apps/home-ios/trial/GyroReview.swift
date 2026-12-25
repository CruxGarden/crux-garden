import Foundation

// A stalled review or write must not suppress the panel's normal access
// check. A successful read is never a replacement snapshot or permission to
// retry a change. A transient read error leaves the original request alone.
@MainActor final class PendingAccessCheck {
  private(set) var task: Task<Void, Never>?

  func cancel() {
    task?.cancel()
    task = nil
  }

  func check(
    during operation: Task<Void, Never>,
    current: @escaping () -> Task<Void, Never>?,
    throughCompletion: Bool = false,
    allowed: @escaping () async throws -> Bool,
    denied: @escaping () -> Void
  ) {
    guard task == nil else { return }
    task = Task { @MainActor in
      defer { if !Task.isCancelled { task = nil } }
      guard !Task.isCancelled, !operation.isCancelled, current() == operation else { return }
      guard let granted = try? await allowed(), !granted,
        !Task.isCancelled, !operation.isCancelled else { return }
      // A completed request may still own the displayed rows. Callers
      // opting in must cancel the check before starting a new request.
      let latest = current()
      guard latest == operation || (throughCompletion && latest == nil) else { return }
      denied()
    }
  }
}

/// Keep each approval tied to the review the person is still looking at.
/// Reopening an identical request must not make a cancelled button valid again.
struct GyroReview<Value> {
  struct Offer {
    fileprivate let ticket: UUID
    let value: Value
  }

  private(set) var offer: Offer?
  private(set) var pending: UUID?

  mutating func begin() -> UUID {
    let ticket = UUID()
    pending = ticket
    offer = nil
    return ticket
  }

  mutating func finish(_ ticket: UUID, with value: Value?) {
    guard pending == ticket else { return }
    pending = nil
    offer = value.map { Offer(ticket: ticket, value: $0) }
  }

  mutating func cancel() {
    pending = nil
    offer = nil
  }

  mutating func confirm(_ displayed: Offer) -> Value? {
    guard offer?.ticket == displayed.ticket else { return nil }
    offer = nil
    return displayed.value
  }
}
