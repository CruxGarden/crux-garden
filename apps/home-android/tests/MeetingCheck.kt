package garden.crux.home

import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.Signature
import java.util.Base64

private fun ByteArray.hex() = joinToString("") { "%02x".format(it) }
private fun digest(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes).hex()
private fun random(size: Int) = ByteArray(size).also(SecureRandom()::nextBytes).hex()
private const val origin = "https://family.example"
private const val lookup = "stun:family.example:3478"
private val token = random(32)
private val keys = List(3) { KeyPairGenerator.getInstance("Ed25519").generateKeyPair() }
private val seeds = keys.map { it.private.encoded.takeLast(32).toByteArray().hex() }
private val roster = keys.map { it.public.encoded.takeLast(32).toByteArray() }
private val ids = roster.map { it.hex() }

private fun reject(block: () -> Unit) {
    check(runCatching(block).isFailure) { "Invalid meeting accepted" }
}

// A JDK peer speaks the independently specified TV protocol. Require each
// phase and validate the Android signature before signing any response.
private fun visit(local: Int, peer: Int?, discover: Boolean, meeting: VisitMeeting) {
    val group = peer != null
    val other = peer ?: (1 - local)
    val host = local < other
    val side = if (host) 0 else 1
    val route = if (discover) "lookup/$lookup" else "direct"
    val edge = if (!group) "crux-tv-auth-1/family.example" else
        "crux-tv-group-1/family.example/${digest(roster.reduce { a, b -> a + b })}/${minOf(local, other)}-${maxOf(local, other)}"
    var attempt = ""
    val phases = ArrayDeque(listOf("ready", "confirm", "offer", "answer"))
    val send: MeetingPost = { endpoint, credential, room, sender, wire ->
        check(endpoint == "$origin/v1/meet" && credential == token && sender == side)
        val phase = phases.removeFirst()
        val path = "$edge/$route/$phase/"
        check(room == digest("$path$token/$attempt".toByteArray()))
        val data = wire.substringAfter('.')
        Signature.getInstance("Ed25519").apply {
            initVerify(keys[local].public)
            update("$path$room/$side/$data".toByteArray())
            check(verify(Base64.getDecoder().decode(wire.substringBefore('.'))))
        }
        val response = when (phase) {
            "ready" -> {
                check(data.matches(Regex("[a-f0-9]{32}")))
                random(16).also { attempt = if (host) data + it else it + data }
            }
            "confirm" -> { check(data.isEmpty()); "" }
            "offer" -> { check(data == (if (host) "offer" else "")); if (host) "" else "offer" }
            else -> { check(data == (if (host) "" else "answer")); if (host) "answer" else "" }
        }
        val signature = Signature.getInstance("Ed25519").run {
            initSign(keys[other].private)
            update("$path$room/${1-side}/$response".toByteArray())
            sign()
        }
        Base64.getEncoder().encodeToString(signature) + "." + response
    }
    if (host) check(meeting.start(peer, discover, "offer", send) == "answer")
    else {
        check(meeting.start(peer, discover, null, send) == "offer")
        meeting.answer(peer, "answer", send)
    }
    check(phases.isEmpty())
}

fun main() {
    val never: MeetingPost = { _, _, _, _, _ -> error("Unexpected packet") }
    fun pair(i: Int) = VisitMeeting(origin, token, seeds[i], listOf(ids[1-i]), lookup)
    fun group(i: Int) = VisitMeeting(origin, token, seeds[i], ids, lookup)
    for (seat in 0..1) {
        val session = pair(seat)
        check(session.groupSeat == null)
        visit(seat, null, seat == 1, session)
        reject { session.start(null, false, "offer", never) }
    }
    for (seat in 0..2) {
        val session = group(seat)
        check(session.groupSeat == seat)
        val peers = (0..2).filter { it != seat }
        visit(seat, peers.first(), true, session)
        visit(seat, peers.last(), true, session)
    }
    var attempts = 0
    val reflection: MeetingPost = { _, _, _, _, data -> attempts++; data }
    reject { pair(0).start(null, false, "offer", reflection) }
    check(attempts == 1)
    val fixed = group(1)
    visit(1, 0, true, fixed)
    reject { fixed.start(2, false, "offer", reflection) }
    reject { group(0).start(2, false, "offer", reflection) }
    reject { group(2).start(0, false, "offer", reflection) }
    reject { pair(0).answer(null, "answer", reflection) }
    check(attempts == 1)
    reject { VisitMeeting(origin, token, seeds[0], listOf(ids[0]), null) }
    reject { VisitMeeting(origin, token, seeds[0], ids, "stun:unknown.example:3478") }
    reject { VisitMeeting(origin, token, seeds[0], ids.reversed() + ids[0], null) }
    reject { VisitMeeting(origin, token, seeds[0], listOf(ids[0],ids[1],ids[1]), null) }
    reject { VisitMeeting(origin, token, random(32), ids, null) }
    reject { VisitMeeting("http://family.example", token, seeds[0], ids, null) }
    reject { VisitMeeting("https://family.example/path", token, seeds[0], ids, null) }
    val host = "a=candidate:1 1 UDP 123 192.168.1.4 53004 typ host\r\n"
    val mapped = "a=candidate:2 1 UDP 123 8.8.8.8 53005 typ srflx raddr 0.0.0.0 rport 0\r\n"
    val relay = "a=candidate:3 1 UDP 123 8.8.8.8 53006 typ relay\r\n"
    val sample = "v=0\r\n" + host + mapped + relay
    check(VisitWire.familyCandidates(sample, false) == "v=0\r\n" + host)
    check(VisitWire.familyCandidates(sample, true) == "v=0\r\n" + host + mapped)
    check(VisitWire.filter(sample, VisitWire.ipv4("192.168.1.4")) == "v=0\r\n" + host)
    val privateRelated = mapped.replace("0.0.0.0 rport 0", "192.168.2.3 rport 45677")
    check(VisitWire.familyCandidates("v=0\r\n" + privateRelated, true) == "v=0\r\n" + mapped)
    reject { VisitWire.familyCandidates("v=0\r\n" + relay, true) }
    reject { VisitWire.familyCandidates("v=0\r\n" + mapped.replace("8.8.8.8", "192.168.0.4"), true) }
    println("ASSISTED_VISITS pair-host pair-guest group")
}
