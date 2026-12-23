import Foundation

// Compile with trial/PairedSmartHome.swift on macOS. No simulator required.
@main
struct ApplianceCheck {
  static func main() {
    typealias Lamp = SharedDevices.Lamp
    let study = Lamp(id: "light.study", name: "Study", state: "on", failed: false)
    let den = Lamp(id: "light.den", name: "Den", state: "off", failed: true)
    func snapshot(_ lights: [Lamp], failed: [String] = [], applied: Int = 1,
                  revision: String = "reviewed", until: Int64 = .max) -> SharedDevices {
      SharedDevices(revision: revision, until: until, connected: true, lights: lights,
                    thermostats: [], failedIds: failed, applied: applied)
    }
    let both = [study, den]
    let failed = [den.id]
    let partial = snapshot(both, failed: failed)
    let evening = ApplianceChange.evening([study.id, den.id])
    let retry = ApplianceChange.retry(failed)
    precondition(retry.packet.keys.sorted() == ["op"])
    precondition(evening.receipt(partial) == "1 verified. 1 unconfirmed.")
    precondition(partial.canRetry)
    precondition(!snapshot([study], failed: failed).canRetry)
    let unavailable = Lamp(id: den.id, name: den.name, state: "unavailable", failed: true)
    precondition(!snapshot([unavailable], failed: failed).canRetry)
    precondition(!snapshot(both, failed: failed + failed).canRetry)
    precondition(evening.receipt(snapshot(both, failed: failed, applied: 2)).hasPrefix("Change unconfirmed"))
    precondition(evening.receipt(snapshot(both, failed: [study.id])).hasPrefix("Change unconfirmed"))
    precondition(retry.receipt(snapshot(both)).hasPrefix("Change unconfirmed"))
    let off = Lamp(id: den.id, name: den.name, state: "off", failed: false)
    precondition(retry.receipt(snapshot([off])).hasPrefix("Change unconfirmed"))
    let on = Lamp(id: den.id, name: den.name, state: "on", failed: false)
    precondition(retry.receipt(snapshot([on])) == "1 verified. 0 unconfirmed.")
    precondition(retry.receipt(snapshot([on, on])).hasPrefix("Change unconfirmed"))
    let proposal = ApplianceReview(kind: .light, id: study.id, revision: "reviewed",
                                   on: false, unit: nil, target: nil)
    precondition(proposal.match(partial) != nil)
    precondition(proposal.match(snapshot(both, revision: "new")) == nil)
    precondition(proposal.match(snapshot(both, until: 1)) == nil)
    func hall(_ unit: String) -> SharedDevices {
      let zone = SharedDevices.Thermostat(id: "climate.hall", name: "Hall", state: "heat", unit: unit,
                                         current: 20, target: 21, min: 5, max: 30, step: 0.5,
                                         adjustable: true, failed: false)
      return SharedDevices(revision: "reviewed", until: .max, connected: true, lights: [],
                           thermostats: [zone], failedIds: [], applied: 1)
    }
    let heat = ApplianceChange.temperature("climate.hall", 21, "°C")
    precondition(heat.receipt(hall("°C")).hasPrefix("Target verified"))
    precondition(heat.receipt(hall("°F")).hasPrefix("Change unconfirmed"))
    precondition(heat.receipt(partial).hasPrefix("Change unconfirmed"))
  }
}
