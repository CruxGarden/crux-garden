package garden.crux.home

import org.json.JSONObject

// Runs only as a test dex on the disposable emulator. Replace HTTPS with
// one stdin/stdout pipe to the host's loopback meeting service. The native
// page contract, JSON parser, Ed25519 implementation and SDP checks are real.
fun main() {
    fun read() = checkNotNull(readLine())
    val config = read()
    val value = JSONObject(config)
    val family = value.getString("origin").removePrefix("https://")
    fun invalid(s: String) = check(runCatching { readMeeting(s.byteInputStream()) }.isFailure)
    invalid(config.replace("https://", "http://"))
    invalid(config.replace(family, "trusted.invalid@evil.invalid"))
    invalid(JSONObject(config).put("discovery", "stun:other.invalid:1234").toString())
    invalid(JSONObject(config).put("relay", "turn:other.invalid:1234").toString())
    invalid(JSONObject(config).put("signingKey", value.getString("token")).toString())
    invalid("""{"origin":"https://x",${config.drop(1)}""")
    invalid(config + " ".repeat(4096))
    val profile = readMeeting(config.byteInputStream())
    val session = VisitAssistance(profile) { url, token, room, side, wire ->
        check(url == "https://$family/v1/meet" && value.getString("token") == token)
        println(JSONObject().put("room", room).put("side", side).put("data", wire))
        read()
    }
    while (true) {
        val command = JSONObject(read())
        val action = command.getString("action")
        try {
            println(JSONObject().put("result", session.handle(action, command)))
        } catch (_: Exception) {
            println("""{"rejected":true}""")
            return
        }
        if (action == "stop") return
    }
}
