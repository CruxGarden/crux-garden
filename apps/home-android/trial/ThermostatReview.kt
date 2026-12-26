package garden.crux.home

import java.math.BigDecimal
import kotlin.math.abs
import kotlin.math.round

/** The same reviewed device limits apply to manual and Gyro proposals. */
internal data class SharedThermostat(
    val id: String, val title: String, val unit: String, val mode: String,
    val min: Double, val max: Double, val step: Double, val target: Double,
    val adjustable: Boolean, val failed: Boolean = false
) {
    // A reported target can sit between permitted steps. Show it unchanged.
    fun reading(value: Double): String =
        if (value.isFinite() && (unit == "°C" || unit == "°F"))
            BigDecimal.valueOf(value).stripTrailingZeros().toPlainString() + unit
        else "Unavailable"

    val editable get() = adjustable && unit in listOf("°C", "°F") && mode in listOf("heat", "cool") &&
        min.isFinite() && max.isFinite() && min < max && target in min..max &&
        step.isFinite() && step > 0 && step <= max - min

    fun allows(value: Double): Boolean {
        if (!editable || value !in min..max) return false
        val steps = (value - min) / step
        return steps.isFinite() && abs(steps - round(steps)) <= 1e-7
    }

    fun manualTarget(text: String): Double? {
        val number = buildString {
            for (ch in text) when (ch) {
                '.', ',', '٫' -> append('.')
                '-', '−' -> append('-')
                '+' -> append('+')
                else -> append(ch.digitToIntOrNull() ?: return null)
            }
        }
        return number.toDoubleOrNull()?.takeIf(::allows)
    }
}

internal fun reviewedThermostat(
    shown: List<SharedThermostat>, revision: String, proposedRevision: String?,
    id: String?, unit: String?, value: Double
): SharedThermostat? {
    if (revision.isEmpty() || revision != proposedRevision || id.isNullOrBlank()) return null
    val device = shown.singleOrNull { it.id == id } ?: return null
    return device.takeIf { it.unit == unit && it.allows(value) }
}
