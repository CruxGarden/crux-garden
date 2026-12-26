package garden.crux.home

import kotlin.math.abs

internal data class SharedLight(
    val id: String, val title: String, val state: String, val failed: Boolean = false,
    val name: String = title
) {
    val available get() = state == "on" || state == "off"

    // "Study", "Study light" and "Study lamp" all sound like the same request.
    // A thermostat with the same name changes the displayed title, but
    // Home resolves a light request against lamp names alone.
    private val key = name.trim().lowercase()
    private val shortName = when (key.substringAfterLast(' ')) {
        "light", "lamp" -> key.substringBeforeLast(' ', "")
        else -> key
    }
    fun reviewable(lights: List<SharedLight>) = available && shortName.isNotBlank() &&
        lights.none { it.id == key } &&
        lights.count { it.shortName == shortName } == 1
}

// Use one label for the controls and the retry list. A friendly name
// that matches a different device's ID is also ambiguous.
internal fun applianceTitles(devices: List<Pair<String, String>>): Map<String, String> =
    devices.associate { (id, name) ->
        val title = name.trim()
        val key = title.lowercase()
        val ambiguous = devices.any { (other, label) ->
            other != id && (other == key || label.trim().lowercase() == key)
        }
        id to if (title.isEmpty() || ambiguous) id else title
    }

// A single switch can be unconfirmed too. Home retries only the grant's
// Evening failures, and the entire set must still be available.
internal fun eveningRetryNames(ids: List<String>, lamps: List<SharedLight>): List<String>? {
    if (ids.size !in 1..16 || ids.toSet().size != ids.size) return null
    return ids.map { id ->
        val lamp = lamps.singleOrNull { it.id == id } ?: return null
        if (!lamp.failed || !lamp.available) return null
        lamp.title
    }
}

// A null receipt discards the snapshot, including all its retry controls.
internal fun eveningReceipt(ids: List<String>, lamps: List<SharedLight>, failed: List<String>, applied: Int): String? {
    if (ids.size !in 1..16 || ids.toSet().size != ids.size || failed.toSet().size != failed.size ||
        !ids.containsAll(failed) || applied != ids.size - failed.size) return null
    for (id in ids) {
        val lamp = lamps.singleOrNull { it.id == id } ?: return null
        if (lamp.failed != (id in failed) || (!lamp.failed && lamp.state != "on")) return null
    }
    return "$applied verified. ${failed.size} unconfirmed."
}

// Every completed control request advances Home's revision, even if a
// lamp did not respond. A write never replaces or renews the grant.
internal fun followsWrite(reviewed: String, reviewedUntil: Long, revision: String, until: Long): Boolean =
    until == reviewedUntil && revision.isNotEmpty() && revision != reviewed

internal fun switchReceipt(id: String, on: Boolean, lamps: List<SharedLight>, failed: List<String>, applied: Int): String? {
    // Even an unconfirmed individual switch retires its Evening retry.
    if (id in failed) return null
    val lamp = lamps.singleOrNull { it.id == id } ?: return null
    return if (applied == 1 && !lamp.failed && lamp.state == (if (on) "on" else "off"))
        "Change verified." else "Change unconfirmed. Refresh to check."
}

internal fun verifiedTemperature(id: String, target: Double, unit: String?,
                                 zones: List<SharedThermostat>, applied: Int): Boolean {
    val zone = zones.singleOrNull { it.id == id } ?: return false
    return applied == 1 && !zone.failed && (unit == "°C" || unit == "°F") && zone.unit == unit &&
        abs(zone.target - target) < 1e-7
}

internal sealed interface ApplianceChange {
    data class Light(val device: SharedLight, val on: Boolean) : ApplianceChange
    data class Temperature(val device: SharedThermostat, val target: Double) : ApplianceChange {
        val question get() = "Set ${device.title} to ${device.reading(target)}?"
        val current get() = "Current target ${device.reading(device.target)}"
    }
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
