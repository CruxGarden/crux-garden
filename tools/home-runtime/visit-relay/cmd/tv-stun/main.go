// Optional address lookup for an operator-selected UDP interface.
// No discovery service, credentials, media forwarding, or client logs.
package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"net"
	"net/netip"
	"os"
	"time"

	"github.com/pion/stun/v3"
)

const maxPacket = 512

// STUN requests are unauthenticated. Bound work and reflection even with
// spoofed sources. Keep at most one second of source prefixes in memory.
type budget struct {
	start   time.Time
	total   int
	sources map[netip.Addr]int
}

func (b *budget) allow(addr netip.Addr, now time.Time) bool {
	if b.start.IsZero() || now.Sub(b.start) >= time.Second {
		b.start, b.total = now, 0
		b.sources = make(map[netip.Addr]int)
	}
	if b.total >= 64 {
		return false
	}
	if addr.Is6() {
		addr = netip.PrefixFrom(addr, 64).Masked().Addr()
	}
	if b.sources[addr] >= 8 {
		return false
	}
	b.total++
	b.sources[addr]++
	return true
}

func unicast(addr netip.Addr) bool {
	return addr.Zone() == "" && !addr.Is4In6() && (addr.IsLoopback() || addr.IsGlobalUnicast())
}

func parseListen(value string) (netip.AddrPort, error) {
	addr, err := netip.ParseAddrPort(value)
	if err != nil || !unicast(addr.Addr()) || addr.Port() < 1024 {
		return netip.AddrPort{}, errors.New("expected a specific numeric address and unprivileged port")
	}
	return addr, nil
}

func binding(raw []byte, from netip.AddrPort) []byte {
	if len(raw) > maxPacket || !stun.IsMessage(raw) || raw[0] != 0 || raw[1] != 1 || !unicast(from.Addr()) || from.Port() < 1024 {
		return nil
	}
	request := stun.Message{Raw: raw}
	if request.Decode() != nil || request.Type != stun.BindingRequest || int(request.Length)+20 != len(raw) {
		return nil
	}
	for i, attr := range request.Attributes {
		// No auth, TURN or response redirection.
		if attr.Type.Required() {
			return nil
		}
		if attr.Type == stun.AttrFingerprint && (i != len(request.Attributes)-1 || stun.Fingerprint.Check(&request) != nil) {
			return nil
		}
	}
	// Always answer the source and only disclose its own observed address.
	reply, err := stun.Build(stun.NewTransactionIDSetter(request.TransactionID), stun.BindingSuccess, stun.XORMappedAddress{IP: from.Addr().AsSlice(), Port: int(from.Port())})
	if err != nil {
		return nil
	}
	if request.Contains(stun.AttrFingerprint) {
		if stun.Fingerprint.AddTo(reply) != nil {
			return nil
		}
	}
	return reply.Raw
}

// The supervised TV pilot accepts the same exact peers as its HTTPS
// listener. Never put household addresses in the process argument list.
func pilotPeers(line []byte) (map[netip.Addr]bool, error) {
	var addresses []netip.Addr
	invalid := errors.New("invalid household list")
	if len(line) > 4096 || json.Unmarshal(line, &addresses) != nil || len(addresses) == 0 || len(addresses) > 32 {
		return nil, invalid
	}
	peers := make(map[netip.Addr]bool)
	for _, a := range addresses {
		if !unicast(a) || peers[a] {
			return nil, invalid
		}
		peers[a] = true
	}
	return peers, nil
}

func serve(conn *net.UDPConn, peers map[netip.Addr]bool) error {
	var limits budget
	var packet [maxPacket + 1]byte
	for {
		n, from, err := conn.ReadFromUDPAddrPort(packet[:])
		if err != nil {
			return err
		}
		if peers != nil && !peers[from.Addr()] {
			continue
		}
		if n > maxPacket || !stun.IsMessage(packet[:n]) || !limits.allow(from.Addr(), time.Now()) {
			continue
		}
		if reply := binding(packet[:n], from); reply != nil {
			_, _ = conn.WriteToUDPAddrPort(reply, from)
		}
	}
}

func main() {
	listen := flag.String("listen", "", "explicit UDP IP:port for address lookup")
	supervised := flag.Bool("pilot", false, "restrict lookup to the supervisor's household list on stdin")
	flag.Parse()
	var peers map[netip.Addr]bool
	if *supervised {
		reader := bufio.NewReader(os.Stdin)
		line, err := reader.ReadSlice('\n')
		if err != nil {
			os.Exit(2)
		}
		peers, err = pilotPeers(line)
		if err != nil {
			os.Exit(2)
		}
		go func() { _, _ = reader.ReadByte(); os.Exit(0) }()
	}
	addr, err := parseListen(*listen)
	if err != nil || flag.NArg() != 0 {
		fmt.Fprintln(os.Stderr, "Set -listen to one interface IP and port, for example 127.0.0.1:3478.")
		os.Exit(2)
	}
	conn, err := net.ListenUDP("udp", net.UDPAddrFromAddrPort(addr))
	if err != nil {
		fmt.Fprintln(os.Stderr, "Could not start TV address lookup.")
		os.Exit(1)
	}
	if *supervised {
		fmt.Println("ready")
	}
	if serve(conn, peers) != nil {
		fmt.Fprintln(os.Stderr, "TV address lookup stopped.")
		os.Exit(1)
	}
}
