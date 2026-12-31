package garden.crux.home

fun main() {
    val session = PlaybackPositions()
    fun open(id: String, revision: String) = session.open(id, revision) / 1000
    fun close(id: String, revision: String, seconds: Int) =
        session.close(id, revision, seconds * 1000, 60000)

    check(open("song", "one") == 0)
    close("song", "one", 12)
    check(open("film", "one") == 0)
    close("film", "one", 15)
    val resumed = open("song", "one")
    check(PlaybackPositions().open("song", "one") == 0)
    val changed = open("song", "two")
    close("song", "one", 30) // late close from an obsolete reader
    check(open("song", "two") == 0)
    close("song", "two", 12)
    close("song", "two", 60)
    val finished = open("song", "two")
    close("song", "two", 12)
    session.clear()
    close("song", "two", 24)
    val revoked = open("song", "two")

    for (index in 0..32) {
        open("$index", "two")
        close("$index", "two", 10)
    }
    check(open("0", "two") == 0 && open("1", "two") == 10)
    close("1", "two", 0)
    check(open("1", "two") == 0)
    val observed = listOf(resumed, changed, finished, revoked)
    check(observed == listOf(12, 0, 0, 0))
    println("PLAYBACK_POSITIONS " + observed.joinToString(",", "[", "]"))
}
