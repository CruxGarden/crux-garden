package garden.crux.home

// Compile with trial/{Appliance,Thermostat}Review.kt. No Android runtime required.
fun main() {
    val study = SharedLight("light.study", "Study", "on")
    val den = SharedLight("light.den", "Den", "off", failed = true)
    val lights = listOf(study, den)
    val selected = lights.map { it.id }
    val retry = listOf(den.id)
    check(eveningReceipt(selected, lights, retry, 1) == "1 verified. 1 unconfirmed.")
    check(eveningRetryNames(retry, lights) == listOf("Den"))
    check(eveningRetryNames(retry, listOf(study)) == null)
    check(eveningRetryNames(retry, listOf(den.copy(state = "unavailable"))) == null)
    check(eveningRetryNames(retry + retry, lights) == null)
    // A failed manual switch on East supersedes its Evening failure. Both
    // lamps remain unconfirmed but only West is still a retry target.
    val names = applianceTitles(listOf("light.east" to "Desk", "light.west" to "desk",
        "light.other" to "light.east", "light.den" to "Den"))
    val east = SharedLight("light.east", names.getValue("light.east"), "off", failed = true)
    val west = SharedLight("light.west", names.getValue("light.west"), "off", failed = true)
    val all = listOf(east, west, den)
    check(east.title == east.id && names["light.other"] == "light.other" && names[den.id] == "Den")
    check(eveningRetryNames(listOf(west.id), all) == listOf(west.id))
    // A delayed switch reply must not revive an old Evening retry for
    // East or claim a result from a replacement grant.
    check(!followsWrite("reviewed", 1000, "reviewed", 1000))
    check(!followsWrite("reviewed", 1000, "next", 2000))
    check(!followsWrite("reviewed", 1000, "", 1000))
    check(followsWrite("reviewed", 1000, "next", 1000))
    check(switchReceipt(east.id, false, all, listOf(east.id, west.id), 0) == null)
    check(switchReceipt(east.id, false, all, listOf(west.id), 0) == "Change unconfirmed. Refresh to check.")
    check(switchReceipt(east.id, false, listOf(west), emptyList(), 1) == null)
    // An otherwise retryable West row cannot become the next button after
    // an East-only scene or retry. Requiring the reviewed IDs still permits
    // a complete failure and a partial success with an offline lamp.
    check(eveningReceipt(listOf(east.id), all, listOf(west.id), 0) == null)
    check(eveningReceipt(listOf(west.id), all, listOf(west.id), 0) == "0 verified. 1 unconfirmed.")
    val offline = listOf(study, den.copy(state = "unavailable"))
    check(eveningReceipt(selected, offline, retry, 1) == "1 verified. 1 unconfirmed.")
    check(eveningRetryNames(retry, offline) == null)
    check(eveningRetryNames(listOf(den.id, east.id), all) == listOf("Den", east.id))
    check(eveningRetryNames(emptyList(), all) == null)
    check(eveningRetryNames(listOf(west.id), all + west) == null)
    check(eveningRetryNames(listOf(east.id, den.id), listOf(east, den.copy(state = "unknown"))) == null)
    check(eveningRetryNames(listOf(study.id), lights) == null)
    check(eveningReceipt(selected, lights, retry, 2) == null)
    check(eveningReceipt(selected, lights, listOf(study.id), 1) == null)
    check(eveningReceipt(retry, lights, emptyList(), 1) == null)
    check(eveningReceipt(retry, listOf(den.copy(failed = false)), emptyList(), 1) == null)
    val success = den.copy(failed = false, state = "on")
    check(eveningReceipt(retry, listOf(success), emptyList(), 1) == "1 verified. 0 unconfirmed.")
    check(eveningReceipt(retry, listOf(success, success), emptyList(), 1) == null)
    check(eveningReceipt(selected, lights, retry + retry, 1) == null)
    check(eveningReceipt(retry, lights, listOf(study.id), 0) == null)
    check(switchReceipt(study.id, true, lights, retry, 1) == "Change verified.")
    check(switchReceipt(study.id, true, lights + study.copy(state = "off"), retry, 1) == null)
    check(switchReceipt(den.id, false, lights, emptyList(), 1) == "Change unconfirmed. Refresh to check.")
    val proposal = mapOf("kind" to "light", "id" to study.id, "on" to false, "revision" to "reviewed")
    check(reviewedAppliance(lights, emptyList(), "reviewed", proposal::get) == ApplianceChange.Light(study, false))
    check(reviewedAppliance(lights, emptyList(), "replaced", proposal::get) == null)
    val hall = SharedThermostat("climate.hall", "Hall", "°C", "heat", 5.0, 30.0, 0.5, 20.5, true)
    fun confirmed(vararg zones: SharedThermostat, unit: String? = "°C", applied: Int = 1) =
        verifiedTemperature(hall.id, 20.5, unit, zones.toList(), applied)
    check(confirmed(hall))
    val fahrenheit = hall.copy(unit = "°F", min = 60.0, max = 80.0, target = 70.0)
    check(verifiedTemperature(hall.id, 70.0, "°F", listOf(fahrenheit), 1))
    check(!verifiedTemperature(hall.id, 70.0, "°F", listOf(fahrenheit.copy(target = 68.0)), 1))
    check(!confirmed(hall, applied = 0))
    check(!confirmed(hall, hall.copy(target = 22.0)))
    check(!confirmed(hall.copy(target = 22.0)))
    check(!confirmed(hall.copy(unit = "°F")))
    check(!confirmed(hall.copy(unit = "°K"), unit = "°K"))
    check(!confirmed(hall.copy(failed = true)))
    check(!confirmed(hall.copy(target = Double.NaN)))
    check(!confirmed(hall, unit = null))
    for (input in listOf("21.5", "21,5", "٢١٫٥", "۲۱٫۵", "२१.५")) {
        check(hall.manualTarget(input) == 21.5) { "Expected a target of 21.5 for $input" }
    }
    for (input in listOf("", "٢١٫٢", "٣١", "21,5.0", "2e1", "2x1", "21 °C", "٢١٬٥")) {
        check(hall.manualTarget(input) == null) { "Unexpected target for $input" }
    }
    check(hall.copy(adjustable = false).manualTarget("٢١٫٥") == null)
    check(hall.copy(min = -10.0).manualTarget("−٢٫٥") == -2.5)
    check(hall.manualTarget("٢٫٥") == null) // Never drop the separator and send 25.
    val room = applianceTitles(listOf("light.hall" to "Hall", hall.id to hall.title))
    check(room[hall.id] == hall.id && room["light.hall"] == "light.hall")
    // A shared room name is unique among lamps. Use Home's lamp name to
    // resolve the request and the same exact label as the Evening retry.
    val hallLamp = SharedLight("light.hall", room.getValue("light.hall"), "off", failed = true, name = "Hall")
    val roomLights = listOf(hallLamp)
    val roomZones = listOf(hall.copy(title = room.getValue(hall.id)))
    val ask = proposal + mapOf("id" to hallLamp.id, "on" to true)
    val change = reviewedAppliance(roomLights, roomZones, "reviewed", ask::get) as ApplianceChange.Light
    check(change.device.title == hallLamp.id && change.on)
    check(eveningRetryNames(listOf(hallLamp.id), roomLights) == listOf(change.device.title))
    val observed = hallLamp.copy(state = "on", failed = false)
    check(switchReceipt(change.device.id, change.on, listOf(study, observed), emptyList(), 1) == "Change verified.")
    check(switchReceipt(change.device.id, change.on, listOf(study, hallLamp), emptyList(), 1) ==
        "Change unconfirmed. Refresh to check.")
    val other = SharedLight("light.entry", "Hall lamp", "off")
    check(reviewedAppliance(roomLights + other, roomZones, "reviewed", ask::get) == null)
    for (invalid in listOf(hallLamp.copy(state = "unavailable"), hallLamp.copy(name = hallLamp.id)))
        check(reviewedAppliance(listOf(invalid), roomZones, "reviewed", ask::get) == null)
    val heat = mapOf("kind" to "temperature", "id" to hall.id, "revision" to "reviewed",
        "unit" to "°C", "target" to 21.0)
    check(reviewedAppliance(lights, listOf(hall), "reviewed", heat::get) == ApplianceChange.Temperature(hall, 21.0))
    check(reviewedAppliance(roomLights, roomZones, "reviewed", heat::get) ==
        ApplianceChange.Temperature(roomZones.single(), 21.0))
    check(reviewedAppliance(lights, listOf(hall.copy(unit = "°F")), "reviewed", heat::get) == null)
    check(reviewedAppliance(lights, emptyList(), "reviewed", heat::get) == null)

    // Home supplies a proposal. Only the reviewed device supplies the
    // current target, even when it is between allowed steps.
    fun review(device: SharedThermostat, target: Double, revision: String = "reviewed"): ApplianceChange.Temperature? {
        val reply = heat + mapOf("target" to target, "unit" to device.unit, "current" to 99)
        return reviewedAppliance(emptyList(), listOf(device), revision, reply::get) as? ApplianceChange.Temperature
    }
    val between = hall.copy(target = 20.3)
    val halfStep = checkNotNull(review(between, 20.5))
    check(halfStep.current == "Current target 20.3°C" && halfStep.question == "Set Hall to 20.5°C?")
    check(review(between, 20.3) == null)
    check(review(between, 20.5, "replaced") == null)
    check(review(between.copy(mode = "off"), 20.5) == null)
    val warm = checkNotNull(review(fahrenheit.copy(target = 68.0), 70.0))
    check(warm.current == "Current target 68°F" && warm.question == "Set Hall to 70°F?")

    val labels = listOf(change.device.id, eveningRetryNames(listOf(hallLamp.id), roomLights)!!.single(),
        roomZones.single().title, (reviewedAppliance(roomLights + other, roomZones, "reviewed", ask::get) != null).toString())
    println("HOUSEHOLD " + labels.joinToString("\t"))
}
