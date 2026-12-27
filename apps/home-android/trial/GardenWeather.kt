package garden.crux.home

import kotlin.math.abs
import kotlin.math.exp

internal enum class GardenWeather(val label: String, private val climate: FloatArray) {
    CLEAR("Clear", floatArrayOf(0f, 0f, 0f, 0f)),
    RAIN("Rain", floatArrayOf(1f, 0f, 0f, 0f)),
    STORM("Storm", floatArrayOf(0f, 1f, 0f, 0f)),
    SNOW("Snow", floatArrayOf(0f, 0f, 1f, 0f));

    // The GL thread owns current, including during a change midway through a fade.
    fun advance(current: FloatArray, seconds: Float, immediate: Boolean) {
        if (current.contentEquals(climate)) return
        val decay = if (immediate) 0f else exp(-6f * seconds)
        for (i in climate.indices) current[i] = climate[i] + (current[i] - climate[i]) * decay
        if (climate.indices.all { abs(current[it] - climate[it]) < .003f }) climate.copyInto(current)
    }
}
