package garden.crux.home

import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.InetAddress
import java.net.Socket
import java.nio.ByteBuffer
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.cert.X509Certificate
import javax.net.ssl.*

/** The same numeric invitation and one-off TLS introduction used by the TV.
 * Only a separately approved family visit can advertise mapped addresses. */
internal object VisitWire {
    const val ALPN = "crux-tv-visit-1"
    const val MAX = 65536
    const val PREFIX = "crux-visit-1."
    data class Endpoint(val peer: InetAddress, val port: Int)

    private fun prefix(ip: InetAddress, bytes: Int, bits: Int): Int {
        val word = ByteBuffer.wrap(ip.address, bytes, 4).int
        return word ushr (32 - bits)
    }

    fun publicRoute(ip: InetAddress): Boolean {
        if (ip.isAnyLocalAddress || ip.isLoopbackAddress || ip.isSiteLocalAddress ||
            ip.isLinkLocalAddress || ip.isMulticastAddress) return false
        if (ip.address.size == 16) return prefix(ip, 0, 3) == 1 &&
            prefix(ip, 0, 23) != (0x20010000 ushr 9) && prefix(ip, 0, 32) != 0x20010db8 &&
            prefix(ip, 0, 16) != 0x2002 && prefix(ip, 0, 20) != 0x3fff0
        return prefix(ip, 0, 8) in 1..223 && prefix(ip, 0, 10) != 0x191 &&
            prefix(ip, 0, 15) != 0x6309 &&
            prefix(ip, 0, 24) !in setOf(0xc00000, 0xc00002, 0xc05863, 0xc63364, 0xcb0071)
    }

    fun invite(ip: InetAddress, port: Int): String {
        require(publicRoute(ip) && port in 49152..65535)
        val buffer = ByteBuffer.wrap(ip.address)
        val digits = buildString {
            append(if (ip.address.size == 4) "4" else "6")
            while (buffer.hasRemaining()) append(Integer.toUnsignedString(buffer.int).padStart(10, '0'))
            append(port)
        }
        return digits + digits.fold(0) { n, c -> (n * 10 + c.digitToInt()) % 97 }.toString().padStart(2, '0')
    }

    fun decode(code: String): Endpoint {
        require(code.matches(Regex("4[0-9]{17}|6[0-9]{47}")))
        val bytes = ByteBuffer.allocate(if (code.first() == '4') 4 else 16)
        code.substring(1, code.length - 7).chunked(10).forEach { bytes.putInt(it.toUInt().toInt()) }
        val ip = InetAddress.getByAddress(bytes.array())
        val port = code.takeLast(7).take(5).toInt()
        require(invite(ip, port) == code)
        return Endpoint(ip, port)
    }

    fun ipv4(value: String): InetAddress {
        val parts = value.split('.')
        require(parts.size == 4)
        val address = InetAddress.getByAddress(ByteArray(4) { parts[it].toUByte().toByte() })
        require(address.hostAddress == value)
        return address
    }

    fun usableAddress(local: InetAddress, bits: Int, peer: InetAddress): Boolean {
        if (bits !in 1..30 || local.address.size != 4 || peer.address.size != 4 || peer == local) return false
        if (prefix(local, 0, bits) != prefix(peer, 0, bits)) return true
        val mask = -1 ushr bits
        val suffix = ByteBuffer.wrap(peer.address).int and mask
        return suffix != 0 && suffix != mask
    }

    fun sameLan(local: InetAddress, bits: Int, peer: InetAddress): Boolean {
        if (bits !in 8..30 || local.address.size != 4 || peer.address.size != 4 ||
            !local.isSiteLocalAddress || !peer.isSiteLocalAddress || peer == local) return false
        return prefix(local, 0, bits) == prefix(peer, 0, bits) && usableAddress(local, bits, peer)
    }

    private val candidate = Regex("""a=candidate:[A-Za-z0-9+/]{1,32} [12] (?i:udp) [0-9]{1,10} ([a-zA-Z0-9.:-]+) ([0-9]{1,5}) typ (host|srflx|relay)(?: raddr ([0-9a-fA-F:.]+) rport ([0-9]{1,5}))?(?: (?:generation|network-cost|network-id|ufrag) [0-9A-Za-z+/._-]+)*""")
    private val mdns = Regex("""(?i)[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.local""")

    fun filter(sdp: String, address: InetAddress) = filter(sdp, address, false)

    /** Only an explicitly selected family setup can use other interfaces
     * or a mapped UDP candidate, and only after opting in to its STUN host. */
    fun familyCandidates(sdp: String, lookup: Boolean, relay: Boolean = false) = filter(sdp, null, lookup, relay)

    private fun numeric(host: String) = runCatching {
        if (':' in host && host.matches(Regex("[a-fA-F0-9.:]+"))) InetAddress.getByName(host)
        else ipv4(host)
    }.getOrNull()

    private fun filter(sdp: String, address: InetAddress?, lookup: Boolean, relay: Boolean = false): String {
        require(!relay || (!lookup && address == null))
        require(sdp.startsWith("v=0\r\n") && '\u0000' !in sdp)
        var found = false
        val lines = sdp.split("\r\n").mapNotNull { line ->
            require('\n' !in line && '\r' !in line)
            when {
                line.startsWith("a=remote-candidates:", true) -> null
                line.startsWith("c=IN IP", true) -> "c=IN IP4 0.0.0.0"
                line.startsWith("a=rtcp:", true) -> "a=rtcp:9 IN IP4 0.0.0.0"
                line.startsWith("a=candidate:", true) -> {
                    val match = candidate.matchEntire(line) ?: return@mapNotNull null
                    val host = match.groupValues[1]
                    if (match.groupValues[2].toInt() !in 1..65535) return@mapNotNull null
                    val kind = match.groupValues[3]
                    val mapped = kind != "host"
                    if (relay != (kind == "relay") || (kind == "srflx" && !lookup) ||
                        (!mapped && match.groups[4] != null)) return@mapNotNull null
                    if (mapped || !mdns.matches(host)) {
                        val ip = numeric(host) ?: return@mapNotNull null
                        if (address != null) {
                            if (address != ip) return@mapNotNull null
                        } else if (!publicRoute(ip) && (mapped || !ip.isSiteLocalAddress)) {
                            // Only TURN-only sessions can use this internal allocator address.
                            if (!relay || host != "127.0.0.1") return@mapNotNull null
                        }
                    }
                    found = true
                    when {
                        address != null -> line.replaceRange(match.groups[1]!!.range, address.hostAddress!!)
                        // The related interface isn't needed to use this mapped address.
                        mapped && match.groups[4] != null -> line.replaceRange(match.groups[4]!!.range.first,
                            match.groups[5]!!.range.last + 1, "0.0.0.0 rport 0")
                        else -> line
                    }
                }
                else -> line
            }
        }
        require(found)
        return lines.joinToString("\r\n")
    }

    fun readLine(stream: InputStream): String {
        val out = ByteArrayOutputStream()
        while (out.size() <= MAX) {
            val c = stream.read()
            if (c == '\n'.code) return out.toString("US-ASCII")
            require(c in 33..126)
            out.write(c)
        }
        error("Oversized visit")
    }

    fun pin(cert: X509Certificate) = MessageDigest.getInstance("SHA-256")
        .digest(cert.publicKey.encoded).joinToString("") { "%02x".format(it) }

    data class Identity(val key: PrivateKey, val cert: X509Certificate)

    /** First contact uses the on-screen WebRTC verification followed by mutual
     * key matching. Saved calls require the original key before any SDP. */
    fun secure(socket: Socket, server: Boolean, identity: Identity, expected: String?, direct: Boolean): SSLSocket {
        val keys = object : X509ExtendedKeyManager() {
            override fun getCertificateChain(alias: String?) = arrayOf(identity.cert)
            override fun getPrivateKey(alias: String?) = identity.key
            override fun chooseClientAlias(types: Array<out String>?, issuers: Array<out java.security.Principal>?, socket: Socket?) =
                if (types?.contains("EC") == true) "visit" else null
            override fun chooseServerAlias(type: String?, issuers: Array<out java.security.Principal>?, socket: Socket?) =
                if (type == "EC") "visit" else null
            override fun chooseEngineClientAlias(types: Array<out String>?, issuers: Array<out java.security.Principal>?, engine: SSLEngine?) =
                chooseClientAlias(types, issuers, null)
            override fun chooseEngineServerAlias(type: String?, issuers: Array<out java.security.Principal>?, engine: SSLEngine?) =
                chooseServerAlias(type, issuers, null)
            override fun getClientAliases(type: String?, issuers: Array<out java.security.Principal>?) =
                if (type == "EC") arrayOf("visit") else null
            override fun getServerAliases(type: String?, issuers: Array<out java.security.Principal>?) = getClientAliases(type, issuers)
        }
        val trust = object : X509TrustManager {
            override fun getAcceptedIssuers() = emptyArray<X509Certificate>()
            private fun verify(chain: Array<out X509Certificate>) {
                val leaf = chain.single()
                leaf.checkValidity()
                if (leaf.publicKey.algorithm != "EC" || expected != null && pin(leaf) != expected)
                    throw java.security.cert.CertificateException("Unrecognized TV")
            }
            override fun checkClientTrusted(chain: Array<out X509Certificate>, type: String) = verify(chain)
            override fun checkServerTrusted(chain: Array<out X509Certificate>, type: String) = verify(chain)
        }
        val context = SSLContext.getInstance("TLS").apply { init(arrayOf(keys), arrayOf(trust), null) }
        val tls = context.socketFactory.createSocket(socket, socket.inetAddress.hostAddress, socket.port, true) as SSLSocket
        tls.useClientMode = !server
        tls.enabledProtocols = arrayOf("TLSv1.3")
        if (server && direct) tls.needClientAuth = true
        tls.sslParameters = tls.sslParameters.apply { applicationProtocols = arrayOf(ALPN) }
        tls.soTimeout = 7000
        tls.startHandshake()
        check(tls.applicationProtocol == ALPN)
        if (expected != null) check(pin(tls.session.peerCertificates.single() as X509Certificate) == expected)
        return tls
    }
}
