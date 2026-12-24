package garden.crux.home

import android.app.Activity
import android.os.Bundle
import org.json.JSONArray
import org.json.JSONObject

// Replace the entry point and connection only in the disposable test APK.
class GardenTrial : Activity() {
    private lateinit var panel: CalendarPanel

    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        val data = JSONObject(assets.open("lighting.json").bufferedReader().use { it.readText() })
        val stops = listOf(SolarStop(0.0, "night"), SolarStop(24.0, "night"))
        val style = LightingStyle(data, GardenWeather.CLEAR, SolarBlend(stops, 1.0))
        panel = CalendarPanel(this, HomeLink(this), style, { finish() }, FilesDueCount())
        setContentView(panel)
    }

    override fun onResume() { super.onResume(); panel.resume() }
    override fun onPause() { panel.clear(); super.onPause() }
}

class HomeLink(private val host: GardenTrial) {
    class Failure(val status: Int) : Exception()
    private val recovery = host.intent.getStringExtra("recovery")
    private val heldRead = if (recovery?.startsWith("review-retry") == true) 3 else 2
    private val seconds = if (recovery == null) 3600 else 3
    private val deadline = System.currentTimeMillis() + seconds * 1000
    private val reads = java.util.concurrent.atomic.AtomicInteger()
    private val release = java.util.concurrent.CountDownLatch(1)

    internal fun call(path: String, body: JSONObject, upload: ReviewUpload? = null): JSONObject {
        val allowed = !java.io.File(host.filesDir, "denied").exists()
        val op = body.getString("op")
        val read = reads.incrementAndGet()
        if (recovery != null) android.util.Log.i("DeadlineProbe", "$recovery $read $op")
        else android.util.Log.i("CalendarProbe", "$op allowed=$allowed")
        check(path == "/api/agenda")
        if (!allowed) throw Failure(403)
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
