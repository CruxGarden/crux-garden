import garden.crux.home.GardenWeather

fun main() {
    val current = FloatArray(4)
    val rows = (GardenWeather.entries + GardenWeather.CLEAR).map { choice ->
        val start = current.clone()
        val reduced = current.clone()
        choice.advance(reduced, 0f, true)
        repeat(30) { frame ->
            choice.advance(current, 1f / 30, false)
            if (frame == 0 && !start.contentEquals(reduced)) {
                check(!current.contentEquals(start) && !current.contentEquals(reduced))
            }
            check(current[3] == 0f)
        }
        check(current.contentEquals(reduced))
        """["${choice.label}",${current[0]},${current[1]},${current[2]}]"""
    }
    println(rows)
}
