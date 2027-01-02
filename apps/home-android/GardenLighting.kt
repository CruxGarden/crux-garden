package garden.crux.home

import kotlin.math.roundToInt

enum class GardenLighting(val label: String, private val preset: Double?) {
    LOCAL("Local time", null),
    DAWN("Dawn", 5.75),
    DAY("Daylight", 12.5),
    TWILIGHT("Twilight", 19.25),
    EVENING("Evening", 20.5),
    NIGHT("Night", 22.0),
    MIDNIGHT("Midnight", 0.0);

    val key get() = name.lowercase()
    fun hour(localHour: Double): Double = preset ?: localHour
}

internal data class SolarStop(val hour: Double, val key: String)

/** Share one eased fraction between the scene and the weather-adjusted sRGB surfaces. */
internal class SolarBlend(stops: List<SolarStop>, hour: Double) {
    val first: String
    val last: String
    val fraction: Double

    init {
        val index = (1 until stops.size).first { hour <= stops[it].hour }
        val a = stops[index - 1]
        val b = stops[index]
        first = a.key
        last = b.key
        val u = (hour - a.hour) / (b.hour - a.hour)
        fraction = u * u * (3 - 2 * u)
    }

    fun scene(a: FloatArray, b: FloatArray) = if (fraction == 1.0) b else FloatArray(a.size) {
        a[it] + (b[it] - a[it]) * fraction.toFloat()
    }

    fun rgb(a: Int, b: Int): Int {
        var result = 0
        for (shift in 16 downTo 0 step 8) {
            val start = (a shr shift) and 255
            val end = (b shr shift) and 255
            result = result or ((start + (end - start) * fraction).roundToInt() shl shift)
        }
        return result
    }
}
