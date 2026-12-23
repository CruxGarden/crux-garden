package garden.crux.home

/** Main-thread state for one open visit. The owner is the live connection,
 * never a stored device identifier. No agenda entries pass through here. */
internal class FilesDueCount<Owner : Any>(private val onCalendarDenied: () -> Unit = {}) {
    class Read(val started: Long) {
        var current = true
            internal set
        internal var sameChoice = true
    }

    private class Choice<Owner>(val owner: Owner)
    private var optedIn: Choice<Owner>? = null
    private var reading: Read? = null
    private var nextRead = 0L
    private var expires = 0L
    var count = 0
        private set

    fun enabled(owner: Owner) = optedIn?.owner === owner

    fun choose(owner: Owner, show: Boolean) {
        forget()
        if (show) optedIn = Choice(owner)
    }

    // A Calendar panel can close while a list, review or edit is in flight.
    // A late refusal applies only to the choice that existed at submission.
    fun watchCalendar(owner: Owner): (Int?) -> Unit {
        val choice = optedIn
        return { status ->
            if ((status == 401 || status == 403) && choice?.owner === owner && choice === optedIn) {
                forget()
                onCalendarDenied()
            }
        }
    }

    fun forget() {
        reading?.sameChoice = false
        hide()
        optedIn = null
    }

    fun hide() {
        // Keep the slot occupied until the old network call actually returns.
        reading?.current = false
        count = 0
        nextRead = 0
    }

    fun poll(owner: Owner, now: Long): Read? {
        if (!enabled(owner)) {
            forget()
            return null
        }
        if (now >= expires) count = 0
        if (reading != null || now < nextRead) return null
        nextRead = now + 15_000
        return Read(now).also { reading = it }
    }

    fun delay(now: Long): Long? {
        val deadline = when {
            optedIn == null -> return null
            reading == null -> nextRead
            count > 0 -> expires
            else -> return null
        }
        return (deadline - now).coerceAtLeast(0)
    }

    fun finish(read: Read, now: Long, value: Any?, denied: Boolean = false) {
        if (reading !== read) return
        reading = null
        // Focus loss invalidates a count, but a denial still ends the
        // current opt-in unless the user has made a new choice.
        if (denied && read.sameChoice) return forget()
        if (!read.current) return
        // Allow five seconds for a routine refresh without flickering, but
        // never extend an old count's lifetime while waiting for Home.
        expires = read.started + 20_000
        count = if (now < expires && value is Int && value in 0..256) value else 0
    }
}
