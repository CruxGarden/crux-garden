package garden.crux.home

/** Build the confirmation from the exact seconds we will send, never a separate server label. */
internal fun reviewedSeconds(raw: Any?): Int? {
    val duration = (raw as? Number)?.toDouble() ?: return null
    return duration.toInt().takeIf { it in 1..86400 && it.toDouble() == duration }
}

internal fun timerDuration(seconds: Int): String {
    val parts = mutableListOf<String>()
    fun add(n: Int, unit: String) {
        if (n > 0) parts.add("$n $unit" + if (n == 1) "" else "s")
    }
    add(seconds / 3600, "hour")
    add(seconds / 60 % 60, "minute")
    add(seconds % 60, "second")
    return parts.joinToString(" ")
}
