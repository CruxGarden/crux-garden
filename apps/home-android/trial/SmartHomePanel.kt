package garden.crux.home

import android.app.Activity
import android.app.AlertDialog
import android.content.res.ColorStateList
import android.text.InputType
import android.view.Gravity
import android.widget.*
import org.json.JSONArray
import org.json.JSONObject
import java.math.BigDecimal
import java.text.DateFormat
import java.util.Date
import kotlin.math.abs

/** Home chooses which devices to share. The phone never connects to Home Assistant. */
internal class SmartHomePanel(
    host: Activity,
    owner: HomeLink,
    style: LightingStyle,
    close: () -> Unit
) : HouseholdPanel(host, owner, style, "Smart Home", close) {
    private val rows = LinearLayout(host).apply { orientation = VERTICAL }
    private val gyro = GyroRequest(host)
    private var review: AlertDialog? = null
    private var active = false
    private var busy = false
    private var serial = 0
    private var revision = ""
    private var until = 0L
    private val poll = Runnable { send(JSONObject().put("op", "status")) }
    private val expired = Runnable { erase("Sharing ended. Ask Home to share devices again.") }

    init {
        panel.addView(notice, full, wrap)
        panel.addView(ScrollView(host).apply { addView(rows, full, wrap) }, LayoutParams(full, 0, 1f))
    }

    override fun resume() {
        active = true
        refreshData()
    }

    override fun clear() {
        active = false
        erase("")
    }

    override fun refreshData() = send(JSONObject().put("op", "refresh"))

    private fun erase(message: String) {
        serial++
        removeCallbacks(poll)
        removeCallbacks(expired)
        closeReview()
        rows.removeAllViews()
        revision = ""
        until = 0
        notice.text = message
        busy = false
        refresh.isEnabled = active
    }

    private fun closeReview() {
        gyro.cancel()
        review?.dismiss()
        review = null
    }

    private fun send(input: JSONObject, proposal: ((JSONObject) -> Unit)? = null) {
        if (!active || busy) return
        val op = input.getString("op")
        val background = op == "status"
        val write = !background && op != "refresh" && proposal == null
        if (write || proposal != null) {
            if (until <= System.currentTimeMillis()) return expired.run()
            // A dialog retains the exact revision that was reviewed, never a newer one.
            if (input.getString("revision") != revision) return erase("Devices changed. Refresh to review.")
        }
        removeCallbacks(poll)
        val ticket = ++serial
        if (!background) {
            busy = true
            refresh.isEnabled = false
            notice.text = when {
                proposal != null -> "Reviewing with Home…"
                write -> "Checking change…"
                else -> "Checking devices…"
            }
        }
        Thread {
            val result = runCatching {
                owner.call("/api/lights", input).also {
                    check(it.get("revision") is String && it.getString("revision").isNotEmpty())
                    if (proposal == null) {
                        it.getLong("until")
                        it.getJSONArray("lights")
                        it.getJSONArray("thermostats")
                        it.getJSONArray("failedIds")
                    }
                }
            }
            host.runOnUiThread {
                if (!active || ticket != serial || host.isFinishing || host.isDestroyed) return@runOnUiThread
                busy = false
                refresh.isEnabled = true
                result.onFailure {
                    if (proposal != null && (it as? HomeLink.Failure)?.status == 400) {
                        notice.text = "No matching target. Check the name and unit, or change it manually."
                        post(poll)
                        return@runOnUiThread
                    }
                    erase(when ((it as? HomeLink.Failure)?.status) {
                        403 -> "Share devices with this phone in Devices on Home."
                        400, 409 -> "Devices changed or unavailable. Refresh and review before trying again."
                        else -> if (write) "Change unconfirmed. Refresh to check the device."
                                else "Home unavailable. Check your connection and refresh."
                    })
                }.onSuccess { data ->
                    if (proposal != null) {
                        if (until <= System.currentTimeMillis()) return@runOnUiThread expired.run()
                        postDelayed(poll, 15000)
                        proposal(data)
                        return@runOnUiThread
                    }
                    val remaining = data.getLong("until") - System.currentTimeMillis()
                    if (remaining <= 0) return@runOnUiThread expired.run()
                    removeCallbacks(expired)
                    postDelayed(expired, remaining)
                    val next = data.getString("revision")
                    if (!background || revision != next || until != data.getLong("until")) {
                        closeReview()
                        revision = next
                        until = data.getLong("until")
                        render(data, input)
                    }
                    postDelayed(poll, 15000)
                }
            }
        }.start()
    }

    private fun JSONObject.devices(key: String): List<JSONObject> {
        val array = getJSONArray(key)
        return List(array.length()) { array.getJSONObject(it) }
    }

    private fun Double.display(): String = BigDecimal.valueOf(this).stripTrailingZeros().toPlainString()

    private fun askGyro(shown: List<SharedThermostat>, reviewed: String) {
        if (!active || busy || reviewed != revision) return
        if (until <= System.currentTimeMillis()) return expired.run()
        val allowed = {
            if (active && until <= System.currentTimeMillis()) expired.run()
            active && !busy && reviewed == revision
        }
        gyro.show("Temperature request", "Set the temperature to 70 degrees.", allowed) { text ->
            send(JSONObject().put("op", "reviewTemperature").put("text", text).put("revision", reviewed)) { reply ->
                val value = (reply.opt("target") as? Number)?.toDouble() ?: Double.NaN
                val device = reviewedThermostat(shown, reviewed, reply.opt("revision") as? String,
                    reply.opt("id") as? String, reply.opt("unit") as? String, value)
                if (device == null || revision != reviewed) {
                    erase("Devices changed. Refresh and review the settings again.")
                    return@send
                }
                notice.text = ""
                val confirmation = AlertDialog.Builder(host).setTitle("Review temperature")
                    .setMessage("Set ${device.title} to ${value.display()}${device.unit}?")
                    .setNegativeButton("Cancel", null)
                    .setPositiveButton("Set") { dialog, _ ->
                        if (review === dialog) send(JSONObject().put("op", "temperature")
                            .put("revision", reviewed).put("id", device.id).put("target", value))
                    }.show()
                review = confirmation
                confirmation.setOnDismissListener { if (review === confirmation) review = null }
            }
        }
    }

    private fun render(data: JSONObject, input: JSONObject) {
        rows.removeAllViews()
        val lights = data.devices("lights")
        val thermostats = data.devices("thermostats")
        val failed = data.getJSONArray("failedIds").length()
        val applied = data.optInt("applied")
        val names = (lights + thermostats).groupingBy { it.optString("name") }.eachCount()
        fun name(row: JSONObject): String {
            val value = row.optString("name")
            return if (value.isBlank() || names[value] != 1) row.optString("id") else value
        }
        val id = input.optString("id")
        val op = input.getString("op")
        val requested = if (input.optBoolean("on")) "on" else "off"
        val verified = applied == 1 && when (op) {
            "setLight" -> lights.any {
                it.optString("id") == id && !it.optBoolean("failed") && it.optString("state") == requested
            }
            "temperature" -> thermostats.any {
                it.optString("id") == id && !it.optBoolean("failed") &&
                    abs(it.optDouble("target") - input.getDouble("target")) < 1e-7
            }
            else -> false
        }
        notice.text = when (op) {
            "temperature", "setLight" -> if (verified) "Change verified." else "Change unconfirmed. Refresh to check."
            "evening", "retry" -> "$applied verified. $failed unconfirmed."
            "status" -> "Devices changed. Review the new settings."
            else -> "Shared until " + DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(until))
        }
        if (thermostats.isEmpty() && lights.isEmpty()) {
            rows.addView(label("No shared devices available."))
            return
        }

        val reviewed = revision
        fun command(action: String) = JSONObject().put("op", action).put("revision", reviewed)
        fun entry() = LinearLayout(host).apply {
            orientation = VERTICAL
            background = Plasma.fill(style.well, dp(22).toFloat())
            setPadding(dp(16), dp(14), dp(16), dp(14))
            rows.addView(this, LayoutParams(full, wrap).apply { bottomMargin = dp(12) })
        }
        val shown = thermostats.map {
            SharedThermostat(it.getString("id"), name(it), it.optString("unit"), it.optString("state"),
                it.optDouble("min"), it.optDouble("max"), it.optDouble("step"), it.optDouble("target"),
                it.optBoolean("adjustable"))
        }
        if (shown.any { it.editable }) {
            rows.addView(control("Ask Gyro") { askGyro(shown, reviewed) },
                LayoutParams(full, wrap).apply { bottomMargin = dp(10) })
        }
        for ((index, device) in shown.withIndex()) {
            val thermostat = thermostats[index]
            val (_, title, unit, mode, min, max, step, target) = device
            val knownUnit = unit == "°C" || unit == "°F"
            fun reading(value: Double) = if (knownUnit && value.isFinite()) value.display() + unit else "Unavailable"
            val row = entry()
            row.addView(label(title, 20))
            row.addView(label(mode.replace('_', ' ').replaceFirstChar { it.uppercase() } +
                " · Current " + reading(thermostat.optDouble("current"))))
            row.addView(label("Target " + reading(target), 18))
            if (thermostat.optBoolean("failed")) row.addView(label("Unconfirmed. Refresh to check."))
            if (!device.editable) {
                row.addView(label("Read only"))
                continue
            }
            row.addView(control("Change target") {
                if (busy) return@control
                val field = EditText(host).apply {
                    inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_SIGNED or InputType.TYPE_NUMBER_FLAG_DECIMAL
                    hint = "New target in $unit"
                    isSaveEnabled = false
                    importantForAutofill = IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
                }
                val dialog = AlertDialog.Builder(host).setTitle(title)
                    .setMessage("Current target ${reading(target)} · $mode\nChoose ${reading(min)} to ${reading(max)} in ${reading(step)} steps.")
                    .setView(field).setNegativeButton("Cancel", null).setPositiveButton("Set", null).show()
                review = dialog
                dialog.setOnDismissListener { if (review === dialog) review = null }
                dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                    val value = field.text.toString().replace(',', '.').toDoubleOrNull()
                    if (value == null || !device.allows(value)) {
                        field.error = "Use ${reading(min)} to ${reading(max)} in ${reading(step)} steps."
                    } else {
                        dialog.dismiss()
                        send(command("temperature").put("id", thermostat.getString("id")).put("target", value))
                    }
                }
            }.apply { contentDescription = "Change target for $title" }, full, wrap)
        }

        val selected = mutableSetOf<String>()
        val evening = control("Run Evening") {
            if (selected.isNotEmpty()) send(command("evening").put("ids", JSONArray(selected)))
        }.apply { isEnabled = false }
        val choices = mutableListOf<CheckBox>()
        for (light in lights) {
            val title = name(light)
            val state = light.optString("state")
            val available = state == "on" || state == "off"
            val row = entry()
            row.addView(label(title, 20))
            row.addView(LinearLayout(host).apply {
                gravity = Gravity.CENTER_VERTICAL
                addView(label(state.replaceFirstChar { it.uppercase() }), weight())
                if (available) {
                    val action = if (state == "on") "Turn off" else "Turn on"
                    addView(control(action) {
                        send(command("setLight").put("id", light.getString("id")).put("on", state == "off"))
                    }.apply { contentDescription = "$action $title" })
                }
            })
            if (light.optBoolean("failed")) row.addView(label("Unconfirmed. Refresh to check."))
            if (available) row.addView(CheckBox(host).apply {
                text = "Include in Evening"
                contentDescription = "Include $title in Evening"
                minHeight = dp(48)
                setTextColor(style.ink)
                buttonTintList = ColorStateList.valueOf(style.ink)
                choices.add(this)
                setOnCheckedChangeListener { _, checked ->
                    if (checked) selected.add(light.getString("id")) else selected.remove(light.getString("id"))
                    choices.forEach { it.isEnabled = it.isChecked || selected.size < 16 }
                    evening.visibility = if (selected.isEmpty()) GONE else VISIBLE
                    evening.isEnabled = selected.isNotEmpty()
                    evening.text = "Run Evening (${selected.size})"
                }
            })
        }
        if (choices.isNotEmpty()) {
            rows.addView(label("Evening turns on selected lights at 35% in warm white where supported."))
            rows.addView(evening.apply { visibility = GONE }, full, wrap)
        }
        if (failed > 0) rows.addView(control("Retry failed lights") { send(command("retry")) }, full, wrap)
    }
}
