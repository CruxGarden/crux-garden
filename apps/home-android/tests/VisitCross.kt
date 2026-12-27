package garden.crux.home

import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.KeyStore
import java.security.PrivateKey
import java.security.cert.X509Certificate

/** Companion for the iOS transport check. No configurable external address. */
fun main(args: Array<String>) {
    val pass = System.getenv("VISIT_TEST_PASSWORD").toCharArray()
    val store = KeyStore.getInstance("PKCS12")
    java.io.File(args[0]).inputStream().use { store.load(it, pass) }
    val identity = VisitWire.Identity(store.getKey("cross", pass) as PrivateKey, store.getCertificate("cross") as X509Certificate)
    val loopback = VisitWire.ipv4("127.0.0.1")
    val pin = VisitWire.pin(identity.cert)
    if (args[1] == "host") {
        ServerSocket(0, 1, loopback).use { server ->
            server.soTimeout = 60000
            println("${server.localPort} $pin")
            val peer = checkNotNull(readLine())
            server.accept().use { socket ->
                check(socket.inetAddress == loopback)
                VisitWire.secure(socket, true, identity, peer, true).use { wire ->
                    wire.outputStream.write("offer\n".toByteArray())
                    check(VisitWire.readLine(wire.inputStream) == "answer")
                    wire.outputStream.write("ok\n".toByteArray())
                }
            }
        }
    } else {
        check(args[1] == "join")
        println(pin)
        Socket(loopback, args[2].toInt()).use { socket ->
            VisitWire.secure(socket, false, identity, args[3], true).use { wire ->
                check(VisitWire.readLine(wire.inputStream) == "offer")
                wire.outputStream.write("answer\n".toByteArray())
                check(VisitWire.readLine(wire.inputStream) == "ok")
            }
        }
    }
}
