#pragma once

#include <QHostAddress>
#include <QNetworkInterface>
#include <QRegularExpression>

// A short-lived address, not a credential. The independent comparison of
// WebRTC fingerprints still has to succeed on both screens before calling.
namespace TvDirect {
#if defined(TV_DIRECT_ROUTED_TEST) && (!defined(TV_EXCHANGE_LOOPBACK_TEST) || defined(VISIT_DEVICE))
#error The routed probe is only for the non-installed synthetic TV client
#endif
inline bool routable(const QHostAddress &ip) {
#ifdef TV_DIRECT_ROUTED_TEST
    // Only two isolated benchmark addresses. Never allow real destinations
    // in this binary, even if it is accidentally started outside its fixture.
    return ip == QHostAddress("198.18.70.2") || ip == QHostAddress("198.18.71.2");
#else
    if (!ip.scopeId().isEmpty() || !ip.isGlobal() || ip.isMulticast()) return false;
    if (ip.protocol() == QAbstractSocket::IPv6Protocol) {
        // Ordinary global unicast only. Exclude special, transition and example ranges.
        return ip.isInSubnet(QHostAddress("2000::"), 3) &&
               !ip.isInSubnet(QHostAddress("2001::"), 23) &&
               !ip.isInSubnet(QHostAddress("2001:db8::"), 32) &&
               !ip.isInSubnet(QHostAddress("2002::"), 16) &&
               !ip.isInSubnet(QHostAddress("3fff::"), 20);
    }
    if (ip.protocol() != QAbstractSocket::IPv4Protocol) return false;
    static const QStringList reserved = {
        "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8",
        "169.254.0.0/16", "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24",
        "192.88.99.0/24", "192.168.0.0/16", "198.18.0.0/15", "198.51.100.0/24",
        "203.0.113.0/24", "224.0.0.0/3"
    };
    for (const auto &block : reserved)
        if (ip.isInSubnet(QHostAddress::parseSubnet(block))) return false;
    return true;
#endif
}

// Decimal chunks fit a TV remote. A mod-97 check rejects mistyped destinations
// before opening a socket. Prefix selects the length, even with leading zeros.
inline QString encode(const QHostAddress &ip, quint16 port) {
    const bool six = ip.protocol() == QAbstractSocket::IPv6Protocol;
    QString digits = six ? "6" : "4";
    const auto bytes = ip.toIPv6Address();
    for (int i = six ? 0 : 12; i < 16; i += 4) {
        quint32 word = 0;
        for (int j = 0; j < 4; ++j) word = (word << 8) | bytes[i+j];
        digits += QString::number(word).rightJustified(10, '0');
    }
    digits += QString::number(port);
    int check = 0;
    for (auto digit : digits) check = (check * 10 + digit.digitValue()) % 97;
    return digits + QString::number(check).rightJustified(2, '0');
}

inline QHostAddress decode(const QString &digits, quint16 &port) {
    static const QRegularExpression format(R"(\A(?:4[0-9]{17}|6[0-9]{47})\z)");
    if (!format.match(digits).hasMatch()) return {};
    const bool six = digits.startsWith('6');
    Q_IPV6ADDR bytes{};
    for (int i = six ? 0 : 12, pos = 1; i < 16; i += 4, pos += 10) {
        bool ok = false;
        auto word = digits.mid(pos, 10).toUInt(&ok);
        if (!ok) return {};
        for (int j = 3; j >= 0; --j, word >>= 8) bytes[i+j] = quint8(word);
    }
    const QHostAddress ip = six ? QHostAddress(bytes) : QHostAddress(digits.mid(1, 10).toUInt());
    port = digits.right(7).left(5).toUShort();
    if (port < 49152 || encode(ip, port) != digits || !routable(ip)) return {};
    return ip;
}

#if !defined(TV_EXCHANGE_LOOPBACK_TEST) || defined(TV_DIRECT_ROUTED_TEST)
// Use one address on the physical interface, never a VPN, tunnel or
// silently opened router port. Check both the outgoing and incoming peer.
inline QHostAddress local(const QHostAddress &remote = {}) {
    if (!remote.isNull() && (!routable(remote) || QNetworkInterface::allAddresses().contains(remote)))
        return {};
    QHostAddress fallback;
    for (const auto &nic : QNetworkInterface::allInterfaces()) {
        if ((nic.type() != QNetworkInterface::Ethernet && nic.type() != QNetworkInterface::Wifi) ||
            !nic.flags().testFlag(QNetworkInterface::IsUp) ||
            !nic.flags().testFlag(QNetworkInterface::IsRunning)) continue;
        for (const auto &entry : nic.addressEntries()) {
            const auto ip = entry.ip();
            if (!routable(ip) || (!remote.isNull() && remote.protocol() != ip.protocol())) continue;
            if (ip.protocol() == QAbstractSocket::IPv6Protocol) return ip;
            if (entry.prefixLength() < 1 || entry.prefixLength() > 30 ||
                remote == entry.broadcast() || (!remote.isNull() &&
                remote.toIPv4Address() == (ip.toIPv4Address() & entry.netmask().toIPv4Address()))) continue;
            fallback = ip;
        }
    }
    return fallback;
}
#else
// Isolated test builds cannot listen on or dial anything except loopback.
inline QHostAddress local(const QHostAddress &remote = {}) {
    return remote.isNull() || remote == QHostAddress::LocalHost
        ? QHostAddress(QHostAddress::LocalHost) : QHostAddress();
}
#endif
}
