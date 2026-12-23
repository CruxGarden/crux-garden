package garden.crux.home

// Compile with trial/{Appliance,Thermostat}Review.kt. No Android runtime required.
fun main() {
    val study = SharedLight("light.study", "Study", "on")
    val den = SharedLight("light.den", "Den", "off", failed = true)
    val lights = listOf(study, den)
    val selected = lights.map { it.id }
    val retry = listOf(den.id)
    check(verifiedEvening(selected, lights, retry, 1))
    check(canRetryEvening(retry, lights))
    check(!canRetryEvening(retry, listOf(study)))
    check(!canRetryEvening(retry, listOf(den.copy(state = "unavailable"))))
    check(!canRetryEvening(retry + retry, lights))
    check(!verifiedEvening(selected, lights, retry, 2))
    check(!verifiedEvening(selected, lights, listOf(study.id), 1))
    check(!verifiedEvening(retry, lights, emptyList(), 1))
    check(!verifiedEvening(retry, listOf(den.copy(failed = false)), emptyList(), 1))
    val success = den.copy(failed = false, state = "on")
    check(verifiedEvening(retry, listOf(success), emptyList(), 1))
    check(!verifiedEvening(retry, listOf(success, success), emptyList(), 1))
    val proposal = mapOf("kind" to "light", "id" to study.id, "on" to false, "revision" to "reviewed")
    check(reviewedAppliance(lights, emptyList(), "reviewed", proposal::get) == ApplianceChange.Light(study, false))
    check(reviewedAppliance(lights, emptyList(), "replaced", proposal::get) == null)
    val hall = SharedThermostat("climate.hall", "Hall", "°C", "heat", 5.0, 30.0, 0.5, 20.5, true)
    val heat = mapOf("kind" to "temperature", "id" to hall.id, "revision" to "reviewed",
        "unit" to "°C", "target" to 21.0)
    check(reviewedAppliance(lights, listOf(hall), "reviewed", heat::get) == ApplianceChange.Temperature(hall, 21.0))
    check(reviewedAppliance(lights, listOf(hall.copy(unit = "°F")), "reviewed", heat::get) == null)
    check(reviewedAppliance(lights, emptyList(), "reviewed", heat::get) == null)
}
