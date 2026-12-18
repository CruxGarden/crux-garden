import garden.crux.home.GardenLighting

fun main() {
    val rows = listOf(195, 1215).flatMap { minutes ->
        GardenLighting.entries.map { mode ->
            val label = mode.label.replace("\\", "\\\\").replace("\"", "\\\"")
            """[$minutes,"$label",${mode.hour(minutes / 60.0)}]"""
        }
    }
    println("HOME_LIGHTING $rows")
}
