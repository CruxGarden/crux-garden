// Compile with trial/GyroReview.swift. No microphone, calendar or device required.
import Foundation

@main
struct GyroReviewCheck {
  @MainActor static func main() async {
    var timer = GyroReview<Int>()
    let cancelled = timer.begin()
    timer.cancel()
    timer.finish(cancelled, with: 3600)
    precondition(timer.pending == nil && timer.offer == nil)

    let retry = timer.begin()
    timer.finish(cancelled, with: 120)
    precondition(timer.pending == retry && timer.offer == nil)
    timer.finish(retry, with: 3600)
    let displayed = timer.offer!
    timer.cancel()
    precondition(timer.confirm(displayed) == nil)

    let fresh = timer.begin()
    timer.finish(fresh, with: 3600)
    let current = timer.offer!
    precondition(timer.confirm(displayed) == nil)
    precondition(timer.confirm(current) == 3600)
    precondition(timer.confirm(current) == nil)

    var controls = GyroReview<String>()
    let light = controls.begin()
    controls.finish(light, with: "light.study")
    let first = controls.offer!
    let thermostat = controls.begin()
    controls.finish(thermostat, with: "climate.hall")
    precondition(controls.confirm(first) == nil)
    let second = controls.offer!
    controls.cancel()
    precondition(controls.confirm(second) == nil)
    let denied = controls.begin()
    controls.finish(denied, with: nil)
    precondition(controls.pending == nil && controls.offer == nil)

    // Permission reads may complete after their review or write has been
    // cancelled, replaced or interrupted. Only a current denial can clear it.
    let probe = PendingAccessCheck()
    let original = Task<Void, Never> { try? await Task.sleep(for: .seconds(30)) }
    let replacement = Task<Void, Never> { try? await Task.sleep(for: .seconds(30)) }
    defer { original.cancel(); replacement.cancel() }
    var pending: Task<Void, Never>? = original
    var denials = 0
    func run(throughCompletion: Bool = false, _ read: @escaping () async throws -> Bool) async {
      probe.check(during: original, current: { pending }, throughCompletion: throughCompletion,
                  allowed: read) { denials += 1 }
      await probe.task?.value
      precondition(probe.task == nil)
    }
    await run { true }
    await run { throw URLError(.timedOut) }
    await run { probe.cancel(); return false }
    await run { pending = replacement; return false }
    precondition(denials == 0 && !original.isCancelled && !replacement.isCancelled)
    pending = original
    await run { false }
    precondition(denials == 1)
    // Only Calendar retains a probe across completion. Replacing or cancelling
    // the request must still retire it, even if nothing else is pending.
    await run { pending = nil; return false }
    pending = original
    await run(throughCompletion: true) { pending = replacement; return false }
    pending = original
    await run(throughCompletion: true) { pending = nil; probe.cancel(); return false }
    precondition(denials == 1)
    pending = original
    await run(throughCompletion: true) { pending = nil; return false }
    precondition(denials == 2)
    pending = original
    await run(throughCompletion: true) { original.cancel(); return false }
    precondition(denials == 2)
  }
}
