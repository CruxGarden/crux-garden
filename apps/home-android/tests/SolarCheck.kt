package garden.crux.home

// Pass each solar.json row as hour:key to keep this test independent of Android's JSON runtime.
fun main(args: Array<String>) {
    val stops = args.map { SolarStop(it.substringBefore(':').toDouble(), it.substringAfter(':')) }
    fun sky(hour: Double, mode: GardenLighting = GardenLighting.LOCAL) = SolarBlend(stops, mode.hour(hour))
    for (mode in GardenLighting.entries.filter { it != GardenLighting.LOCAL }) {
        val held = sky(4.5, mode)
        val observed = if (held.fraction == 0.0) held.first else held.last
        check(observed == mode.key && (held.fraction == 1.0 || held.fraction == 0.0))
        check(mode.hour(4.5) == mode.hour(23.0))
    }
    val samples = listOf(1.5, 3.75, 5.125, 6.4375, 7.125, 12.5, 18.5625, 19.875, 21.25, 23.0).map { hour ->
        val value = sky(hour)
        """["${value.first}","${value.last}",${value.fraction}]"""
    }
    println("HOME_SOLAR $samples")
    val middle = sky(7.125)
    check(middle.first == "dawn" && middle.last == "day" && middle.fraction == 0.5)
    check(middle.rgb(0x513e49, 0x405942) == 0x494c46)
    check(middle.scene(floatArrayOf(1f,0f,0f,0f,1f,1f), floatArrayOf(0f,1f,0f,0f,1f,0f))
        .contentEquals(floatArrayOf(.5f,.5f,0f,0f,1f,.5f)))
    check(sky(6.4375).fraction == 0.15625)
    check(sky(23.0).first == "night" && sky(23.0).last == "midnight")
    check(sky(24.0).last == "midnight" && sky(24.0).fraction == 1.0)
    check(sky(0.0).first == "midnight" && sky(0.0).fraction == 0.0)
    check(sky(1.5).last == "night" && sky(1.5).fraction == 0.5)
}
