package garden.crux.home

import android.app.Activity
import android.os.Bundle
import org.json.JSONArray
import org.json.JSONObject

// Replace the entry point and connection only in the disposable test APK.
class GardenTrial : Activity() {
    private lateinit var panel: HouseholdPanel

    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        val data = JSONObject(assets.open("lighting.json").bufferedReader().use { it.readText() })
        val stops = listOf(SolarStop(0.0, "night"), SolarStop(24.0, "night"))
        val style = LightingStyle(data, GardenWeather.CLEAR, SolarBlend(stops, 1.0))
        panel = if (intent.hasExtra("smart")) SmartHomePanel(this, HomeLink(this), style, { finish() })
                else CalendarPanel(this, HomeLink(this), style, { finish() }, FilesDueCount())
        setContentView(panel)
    }

    override fun onResume() { super.onResume(); panel.resume() }
    override fun onPause() { panel.clear(); super.onPause() }
}

class HomeLink(private val host: GardenTrial) {
    internal val profile: PhoneProfile? = null
    val profileName: String? = null
    val edit = false
    internal fun open(path: String, head: Boolean = false): javax.net.ssl.HttpsURLConnection =
        error("Unexpected network request in the isolated Calendar fixture")
    class Failure(val status: Int) : Exception()
    internal fun preview(id: String, revision: String, recheck: Boolean): JSONObject =
        error("Unexpected file preview in the isolated Calendar fixture")
    private val recovery = host.intent.getStringExtra("recovery")
    private val heldRead = if (recovery?.startsWith("review-retry") == true) 3 else 2
    private val seconds = if (recovery == null) 3600 else 3
    private val deadline = System.currentTimeMillis() + seconds * 1000
    private val reads = java.util.concurrent.atomic.AtomicInteger()
    private val release = java.util.concurrent.CountDownLatch(1)
    private var target = 69.5

    private fun temperature(body: JSONObject, upload: ReviewUpload?): JSONObject {
        val change = body.getString("op") == "temperature"
        if (change) {
            check(target == 69.5 && body.getString("revision") == "original")
            check(body.getString("id") == "climate.hall" && body.getDouble("target") == 69.5005)
            checkNotNull(upload).send(byteArrayOf(1)) { java.io.ByteArrayOutputStream() }
            target = 69.5005
        } else check(body.getString("op") in listOf("status", "refresh") && upload == null)
        val hall = JSONObject().put("id", "climate.hall").put("name", "Hall").put("state", "heat")
            .put("unit", "°F").put("min", 60).put("max", 80).put("adjustable", true)
            .put("step", 0.0005).put("target", target).put("current", 68).put("failed", false)
        return JSONObject().put("until", deadline).put("revision", if (target == 69.5) "original" else "changed")
            .put("connected", true).put("lights", JSONArray()).put("failedIds", JSONArray())
            .put("thermostats", JSONArray().put(hall)).put("applied", if (change) 1 else 0)
    }

    // The original reply arrives first. Only the independent status read
    // knows that permission ended or the reviewed lamp changed.
    private fun devices(mode: String, op: String, upload: ReviewUpload?): JSONObject {
        val review = mode == "review"
        // Typing or inspecting controls on a slow emulator can cross an
        // ordinary poll. Keep returning the original snapshot until submission.
        val read = reads.updateAndGet { if (it == 1 && op == "status") it else it + 1 }
        when (read) {
            1 -> check(op == "refresh" || op == "status")
            2 -> {
                check(op == if (review) "reviewAppliance" else "refresh")
                if (review) checkNotNull(upload).send(byteArrayOf(1)) { java.io.ByteArrayOutputStream() }
                check(release.await(25, java.util.concurrent.TimeUnit.SECONDS))
                if (review) return JSONObject().put("kind", "light").put("id", "light.study")
                    .put("revision", "old").put("on", true)
            }
            3 -> {
                check(op == "status" && upload == null)
                release.countDown()
                Thread.sleep(1500)
                if (!review) throw Failure(403)
            }
            else -> error("Unexpected device request")
        }
        val light = JSONObject().put("name", "Study").put("id", "light.study")
            .put("state", if (read == 3) "on" else "off").put("failed", false)
        // Home advances the revision on Refresh, even for an unchanged lamp.
        return JSONObject().put("revision", if (read == 1) "old" else "new").put("until", deadline)
            .put("connected", true).put("lights", JSONArray().put(light))
            .put("thermostats", JSONArray()).put("failedIds", JSONArray()).put("applied", 0)
    }

    internal fun call(path: String, body: JSONObject, upload: ReviewUpload? = null): JSONObject {
        val allowed = !java.io.File(host.filesDir, "denied").exists()
        val op = body.getString("op")
        host.intent.getStringExtra("smart")?.let {
            check(path == "/api/lights")
            if (it == "temperature") return temperature(body, upload)
            return devices(it, op, upload)
        }
        val read = reads.incrementAndGet()
        if (recovery != null) android.util.Log.i("DeadlineProbe", "$recovery $read $op")
        else android.util.Log.i("CalendarProbe", "$op allowed=$allowed")
        check(path == "/api/agenda")
        if (!allowed) throw Failure(403)
        host.intent.getStringExtra("opening")?.let { mode ->
            android.util.Log.i("OpeningProbe", "$mode $read $op")
            check(op == "list" && upload == null)
            when (mode) {
                "reconnect" -> if (read == 1) throw java.io.EOFException()
                "offline" -> throw java.net.SocketException()
                "denied" -> throw Failure(403)
                "identity" -> throw java.security.cert.CertificateException()
            }
        }
        if (op == "reviewTimer" && recovery?.startsWith("review") == true) {
            check(read == heldRead + 1 && System.currentTimeMillis() > deadline + 1000)
            checkNotNull(upload).send(byteArrayOf(1)) { java.io.ByteArrayOutputStream() }
            return JSONObject().put("seconds", 3600)
        }
        check(upload == null && op == "list")
        if (recovery != null) {
            // Hold the automatic read until a fresh list follows a failed
            // manual refresh or a timer proposal. Never create a timer.
            // In retry cases, let the first deadline read time out before
            // Gyro interrupts its one permitted recovery read.
            if (read in 2 until heldRead) throw java.net.SocketTimeoutException()
            when (read) {
                heldRead -> release.await(20, java.util.concurrent.TimeUnit.SECONDS)
                heldRead + 1 -> {
                    check(System.currentTimeMillis() > deadline + 1000)
                    throw java.net.SocketTimeoutException()
                }
                heldRead + 2 -> {
                    release.countDown()
                    if (recovery.endsWith("denied")) throw Failure(403)
                    if (recovery.endsWith("timeout")) throw java.net.SocketTimeoutException()
                }
            }
        }
        val item = JSONObject().put("id", "timer").put("title", "Private timer").put("at", deadline)
            .put("occurrence", deadline).put("kind", "reminder").put("timerSeconds", seconds)
            .put("condition", "always").put("repeat", "none").put("missed", "latest")
            .put("revision", 0).put("due", false)
        if (recovery != null) {
            val due = JSONArray()
            if (read == heldRead + 2) due.put(item.put("due", true))
            return JSONObject().put("items", JSONArray().put(item))
                .put("history", JSONArray()).put("due", due)
        }
        val reminder = JSONObject(item.toString()).put("id", "draft").put("title", "Private reminder")
        reminder.remove("timerSeconds")
        return JSONObject().put("items", JSONArray().put(item).put(reminder))
            .put("history", JSONArray()).put("due", JSONArray())
    }
}
