// Compile with trial/CalendarDueCount.swift. No network or simulator needed.
import Foundation

@main
struct CalendarDueCountCheck {
  @MainActor static func main() async {
    typealias Reply = CalendarDueCount.Reply
    let badge = CalendarDueCount()
    precondition(!badge.enabled && badge.count == nil)
    badge.refresh { preconditionFailure("No read before opting in") }
    precondition(badge.pending == nil)

    badge.enabled = true
    func receive(_ number: Int) async {
      badge.refresh { Reply(count: number) }
      await badge.pending?.value
    }
    for count in [1, 256, 0, 2, -1, 3, 257] {
      await receive(count)
      precondition(badge.count == ((1...256).contains(count) ? count : nil))
    }
    await receive(2)
    badge.refresh { throw URLError(.timedOut) }
    await badge.pending?.value
    precondition(badge.count == nil && badge.enabled)

    // Hide while Home is replying. A success is stale, but an explicit
    // denial still ends the current choice even if access is restored.
    for (late, replaced) in [(Reply(count: 8), false), (nil, false), (nil, true)] {
      await receive(4)
      var release: CheckedContinuation<Reply?, Never>?
      var finished = false
      badge.refresh {
        let reply = await withCheckedContinuation { release = $0 }
        finished = true
        return reply
      }
      while release == nil { await Task.yield() }
      badge.refresh { preconditionFailure("Overlapping count reads") }
      badge.hide()
      precondition(badge.enabled && badge.count == nil)
      if replaced {
        badge.enabled = false
        badge.enabled = true
      }
      badge.refresh {
        precondition(finished && badge.enabled && badge.count == nil)
        return Reply(count: 3)
      }
      await Task.yield()
      release!.resume(returning: late)
      await badge.pending?.value
      if late == nil && !replaced {
        precondition(!badge.enabled && badge.count == nil)
        badge.refresh { preconditionFailure("No automatic re-enable after denial") }
        badge.enabled = true
      } else {
        precondition(badge.enabled && badge.count == 3)
      }
    }
    badge.refresh { nil }
    await badge.pending?.value
    precondition(!badge.enabled && badge.count == nil)
    badge.enabled = true
    await receive(7)
    badge.enabled = false
    precondition(badge.count == nil)

    // URLSession responds to task cancellation. If Files hides before a
    // denial arrives, a quick regrant must not restore the old choice.
    badge.enabled = true
    await receive(2)
    var finishRead: CheckedContinuation<Void, Never>?
    badge.refresh {
      await withCheckedContinuation { finishRead = $0 }
      try Task.checkCancellation()
      return nil
    }
    while finishRead == nil { await Task.yield() }
    badge.hide()
    precondition(badge.count == nil)
    badge.refresh { preconditionFailure("Interrupted queued read was sent") }
    badge.hide()
    var resumedReads = 0
    badge.refresh {
      resumedReads += 1
      return Reply(count: 2)
    }
    finishRead!.resume()
    await badge.pending?.value
    precondition(!badge.enabled && badge.count == nil && resumedReads == 0)

    // The Calendar sheet can disappear before a list or review refusal
    // arrives. Files may already have a fresh count after reapproval.
    for (initial, replace, denied) in [
      (true, false, true), (true, true, true), (false, false, true), (true, false, false),
    ] {
      badge.enabled = initial
      var release: CheckedContinuation<String?, Never>?
      let panel = Task { @MainActor in
        _ = await badge.observingGrant {
          await withCheckedContinuation { release = $0 }
        }
      }
      while release == nil { await Task.yield() }
      panel.cancel()
      if replace { badge.enabled = false }
      if !badge.enabled { badge.enabled = true }
      await receive(2)
      precondition(badge.count == 2)
      release!.resume(returning: denied ? nil : "allowed")
      await panel.value
      let keep = !initial || replace || !denied
      precondition(badge.enabled == keep && badge.count == (keep ? 2 : nil))
      badge.enabled = false
    }

    // A list cancelled before submission must never leave the phone.
    badge.enabled = true
    let aborted = Task { @MainActor in
      let _: String? = try? await badge.observingList {
        preconditionFailure("Cancelled list was sent")
      }
    }
    aborted.cancel()
    await aborted.value

    // A real list transport checks cancellation as it waits for Home.
    // Only a refusal can affect the original choice after panel dismissal.
    for (replace, denied) in [(false, true), (true, true), (false, false)] {
      badge.enabled = true
      var finishList: CheckedContinuation<Void, Never>?
      let panel = Task { @MainActor in
        do {
          _ = try await badge.observingList { () async throws -> String? in
            await withCheckedContinuation { finishList = $0 }
            try Task.checkCancellation()
            return denied ? nil : "agenda"
          }
          preconditionFailure("A dismissed Calendar received a snapshot")
        } catch is CancellationError {} catch { preconditionFailure("Unexpected error") }
      }
      while finishList == nil { await Task.yield() }
      panel.cancel()
      if replace {
        badge.enabled = false
        badge.enabled = true
      }
      await receive(2)
      finishList!.resume()
      await panel.value
      let keep = replace || !denied
      precondition(badge.enabled == keep && badge.count == (keep ? 2 : nil))
      badge.enabled = false
    }

    // Files returns to focus and the first count is still in flight at
    // the next poll. Queue exactly one read, only in this visible visit.
    for outcome in ["due", "hidden", "denied", "cancelled", "replaced"] {
      let slow = CalendarDueCount()
      slow.enabled = true
      var reply: CheckedContinuation<Reply?, Never>?
      slow.refresh { await withCheckedContinuation { reply = $0 } }
      while reply == nil { await Task.yield() }
      var waiting = false
      var followups = 0
      let poll = Task { @MainActor in
        waiting = true
        await slow.refreshWhenReady {
          followups += 1
          return Reply(count: 3)
        }
      }
      while !waiting { await Task.yield() }
      precondition(followups == 0)
      if outcome == "hidden" { slow.hide() }
      if outcome == "cancelled" { poll.cancel() }
      if outcome == "replaced" {
        slow.enabled = false
        slow.enabled = true
      }
      reply!.resume(returning: outcome == "denied" ? nil : Reply(count: 0))
      await poll.value
      await slow.pending?.value
      precondition(followups == (outcome == "due" ? 1 : 0))
      precondition(slow.count == (outcome == "due" ? 3 : nil))
      precondition(slow.enabled == (outcome != "denied"))
      slow.enabled = false
    }

    let lifetime = Duration.milliseconds(100)
    let expiring = CalendarDueCount(lifetime: lifetime)
    expiring.enabled = true
    expiring.refresh { Reply(count: 2) }
    await expiring.pending?.value
    precondition(expiring.count == 2)
    expiring.refresh {
      // Hold the response past its own deadline. A busy main actor may
      // resume this task before it runs the previous badge's expiry task.
      let limit = ContinuousClock.now.advanced(by: .seconds(2))
      try await Task.sleep(for: lifetime)
      while expiring.count != nil && ContinuousClock.now < limit {
        await Task.yield()
      }
      precondition(expiring.count == nil)
      return Reply(count: 1)
    }
    await expiring.pending?.value
    // The delayed reply was already too old to display on arrival.
    precondition(expiring.enabled && expiring.count == nil)
    expiring.enabled = false
  }
}
