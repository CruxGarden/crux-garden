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
    private val deadline = System.currentTimeMillis() + 3_600_000

    internal fun call(path: String, body: JSONObject, upload: ReviewUpload? = null): JSONObject {
        val allowed = !java.io.File(host.filesDir, "denied").exists()
        android.util.Log.i("CalendarProbe", body.getString("op") + " allowed=" + allowed)
        check(path == "/api/agenda" && upload == null && body.getString("op") == "list")
        if (!allowed) throw Failure(403)
        val item = JSONObject().put("id", "timer").put("title", "Private timer").put("at", deadline)
            .put("occurrence", deadline).put("kind", "reminder").put("timerSeconds", 3600)
            .put("condition", "always").put("repeat", "none").put("missed", "latest")
            .put("revision", 0).put("due", false)
        val reminder = JSONObject(item.toString()).put("id", "draft").put("title", "Private reminder")
        reminder.remove("timerSeconds")
        return JSONObject().put("items", JSONArray().put(item).put(reminder))
            .put("history", JSONArray()).put("due", JSONArray())
    }
}
