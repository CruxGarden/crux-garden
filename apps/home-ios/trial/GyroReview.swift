import Foundation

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
