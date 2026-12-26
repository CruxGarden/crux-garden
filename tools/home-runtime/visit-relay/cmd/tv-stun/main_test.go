package main

import (
	"net"
	"net/netip"
	"testing"
	"time"

	"github.com/pion/stun/v3"
)

func TestExplicitListener(t *testing.T) {
	for _, value := range []string{"", ":3478", "0.0.0.0:3478", "[::]:3478", "[::ffff:127.0.0.1]:3478", "localhost:3478", "224.0.0.1:3478", "127.0.0.1:443", "127.0.0.1:0"} {
		if _, err := parseListen(value); err == nil {
			t.Fatal("accepted", value)
		}
	}
	for _, value := range []string{"127.0.0.1:3478", "[::1]:3478", "192.0.2.1:3478"} {
		if _, err := parseListen(value); err != nil {
			t.Fatal(err)
		}
	}
}

func verify(t *testing.T, raw []byte, request *stun.Message, from netip.AddrPort) {
	t.Helper()
	var reply stun.Message
	if stun.Decode(raw, &reply) != nil || reply.Type != stun.BindingSuccess || reply.TransactionID != request.TransactionID {
		t.Fatal("invalid response")
	}
	var mapped stun.XORMappedAddress
	if mapped.GetFrom(&reply) != nil || mapped.Port != int(from.Port()) || !mapped.IP.Equal(from.Addr().AsSlice()) {
		t.Fatal("incorrect mapped address")
	}
	if request.Contains(stun.AttrFingerprint) {
		if len(reply.Attributes) != 2 || stun.Fingerprint.Check(&reply) != nil {
			t.Fatal("bad response fingerprint")
		}
	} else if len(reply.Attributes) != 1 {
		t.Fatal("unexpected response fields")
	}
}

func TestLoopback(t *testing.T) {
	server, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	stopped := make(chan struct{})
	go func() { defer close(stopped); _ = serve(server, nil) }()
	defer func() { server.Close(); <-stopped }()
	client, err := net.DialUDP("udp4", nil, server.LocalAddr().(*net.UDPAddr))
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()
	if err = client.SetDeadline(time.Now().Add(2 * time.Second)); err != nil {
		t.Fatal(err)
	}
	// TURN allocation and oversized datagrams must never get even an error response.
	turn := stun.MustBuild(stun.TransactionID, stun.NewType(stun.MethodAllocate, stun.ClassRequest))
	if _, err = client.Write(turn.Raw); err != nil {
		t.Fatal(err)
	}
	if _, err = client.Write(append(turn.Raw, make([]byte, 1024)...)); err != nil {
		t.Fatal(err)
	}
	for _, request := range []*stun.Message{
		stun.MustBuild(stun.TransactionID, stun.BindingRequest),
		stun.MustBuild(stun.TransactionID, stun.BindingRequest, stun.Software("TV"), stun.Fingerprint),
	} {
		if _, err = client.Write(request.Raw); err != nil {
			t.Fatal(err)
		}
		var packet [512]byte
		n, err := client.Read(packet[:])
		if err != nil {
			t.Fatal(err)
		}
		verify(t, packet[:n], request, client.LocalAddr().(*net.UDPAddr).AddrPort())
	}
}

func TestStrictBinding(t *testing.T) {
	from := netip.MustParseAddrPort("[2001:db8::1]:4321")
	msg := stun.MustBuild(stun.TransactionID, stun.BindingRequest, stun.Fingerprint)
	verify(t, binding(msg.Raw, from), msg, from)
	bad := append([]byte(nil), msg.Raw...)
	bad[len(bad)-1] ^= 1
	redirect := stun.MustBuild(stun.TransactionID, stun.BindingRequest)
	redirect.Add(stun.AttrResponsePort, []byte{1, 2, 3, 4})
	for _, raw := range [][]byte{nil, bad, msg.Raw[:16], msg.Raw[:len(msg.Raw)-1], append(msg.Raw, 0), redirect.Raw} {
		if binding(raw, from) != nil {
			t.Fatal("unexpected response")
		}
	}
	if binding(msg.Raw, netip.MustParseAddrPort("192.0.2.1:53")) != nil {
		t.Fatal("unexpected privileged destination")
	}
}

func TestLimits(t *testing.T) {
	var b budget
	now := time.Now()
	for i := 0; i < 8; i++ {
		ip := netip.AddrFrom4([4]byte{192, 0, 2, byte(i + 1)})
		for j := 0; j < 8; j++ {
			if !b.allow(ip, now) {
				t.Fatal("premature limit")
			}
		}
		if b.allow(ip, now) {
			t.Fatal("source limit")
		}
	}
	ip := netip.MustParseAddr("2001:db8::1")
	if b.allow(ip, now) {
		t.Fatal("global limit")
	}
	now = now.Add(time.Second)
	for j := 0; j < 8; j++ {
		if !b.allow(ip, now) {
			t.Fatal("limit not reset")
		}
	}
	if b.allow(ip.Next(), now) {
		t.Fatal("ipv6 prefix limit")
	}
}

func TestPilotRequiresHouseholds(t *testing.T) {
	for _, line := range []string{"", "[]", "null", `["0.0.0.0"]`, `["127.0.0.1","127.0.0.1"]`, `["::"]`, `["192.0.2.1/24"]`, `["::ffff:192.0.2.1"]`} {
		if _, err := pilotPeers([]byte(line)); err == nil {
			t.Fatal("invalid policy accepted")
		}
	}
	peers, err := pilotPeers([]byte(`["192.0.2.1","2001:db8::2"]`))
	if err != nil || !peers[netip.MustParseAddr("192.0.2.1")] || !peers[netip.MustParseAddr("2001:db8::2")] || peers[netip.MustParseAddr("192.0.2.2")] {
		t.Fatal("wrong household policy")
	}
}
