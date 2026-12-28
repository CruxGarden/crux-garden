package garden.crux.home

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.SystemClock
import java.io.Closeable
import java.io.IOException
import java.net.*
import java.security.SecureRandom
import java.security.cert.X509Certificate
import java.util.Base64
import java.util.concurrent.*
import javax.net.ssl.SSLSocket
import org.json.JSONObject

internal class VisitFailure(val status: Int) : Exception()

/** No cellular, VPN, router configuration, public lookup or cloud fallback. */
private class VisitNetwork(context: Context, direct: Boolean, remote: InetAddress?) {
    val here: InetAddress
    val allowed: (InetAddress) -> Boolean

    init {
        val manager = context.getSystemService(ConnectivityManager::class.java)
        val active = manager.activeNetwork
        val caps = manager.getNetworkCapabilities(active)
        val links = manager.getLinkProperties(active)?.linkAddresses.orEmpty()
        require(caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN) &&
            (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)))
        val local = links.sortedByDescending { it.address.address.size }.firstOrNull {
            val ip = it.address
            if (direct) VisitWire.publicRoute(ip) && (remote == null || ip.address.size == remote.address.size) &&
                (ip.address.size == 16 || it.prefixLength in 1..30)
            else ip.address.size == 4 && ip.isSiteLocalAddress && it.prefixLength in 8..30 &&
                (remote == null || VisitWire.sameLan(ip, it.prefixLength, remote))
        } ?: throw VisitFailure(422)
        here = InetAddress.getByAddress(local.address.address)
        allowed = { peer ->
            links.none { it.address == peer } && (remote == null || remote == peer) &&
                if (direct) VisitWire.publicRoute(peer) && peer.address.size == here.address.size &&
                    (here.address.size == 16 || VisitWire.usableAddress(here, local.prefixLength, peer))
                else VisitWire.sameLan(here, local.prefixLength, peer)
        }
        if (remote != null) require(allowed(remote))
    }
}

/** One offer only. An authenticated background listener hands this same
 * connection to the visit page. Nothing sends SDP in the background. */
internal class VisitAttempt(
    context: Context, private val contacts: VisitContacts, private val direct: Boolean,
    val saved: PhoneContact?, remote: InetAddress? = saved?.peer
) : Closeable {
    private val network = VisitNetwork(context, direct, remote)
    private val id = saved?.id ?: VisitContacts.newId()
    private val identity = contacts.identity(id, saved == null)
    private var deadline = SystemClock.elapsedRealtime() + 300000
    private var candidate: PhoneContact? = null
    @Volatile private var closed = false
    @Volatile private var listener: ServerSocket? = null
    @Volatile private var raw: Socket? = null
    private var tls: SSLSocket? = null
    private var port = 0

    private fun remaining(): Int {
        val ms = deadline - SystemClock.elapsedRealtime()
        check(ms > 0 && !closed)
        return ms.coerceAtMost(300000).toInt()
    }

    private fun code(value: String, type: String, address: InetAddress): String {
        require(value.startsWith(VisitWire.PREFIX) && value.length <= VisitWire.MAX)
        val payload = value.removePrefix(VisitWire.PREFIX)
        val bytes = Base64.getDecoder().decode(payload)
        require(Base64.getEncoder().encodeToString(bytes) == payload)
        val body = JSONObject(String(bytes, Charsets.UTF_8))
        val ms = body.getLong("until") - System.currentTimeMillis()
        require(ms in 1..360000 && body.getString("type") == type && !body.has("contact") && !body.has("meeting"))
        deadline = minOf(deadline, SystemClock.elapsedRealtime() + ms)
        body.put("sdp", VisitWire.filter(body.getString("sdp"), address))
        val result = VisitWire.PREFIX + Base64.getEncoder().encodeToString(body.toString().toByteArray())
        require(result.length <= VisitWire.MAX)
        return result
    }

    fun prepare(value: String) = code(value, "offer", network.here)
    fun listen(): JSONObject {
        val reserved = if (saved == null) contacts.all().map { it.port } else emptyList()
        val random = SecureRandom()
        repeat(if (saved == null) 12 else 1) {
            port = saved?.port ?: (49152 + random.nextInt(16384))
            if (port in reserved) return@repeat
            val server = ServerSocket()
            try {
                server.reuseAddress = true
                server.bind(InetSocketAddress(network.here, port), 2)
            } catch (_: IOException) {
                server.close()
                return@repeat
            }
            listener = server
            if (closed) { server.close(); error("Visit ended") }
            return when {
                saved != null -> JSONObject()
                direct -> JSONObject().put("invitation", VisitWire.invite(network.here, port))
                else -> JSONObject().put("address", network.here.hostAddress).put("port", port)
            }
        }
        throw VisitFailure(409)
    }

    fun accept(ringing: Boolean) {
        val server = checkNotNull(listener)
        server.use {
            while (!closed) {
                server.soTimeout = if (ringing) 0 else remaining()
                val socket = server.accept()
                raw = socket
                if (closed || !network.allowed(socket.inetAddress)) { socket.close(); continue }
                try {
                    tls = VisitWire.secure(socket, true, identity, saved?.pin, direct)
                    if (ringing) {
                        check(saved != null && VisitDirectory.rings(contacts.all(), saved))
                        deadline = SystemClock.elapsedRealtime() + 60000
                    }
                    return
                } catch (_: Exception) {
                    socket.close()
                }
            }
        }
        error("Visit ended")
    }

    private fun remember(socket: SSLSocket, hosted: Boolean) {
        if (saved != null || !direct) return
        val pin = VisitWire.pin(socket.session.peerCertificates.single() as X509Certificate)
        require(pin != VisitWire.pin(identity.cert))
        candidate = PhoneContact(id, socket.inetAddress, port, pin, hosted)
    }

    private fun send(socket: SSLSocket, value: String) {
        remaining()
        socket.outputStream.write((value + "\n").toByteArray(Charsets.US_ASCII))
        socket.outputStream.flush()
    }

    fun offer(value: String): String {
        if (tls == null) accept(false)
        return checkNotNull(tls).use {
            send(it, value)
            it.soTimeout = remaining()
            val answer = code(VisitWire.readLine(it.inputStream.buffered()), "answer", it.inetAddress)
            remember(it, true)
            send(it, "ok")
            answer
        }
    }

    fun join(end: VisitWire.Endpoint): JSONObject {
        port = end.port
        val socket = Socket()
        raw = socket
        remaining()
        socket.bind(InetSocketAddress(network.here, 0))
        socket.connect(InetSocketAddress(end.peer, port), 7000)
        val wire = VisitWire.secure(socket, false, identity, saved?.pin, direct)
        tls = wire
        wire.soTimeout = if (saved == null) 10000 else 60000
        return JSONObject().put("code", code(VisitWire.readLine(wire.inputStream.buffered()), "offer", end.peer))
    }

    fun reply(value: String) {
        checkNotNull(tls).use {
            send(it, code(value, "answer", network.here))
            it.soTimeout = 7000
            check(VisitWire.readLine(it.inputStream) == "ok")
            remember(it, false)
        }
    }

    fun card(): String {
        checkNotNull(candidate)
        return VisitWire.pin(identity.cert)
    }

    fun save(pin: String) {
        val other = checkNotNull(candidate)
        require(pin == other.pin)
        contacts.save(other)
        candidate = null
    }

    fun interrupt() {
        closed = true
        runCatching { listener?.close() }
        runCatching { raw?.close() }
    }

    override fun close() {
        interrupt()
        if (saved == null) runCatching { contacts.discard(id) }
    }
}

/** Page actions run in sequence off the UI thread. Listening never blocks polls. */
internal class VisitExchange(private val context: Context, private val contacts: VisitContacts,
    private var incoming: VisitAttempt?, meeting: VisitMeeting? = null,
    answer: MeetingRoute? = null) : Closeable {
    private val assisted = meeting?.let { VisitAssistance(it, answer) }
    fun grant(address: String): String = checkNotNull(assisted).grant(address)
    @Volatile private var closed = false
    private val work = Executors.newSingleThreadExecutor()
    private val host = Executors.newSingleThreadExecutor()
    @Volatile private var attempt: VisitAttempt? = null
    private var result: Future<String>? = null
    private fun stop() {
        assisted?.close()
        incoming?.close()
        incoming = null
        attempt?.close()
        attempt = null
        result?.cancel(true)
        result = null
    }

    fun post(body: JSONObject, done: (Int, JSONObject) -> Unit) {
        val action = body.getString("action")
        if (action == "stop") {
            attempt?.interrupt()
            assisted?.close()
        }
        work.execute {
            try {
                if (!closed) done(200, handle(action, body))
            } catch (e: Exception) {
                stop()
                done((e as? VisitFailure)?.status ?: if (e is IllegalArgumentException) 400 else 409, JSONObject())
            }
        }
    }

    private fun handle(action: String, body: JSONObject): JSONObject {
        if (assisted != null) return assisted.handle(action, body)
        val id = body.optString("id", "")
        when (action) {
            "stop" -> stop()
            "options" -> return JSONObject().put("incoming", incoming?.saved?.let { JSONObject().put("id", it.id).put("label", it.label) })
            "local" -> return JSONObject().put("address", VisitNetwork(context, false, null).here.hostAddress)
            "direct-status" -> return contacts.status()
            "direct-rename", "direct-ringing", "direct-forget" -> {
                check(attempt == null && incoming == null)
                contacts.update(action, id, body)
            }
            "direct-card" -> return JSONObject().put("card", checkNotNull(attempt).card())
            "direct-save" -> checkNotNull(attempt).save(body.getString("card"))
            "poll" -> {
                val pending = checkNotNull(result)
                if (pending.isDone) {
                    result = null
                    return JSONObject().put("code", pending.get())
                }
            }
            "reply" -> checkNotNull(attempt).reply(body.getString("code"))
            "host", "direct-host", "direct-wait" -> {
                check(attempt == null)
                val saved = if (action == "direct-wait") contacts.select(id) else null
                val pending = incoming
                if (pending != null) require(saved != null && pending.saved == saved && saved.ringing)
                val call = pending ?: VisitAttempt(context, contacts, action != "host", saved)
                incoming = null
                attempt = call
                check(!closed)
                val code = call.prepare(body.getString("code"))
                val info = if (pending == null) call.listen() else JSONObject()
                result = host.submit<String> { call.offer(code) }
                return info
            }
            "join", "direct-join", "direct-call" -> {
                check(attempt == null && incoming == null)
                val saved = if (action == "direct-call") contacts.select(id) else null
                val end = when {
                    saved != null -> VisitWire.Endpoint(saved.peer, saved.port)
                    action == "direct-join" -> VisitWire.decode(body.getString("invitation"))
                    else -> VisitWire.Endpoint(VisitWire.ipv4(body.getString("address")), body.getInt("port"))
                }
                require(end.port in 49152..65535)
                val call = VisitAttempt(context, contacts, action != "join", saved, end.peer)
                attempt = call
                check(!closed)
                return call.join(end)
            }
            else -> throw VisitFailure(403)
        }
        return JSONObject()
    }

    override fun close() {
        closed = true
        assisted?.close()
        attempt?.interrupt()
        incoming?.interrupt()
        work.execute { stop() }
        work.shutdown()
        host.shutdownNow()
    }
}
