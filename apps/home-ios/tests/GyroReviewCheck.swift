// Compile with trial/GyroReview.swift. No microphone, calendar or device required.
@main
struct GyroReviewCheck {
  static func main() {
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
  }
}
