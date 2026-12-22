package garden.crux.home

import android.app.*
import android.text.InputFilter
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.*
import org.json.JSONObject
import java.text.DateFormat
import java.util.Calendar
import java.util.Date
import kotlin.math.roundToInt

/** A short-lived view of Home's calendar. Home owns the schedule, clock and separate grant. */
internal class CalendarPanel(
    private val host: Activity,
    private val owner: HomeLink,
    private val style: LightingStyle,
    close: () -> Unit
) : LinearLayout(host) {
    private val full = LayoutParams.MATCH_PARENT
    private val wrap = LayoutParams.WRAP_CONTENT
    private fun dp(n: Int) = (resources.displayMetrics.density * n).roundToInt()
    private fun label(value: String, size: Int = 16) = TextView(host).apply {
        text = value
        textSize = size.toFloat()
        setTextColor(style.ink)
        gravity = Gravity.CENTER_VERTICAL
    }
    private fun control(name: String, click: () -> Unit) = Button(host).apply {
        text = name
        isAllCaps = false
        setTextColor(style.ink)
        background = Plasma.fill(style.rest, dp(24).toFloat())
        minWidth = 0
        minHeight = dp(48)
        setPadding(dp(10), 0, dp(10), 0)
        setOnClickListener { click() }
    }
    private fun weight() = LayoutParams(0, wrap, 1f).apply { marginEnd = dp(5) }
    private val notice = label("").apply {
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        setPadding(dp(8), dp(8), dp(8), dp(8))
    }
    private val newItem = control("New") { compose() }
    private val upcoming = control("Upcoming") { showHistory(false) }
    private val history = control("History") { showHistory(true) }
    private val refresh = control("Refresh") { request() }
    private val list = ListView(host)
    private var agenda: JSONObject? = null
    private var inHistory = false
    private var active = false
    private var writing = false
    private var serial = 0
    private val poll = Runnable { request() }
    private val dialogs = mutableSetOf<Dialog>()

    init {
        orientation = VERTICAL
        setPadding(dp(14), dp(14), dp(14), dp(14))
        val panel = LinearLayout(host).apply {
            orientation = VERTICAL
            background = Plasma.fill(style.frost, dp(30).toFloat())
            setPadding(dp(14), dp(14), dp(14), dp(14))
        }
        addView(panel, full, full)
        panel.addView(LinearLayout(host).apply {
            gravity = Gravity.CENTER_VERTICAL
            addView(label("Calendar", 23), weight())
            addView(refresh)
            addView(Space(host), dp(5), 1)
            addView(control("Close", close))
        }, full, wrap)
        panel.addView(Space(host), full, dp(12))
        panel.addView(LinearLayout(host).apply {
            addView(upcoming, weight())
            addView(history, weight())
            addView(newItem)
        }, full, wrap)
        panel.addView(notice, full, wrap)
        panel.addView(list, LayoutParams(full, 0, 1f))
        showHistory(false)
    }

    fun resume() {
        active = true
        request()
    }

    // Destroy any cached row views and open pickers too, including on access loss mid-edit.
    private fun erase() {
        dialogs.toList().forEach { it.dismiss() }
        dialogs.clear()
        agenda = null
        list.onItemClickListener = null
        list.adapter = null
        notice.text = ""
        controls()
    }

    fun clear() {
        active = false
        serial++
        removeCallbacks(poll)
        writing = false
        erase()
    }

    private fun controls() {
        refresh.isEnabled = active && !writing
        for (button in listOf(newItem, history, upcoming))
            button.isEnabled = agenda != null && !writing
        list.isEnabled = !writing
    }

    private fun request(input: JSONObject = JSONObject().put("op", "list")) {
        if (!active || writing) return
        removeCallbacks(poll)
        val ticket = ++serial
        val mutation = input.getString("op") != "list"
        writing = mutation
        controls()
        if (mutation) notice.text = "Saving…"
        else if (agenda == null) notice.text = "Checking Calendar…"
        Thread {
            val result = runCatching {
                owner.call("/api/agenda", input).also {
                    it.getJSONArray("items")
                    it.getJSONArray("history")
                    it.getJSONArray("due")
                }
            }
            host.runOnUiThread {
                if (!active || serial != ticket || host.isFinishing || host.isDestroyed) return@runOnUiThread
                writing = false
                result.onSuccess {
                    agenda = it
                    controls()
                    if (mutation) showHistory(false) else render()
                    postDelayed(poll, 15000)
                }.onFailure {
                    erase()
                    notice.text = when ((it as? HomeLink.Failure)?.status) {
                        403 -> "Allow Calendar for this phone in Devices on Home."
                        400, 409, 422 -> "Check the schedule and refresh Calendar before trying again."
                        else -> if (mutation) "Save unconfirmed. Refresh Calendar before trying again."
                                else "Home unavailable. Check your connection and refresh Calendar."
                    }
                }
            }
        }.start()
    }

    private fun showHistory(value: Boolean) {
        inHistory = value
        for (button in listOf(upcoming, history)) {
            button.isSelected = (button == history) == value
            button.background = Plasma.fill(if (button.isSelected) style.active else style.rest, dp(24).toFloat())
        }
        render()
        list.setSelection(0)
    }

    private fun render() {
        val data = agenda ?: return
        val rows = data.getJSONArray(if (inHistory) "history" else "items")
        val due = data.getJSONArray("due").length()
        notice.text = when {
            rows.length() == 0 -> if (inHistory) "No activity yet." else "No upcoming items."
            due > 0 -> "$due due now"
            else -> ""
        }
        val first = list.firstVisiblePosition
        val top = list.getChildAt(0)?.top ?: 0
        val format = DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT)
        list.adapter = object : BaseAdapter() {
            override fun getCount() = rows.length()
            override fun getItem(i: Int) = rows.getJSONObject(i)
            override fun getItemId(i: Int) = i.toLong()
            override fun isEnabled(i: Int) = !inHistory
            override fun areAllItemsEnabled() = !inHistory
            override fun getView(i: Int, recycled: View?, parent: ViewGroup): View {
                val row = getItem(i)
                val state = when {
                    inHistory -> row.getString("state")
                    row.optBoolean("due") -> "Due"
                    row.optString("repeat") == "none" -> "Once"
                    else -> row.optString("repeat")
                }
                val line = recycled as? LinearLayout ?: LinearLayout(host).apply {
                    orientation = VERTICAL
                    setPadding(dp(8), dp(13), dp(8), dp(13))
                    addView(label("", 19))
                    addView(label(""))
                    addView(label(""))
                }
                (line.getChildAt(0) as TextView).text = row.getString("title")
                (line.getChildAt(1) as TextView).text = row.getString("kind").replaceFirstChar { it.uppercase() } +
                    " · " + state.replaceFirstChar { it.uppercase() }
                (line.getChildAt(2) as TextView).text = format.format(Date(row.getLong("at")))
                return line
            }
        }
        list.setSelectionFromTop(first, top)
        list.setOnItemClickListener { _, _, i, _ ->
            if (!inHistory && !writing) rows.optJSONObject(i)?.let(::actions)
        }
    }

    private fun <D : Dialog> present(dialog: D): D {
        dialogs.add(dialog)
        dialog.setOnDismissListener { dialogs.remove(dialog) }
        dialog.show()
        return dialog
    }

    private fun actions(item: JSONObject) {
        val title = item.getString("title")
        fun change(op: String) {
            val input = JSONObject().put("op", op).put("id", item.getString("id"))
                .put("occurrence", item.getLong("occurrence"))
            if (op == "snooze") input.put("at", System.currentTimeMillis() + 600000)
            request(input)
        }
        val options = linkedMapOf<String, String>()
        if (item.getString("kind") == "task") options["Complete"] = "complete"
        else if (item.getBoolean("due")) options["Dismiss"] = "dismiss"
        if (item.getBoolean("due")) options["Snooze 10 min"] = "snooze"
        options["Cancel schedule"] = "cancel"
        present(AlertDialog.Builder(host).setTitle(title)
            .setItems(options.keys.toTypedArray()) { _, index ->
                val op = options.values.elementAt(index)
                if (op == "cancel") {
                    present(AlertDialog.Builder(host).setTitle("Cancel schedule?")
                        .setMessage(if (item.getString("repeat") == "none") title else "Stop all future occurrences of $title?")
                        .setNegativeButton("Keep", null)
                        .setPositiveButton("Cancel schedule") { _, _ -> change(op) }.create())
                } else change(op)
            }.setNegativeButton("Back", null).create())
    }

    private fun compose() {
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
        }
        fields.addView(title)
        fun choice(label: String, vararg labels: String): Spinner {
            fields.addView(TextView(host).apply { text = label })
            return Spinner(host).apply {
                minimumHeight = dp(48)
                contentDescription = label
                adapter = ArrayAdapter(host, android.R.layout.simple_spinner_dropdown_item, labels)
                fields.addView(this, full, wrap)
            }
        }
        val kind = choice("Type", "Reminder", "Task", "Event")
        val at = Calendar.getInstance().apply {
            add(Calendar.MINUTE, 10)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }
        fun date() = DateFormat.getDateInstance().format(at.time)
        fun time() = DateFormat.getTimeInstance(DateFormat.SHORT).format(at.time)
        val day = Button(host).apply {
            text = date()
            setOnClickListener {
                present(DatePickerDialog(host, { _, y, m, d ->
                    at.set(y, m, d)
                    text = date()
                }, at.get(Calendar.YEAR), at.get(Calendar.MONTH), at.get(Calendar.DAY_OF_MONTH)))
            }
        }
        val hour = Button(host).apply {
            text = time()
            setOnClickListener {
                present(TimePickerDialog(host, { _, h, m ->
                    at.set(Calendar.HOUR_OF_DAY, h)
                    at.set(Calendar.MINUTE, m)
                    text = time()
                }, at.get(Calendar.HOUR_OF_DAY), at.get(Calendar.MINUTE), android.text.format.DateFormat.is24HourFormat(host)))
            }
        }
        fields.addView(LinearLayout(host).apply { addView(day, weight()); addView(hour, weight()) })
        val repeat = choice("Repeat", "Once", "Daily", "Weekly")
        val condition = choice("Days", "All days", "Weekdays", "Weekends")
        val missed = choice("If Home was off", "Show latest", "Skip after one minute")
        fields.addView(TextView(host).apply { text = "Times shown on this phone. Repeats follow Home’s local time." })
        val dialog = present(AlertDialog.Builder(host).setTitle("New schedule")
            .setView(ScrollView(host).apply { addView(fields) })
            .setNegativeButton("Cancel", null).setPositiveButton("Save", null).create())
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            val name = title.text.toString().trim()
            if (name.isEmpty()) {
                title.error = "Enter a title"
                return@setOnClickListener
            }
            dialog.dismiss()
            request(JSONObject().put("op", "add").put("title", name).put("at", at.timeInMillis)
                .put("kind", listOf("reminder", "task", "event")[kind.selectedItemPosition])
                .put("repeat", listOf("none", "daily", "weekly")[repeat.selectedItemPosition])
                .put("condition", listOf("always", "weekdays", "weekends")[condition.selectedItemPosition])
                .put("missed", listOf("latest", "skip")[missed.selectedItemPosition]))
        }
    }
}
