package garden.crux.home

enum class GardenLighting(val label: String, private val preset: Double?) {
    LOCAL("Local time", null),
    DAWN("Dawn", 5.75),
    DAY("Daylight", 12.5),
    TWILIGHT("Twilight", 19.25),
    NIGHT("Night", 22.0),
    MIDNIGHT("Midnight", 0.0);

    fun hour(localHour: Double): Double = preset ?: localHour
}
