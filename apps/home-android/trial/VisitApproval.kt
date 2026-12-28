package garden.crux.home

/** Main-thread handoff between the private call dialog and the Android
 * permission screen. An old result cannot approve the next resource or visit. */
internal class VisitApproval {
    private companion object {
        // Activity request codes are 16 bits. The other trial codes are below 1000.
        var sequence = 1000
    }

    private var requested: Int? = null
    private var approved = false
    var foreground = true
        private set

    fun askAndroid(): Int {
        check(foreground && requested == null && !approved)
        check(sequence < 65535)
        return (++sequence).also { requested = it }
    }

    fun result(code: Int, granted: Boolean): Boolean {
        if (requested != code) return false
        requested = null
        approved = granted
        return true
    }

    fun alreadyGranted() {
        check(foreground && requested == null)
        approved = true
    }

    // A system permission overlay can itself pause the Activity. Defer
    // further prompts and grants until resumed. onStop ends the visit.
    fun pause(): Boolean {
        foreground = false
        return requested != null
    }

    fun resume() { foreground = true }

    fun take(): Boolean {
        if (!foreground || !approved) return false
        approved = false
        return true
    }

    fun cancel() {
        requested = null
        approved = false
    }
}
