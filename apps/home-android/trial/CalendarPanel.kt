package garden.crux.home

import android.app.*
import android.content.res.ColorStateList
import android.graphics.Typeface
import android.text.InputFilter
import android.text.SpannableString
import android.text.style.UnderlineSpan
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.*
import org.json.JSONObject
import java.text.DateFormat
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Date
import java.util.Locale
import kotlin.random.Random

/** A short-lived view of Home's calendar. Home owns the schedule, clock and separate grant. */
internal class CalendarPanel(
    host: Activity,
    owner: HomeLink,
    style: LightingStyle,
    close: () -> Unit,
    private val filesDue: FilesDueCount<HomeLink>,
    private var startWithGyro: Boolean = false
) : HouseholdPanel(host, owner, style, "Calendar", close) {
    private val ask = control("Ask Gyro") { askTimer() }
    private val newItem = control("New") { compose() }
    private val newTimer = control("Timer") { chooseTimer() }
    private enum class Timeline { UPCOMING, MONTH, HISTORY }
    private val upcoming = control("Upcoming") { show(Timeline.UPCOMING) }
    private val month = control("Month") { show(Timeline.MONTH) }
    private val history = control("History") { show(Timeline.HISTORY) }
    private val tabs = listOf(upcoming, month, history)
    private var timeline = Timeline.UPCOMING
    private var filtered = false
    private val dueOnly get() = filtered && timeline == Timeline.UPCOMING
    private val skippedOnly get() = filtered && timeline == Timeline.HISTORY
    private val timelineFilter = control("") {
        if (active && !writing && timeline != Timeline.MONTH && agenda != null) {
            filtered = !filtered
            render()
            list.setSelection(0)
        }
    }.apply { visibility = GONE }
    private val skippedHint = label(
        "Home skips these occurrences when they are more than a minute late. Only recent activity is kept.", 14
    ).apply { setTextColor(style.quiet); visibility = GONE }
    private var selectedDay = LocalDate.now()
    private val monthHeader = LinearLayout(host).apply { orientation = VERTICAL; visibility = GONE }
    private val countChoice = CheckBox(host).apply {
        text = "Show due count in Files"
        isSaveEnabled = false
        minHeight = dp(48)
        setTextColor(style.ink)
        buttonTintList = ColorStateList.valueOf(style.ink)
        style.control(this)
        setOnClickListener {
            if (active && !writing && timeline == Timeline.UPCOMING && agenda != null)
                filesDue.choose(owner, isChecked)
            updateCountChoice()
        }
    }
    private val countHeader = LinearLayout(host).apply {
        orientation = VERTICAL
        visibility = GONE
        addView(countChoice, full, wrap)
        addView(label("This visit only, while Files or Atlas is open.", 14).apply {
            setTextColor(style.quiet)
            setPadding(dp(8), dp(4), dp(8), dp(8))
        })
    }
    // Let the grid and the visit setting scroll away on short screens.
    private val list = ListView(host).apply {
        addHeaderView(monthHeader, null, false)
        addHeaderView(countHeader, null, false)
    }
    private val timerFace = Typeface.create(Typeface.DEFAULT, 500, false)
    private var agenda: JSONObject? = null
    // Keep the exact add or timer packet only for this visit. Require a fresh,
    // authorized snapshot before offering a manual retry.
    private var unconfirmed: CalendarRetry<JSONObject>? = null
    private val recovery = LinearLayout(host).apply { orientation = VERTICAL; visibility = GONE }
    private val inHistory get() = timeline == Timeline.HISTORY
    private var writing = false
    private var serial = 0
    private var drawnDay: LocalDate? = null
    private var drawnZone: ZoneId? = null
    private var poll: Runnable? = null
    private var scheduledRead: CalendarPoll? = null
    // Only advance visible labels locally. The owner decides when a timer is due.
    private val countdown = object : Runnable {
        override fun run() {
            if (!active || inHistory || agenda == null) return
            for (i in 0 until list.childCount) {
                if (list.firstVisiblePosition + i < list.headerViewsCount) continue
                val row = list.getChildAt(i) as LinearLayout
                val clock = row.getChildAt(2) as TextView
                (clock.tag as? Long)?.let { clock.text = remaining(it) }
            }
            postDelayed(this, 1000)
        }
    }
    private val dialogs = linkedSetOf<Dialog>()

    init {
        panel.addView(LinearLayout(host).apply {
            tabs.forEach { addView(it, weight()) }
        }, full, wrap)
        panel.addView(Space(host), full, dp(6))
        panel.addView(LinearLayout(host).apply {
            addView(newItem, weight())
            addView(newTimer, weight())
            addView(ask, weight())
        }, full, wrap)
        panel.addView(notice, full, wrap)
        panel.addView(recovery, full, wrap)
        panel.addView(timelineFilter, full, wrap)
        panel.addView(skippedHint, full, wrap)
        panel.addView(list, LayoutParams(full, 0, 1f))
        show(Timeline.UPCOMING)
    }

    // A failed deadline check can dismiss the timer confirmation before
    // Android delivers its focus events. Clear private rows immediately on
    // focus loss, but don't turn the delayed focus gain into a third read.
    // Keep only the static error message until the user chooses Refresh.
    private var readFailure: String? = null

    override fun refreshOnFocus() {
        val error = readFailure ?: return refreshData()
        controls()
        notice.text = error
    }

    override fun refreshData() {
        readFailure = null
        // A manual refresh can supersede an in-flight deadline read.
        // Recomputing from the phone's clock would drop the elapsed timer.
        request(scheduled = scheduledRead)
    }

    override val hasDialog get() = dialogs.any { it.isShowing }

    private fun showRecovery() {
        recovery.removeAllViews()
        recovery.visibility = GONE
        val retry = unconfirmed ?: return
        if (agenda == null || writing) return
        val seconds = retry.timerSeconds
        val message = if (seconds != null)
            "Check Calendar for a timer of ${timerDuration(seconds)}. If it wasn’t saved, retrying starts it now."
        else "Check Calendar for “${retry.title}” before retrying."
        recovery.addView(label(message).apply {
            if (seconds == null) {
                maxLines = 3
                ellipsize = android.text.TextUtils.TruncateAt.END
            }
        })
        recovery.addView(LinearLayout(host).apply {
            addView(control(if (seconds == null) "Retry save" else "Retry timer") {
                retry.request(unconfirmed, active && agenda != null && !writing)?.let {
                    request(it, resumeMonth = retry.fromMonth)
                }
            }, weight())
            addView(control("Clear retry") {
                if (unconfirmed === retry) {
                    unconfirmed = null
                    showRecovery()
                }
            }, weight())
        }, full, wrap)
        recovery.visibility = VISIBLE
    }

    // Destroy any cached row views and open pickers too, including on access loss mid-edit.
    private fun erase() {
        bindLocation()
        gyro.cancel()
        removeCallbacks(countdown)
        dialogs.toList().forEach { it.dismiss() }
        dialogs.clear()
        agenda = null
        scheduledRead = null
        unconfirmed = null
        showRecovery()
        timelineFilter.text = ""
        timelineFilter.stateDescription = null
        timelineFilter.visibility = GONE
        skippedHint.visibility = GONE
        selectedDay = LocalDate.now()
        monthHeader.removeAllViews()
        monthHeader.visibility = GONE
        list.onItemClickListener = null
        list.adapter = null
        show(Timeline.UPCOMING)
        notice.text = ""
        controls()
    }

    override fun clearData() {
        serial++
        accessCheck.cancel()
        cancelPoll()
        writing = false
        erase()
    }

    fun updateCountChoice() {
        val available = active && agenda != null && timeline == Timeline.UPCOMING
        countHeader.visibility = if (available) VISIBLE else GONE
        countChoice.isEnabled = available && !writing
        countChoice.isChecked = available && filesDue.enabled(owner)
        countChoice.isActivated = countChoice.isChecked
    }

    private fun controls() {
        updateCountChoice()
        refresh.isEnabled = active && !writing
        timelineFilter.isEnabled = active && !writing && agenda != null
        for (button in tabs + listOf(newItem, newTimer, ask)) {
            button.visibility = if (agenda == null) GONE else VISIBLE
            button.isEnabled = agenda != null && !writing
        }
        list.isEnabled = !writing
    }

    private fun cancelPoll() {
        poll?.let { removeCallbacks(it) }
        poll = null
    }

    private fun pendingDeadlines(): List<Long> {
        val items = agenda?.getJSONArray("items") ?: return emptyList()
        return (0 until items.length()).mapNotNull { i ->
            val item = items.getJSONObject(i)
            if (item.optBoolean("due")) null else item.getLong("at")
        }
    }

    private fun schedulePoll(requestStartedAt: Long, interrupted: CalendarPoll? = null) {
        if (!active || agenda == null) return
        val now = System.currentTimeMillis()
        // A Gyro review leaves the agenda unchanged. Restore any elapsed
        // deadline check even if the user cancels the timer proposal.
        val next = if (interrupted?.deadline != null && interrupted.deadline <= now)
            interrupted.copy(delay = 0)
        else calendarPoll(now, pendingDeadlines(), requestStartedAt)
        scheduledRead = next
        poll = Runnable { request(background = true, scheduled = next) }.also { postDelayed(it, next.delay) }
    }

    private fun request(
        input: JSONObject = JSONObject().put("op", "list"),
        background: Boolean = false,
        scheduled: CalendarPoll? = null,
        afterRejection: Boolean = false,
        resumeMonth: Boolean = false,
        retriedOpen: Boolean = false
    ) {
        if (!active || writing) return
        cancelPoll()
        val ticket = ++serial
        fun current() = active && serial == ticket && !host.isFinishing && !host.isDestroyed
        val op = input.getString("op")
        val grant = PendingGrant.Calendar()
        val upload = grant.uploadFor(op) { gyro.beginReview() }
        val preview = op == "reviewTimer"
        val mutation = upload != null && !preview
        val followMonth = timeline == Timeline.MONTH || resumeMonth
        val change = if (mutation && input.has("id") && input.has("occurrence") && input.has("revision"))
            CalendarChange(input.getLong("occurrence"), input.getLong("revision")) else null
        fun matches(data: JSONObject, receipt: Boolean): Boolean {
            if (change == null) return true
            val items = data.optJSONArray("items") ?: return false
            val id = input.getString("id")
            val row = (0 until items.length()).firstNotNullOfOrNull { index ->
                items.optJSONObject(index)?.takeIf { it.optString("id") == id }
            }
            return change.accepts(
                (row?.opt("occurrence") as? Number)?.toLong(),
                (row?.opt("revision") as? Number)?.toLong(),
                receipt
            )
        }
        writing = upload != null
        if (mutation) {
            unconfirmed = null
            showRecovery()
        }
        controls()
        if (preview) notice.text = "Reviewing with Home…"
        else if (writing) notice.text = "Saving…"
        else if (agenda == null) notice.text = "Checking Calendar…"
        val checkGrant = filesDue.watchCalendar(owner)
        val denied = (if (mutation) "Change unconfirmed. " else "") +
            "Allow Calendar for this phone in Devices on Home."
        fun deny() {
            clearData()
            readFailure = denied
            notice.text = denied
        }
        if (needsAccessCheck(upload, background, agenda != null)) {
            watchAccess(grant, { status ->
                checkGrant(status)
                // A reply can finish and retire its timer while this access
                // check is in flight. Only clear the matching request.
                if (current()) deny()
            }, upload, onSnapshot = { snapshot ->
                // A late check still belongs to this result until another
                // request starts. Refresh the list only, never retry a write.
                if (current() && agenda != null) {
                    val agrees = matches(snapshot, receipt = false)
                    if (!agrees && !writing) request(background = true)
                }
            }, denied = ::deny)
        }
        val requestStartedAt = System.currentTimeMillis()
        Thread {
            val result = runCatching {
                owner.call("/api/agenda", input, upload).also {
                    if (!preview) {
                        it.getJSONArray("items")
                        it.getJSONArray("history")
                        it.getJSONArray("due")
                    }
                }
            }
            host.runOnUiThread {
                checkGrant((result.exceptionOrNull() as? HomeLink.Failure)?.status)
                if (!current()) return@runOnUiThread
                // The worker can see a refusal before its UI callback runs.
                if (grant.refused || upload?.cancelled == true) return@runOnUiThread deny()
                accessCheck.cancel()
                writing = false
                if (preview && (result.isSuccess || (result.exceptionOrNull() as? HomeLink.Failure)?.status == 400)) {
                    controls()
                    schedulePoll(requestStartedAt, interrupted = scheduledRead)
                    val reply = result.getOrNull()
                    val seconds = reviewedSeconds(reply?.opt("seconds"))
                    bindLocation(reply?.takeIf { seconds != null })
                    if (seconds == null) notice.text = "Try a timer from 1 second to 24 hours, or use Timer."
                    else confirmTimer(seconds)
                    return@runOnUiThread
                }
                result.onSuccess {
                    if (!matches(it, receipt = true)) {
                        erase()
                        return@runOnUiThread request()
                    }
                    // Recreating the month grid during a tap can discard the click.
                    // Still check the grant every poll and redraw at local midnight.
                    val sameMonth = background && timeline == Timeline.MONTH &&
                        drawnZone == ZoneId.systemDefault() && drawnDay == LocalDate.now() &&
                        agenda?.getJSONArray("items")?.toString() == it.getJSONArray("items").toString()
                    bindLocation(it)
                    agenda = it
                    if (sameMonth) {
                        schedulePoll(requestStartedAt)
                        return@runOnUiThread
                    }
                    controls()
                    if (!background) showRecovery()
                    // Keep a due-only list focused through acknowledgement or snooze,
                    // even after the last item clears. New entries open in the full list.
                    val keepDue = dueOnly && op != "add" && op != "timer"
                    val delivery = if (mutation && followMonth) {
                        val items = it.getJSONArray("items")
                        deliveries(List(items.length()) { i -> items.getJSONObject(i) })
                            .savedDelivery(op, input.optString("id"),
                                if (op == "snooze") input.getLong("occurrence") else null,
                                it.optString("savedId"))
                    } else null
                    when {
                        delivery != null -> {
                            selectedDay = AgendaMonth(selectedDay).day(delivery)
                            if (timeline == Timeline.MONTH) render() else show(Timeline.MONTH)
                        }
                        mutation && !keepDue && (timeline != Timeline.MONTH || op == "timer") ->
                            show(Timeline.UPCOMING)
                        else -> render()
                    }
                    if (afterRejection) notice.text = "Home didn’t apply that change. ${notice.text}".trimEnd()
                    schedulePoll(requestStartedAt)
                    if (startWithGyro) {
                        startWithGyro = false
                        if (active && agenda != null && !writing) askTimer()
                    }
                }.onFailure { error ->
                    fun failed() {
                        val status = (error as? HomeLink.Failure)?.status
                        val retry = when {
                            status != null && status in 400..499 -> null
                            mutation -> CalendarRetry.capture(input, input::opt, fromMonth = followMonth)
                            else -> unconfirmed
                        }
                        // A task or reminder becoming due can invalidate the
                        // reviewed revision. Restore only the lost deadline read.
                        val refresh = scheduledRead?.refreshAfterRejectedChange(op, status, System.currentTimeMillis()) == true
                        erase()
                        unconfirmed = retry
                        if (refresh) return request(afterRejection = true)
                        notice.text = when (status) {
                            401, 403 -> denied
                            400, 409, 422 -> "The schedule may have changed. Refresh Calendar and check the details."
                            else -> if (mutation) "Save unconfirmed. Refresh Calendar before trying again."
                                    else "Home unavailable. Check your connection and refresh Calendar."
                        }
                        if (op == "list") readFailure = notice.text.toString()
                    }
                    fun mayRetry() = scheduled?.mayRetry(op, error, System.currentTimeMillis(), pendingDeadlines()) == true
                    // A lost first read can leave an empty panel with no poll
                    // scheduled. Only reissue a fresh list for this visible
                    // panel. Closing, losing access or refreshing cancels it.
                    if (op == "list" && agenda == null && scheduled == null && !background &&
                        !afterRejection && !retriedOpen && error.isReadInterruption()) {
                        poll = Runnable {
                            if (!current()) return@Runnable
                            poll = null
                            request(retriedOpen = true)
                        }.also { postDelayed(it, 750) }
                    } else if (scheduled != null && mayRetry()) {
                        // Keep the deadline if Gyro or Refresh interrupts this
                        // retry, without granting the replacement another retry.
                        val retryPoll = scheduled.retry()
                        scheduledRead = retryPoll
                        poll = Runnable {
                            if (!current()) return@Runnable
                            poll = null
                            if (mayRetry())
                                request(background = background, scheduled = retryPoll)
                            else failed()
                        }.also { postDelayed(it, retryPoll.delay) }
                    } else failed()
                }
            }
        }.start()
    }

    private fun deliveries(items: List<JSONObject>) = items.associate {
        it.getString("id") to AgendaDelivery(it.getString("title"), it.getLong("occurrence"), it.getLong("at"))
    }

    private fun show(value: Timeline) {
        timeline = value
        filtered = false
        updateCountChoice()
        for ((index, button) in tabs.withIndex()) {
            button.isSelected = index == value.ordinal
        }
        render()
        list.setSelection(0)
    }

    private fun showDate(day: LocalDate) {
        if (!active || writing || agenda == null || timeline != Timeline.MONTH) return
        selectedDay = day
        render()
        list.setSelection(0)
    }

    private fun drawMonth(grid: AgendaMonth, counts: Map<LocalDate, Int>) {
        val fullDate = DateTimeFormatter.ofLocalizedDate(FormatStyle.FULL)
        val today = LocalDate.now()
        drawnDay = today
        drawnZone = ZoneId.systemDefault()
        val heading = grid.first.format(DateTimeFormatter.ofPattern("LLLL uuuu"))
        fun arrow(text: String, description: String, step: Long) = control(text) {
            showDate(grid.move(step))
        }.apply {
            contentDescription = description
            layoutParams = LayoutParams(dp(48), wrap)
            textSize = 22f
        }
        monthHeader.addView(LinearLayout(host).apply {
            gravity = Gravity.CENTER_VERTICAL
            addView(arrow("‹", "Previous month", -1))
            addView(label(heading, 18).apply { gravity = Gravity.CENTER; isAccessibilityHeading = true }, weight())
            addView(arrow("›", "Next month", 1))
            addView(control("Today") { showDate(LocalDate.now()) })
        })
        fun column() = LayoutParams(0, wrap, 1f)
        monthHeader.addView(LinearLayout(host).apply {
            for (day in grid.weekdayLabels) addView(label(day, 14).apply {
                gravity = Gravity.CENTER
                importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
            }, column())
        })
        repeat(grid.weeks) { week ->
            monthHeader.addView(LinearLayout(host).apply {
                repeat(7) { weekday ->
                    val day = week * 7 + weekday - grid.offset + 1
                    if (day !in 1..grid.first.lengthOfMonth()) addView(Space(host), column())
                    else {
                        val date = grid.first.withDayOfMonth(day)
                        val count = counts[date] ?: 0
                        val marker = if (count > 0) "•" else " "
                        addView(control("$day\n$marker") { showDate(date) }.apply {
                            setPadding(0, 0, 0, 0)
                            gravity = Gravity.CENTER
                            isSingleLine = false
                            isSelected = date == selectedDay
                            if (date == today) text = SpannableString(text).apply {
                                setSpan(UnderlineSpan(), 0, day.toString().length, 0)
                            }
                            contentDescription = date.format(fullDate) + if (count == 1) ", 1 item" else ", $count items"
                        }, column())
                    }
                }
            })
        }
        monthHeader.addView(label("Dots mark items in this phone’s time zone. Repeating schedules show only the next occurrence from Home.", 14))
        monthHeader.addView(label(selectedDay.format(fullDate), 18).apply {
            setPadding(0, dp(12), 0, dp(6))
            isAccessibilityHeading = true
        })
        if (selectedDay !in counts) monthHeader.addView(label("No items on this day in the current agenda."))
    }

    private fun remaining(at: Long): String {
        val seconds = (at - System.currentTimeMillis() + 999) / 1000
        if (seconds <= 0) return "Checking with Home…"
        return String.format(Locale.ROOT, "%d:%02d:%02d left", seconds / 3600, seconds / 60 % 60, seconds % 60)
    }

    private fun render() {
        val data = agenda ?: return
        removeCallbacks(countdown)
        val schedules = data.getJSONArray("items")
        val current = List(schedules.length()) { schedules.getJSONObject(it) }
        val due = current.filter { it.optBoolean("due") }
        val items = if (inHistory) {
            val history = data.getJSONArray("history")
            List(history.length()) { history.getJSONObject(it) }
        } else current
        val skipped = if (inHistory) items.filter { it.getString("state") == "skipped" } else emptyList()
        timelineFilter.text = when {
            dueOnly -> "Show all"
            skippedOnly -> "Show all activity"
            timeline == Timeline.UPCOMING && due.isNotEmpty() -> "Show due (${due.size})"
            skipped.isNotEmpty() -> "Show skipped (${skipped.size})"
            else -> ""
        }
        timelineFilter.visibility = if (timelineFilter.text.isEmpty()) GONE else VISIBLE
        timelineFilter.stateDescription = if (dueOnly) "Showing due items" else null
        skippedHint.visibility = if (skippedOnly) VISIBLE else GONE
        val deliveries = if (!inHistory) emptyMap() else deliveries(current)
        fun historyLink(row: JSONObject) = if (deliveries.isEmpty()) null else deliveries.historyLink(
            row.getString("id"), row.getString("state"), row.getLong("occurrence")
        )
        monthHeader.removeAllViews()
        monthHeader.visibility = if (timeline == Timeline.MONTH) VISIBLE else GONE
        val rows = if (timeline == Timeline.MONTH) {
            val grid = AgendaMonth(selectedDay)
            val groups = items.groupBy { grid.day(it.getLong("at")) }
            drawMonth(grid, groups.mapValues { it.value.size })
            groups[selectedDay].orEmpty()
        } else if (skippedOnly) skipped else if (dueOnly) due else items
        if (!inHistory && rows.any { it.has("timerSeconds") && !it.optBoolean("due") })
            postDelayed(countdown, 1000)
        notice.text = when {
            timeline == Timeline.MONTH && due.isNotEmpty() -> "${due.size} due now in Upcoming"
            timeline == Timeline.MONTH -> ""
            rows.isEmpty() && dueOnly -> "Nothing due right now."
            rows.isEmpty() && skippedOnly -> "No skipped items in recent activity."
            rows.isEmpty() -> if (inHistory) "No activity yet." else "No upcoming items."
            due.isNotEmpty() -> "${due.size} due now"
            else -> ""
        }
        val first = list.firstVisiblePosition
        val top = list.getChildAt(0)?.top ?: 0
        val format = DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT)
        val zone = ZoneId.systemDefault()
        fun timestamp(at: Long) = format.format(Date(at)) +
            (repeatedTimeLabel(at, zone)?.let { " · $it" } ?: "")
        list.adapter = object : BaseAdapter() {
            override fun getCount() = rows.size
            override fun getItem(i: Int) = rows[i]
            override fun getItemId(i: Int) = i.toLong()
            override fun isEnabled(i: Int) = !inHistory || historyLink(getItem(i)) != null
            override fun areAllItemsEnabled() = !inHistory
            override fun getView(i: Int, recycled: View?, parent: ViewGroup): View {
                val row = getItem(i)
                val timer = row.has("timerSeconds")
                val at = row.getLong("at")
                val occurrence = row.getLong("occurrence")
                val shifted = !inHistory && at != occurrence
                val ticking = timer && !inHistory && !row.optBoolean("due")
                val state = when {
                    inHistory -> row.getString("state")
                    row.optBoolean("due") -> "Due"
                    shifted -> "Snoozed"
                    timer -> "Running"
                    row.optString("repeat") == "none" -> "Once"
                    else -> row.optString("repeat")
                }
                val line = recycled as? LinearLayout ?: LinearLayout(host).apply {
                    orientation = VERTICAL
                    setPadding(dp(8), dp(13), dp(8), dp(13))
                    addView(label("", 19))
                    addView(label("").apply { setTextColor(style.quiet) })
                    addView(label("").apply { setTextColor(style.quiet) })
                    addView(label("", 14).apply { setTextColor(style.quiet) })
                    addView(label("", 14).apply { setTextColor(style.quiet) })
                    addView(label("", 14).apply { setTextColor(style.quiet) })
                    addView(control("View in Month") {})
                    style.control(this, 16)
                }
                (line.getChildAt(0) as TextView).text = row.getString("title")
                val kind = if (timer) "Timer" else row.getString("kind").replaceFirstChar { it.uppercase() }
                (line.getChildAt(1) as TextView).text = kind + " · " + state.replaceFirstChar { it.uppercase() }
                (line.getChildAt(2) as TextView).apply {
                    tag = if (ticking) at else null
                    // The row wraps its content at the user's font scale. Reset all
                    // timer styling when ListView reuses it for a normal date.
                    textSize = if (ticking) 24f else 16f
                    typeface = if (ticking) timerFace else Typeface.DEFAULT
                    fontFeatureSettings = if (ticking) "tnum" else null
                    text = if (ticking) remaining(at) else timestamp(at)
                }
                (line.getChildAt(3) as TextView).apply {
                    visibility = if (inHistory || shifted) VISIBLE else GONE
                    text = if (inHistory) "Scheduled for " + timestamp(occurrence)
                        else if (shifted) "Originally scheduled for " + timestamp(occurrence)
                        else ""
                }
                (line.getChildAt(4) as TextView).apply {
                    val frequency = row.optString("repeat")
                    val days = row.optString("condition")
                    text = when {
                        ticking -> (if (shifted) "Snoozed until " else "Ends ") + timestamp(at)
                        inHistory || frequency == "none" -> ""
                        shifted || row.optBoolean("due") -> frequency.replaceFirstChar { it.uppercase() } +
                            (if (days == "always") "" else " · $days")
                        days != "always" -> days.replaceFirstChar { it.uppercase() }
                        else -> ""
                    }
                    visibility = if (text.isEmpty()) GONE else VISIBLE
                }
                val link = historyLink(row)
                val target = link?.item
                val destination = target?.let { timestamp(it.at) }
                (line.getChildAt(5) as TextView).apply {
                    text = when {
                        target != null && (target.occurrence != occurrence || target.at != occurrence ||
                            target.title != row.getString("title")) -> {
                            val renamed = if (target.title == row.getString("title")) "" else target.title + " · "
                            "${link.label} · $renamed$destination"
                        }
                        row.optString("missed") == "skip" -> "Skip if more than a minute late"
                        else -> ""
                    }
                    visibility = if (text.isEmpty()) GONE else VISIBLE
                }
                line.getChildAt(6).apply {
                    visibility = if (target == null) GONE else VISIBLE
                    contentDescription = target?.let { "View in Month for ${it.title}, $destination" }
                    if (target == null) setOnClickListener(null)
                    else setOnClickListener {
                        if (active && !writing && inHistory && agenda === data) {
                            selectedDay = AgendaMonth(selectedDay).day(target.at)
                            show(Timeline.MONTH)
                        }
                    }
                }
                return line
            }
        }
        list.setSelectionFromTop(first, top)
        list.setOnItemClickListener { parent, _, i, _ ->
            if (!inHistory && !writing) (parent.getItemAtPosition(i) as? JSONObject)?.let(::actions)
        }
    }

    private fun <D : Dialog> present(dialog: D): D {
        dialogs.add(dialog)
        dialog.setOnDismissListener { dialogs.remove(dialog) }
        dialog.show()
        if (dialog is AlertDialog) style.decorate(dialog)
        // A date, time or option picker takes focus from its editor. Only
        // losing the front window to another app should clear the draft.
        watchReview(dialog) { dialogs.lastOrNull { it.isShowing } === dialog }
        return dialog
    }

    private fun actions(item: JSONObject) {
        val title = item.getString("title")
        fun change(op: String) {
            val revision = if (item.has("revision")) item.getLong("revision") else null
            request(JSONObject(occurrenceAction(op, item.getString("id"), item.getLong("occurrence"), revision)))
        }
        val options = linkedMapOf<String, String>()
        val timer = item.has("timerSeconds")
        val cancel = when {
            timer -> "Stop timer"
            item.getString("repeat") != "none" -> "Cancel series"
            else -> "Cancel schedule"
        }
        if (item.getString("kind") == "task") options["Complete"] = "complete"
        else if (item.getBoolean("due")) options["Dismiss"] = "dismiss"
        if (item.getBoolean("due")) options["Snooze 10 min"] = "snooze"
        if (!timer && item.has("revision")) options["Edit schedule"] = "edit"
        if (!timer || !item.getBoolean("due")) options[cancel] = "cancel"
        present(AlertDialog.Builder(host).setTitle(title)
            .setItems(options.keys.toTypedArray()) { dialog, index ->
                if (dialog !in dialogs) return@setItems
                dialog.dismiss()
                val op = options.values.elementAt(index)
                if (op == "edit") compose(item)
                else if (op == "cancel") {
                    present(AlertDialog.Builder(host).setTitle("$cancel?")
                        .setMessage(if (item.getString("repeat") == "none") title else "Stop all future occurrences of $title?")
                        .setNegativeButton("Keep", null)
                        .setPositiveButton(cancel) { confirmation, _ ->
                            if (confirmation in dialogs) change(op)
                        }.create())
                } else change(op)
            }.setNegativeButton("Back", null).create())
    }

    private fun chooseTimer() {
        val fields = LinearLayout(host).apply {
            orientation = VERTICAL
            setPadding(dp(18), dp(6), dp(18), dp(10))
        }
        val wheels = LinearLayout(host)
        fields.addView(wheels, full, wrap)
        fun picker(name: String, limit: Int): NumberPicker {
            val column = LinearLayout(host).apply { orientation = VERTICAL }
            column.addView(TextView(host).apply { text = name; gravity = android.view.Gravity.CENTER })
            wheels.addView(column, weight())
            return NumberPicker(host).apply {
                contentDescription = name
                maxValue = limit
                wrapSelectorWheel = false
                column.addView(this, full, wrap)
            }
        }
        val hours = picker("Hours", 24)
        val minutes = picker("Minutes", 59)
        val seconds = picker("Seconds", 59)
        minutes.value = 5
        fun preset(name: String, duration: Int) = Button(host).apply {
            text = name
            isAllCaps = false
            setOnClickListener {
                wheels.clearFocus()
                hours.value = duration / 3600
                minutes.value = duration / 60 % 60
                seconds.value = duration % 60
            }
        }
        fields.addView(LinearLayout(host).apply {
            addView(preset("5 seconds", 5), weight())
            addView(preset("1 hour", 3600), weight())
        })
        fields.addView(TextView(host).apply {
            text = "Visual alert while Calendar is open. No sound or background alarm."
        })
        val dialog = present(AlertDialog.Builder(host).setTitle("New timer")
            .setView(ScrollView(host).apply { addView(fields) })
            .setNegativeButton("Cancel", null).setPositiveButton("Start timer", null).create())
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            if (dialog !in dialogs || !dialog.isShowing) return@setOnClickListener
            wheels.clearFocus()
            val duration = hours.value * 3600 + minutes.value * 60 + seconds.value
            if (duration !in 1..86400) {
                Toast.makeText(host, "Choose a duration from 1 second to 24 hours.", Toast.LENGTH_LONG).show()
                return@setOnClickListener
            }
            dialog.dismiss()
            startTimer(duration)
        }
    }

    private fun askTimer() {
        gyro.show("Timer request", "Set a one-hour timer.", { active && agenda != null && !writing }) { text ->
            request(JSONObject().put("op", "reviewTimer").put("text", text))
        }
    }

    private fun confirmTimer(seconds: Int) {
        notice.text = ""
        present(AlertDialog.Builder(host).setTitle("Start timer for ${timerDuration(seconds)}?")
            .setMessage("Visual alert while Calendar is open. No sound or background alarm.")
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Start timer") { dialog, _ ->
                if (dialog in dialogs) startTimer(seconds)
            }.create())
    }

    private fun startTimer(seconds: Int) {
        if (!active || agenda == null || seconds !in 1..86400) return
        val nonce = "${System.currentTimeMillis()}-${Random.nextInt(1_000_000_000)}"
        request(JSONObject().put("op", "timer").put("seconds", seconds).put("nonce", nonce))
    }

    private fun compose(item: JSONObject? = null) {
        val creationId = "${System.currentTimeMillis()}-${Random.nextInt(1_000_000_000)}"
        val fields = LinearLayout(host).apply {
            orientation = VERTICAL
            setPadding(dp(20), dp(6), dp(20), dp(10))
        }
        val title = EditText(host).apply {
            hint = "Title"
            isSingleLine = true
            isSaveEnabled = false
            importantForAutofill = IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
            filters = arrayOf(InputFilter.LengthFilter(160))
            if (item != null) setText(item.getString("title"))
        }
        fields.addView(title)
        fun choice(label: String, key: String, vararg options: Pair<String, String>): () -> String {
            fields.addView(TextView(host).apply { text = label })
            var value = item?.getString(key) ?: options.first().first
            val labels = options.map { it.second }.toTypedArray()
            fields.addView(Button(host).apply {
                minimumHeight = dp(48)
                contentDescription = "Choose ${label.lowercase()}"
                isAllCaps = false
                text = options.firstOrNull { it.first == value }?.second ?: value
                stateDescription = text
                setOnClickListener {
                    val selected = options.indexOfFirst { it.first == value }
                    present(AlertDialog.Builder(host).setTitle(label)
                        .setSingleChoiceItems(labels, selected) { picker, index ->
                            if (picker !in dialogs) return@setSingleChoiceItems
                            value = options[index].first
                            text = labels[index]
                            stateDescription = text
                            picker.dismiss()
                        }.setNegativeButton("Cancel", null).create())
                }
            }, full, wrap)
            return { value }
        }
        val kind = if (item == null) {
            choice("Type", "kind", "reminder" to "Reminder", "task" to "Task", "event" to "Event")
        } else {
            fields.addView(TextView(host).apply {
                text = item.getString("kind").replaceFirstChar { it.uppercase() } +
                    (if (item.getString("repeat") != "none") " · Changes apply to this and future occurrences." else "")
            })
            if (!item.getBoolean("due") && item.getLong("at") != item.getLong("occurrence")) {
                fields.addView(TextView(host).apply { text = "Changing the time replaces this snooze." })
            }
            null
        }
        val fromMonth = timeline == Timeline.MONTH
        val originalAt = item?.getLong("at")
        val zone = ZoneId.systemDefault()
        val seed = originalAt ?: run {
            val now = System.currentTimeMillis()
            if (fromMonth) AgendaMonth(selectedDay, zone).scheduleDate(now)
            else (now / 60_000 + 10) * 60_000
        }
        var local = Instant.ofEpochMilli(seed).atZone(zone).toLocalDateTime()
        var chosen: Long? = null
        val occurrence = Button(host).apply { isAllCaps = false }
        fun showChoices() {
            val choices = scheduleChoices(local, seed, zone)
            occurrence.visibility = if (choices.size == 2) VISIBLE else GONE
            if (choices.size != 2) return
            val labels = choices.map { checkNotNull(repeatedTimeLabel(it, zone)) }.toTypedArray()
            val index = choices.indexOf(scheduleInstant(local, seed, zone, chosen))
            occurrence.text = "Repeated time · " + labels[index]
            occurrence.setOnClickListener {
                present(AlertDialog.Builder(host).setTitle("This time occurs twice when clocks go back.")
                    .setSingleChoiceItems(labels, index) { picker, selected ->
                        if (picker !in dialogs) return@setSingleChoiceItems
                        chosen = choices[selected]
                        showChoices()
                        picker.dismiss()
                    }.setNegativeButton("Cancel", null).create())
            }
        }
        fun date() = local.format(DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM))
        fun time() = local.format(DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT))
        val day = Button(host).apply {
            text = date()
            setOnClickListener {
                present(DatePickerDialog(host, { _, y, m, d ->
                    local = LocalDate.of(y, m + 1, d).atTime(local.toLocalTime())
                    text = date()
                    showChoices()
                }, local.year, local.monthValue - 1, local.dayOfMonth))
            }
        }
        val hour = Button(host).apply {
            text = time()
            setOnClickListener {
                present(TimePickerDialog(host, { _, h, m ->
                    local = local.withHour(h).withMinute(m)
                    text = time()
                    showChoices()
                }, local.hour, local.minute, android.text.format.DateFormat.is24HourFormat(host)))
            }
        }
        fields.addView(LinearLayout(host).apply { addView(day, weight()); addView(hour, weight()) })
        fields.addView(occurrence, full, wrap)
        showChoices()
        val repeat = choice("Repeat", "repeat", "none" to "Once", "daily" to "Daily", "weekly" to "Weekly")
        val condition = choice("Days", "condition", "always" to "All days", "weekdays" to "Weekdays", "weekends" to "Weekends")
        val missed = choice("If Home was off", "missed", "latest" to "Show latest", "skip" to "Skip after one minute")
        fields.addView(TextView(host).apply { text = "Times shown on this phone. Repeats follow Home’s local time." })
        val dialog = present(AlertDialog.Builder(host).setTitle(if (item == null) "New schedule" else "Edit schedule")
            .setView(ScrollView(host).apply { addView(fields) })
            .setNegativeButton("Cancel", null).setPositiveButton("Save", null).create())
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            if (dialog !in dialogs || !dialog.isShowing) return@setOnClickListener
            val name = title.text.toString().trim()
            if (name.isEmpty()) {
                title.error = "Enter a title"
                return@setOnClickListener
            }
            val at = scheduleInstant(local, seed, zone, chosen)
            if (at == null) {
                Toast.makeText(host, "Choose a valid local time.", Toast.LENGTH_LONG).show()
                return@setOnClickListener
            }
            if (!scheduleTimeAllowed(at, originalAt, fromMonth, System.currentTimeMillis())) {
                Toast.makeText(host, "Choose a future time.", Toast.LENGTH_LONG).show()
                return@setOnClickListener
            }
            val change = JSONObject().put("title", name).put("repeat", repeat())
                .put("condition", condition()).put("missed", missed())
            if (item == null) {
                change.put("op", "add").put("creationId", creationId)
                    .put("kind", checkNotNull(kind)()).put("at", at)
            } else {
                // Keep the reference the user reviewed even if a poll has returned
                // a newer revision. Home rejects stale writes, never replay them.
                change.put("op", "edit").put("id", item.getString("id"))
                    .put("occurrence", item.getLong("occurrence")).put("revision", item.getLong("revision"))
                if (at != originalAt) change.put("at", at)
            }
            dialog.dismiss()
            request(change)
        }
    }
}
