package garden.crux.home

import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.KeyStore
import java.security.PrivateKey
import java.security.cert.X509Certificate
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

private fun checkTls(keys: KeyStore, pass: CharArray, wrong: Boolean) {
    fun identity(alias: String) = VisitWire.Identity(keys.getKey(alias, pass) as PrivateKey, keys.getCertificate(alias) as X509Certificate)
    val a = identity("first")
    val b = identity("second")
    val pool = Executors.newSingleThreadExecutor()
    val loopback = InetAddress.getLoopbackAddress()
    try {
        ServerSocket(0, 1, loopback).use { server ->
            server.soTimeout = 10000
            val host = pool.submit<Boolean> {
                runCatching {
                    server.accept().use { incoming ->
                        VisitWire.secure(incoming, true, a, VisitWire.pin(if (wrong) a.cert else b.cert), true).use {
                            it.outputStream.write("ok\n".toByteArray())
                        }
                    }
                }.isSuccess
            }
            val joined = runCatching {
                Socket(loopback, server.localPort).use { socket ->
                    VisitWire.secure(socket, false, b, VisitWire.pin(a.cert), true).use {
                        VisitWire.readLine(it.inputStream)
                    }
                }
            }.getOrNull()
            check(host.get(12, TimeUnit.SECONDS) == !wrong)
            check(if (wrong) joined == null else joined == "ok")
        }
    } finally {
        pool.shutdownNow()
    }
}

private fun checkApproval() {
    val gate = VisitApproval()
    val microphone = gate.askAndroid()
    check(gate.pause())
    check(gate.result(microphone, true))
    check(!gate.take()) // No second prompt behind the Android permission dialog.
    gate.resume()
    check(gate.take() && !gate.take())
    val camera = gate.askAndroid()
    check(!gate.result(microphone, true))
    check(gate.pause())
    gate.cancel() // Remote hung up before the camera reply.
    gate.resume()
    check(!gate.result(camera, true) && !gate.take())
    val another = VisitApproval()
    val current = another.askAndroid()
    check(!another.result(camera, true) && !another.take())
    check(another.result(current, false) && !another.take())
    another.alreadyGranted()
    check(!another.pause())
    another.cancel()
    another.resume()
    check(!another.take())
}

fun main(args: Array<String>) {
    checkApproval()
    for (literal in listOf("2600::abcd", "192.31.196.10")) {
        val ip = InetAddress.getByName(literal)
        val invite = VisitWire.invite(ip, 54321)
        check(VisitWire.decode(invite) == VisitWire.Endpoint(ip, 54321))
        check(runCatching { VisitWire.decode(invite.dropLast(1) + ((invite.last().digitToInt()+1)%10)) }.isFailure)
    }
    for (ip in listOf("100.64.0.1", "198.18.1.1", "127.0.0.1", "10.0.0.1", "224.0.0.1", "2001:db8::7", "2002::1", "fc00::1"))
        check(!VisitWire.publicRoute(InetAddress.getByName(ip)))
    val here = VisitWire.ipv4("192.168.21.2")
    check(VisitWire.sameLan(here, 24, VisitWire.ipv4("192.168.21.3")))
    for (peer in listOf("192.168.21.0", "192.168.21.2", "192.168.21.255", "192.168.22.3", "127.0.0.1"))
        check(!VisitWire.sameLan(here, 24, VisitWire.ipv4(peer)))
    for (value in listOf("localhost", "1.2.3", "255.256.0.1", "01.02.03.04", "127.1.2.3.4"))
        check(runCatching { VisitWire.ipv4(value) }.isFailure)
    val local = InetAddress.getByName("192.31.196.10")
    val a = PhoneContact("a", local, 50001, "a-pin", true)
    val b = PhoneContact("b", local, 50002, "b-pin", false)
    val both = VisitDirectory.add(VisitDirectory.add(emptyList(), a), b)
    check(both.map { it.label } == listOf("TV 1", "TV 2") && both.none { it.ringing })
    check(runCatching { VisitDirectory.select(both, "") }.isFailure)
    check(runCatching { VisitDirectory.change(both, "", "direct-forget", null) }.isFailure)
    check(runCatching { VisitDirectory.change(both, "b", "direct-rename", "tv 1") }.isFailure)
    check(runCatching { VisitDirectory.change(both, "a", "direct-ringing", "true") }.isFailure)
    val labeled = VisitDirectory.change(both, "b", "direct-rename", "Amy's TV")
    val enabled = VisitDirectory.change(labeled, "b", "direct-ringing", true)
    val ringing = VisitDirectory.select(enabled, "b")
    check(ringing.label == "Amy's TV" && VisitDirectory.rings(enabled, ringing))
    check(!VisitDirectory.rings(enabled, ringing.copy(pin = a.pin)))
    check(!VisitDirectory.rings(enabled, ringing.copy(port = a.port)))
    check(!VisitDirectory.rings(enabled, enabled.first()))
    val revoked = VisitDirectory.change(enabled, "b", "direct-ringing", false)
    check(!VisitDirectory.rings(revoked, ringing))
    val forgotten = VisitDirectory.change(enabled, "b", "direct-forget", null)
    check(!VisitDirectory.rings(forgotten, ringing) && VisitDirectory.select(forgotten, "") == enabled.first())
    println("DIRECT_CONTACTS ${both.size} ${enabled.count { it.ringing }} ${forgotten.size} ${forgotten.count { it.ringing }}")
    val unsafe = "v=0\r\nc=IN IP4 10.0.0.1\r\na=candidate:1 1 udp 22 10.0.0.1 60000 typ host\r\n" +
        "a=candidate:1 1 udp 22 192.31.196.10 60000 typ relay\r\na=candidate:1 1 tcp 22 192.31.196.10 60000 typ host\r\n"
    check(runCatching { VisitWire.filter(unsafe,local) }.isFailure)
    val clean = VisitWire.filter(unsafe+"a=candidate:3 1 udp 55 12345678-1234-1234-1234-123456789abc.local 55555 typ host\r\n",local)
    check("10.0.0.1" !in clean && "local" !in clean && "relay" !in clean && "tcp" !in clean)
    check("192.31.196.10 55555 typ host" in clean)
    check(runCatching { VisitWire.readLine(("X".repeat(65537)+"\n").byteInputStream()) }.isFailure)
    val pass = System.getenv("VISIT_TEST_PASSWORD").toCharArray()
    val keys = KeyStore.getInstance("PKCS12").apply { java.io.File(args.single()).inputStream().use { load(it,pass) } }
    checkTls(keys,pass,false)
    checkTls(keys,pass,true)
    println("Direct TV numeric routing, media filtering and mutual TLS checks passed")
}
