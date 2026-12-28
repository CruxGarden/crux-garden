package garden.crux.home

import android.os.SystemClock
import android.util.JsonReader
import android.util.JsonToken
import java.io.ByteArrayOutputStream
import java.io.Closeable
import java.io.InputStream
import java.net.Proxy
import java.net.URL
import java.util.Base64
import javax.net.ssl.HttpsURLConnection
import org.json.JSONObject

private fun InputStream.bounded(limit: Int): String = use {
    val bytes = ByteArrayOutputStream()
    val chunk = ByteArray(4096)
    while (true) {
        val count = read(chunk)
        if (count < 0) break
        require(count > 0 && bytes.size() + count <= limit)
        bytes.write(chunk, 0, count)
    }
    bytes.toString("UTF-8")
}

// The provisioning tool creates one different family.json per participant.
// Read only the expected fields, with no saved URI or copy in Home storage.
internal fun readMeeting(stream: InputStream): VisitMeeting {
    val values = mutableMapOf<String, String>()
    val group = mutableListOf<String>()
    JsonReader(stream.bounded(4096).reader()).use { json ->
        fun text(): String {
            require(json.peek() == JsonToken.STRING)
            return json.nextString()
        }
        json.beginObject()
        while (json.hasNext()) {
            when (val field = json.nextName()) {
                "origin", "token", "signingKey", "peerKey", "discovery" ->
                    require(values.put(field, text()) == null)
                "groupKeys" -> {
                    require(group.isEmpty())
                    json.beginArray()
                    repeat(3) { group.add(text()) }
                    json.endArray()
                }
                else -> error("Unexpected family setting")
            }
        }
        json.endObject()
        require(json.peek() == JsonToken.END_DOCUMENT)
    }
    require(group.isEmpty() == values.containsKey("peerKey"))
    return VisitMeeting(values.getValue("origin"), values.getValue("token"), values.getValue("signingKey"),
        group.ifEmpty { listOf(values.getValue("peerKey")) }, values["discovery"])
}

/** One HTTP request at a time. Neither a redirected destination nor a new
 * credential can be supplied by the page, the other party or the service. */
private class MeetingHttp : Closeable {
    @Volatile private var active: HttpsURLConnection? = null
    @Volatile private var closed = false
    private val expires = SystemClock.elapsedRealtime() + 300000
    fun post(url: String, token: String, room: String, side: Int, wire: String): String {
        val connection = URL(url).openConnection(Proxy.NO_PROXY) as HttpsURLConnection
        active = connection
        try {
            val remaining = (expires - SystemClock.elapsedRealtime()).coerceAtMost(50000).toInt()
            check(!closed && remaining > 0)
            val data = JSONObject().put("room", room).put("side", side).put("data", wire)
                .toString().replace("\\/", "/").toByteArray()
            require(data.size <= 66000)
            connection.apply {
                instanceFollowRedirects = false
                useCaches = false
                connectTimeout = minOf(10000, remaining)
                readTimeout = remaining
                requestMethod = "POST"
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("Accept-Encoding", "identity")
                setRequestProperty("Authorization", "Bearer $token")
                setFixedLengthStreamingMode(data.size)
            }
            connection.outputStream.use { it.write(data) }
            require(connection.responseCode == 200)
            val result = JsonReader(connection.inputStream.bounded(66000).reader()).use {
                it.beginObject()
                require(it.nextName() == "data" && it.peek() == JsonToken.STRING)
                val value = it.nextString()
                it.endObject()
                require(it.peek() == JsonToken.END_DOCUMENT)
                value
            }
            check(!closed && SystemClock.elapsedRealtime() < expires)
            return result
        } finally {
            active = null
            connection.disconnect()
        }
    }

    override fun close() {
        closed = true
        // Disconnecting a pending TLS request can block the caller.
        active?.let { connection -> Thread { runCatching { connection.disconnect() } }.start() }
    }
}

/** The assisted window cannot drive direct sockets, saved contacts, ringing,
 * Home endpoints or TURN. A malformed or failed exchange ends this approval. */
internal class VisitAssistance(private val meeting: VisitMeeting, transport: MeetingPost? = null) : Closeable {
    private val http = MeetingHttp()
    private val send = transport ?: http::post
    private var lookup = false
    private var opened = false
    @Volatile private var closed = false
    private var expires = System.currentTimeMillis() + 300000

    private fun code(value: String, type: String): String {
        require(value.startsWith(VisitWire.PREFIX) && value.length <= VisitWire.MAX)
        val payload = value.removePrefix(VisitWire.PREFIX)
        val bytes = Base64.getDecoder().decode(payload)
        require(Base64.getEncoder().encodeToString(bytes) == payload)
        val body = JSONObject(String(bytes, Charsets.UTF_8))
        val deadline = body.opt("until") as Long
        require(deadline - System.currentTimeMillis() in 1..360000 && body.opt("type") == type &&
            !body.has("contact") && !body.has("meeting"))
        expires = minOf(expires, deadline)
        body.put("sdp", VisitWire.familyCandidates(body.opt("sdp") as String, lookup))
        val filtered = VisitWire.PREFIX + Base64.getEncoder().encodeToString(body.toString().toByteArray())
        require(filtered.length <= VisitWire.MAX - 89)
        return filtered
    }

    fun handle(action: String, body: JSONObject): JSONObject {
        if (action == "stop") {
            close()
            return JSONObject()
        }
        check(!closed && System.currentTimeMillis() < expires)
        val seat = meeting.groupSeat
        if (action == "options") {
            require(!opened && body.length() == 1)
            opened = true
            val info = JSONObject().put("family", meeting.family).put("discovery", meeting.discovery)
            return if (seat == null) info.put("paired", true)
                else info.put("groupSeat", seat).put("groupOnly", true).put("temporary", true)
        }
        check(opened)
        val prefix = if (seat == null) "family-" else "group-"
        val host = action == prefix + "host"
        val reply = action == prefix + "reply"
        require(host || reply || action == prefix + "join")
        val other = if (seat == null) null else body.opt("other") as Int
        val fields = 1 + (if (other == null) 0 else 1) + (if (host || reply) 1 else 0)
        val response = JSONObject()
        if (reply) {
            require(body.length() == fields)
            meeting.answer(other, code(body.opt("code") as String, "answer"), send)
        } else {
            lookup = body.has("discovery")
            require(body.length() == fields + (if (lookup) 2 else 1) && body.opt("family") == meeting.family)
            if (lookup) require(meeting.discovery != null && body.opt("discovery") == meeting.discovery)
            val offer = if (host) code(body.opt("code") as String, "offer") else null
            val remote = meeting.start(other, lookup, offer, send)
            response.put("code", code(remote, if (host) "answer" else "offer"))
        }
        check(!closed && System.currentTimeMillis() < expires)
        return response.put("verifiedPair", true)
    }

    override fun close() {
        closed = true
        http.close()
    }
}
