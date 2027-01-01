package garden.crux.home

import android.app.Activity
import android.app.AlertDialog
import android.content.res.ColorStateList
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.Gravity
import android.widget.*
import org.json.JSONArray
import org.json.JSONObject
import java.math.BigDecimal
import java.text.DateFormat
import java.util.Date

/** Home chooses which devices to share. The phone never connects to Home Assistant. */
internal class SmartHomePanel(
    host: Activity,
    owner: HomeLink,
    style: LightingStyle,
    close: () -> Unit,
    private var startWithGyro: Boolean = false
) : HouseholdPanel(host, owner, style, "Smart Home", close) {
    private val rows = LinearLayout(host).apply { orientation = VERTICAL }
    private var review: AlertDialog? = null
    override val hasDialog get() = review?.isShowing == true
    private var busy = false
    private var writing = false
    private var serial = 0
    private var locations: JSONObject? = null
    private var revision = ""
    private var until = 0L
    private val poll = Runnable { send(JSONObject().put("op", "status")) }
    private val expired = Runnable {
        erase((if (writing) "Change unconfirmed. " else "") + "Sharing ended. Ask Home to share devices again.")
    }

    init {
        panel.addView(notice, full, wrap)
        panel.addView(ScrollView(host).apply { addView(rows, full, wrap) }, LayoutParams(full, 0, 1f))
    }

    override fun clearData() = erase("")

    override fun refreshData() = send(JSONObject().put("op", "refresh"))

    private fun erase(message: String) {
        bindLocation()
        serial++
        accessCheck.cancel()
        removeCallbacks(poll)
        removeCallbacks(expired)
        closeReview()
        rows.removeAllViews()
        locations = null
        revision = ""
        until = 0
        notice.text = message
        busy = false
        writing = false
        refresh.isEnabled = active
    }

    private fun closeReview() {
        gyro.cancel()
        review?.dismiss()
        review = null
    }

    private fun send(input: JSONObject, scene: List<String> = emptyList(), unit: String? = null,
                     proposal: ((JSONObject) -> Unit)? = null) {
        if (!active || busy) return
        val op = input.getString("op")
        val background = op == "status"
        val write = !background && op != "refresh" && proposal == null
        if (write || proposal != null) {
            if (until <= System.currentTimeMillis()) return expired.run()
            // A dialog retains the exact revision that was reviewed, never a newer one.
            if (input.getString("revision") != revision) return erase("Devices changed. Refresh to review.")
            if (write && input.has("id")) locations?.opt(input.getString("id"))?.let { input.put("address", it) }
        }
        removeCallbacks(poll)
        val ticket = ++serial
        writing = write
        if (!background) {
            busy = true
            refresh.isEnabled = false
            notice.text = when {
                proposal != null -> "Reviewing with Home…"
                write -> "Checking change…"
                else -> "Checking devices…"
            }
        }
        // The connection can still be opening when permission ends. Keep
        // the unsent command tied to this visit and its original expiry.
        val upload = when {
            proposal != null -> gyro.beginReview(until)
            write -> ReviewUpload(until)
            else -> null
        }
        val grant = PendingGrant.Devices(until, revision, write)
        fun interrupted() {
            if (ticket != serial || grant.until != until) return
            // A refresh can race another household change. The revisions
            // are opaque, so ask Home for status once without replaying either.
            val recheck = op == "refresh" && grant.changed && until > System.currentTimeMillis()
            erase(grant.interruption ?: grant.denied)
            if (recheck) send(JSONObject().put("op", "status"))
        }
        if (needsAccessCheck(upload, background, revision.isNotEmpty())) {
            watchAccess(grant, upload = upload, denied = ::interrupted)
        } else accessCheck.cancel()
        Thread {
            val result = runCatching {
                owner.call("/api/lights", input, upload).also {
                    check(it.get("revision") is String && it.getString("revision").isNotEmpty())
                    if (proposal == null) {
                        check(it.opt("connected") == true)
                        val expires = it.getLong("until")
                        val next = it.getString("revision")
                        if (write) {
                            check(followsWrite(grant.reviewed, grant.until, next, expires) && grant.acceptsAdvance(next))
                        } else if (op == "refresh" && grant.until == expires && !grant.acceptsAdvance(next)) {
                            grant.interrupt(changed = true)
                        }
                        val devices = it.devices("lights") + it.devices("thermostats")
                        val ids = devices.map { row ->
                            check(row.opt("failed") is Boolean)
                            val id = row.opt("id")
                            check(id is String && id.isNotBlank())
                            id
                        }
                        check(ids.distinct().size == ids.size)
                        val failed = it.getJSONArray("failedIds")
                        check((0 until failed.length()).all { i -> failed.opt(i) is String })
                    }
                }
            }
            host.runOnUiThread {
                if (!active || ticket != serial || host.isFinishing || host.isDestroyed) return@runOnUiThread
                // An explicit denial takes precedence over a revision mismatch.
                when ((result.exceptionOrNull() as? HomeLink.Failure)?.status) {
                    401, 403 -> grant.interrupt(changed = false)
                }
                if (grant.interruption != null) return@runOnUiThread interrupted()
                accessCheck.finish()
                busy = false
                refresh.isEnabled = true
                result.onFailure {
                    if (proposal != null && until <= System.currentTimeMillis()) {
                        expired.run()
                        return@runOnUiThread
                    }
                    if (proposal != null && (it as? HomeLink.Failure)?.status == 400) {
                        bindLocation()
                        notice.text = "Name one shared device, or use its controls below."
                        post(poll)
                        return@runOnUiThread
                    }
                    erase(when ((it as? HomeLink.Failure)?.status) {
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
                    writing = false
                    removeCallbacks(expired)
                    postDelayed(expired, remaining)
                    // A rejected snapshot clears both callbacks in erase().
                    postDelayed(poll, 15000)
                    bindLocation(data)
                    val next = data.getString("revision")
                    if (!background || revision != next || until != data.getLong("until")) {
                        closeReview()
                        locations = data.optJSONObject("locations")
                        revision = next
                        until = data.getLong("until")
                        render(data, input, scene, unit)
                    }
                }
            }
        }.start()
    }

    private fun JSONObject.devices(key: String): List<JSONObject> {
        val array = getJSONArray(key)
        return List(array.length()) { array.getJSONObject(it) }
    }

    private fun askGyro(lights: List<SharedLight>, thermostats: List<SharedThermostat>, reviewed: String) {
        val allowed = {
            if (active && until <= System.currentTimeMillis()) expired.run()
            active && !busy && reviewed == revision
        }
        val lamp = lights.firstOrNull { it.reviewable(lights) }
        val thermostat = thermostats.firstOrNull { it.editable }
        val prompt = when {
            lamp != null && thermostat != null -> "Light or temperature request"
            lamp != null -> "Light request"
            else -> "Temperature request"
        }
        val example = if (lamp != null) {
            val action = if (lamp.state == "on") "off" else "on"
            val name = if (lamp.name.endsWith(" light", true) || lamp.name.endsWith(" lamp", true))
                lamp.name else "${lamp.name} light"
            "Turn $action the $name."
        } else if (thermostat != null) {
            val target = BigDecimal.valueOf(thermostat.target)
            val step = BigDecimal.valueOf(thermostat.step)
            val next = listOf(target + step, target - step).firstOrNull { thermostat.allows(it.toDouble()) } ?: target
            "Set the temperature in ${thermostat.title} to ${next.stripTrailingZeros().toPlainString()} degrees."
        } else return
        gyro.show(prompt, example, allowed) { text ->
            send(JSONObject().put("op", "reviewAppliance").put("text", text).put("revision", reviewed)) { reply ->
                val change = reviewedAppliance(lights, thermostats, reviewed, reply::opt)
                if (change == null || revision != reviewed) {
                    erase("Devices changed. Refresh and review the settings again.")
                    return@send
                }
                bindLocation(reply)
                notice.text = ""
                val command = JSONObject().put("revision", reviewed)
                val builder = AlertDialog.Builder(host).setNegativeButton("Cancel", null)
                val confirm = when (change) {
                    is ApplianceChange.Light -> {
                        val action = if (change.on) "Turn on" else "Turn off"
                        builder.setTitle("Review light").setMessage("$action ${change.device.title}?")
                        command.put("op", "setLight").put("id", change.device.id).put("on", change.on)
                        action
                    }
                    is ApplianceChange.Temperature -> {
                        val device = change.device
                        builder.setTitle("Review temperature").setMessage(change.question)
                            .setView(label(change.current).apply {
                                setPadding(dp(24), dp(4), dp(24), dp(12))
                            })
                        command.put("op", "temperature").put("id", device.id).put("target", change.target)
                        "Set"
                    }
                }
                val confirmation = builder.setPositiveButton(confirm) { dialog, _ ->
                    if (review === dialog) send(command, unit = (change as? ApplianceChange.Temperature)?.device?.unit)
                }.showStyled(style)
                review = confirmation
                watchReview(confirmation)
                confirmation.setOnDismissListener { if (review === confirmation) review = null }
            }
        }
    }

    private fun render(data: JSONObject, input: JSONObject, scene: List<String>, expectedUnit: String?) {
        rows.removeAllViews()
        val lights = data.devices("lights")
        val thermostats = data.devices("thermostats")
        val failedIds = data.getJSONArray("failedIds").let { ids -> List(ids.length()) { ids.getString(it) } }
        // optInt/optDouble silently coerce strings or truncate fractional counts.
        val applied = data.opt("applied") as? Int ?: -1
        val names = applianceTitles((lights + thermostats).map { it.getString("id") to it.optString("name") })
        fun name(row: JSONObject) = names.getValue(row.getString("id"))
        val lamps = lights.map {
            SharedLight(it.getString("id"), name(it), it.optString("state"), it.optBoolean("failed"),
                it.optString("name"))
        }
        val id = input.optString("id")
        val op = input.getString("op")
        val shown = thermostats.map {
            SharedThermostat(it.getString("id"), name(it), it.optString("unit"), it.optString("state"),
                it.optDouble("min"), it.optDouble("max"), it.optDouble("step"),
                (it.opt("target") as? Number)?.toDouble() ?: Double.NaN,
                it.optBoolean("adjustable"), it.getBoolean("failed"))
        }
        notice.text = when (op) {
            "temperature" -> if (verifiedTemperature(id, input.getDouble("target"), expectedUnit, shown, applied))
                "Change verified." else "Change unconfirmed. Refresh to check."
            "setLight" -> switchReceipt(id, input.getBoolean("on"), lamps, failedIds, applied)
                ?: return erase("Change unconfirmed. Refresh to check the device.")
            "evening", "retry" -> eveningReceipt(scene, lamps, failedIds, applied)
                ?: return erase("Change unconfirmed. Refresh to check the device.")
            "status" -> "Devices changed. Review the new settings."
            else -> "Shared until " + DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(until))
        }
        if (thermostats.isEmpty() && lights.isEmpty()) {
            rows.addView(label("No shared devices available."))
        }

        val reviewed = revision
        fun command(action: String) = JSONObject().put("op", action).put("revision", reviewed)
        fun entry() = LinearLayout(host).apply {
            orientation = VERTICAL
            background = Plasma.fill(style.field, dp(22).toFloat())
            setPadding(dp(16), dp(14), dp(16), dp(14))
            rows.addView(this, LayoutParams(full, wrap).apply { bottomMargin = dp(12) })
        }
        val askInitially = startWithGyro
        startWithGyro = false
        if (shown.any { it.editable } || lamps.any { it.reviewable(lamps) }) {
            if (askInitially && active && !busy) askGyro(lamps, shown, reviewed)
            rows.addView(control("Ask Gyro") { askGyro(lamps, shown, reviewed) },
                LayoutParams(full, wrap).apply { bottomMargin = dp(10) })
        }
        for ((index, device) in shown.withIndex()) {
            val thermostat = thermostats[index]
            val (_, title, unit, mode, min, max, step, target) = device
            fun reading(value: Double) = device.reading(value)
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
                    // Request a numeric keyboard without filtering out a localized
                    // decimal separator before the full entry can be checked.
                    isSingleLine = true
                    setRawInputType(InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_SIGNED or
                        InputType.TYPE_NUMBER_FLAG_DECIMAL)
                    hint = "New target in $unit"
                    isSaveEnabled = false
                    importantForAutofill = IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
                }
                val dialog = AlertDialog.Builder(host).setTitle(title)
                    .setMessage("Current target ${reading(target)} · $mode\nChoose ${reading(min)} to ${reading(max)} in ${reading(step)} steps.")
                    .setView(field).setNegativeButton("Cancel", null).setPositiveButton("Set", null).showStyled(style)
                review = dialog
                watchReview(dialog)
                dialog.setOnDismissListener { if (review === dialog) review = null }
                val confirm = dialog.getButton(AlertDialog.BUTTON_POSITIVE)
                confirm.isEnabled = false
                field.addTextChangedListener(object : TextWatcher {
                    override fun beforeTextChanged(s: CharSequence, start: Int, count: Int, after: Int) {}
                    override fun onTextChanged(s: CharSequence, start: Int, before: Int, count: Int) {}
                    override fun afterTextChanged(s: Editable) {
                        val value = device.manualTarget(s.toString())
                        confirm.text = if (value == null) "Set" else "Set ${reading(value)}"
                        confirm.isEnabled = value != null && value != target
                    }
                })
                confirm.setOnClickListener {
                    if (review !== dialog || !dialog.isShowing) return@setOnClickListener
                    val value = device.manualTarget(field.text.toString()) ?: return@setOnClickListener
                    if (value == target) return@setOnClickListener
                    dialog.dismiss()
                    send(command("temperature").put("id", device.id).put("target", value), unit = unit)
                }
            }.apply { contentDescription = "Change target for $title" }, full, wrap)
        }

        val selected = mutableSetOf<String>()
        val evening = control("Run Evening") {
            if (selected.isNotEmpty()) send(command("evening").put("ids", JSONArray(selected)), scene = selected.toList())
        }.apply { isEnabled = false }
        val choices = mutableListOf<CheckBox>()
        for ((index, lamp) in lamps.withIndex()) {
            val light = lights[index]
            val (lightId, title, state) = lamp
            val row = entry()
            row.addView(label(title, 20))
            row.addView(LinearLayout(host).apply {
                gravity = Gravity.CENTER_VERTICAL
                addView(label(state.replaceFirstChar { it.uppercase() }).apply { setTextColor(style.quiet) }, weight())
                if (lamp.available) {
                    val action = if (state == "on") "Turn off" else "Turn on"
                    addView(control(action) {
                        send(command("setLight").put("id", lightId).put("on", state == "off"))
                    }.apply { contentDescription = "$action $title" })
                }
            })
            if (light.optBoolean("failed")) row.addView(label("Unconfirmed. Refresh to check."))
            if (lamp.available) row.addView(CheckBox(host).apply {
                text = "Include in Evening"
                contentDescription = "Include $title in Evening"
                minHeight = dp(48)
                setTextColor(style.ink)
                buttonTintList = ColorStateList.valueOf(style.ink)
                style.control(this)
                choices.add(this)
                setOnCheckedChangeListener { _, checked ->
                    isActivated = checked
                    if (checked) selected.add(lightId) else selected.remove(lightId)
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
        val retryNames = eveningRetryNames(failedIds, lamps)
        if (retryNames != null) {
            val summary = "Retry applies Evening to " + retryNames.joinToString(", ") + "."
            rows.addView(label(summary))
            rows.addView(control("Retry failed lights") {
                send(command("retry"), scene = failedIds)
            }.apply { stateDescription = summary }, full, wrap)
        } else if (failedIds.isNotEmpty()) {
            rows.addView(label("Refresh Smart Home to check unavailable lights before retrying."))
        }
    }
}
