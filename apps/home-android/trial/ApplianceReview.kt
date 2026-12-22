package garden.crux.home

internal data class SharedLight(val id: String, val title: String, val state: String) {
    val available get() = state == "on" || state == "off"

    // "Study", "Study light" and "Study lamp" all sound like the same request.
    private val shortName = title.trim().lowercase().removeSuffix(" light").removeSuffix(" lamp")
    fun reviewable(lights: List<SharedLight>) = available && title != id && shortName.isNotBlank() &&
        lights.count { it.shortName == shortName } == 1
}

internal sealed interface ApplianceChange {
    data class Light(val device: SharedLight, val on: Boolean) : ApplianceChange
    data class Temperature(val device: SharedThermostat, val target: Double) : ApplianceChange
}

/** Resolve proposals against the displayed snapshot. Never take a device name
 * or a write operation from a proposal, or coerce "false" to a light action. */
internal fun reviewedAppliance(
    lights: List<SharedLight>, thermostats: List<SharedThermostat>,
    revision: String, field: (String) -> Any?
): ApplianceChange? {
    val id = field("id") as? String ?: return null
    val proposed = field("revision") as? String ?: return null
    if (revision.isBlank() || proposed != revision || id.isBlank()) return null
    if (lights.count { it.id == id } + thermostats.count { it.id == id } != 1) return null
    return when (field("kind")) {
        "light" -> {
            if (field("target") != null || field("unit") != null) return null
            val on = field("on") as? Boolean ?: return null
            val device = lights.singleOrNull { it.id == id && it.reviewable(lights) } ?: return null
            ApplianceChange.Light(device, on)
        }
        "temperature" -> {
            if (field("on") != null) return null
            val value = (field("target") as? Number)?.toDouble() ?: return null
            val thermostat = reviewedThermostat(thermostats, revision, proposed, id,
                field("unit") as? String, value) ?: return null
            ApplianceChange.Temperature(thermostat, value)
        }
        else -> null
    }
}
