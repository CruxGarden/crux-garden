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

// The relay authorization is distinct from the identity file and meeting token.
internal fun readPass(stream: InputStream): MeetingPass {
    val values = mutableMapOf<String, String>()
    var expires: Long? = null
    JsonReader(stream.bounded(2048).reader()).use { json ->
        json.beginObject()
        while (json.hasNext()) {
            when (val name = json.nextName()) {
                "format", "address", "user", "credential" -> {
                    require(json.peek() == JsonToken.STRING && values.put(name, json.nextString()) == null)
                }
                "expires" -> {
                    require(expires == null && json.peek() == JsonToken.NUMBER)
                    expires = json.nextString().toLong()
                }
                else -> error("Unexpected pass setting")
            }
        }
        json.endObject()
        require(json.peek() == JsonToken.END_DOCUMENT && values["format"] == "crux-family-relay-1")
    }
    return MeetingPass(values.getValue("address"), values.getValue("user"),
        values.getValue("credential"), requireNotNull(expires))
}

private class EmptyWait : Exception()

/** One HTTP request at a time. Neither a redirected destination nor a new
 * credential can be supplied by the page, the other party or the service. */
internal class MeetingHttp(limit: Long = 300000L) : Closeable {
    @Volatile private var active: HttpsURLConnection? = null
    @Volatile private var closed = false
    private val expires = SystemClock.elapsedRealtime() + limit
    private val wall = System.currentTimeMillis() + limit

    fun listening(meeting: VisitMeeting, route: MeetingRoute) {
        while (true) {
            var ready = true
            try {
                meeting.ring(true, route) { url, token, room, side, data ->
                    post(url, token, room, side, data).also { ready = false }
                }
                return
            } catch (_: EmptyWait) {
                // Only a bodyless 408 on the initial long poll is retryable.
                // Try again with a new nonce and no rapid server-driven loop.
                check(ready && !closed && SystemClock.elapsedRealtime() < expires)
                Thread.sleep(1000)
            }
        }
    }

    fun post(url: String, token: String, room: String, side: Int, wire: String): String {
        val connection = URL(url).openConnection(Proxy.NO_PROXY) as HttpsURLConnection
        active = connection
        try {
            val remaining = (expires - SystemClock.elapsedRealtime()).coerceAtMost(50000).toInt()
            check(!closed && remaining > 0 && System.currentTimeMillis() < wall)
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
            if (connection.responseCode == 408 && connection.errorStream?.use { it.read() } in listOf(-1, null))
                throw EmptyWait()
            require(connection.responseCode == 200)
            val result = JsonReader(connection.inputStream.bounded(66000).reader()).use {
                it.beginObject()
                require(it.nextName() == "data" && it.peek() == JsonToken.STRING)
                val value = it.nextString()
                it.endObject()
                require(it.peek() == JsonToken.END_DOCUMENT)
                value
            }
            check(!closed && SystemClock.elapsedRealtime() < expires && System.currentTimeMillis() < wall)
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

/** One private call window. Ringing and relay use are separately authorized.
 * The window can never drive direct sockets, saved contacts or Home endpoints. */
internal class VisitAssistance(private val meeting: VisitMeeting, private val answer: MeetingRoute? = null,
    transport: MeetingPost? = null) : Closeable {
    private val http = MeetingHttp()
    private val send = transport ?: http::post
    @Volatile private var route: MeetingRoute? = answer
    @Volatile private var issued = false
    @Volatile private var began = false
    private var rang = false
    private fun current() = !closed && System.currentTimeMillis() < expires &&
        (route != MeetingRoute.RELAY || meeting.relay?.valid() == true)

    // Only the native prompt, after the user confirms this address, may
    // deliver a single credential directly to this local WebRTC page.
    fun grant(address: String): String {
        check(current() && opened && !issued && !began && (route == null || route == MeetingRoute.RELAY))
        val pass = requireNotNull(meeting.relay)
        require(address == pass.address && pass.valid())
        route = MeetingRoute.RELAY
        issued = true
        return JSONObject().put("format", "crux-family-relay-1").put("expires", pass.expires)
            .put("address", pass.address).put("user", pass.user).put("credential", pass.credential).toString()
    }

    private fun select(body: JSONObject, fields: Int): MeetingRoute {
        val next = when {
            body.has("relay") -> {
                require(meeting.relay?.valid() == true && body.opt("relay") == meeting.relay?.address)
                MeetingRoute.RELAY
            }
            body.has("discovery") -> {
                require(meeting.discovery != null && body.opt("discovery") == meeting.discovery)
                MeetingRoute.LOOKUP
            }
            else -> MeetingRoute.DIRECT
        }
        require(body.length() == fields + (if (next == MeetingRoute.DIRECT) 1 else 2) &&
            body.opt("family") == meeting.family && (route == null || route == next))
        route = next
        return next
    }

    @Volatile private var opened = false
    @Volatile private var closed = false
    @Volatile private var expires = System.currentTimeMillis() + 300000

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
        body.put("sdp", VisitWire.familyCandidates(body.opt("sdp") as String,
            route == MeetingRoute.LOOKUP, route == MeetingRoute.RELAY))
        val filtered = VisitWire.PREFIX + Base64.getEncoder().encodeToString(body.toString().toByteArray())
        require(filtered.length <= VisitWire.MAX - 89)
        return filtered
    }

    fun handle(action: String, body: JSONObject): JSONObject {
        if (action == "stop") {
            close()
            return JSONObject()
        }
        check(current())
        val seat = meeting.groupSeat
        if (action == "options") {
            require(!opened && body.length() == 1)
            opened = true
            val info = JSONObject().put("family", meeting.family)
            if (answer == null || answer == MeetingRoute.LOOKUP) info.put("discovery", meeting.discovery)
            if (answer == null || answer == MeetingRoute.RELAY) info.put("relay", meeting.relay?.address)
            if (seat != null) return info.put("groupSeat", seat).put("groupOnly", true).put("temporary", true)
            info.put("paired", true)
            return when (answer) {
                MeetingRoute.DIRECT -> info.put("answerDirect", true)
                MeetingRoute.RELAY -> info.put("answerRelay", checkNotNull(meeting.relay).address)
                MeetingRoute.LOOKUP -> info.put("answerDiscovery", checkNotNull(meeting.discovery))
                null -> info.put("canRing", true)
            }
        }
        check(opened)
        if (action == "ring") {
            check(answer == null && seat == null && !began && !rang && !issued)
            rang = true
            meeting.ring(false, select(body, 1), send)
            check(current())
            return JSONObject()
        }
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
            began = true
            val selected = select(body, fields)
            require((selected == MeetingRoute.RELAY) == issued && (!host || answer == null))
            val offer = if (host) code(body.opt("code") as String, "offer") else null
            val remote = meeting.start(other, selected, offer, send)
            response.put("code", code(remote, if (host) "answer" else "offer"))
        }
        check(current())
        return response.put("verifiedPair", true)
    }

    override fun close() {
        closed = true
        http.close()
    }
}
