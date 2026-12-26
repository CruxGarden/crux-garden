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
    precondition(partial.retryNames == ["Den"])
    precondition(snapshot([study], failed: failed).retryNames == nil)
    let unavailable = Lamp(id: den.id, name: den.name, state: "unavailable", failed: true)
    precondition(snapshot([unavailable], failed: failed).retryNames == nil)
    precondition(snapshot(both, failed: failed + failed).retryNames == nil)
    precondition(evening.receipt(snapshot(both, failed: failed + failed)) == nil)
    precondition(retry.receipt(snapshot(both, failed: [study.id], applied: 0)) == nil)
    // Both lamps failed Evening. A later manual switch failed on East, so
    // both rows remain unconfirmed but only West will be retried.
    let east = Lamp(id: "light.east", name: "Desk", state: "off", failed: true)
    let west = Lamp(id: "light.west", name: "desk", state: "off", failed: true)
    let all = [east, west, den]
    let mixed = snapshot(all, failed: [west.id])
    precondition(mixed.displayName(id: east.id, name: east.name) == east.id)
    precondition(mixed.retryNames == [west.id])
    // A delayed switch reply must not revive an old Evening retry for
    // East or claim a result from a replacement grant.
    let turnOff = ApplianceChange.light(east.id, false)
    let stale = snapshot(all, failed: [east.id, west.id], applied: 0)
    precondition(!stale.followsWrite(from: stale))
    precondition(turnOff.receipt(stale) == nil)
    let unrelated = snapshot(all, failed: [west.id], applied: 0, revision: "next")
    precondition(unrelated.followsWrite(from: stale))
    precondition(turnOff.receipt(unrelated)?.hasPrefix("Change unconfirmed") == true)
    precondition(unrelated.retryNames == [west.id])
    precondition(!snapshot(all, revision: "next", until: .max - 1).followsWrite(from: stale))
    precondition(!snapshot(all, revision: "").followsWrite(from: stale))
    precondition(turnOff.receipt(snapshot([west])) == nil)
    // A stalled write may explain one new revision, regardless of which
    // response arrives first. A late pre-write status is harmless.
    let lateStatus = ApplianceUpdate(stale.revision, writing: true)
    precondition(lateStatus.acceptsAdvance(unrelated.revision))
    precondition(lateStatus.acceptsStatus(stale.revision))
    precondition(lateStatus.acceptsStatus(unrelated.revision))
    precondition(!lateStatus.acceptsStatus("another-device"))
    let lateReceipt = ApplianceUpdate(stale.revision, writing: true)
    precondition(lateReceipt.acceptsStatus("another-device"))
    precondition(!lateReceipt.acceptsAdvance(unrelated.revision))
    let matching = ApplianceUpdate(stale.revision, writing: true)
    precondition(matching.acceptsStatus(unrelated.revision))
    precondition(matching.acceptsAdvance(unrelated.revision))
    precondition(!matching.acceptsAdvance(stale.revision))
    precondition(!matching.acceptsStatus(""))
    // Refresh can return the old Evening retry after a newer switch
    // retired it. Never restore that button from a conflicting result.
    let refreshed = snapshot(all, failed: [west.id], revision: "refresh")
    let switched = snapshot(all, revision: "switched-off")
    precondition(refreshed.retryNames == [west.id] && switched.retryNames == nil)
    let lateRefresh = ApplianceUpdate(stale.revision, writing: false)
    precondition(lateRefresh.acceptsStatus(switched.revision))
    precondition(!lateRefresh.acceptsAdvance(refreshed.revision))
    let checkedRefresh = ApplianceUpdate(stale.revision, writing: false)
    precondition(checkedRefresh.acceptsStatus(stale.revision))
    precondition(checkedRefresh.acceptsAdvance(refreshed.revision))
    precondition(checkedRefresh.acceptsStatus(refreshed.revision))
    precondition(!checkedRefresh.acceptsStatus(switched.revision))
    // An otherwise retryable West row cannot become the next button after
    // an East-only request. The entire result must match the reviewed IDs.
    let wrongLamp = snapshot(all, failed: [west.id], applied: 0)
    precondition(wrongLamp.retryNames == [west.id])
    precondition(ApplianceChange.evening([east.id]).receipt(wrongLamp) == nil)
    precondition(ApplianceChange.retry([east.id]).receipt(wrongLamp) == nil)
    precondition(ApplianceChange.retry([west.id]).receipt(wrongLamp) == "0 verified. 1 unconfirmed.")
    let offline = snapshot([study, unavailable], failed: failed)
    precondition(evening.receipt(offline) == "1 verified. 1 unconfirmed." && offline.retryNames == nil)
    precondition(snapshot(all, failed: [den.id, east.id]).retryNames == ["Den", east.id])
    precondition(snapshot(all).retryNames == nil)
    precondition(snapshot([east, west, west], failed: [west.id]).retryNames == nil)
    precondition(snapshot([east, unavailable], failed: [east.id, den.id]).retryNames == nil)
    precondition(snapshot(both, failed: [study.id]).retryNames == nil)
    let alias = Lamp(id: "light.other", name: "light.east", state: "off", failed: true)
    precondition(snapshot(all + [alias], failed: [alias.id]).retryNames == [alias.id])
    precondition(evening.receipt(snapshot(both, failed: failed, applied: 2)) == nil)
    precondition(evening.receipt(snapshot(both, failed: [study.id])) == nil)
    precondition(retry.receipt(snapshot(both)) == nil)
    let off = Lamp(id: den.id, name: den.name, state: "off", failed: false)
    precondition(retry.receipt(snapshot([off])) == nil)
    let on = Lamp(id: den.id, name: den.name, state: "on", failed: false)
    precondition(retry.receipt(snapshot([on])) == "1 verified. 0 unconfirmed.")
    precondition(retry.receipt(snapshot([on, on])) == nil)
    let proposal = ApplianceReview(kind: .light, id: study.id, revision: "reviewed",
                                   on: false, unit: nil, target: nil)
    precondition(proposal.match(partial) != nil)
    precondition(proposal.match(snapshot(both, revision: "new")) == nil)
    precondition(proposal.match(snapshot(both, until: 1)) == nil)
    func hall(_ unit: String, target: Double? = 21, min: Double = 5, max: Double = 30,
              step: Double = 0.5, adjustable: Bool = true) -> SharedDevices {
      let zone = SharedDevices.Thermostat(id: "climate.hall", name: "Hall", state: "heat", unit: unit,
                                         current: 20, target: target, min: min, max: max, step: step,
                                         adjustable: adjustable, failed: false)
      return SharedDevices(revision: "reviewed", until: .max, connected: true, lights: [],
                           thermostats: [zone], failedIds: [], applied: 1)
    }
    // A reported value between steps is an observation, never a proposed
    // setpoint. The first tap chooses the next permitted value in its direction.
    let heating = hall("°C", target: 20.3)
    let between = heating.thermostats[0]
    let hallLamp = Lamp(id: "light.hall", name: "Hall", state: "off", failed: true)
    let sharedRoom = SharedDevices(revision: "reviewed", until: .max, connected: true,
      lights: [hallLamp], thermostats: [between], failedIds: [hallLamp.id], applied: 0)
    precondition(sharedRoom.displayName(id: between.id, name: between.name) == "climate.hall")
    precondition(sharedRoom.retryNames == [hallLamp.id])
    // A shared room name is unique among lamps. Confirmation must identify
    // the same device as the controls and the Evening retry.
    let ask = ApplianceReview(kind: .light, id: hallLamp.id, revision: "reviewed",
                              on: true, unit: nil, target: nil)
    let confirmation = ask.match(sharedRoom)!
    precondition(sharedRoom.example == "Turn on the Hall light.")
    precondition(confirmation.question == "Turn light.hall on?" && confirmation.label == "Confirm light.hall On")
    precondition(confirmation.change.packet["id"] as? String == hallLamp.id)
    let observed = Lamp(id: hallLamp.id, name: hallLamp.name, state: "on", failed: false)
    precondition(confirmation.change.receipt(snapshot([study, observed])) == "Light verified on.")
    precondition(confirmation.change.receipt(snapshot([study, hallLamp]))?.hasPrefix("Change unconfirmed") == true)
    let other = Lamp(id: "light.entry", name: "Hall lamp", state: "off", failed: false)
    let ambiguous = snapshot([hallLamp, other])
    precondition(!ambiguous.canAsk && ask.match(ambiguous) == nil)
    precondition(!snapshot([unavailable]).canAsk)
    let unnamed = Lamp(id: hallLamp.id, name: hallLamp.id, state: "off", failed: false)
    precondition(ask.match(snapshot([unnamed])) == nil)
    precondition(between.editable && !between.permits(20.3))
    precondition(between.adjacentTarget(from: 20.3, raising: false) == 20)
    precondition(between.adjacentTarget(from: 20.3, raising: true) == 20.5)
    for input in ["21.5", "21,5", "٢١٫٥", "۲۱٫۵", "२१.५"] {
      precondition(between.manualTarget(input) == 21.5)
    }
    for input in ["", "٢١٫٢", "٣١", "21,5.0", "2e1", "2x1", "21 °C", "٢١٬٥", "٢٫٥"] {
      precondition(between.manualTarget(input) == nil)
    }
    precondition(hall("°C", min: -10).thermostats[0].manualTarget("−٢٫٥") == -2.5)
    func review(_ target: Double, revision: String = "reviewed") -> ApplianceReview {
      ApplianceReview(kind: .temperature, id: between.id, revision: revision,
                      on: nil, unit: "°C", target: target)
    }
    precondition(review(20.3).match(heating) == nil)
    precondition(review(20.5, revision: "replaced").match(heating) == nil)
    let halfStep = review(20.5).match(heating)!
    precondition(halfStep.change.packet["target"] as? Double == 20.5)
    precondition(halfStep.current == "Current target " + between.reading(20.3))
    precondition(halfStep.question == "Set Hall to " + between.reading(20.5) + "?")
    let fahrenheit = hall("°F", target: 68, min: 60, max: 80)
    let warm = ApplianceReview(kind: .temperature, id: between.id, revision: "reviewed",
      on: nil, unit: "°F", target: 70).match(fahrenheit)!
    precondition(warm.current == "Current target 68°F" && warm.question == "Set Hall to 70°F?")
    precondition(review(20.5).match(hall("°F", target: 20.3)) == nil)
    let zoneReview = review(20.5).match(sharedRoom)!
    precondition(zoneReview.question.contains(between.id) && zoneReview.label.contains(between.id))

    let tenths = hall("°C", target: 20, min: 20, max: 20.3, step: 0.1).thermostats[0]
    var draft = 20.0
    for expected in [20.1, 20.2, 20.3] {
      draft = tenths.adjacentTarget(from: draft, raising: true)!
      precondition(draft == expected && tenths.permits(draft))
    }
    precondition(tenths.adjacentTarget(from: draft, raising: true) == nil)
    for expected in [20.2, 20.1, 20.0] {
      draft = tenths.adjacentTarget(from: draft, raising: false)!
      precondition(draft == expected && tenths.permits(draft))
    }
    precondition(tenths.adjacentTarget(from: draft, raising: false) == nil)
    let fine = hall("°F", target: 65.01, min: 65, max: 65.02, step: 0.01).thermostats[0]
    precondition(fine.adjacentTarget(from: 65.01, raising: true) == 65.02)
    let precise = hall("°C", target: 20, min: 20, max: 21, step: 0.0005).thermostats[0]
    precondition(precise.manualTarget("20,0005") == 20.0005)
    precondition(precise.reading(20.0005) != precise.reading(20))
    let offset = hall("°F", target: 70, min: 65.25, max: 70, step: 0.5).thermostats[0]
    precondition(offset.adjacentTarget(from: 70, raising: false) == 69.75)
    precondition(offset.adjacentTarget(from: 70, raising: true) == nil)
    for unavailable in [
      hall("°C", target: nil), hall("°C", target: 31), hall("°C", step: 0),
      hall("°C", step: 26), hall("°C", adjustable: false), hall("°K"),
    ] {
      let zone = unavailable.thermostats[0]
      precondition(zone.manualTarget("21") == nil)
      precondition(!zone.editable && zone.adjacentTarget(from: 21, raising: true) == nil)
      precondition(review(21).match(unavailable) == nil)
    }

    let heat = ApplianceChange.temperature("climate.hall", 21, "°C")
    let set70 = ApplianceChange.temperature("climate.hall", 70, "°F")
    precondition(set70.receipt(hall("°F", target: 70, min: 60, max: 80)) == "Target verified at 70°F.")
    precondition(set70.receipt(hall("°F", target: 68, min: 60, max: 80))?.hasPrefix("Change unconfirmed") == true)
    precondition(heat.receipt(hall("°C"))?.hasPrefix("Target verified") == true)
    precondition(heat.receipt(hall("°C", target: 20.5))?.hasPrefix("Change unconfirmed") == true)
    let repeated = SharedDevices(revision: "seen", until: .max, connected: true,
      lights: [study, study], thermostats: hall("°C").thermostats + hall("°C", target: 20.5).thermostats,
      failedIds: [], applied: 1)
    precondition(heat.receipt(repeated) == nil)
    precondition(ApplianceChange.light(study.id, true).receipt(repeated) == nil)
    let unsupported = ApplianceChange.temperature("climate.hall", 21, "°K")
    precondition(unsupported.receipt(hall("°K"))?.hasPrefix("Change unconfirmed") == true)
    precondition(heat.receipt(hall("°F"))?.hasPrefix("Change unconfirmed") == true)
    precondition(heat.receipt(partial)?.hasPrefix("Change unconfirmed") == true)

    let labels = [confirmation.change.packet["id"] as! String, sharedRoom.retryNames!.first!,
                  sharedRoom.displayName(id: between.id, name: between.name),
                  String(ask.match(ambiguous) != nil)]
    print("HOUSEHOLD " + labels.joined(separator: "\t"))
  }
}
