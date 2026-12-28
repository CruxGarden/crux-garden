package garden.crux.home

import com.google.crypto.tink.subtle.Ed25519Sign
import com.google.crypto.tink.subtle.Ed25519Verify
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

/** One explicitly chosen family.json. Never a Home grant, web credential or saved direct contact.
 * Wire format matches TvPair.h and TvMeeting.h, with a distinct challenge for an incoming ring. */
internal class VisitMeeting(
    origin: String, private val token: String, seed: String, keys: List<String>, val discovery: String?,
) {
    val family = origin.removePrefix("https://")
    val groupSeat: Int?
    private val signer: Ed25519Sign
    private val peers: List<Ed25519Verify>
    private val roster: String
    private val random = SecureRandom()

    private fun ByteArray.hex() = joinToString("") { "%02x".format(it) }
    private fun digest(value: ByteArray) = MessageDigest.getInstance("SHA-256").digest(value).hex()
    private fun key(value: String): ByteArray {
        require(value.matches(Regex("[a-f0-9]{64}")) && value != "0".repeat(64) && value != token)
        return ByteArray(32) { value.substring(2 * it, 2 * it + 2).toInt(16).toByte() }
    }

    private val reserved = (keys + seed + token.lowercase()).map { digest(it.toByteArray()) }.toSet()
    var relay: MeetingPass? = null
        private set

    fun attach(pass: MeetingPass) {
        check(round == 0 && pinned == null && relay == null)
        require(digest(pass.credential.toByteArray()) !in reserved && !pass.address.contains(token, true))
        relay = pass
    }

    init {
        val host = family.substringBefore(':')
        require(origin == "https://$family" && host.length <= 253 &&
            host.split('.').all { it.matches(Regex("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")) })
        // Match the URL parser in the visit page, including its canonical numeric address requirement.
        if (host.split('.').all { it.matches(Regex("[0-9]+|0x[a-f0-9]*")) }) VisitWire.ipv4(host)
        if (family != host) {
            val port = family.substringAfter(':').toInt()
            require(port in 1..65535 && port != 443 && family == "$host:$port")
        }
        if (discovery != null) {
            val port = discovery.substringAfterLast(':').toInt()
            require(port in 1..65535 && discovery == "stun:$host:$port")
        }
        require(token.matches(Regex("[a-zA-Z0-9_-]{43,128}")) && !host.contains(token, ignoreCase = true))
        require(keys.size == 1 || keys.size == 3)
        require(reserved.size == keys.size + 2 && (keys + seed + token.lowercase()).none { it in origin })
        val privateSeed = key(seed)
        val local = try {
            signer = Ed25519Sign(privateSeed)
            Ed25519Sign.KeyPair.newKeyPairFromSeed(privateSeed).publicKey.hex()
        } finally {
            privateSeed.fill(0)
        }
        groupSeat = keys.indexOf(local).takeIf { it >= 0 }
        require((keys.size == 3) == (groupSeat != null))
        val publicKeys = keys.map(::key)
        peers = publicKeys.map(::Ed25519Verify)
        roster = digest(publicKeys.reduce { a, b -> a + b })
    }

    // State belongs to the single native exchange worker. Links in a group run
    // in the same order on all three screens, pinned to one explicit route.
    private var round = 0
    private var pinned: MeetingRoute? = null
    private var incoming: Boolean? = null
    private fun path(route: MeetingRoute, ring: Boolean = false) = when (route) {
        MeetingRoute.DIRECT -> if (ring) "notify/" else "direct/"
        MeetingRoute.LOOKUP -> (if (ring) "notify-lookup/" else "lookup/") + requireNotNull(discovery) + "/"
        MeetingRoute.RELAY -> {
            val pass = requireNotNull(relay)
            check(pass.valid())
            (if (ring) "notify-relay/" else "relay/") + pass.address + "/"
        }
    }

    private var pending: Edge? = null
    private inner class Edge(val other: Int, val side: Int, val path: String) {
        var attempt = ""
        fun post(phase: String, payload: String, send: MeetingPost): String {
            val prefix = "$path$phase/"
            val room = digest("$prefix$token/$attempt".toByteArray())
            val context = "$prefix$room/"
            val signature = signer.sign("$context$side/$payload".toByteArray())
            val wire = Base64.getEncoder().encodeToString(signature) + "." + payload
            require(wire.length <= VisitWire.MAX)
            val response = send("https://$family/v1/meet", token, room, side, wire)
            require(response.length in 89..VisitWire.MAX && response[88] == '.')
            val proof = Base64.getDecoder().decode(response.substring(0, 88))
            require(proof.size == 64 && Base64.getEncoder().encodeToString(proof) == response.substring(0,88))
            val data = response.substring(89)
            peers[other].verify(proof, "$context${1-side}/$data".toByteArray())
            return data
        }
    }

    /** Ringing signs a fresh, route-specific challenge. No SDP, display name,
     * pass or media permission travels in the notification. */
    fun ring(listen: Boolean, route: MeetingRoute, send: MeetingPost) {
        check(groupSeat == null && pinned == null && round == 0 && pending == null)
        val edge = Edge(0, if (listen) 1 else 0, "crux-tv-auth-1/$family/" + path(route, true))
        val nonce = ByteArray(16).also(random::nextBytes).hex()
        val expected = if (listen) "knock." else "listen."
        val data = edge.post("ready", (if (listen) "listen." else "knock.") + nonce, send)
        require(data.startsWith(expected))
        val peer = data.removePrefix(expected)
        require(peer.matches(Regex("[a-f0-9]{32}")) && peer != nonce)
        edge.attempt = if (listen) peer + nonce else nonce + peer
        require(edge.post("confirm", "confirm.$peer", send) == "confirm.$nonce")
        pinned = route
        incoming = listen
    }

    /** A signed fresh challenge is required before exchanging any SDP. */
    fun start(other: Int?, route: MeetingRoute, offer: String?, send: MeetingPost): String {
        check(pending == null && (pinned == null || pinned == route))
        check(incoming == null || incoming == (offer == null))
        val seat = groupSeat
        val base = if (seat == null) {
            require(other == null && round == 0)
            "crux-tv-auth-1/$family/"
        } else {
            require(round < 2 && other != null && other == (if (round >= seat) round + 1 else round))
            require((seat < other) == (offer != null))
            "crux-tv-group-1/$family/$roster/${minOf(other, seat)}-${maxOf(other, seat)}/"
        }
        val path = base + path(route)
        pinned = route
        val edge = Edge(other ?: 0, if (offer == null) 1 else 0, path)
        val nonce = ByteArray(16).also(random::nextBytes).hex()
        val peer = edge.post("ready", nonce, send)
        require(peer.matches(Regex("[a-f0-9]{32}")) && peer != nonce)
        edge.attempt = if (offer == null) peer + nonce else nonce + peer
        require(edge.post("confirm", "", send).isEmpty())
        val value = edge.post("offer", offer ?: "", send)
        if (offer == null) {
            pending = edge
            return value
        }
        require(value.isEmpty())
        val answer = edge.post("answer", "", send)
        round++
        return answer
    }

    fun answer(other: Int?, code: String, send: MeetingPost) {
        val edge = checkNotNull(pending)
        require((if (groupSeat == null) null else edge.other) == other)
        require(edge.post("answer", code, send).isEmpty())
        pending = null
        round++
    }
}

internal typealias MeetingPost = (url: String, token: String, room: String, side: Int, wire: String) -> String


internal enum class MeetingRoute { DIRECT, LOOKUP, RELAY }

// A separately issued, per-participant pass. Avoid a data class so logging a
// session can never accidentally stringify the credential.
internal class MeetingPass(val address: String, val user: String, val credential: String, val expires: Long) {
    fun valid() = expires - System.currentTimeMillis() / 1000 in 1L..90L * 86400
    init {
        val host = address.substringAfter("turns:").substringBefore(':')
        val port = address.substringAfterLast(':').toInt()
        require(address == "turns:$host:$port" && port in 1..65535 && host.length <= 253 && '.' in host &&
            host.substringAfterLast('.').matches(Regex("[a-zA-Z]{2,63}")) &&
            host.split('.').all { it.matches(Regex("[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?")) })
        require(user.matches(Regex("[0-9a-f]{32}")) && credential.matches(Regex("[0-9a-f]{64}")))
        require(!host.contains(user, true) && !host.contains(credential, true) && valid())
    }
}
