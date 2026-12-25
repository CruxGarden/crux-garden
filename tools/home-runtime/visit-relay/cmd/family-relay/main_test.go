package main

import (
	"bytes"
	"encoding/json"
	"github.com/pion/turn/v4"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func fixture(t *testing.T) (string, grant) {
	t.Helper()
	d := t.TempDir()
	if err := os.Chmod(d, 0700); err != nil {
		t.Fatal(err)
	}
	g := grant{strings.Repeat("a", 32), strings.Repeat("b", 64), time.Now().Unix() + 3600}
	save(t, d, g)
	return d, g
}

func save(t *testing.T, d string, g grant) {
	t.Helper()
	b, _ := json.Marshal(g)
	if err := os.WriteFile(filepath.Join(d, g.User+".json"), b, 0600); err != nil {
		t.Fatal(err)
	}
}

func TestPrivateGrants(t *testing.T) {
	d, g := fixture(t)
	v, err := openGrants(d)
	if err != nil {
		t.Fatal(err)
	}
	if got, ok := v.load(g.User); !ok || got != g {
		t.Fatal("valid grant rejected")
	}
	for _, id := range []string{"", strings.ToUpper(g.User), "../" + g.User} {
		if _, ok := v.load(id); ok {
			t.Fatal("bad id")
		}
	}
	path := filepath.Join(d, g.User+".json")
	for _, expires := range []int64{time.Now().Unix(), time.Now().Unix() + 91*86400} {
		old := g
		old.Expires = expires
		save(t, d, old)
		if _, ok := v.load(g.User); ok {
			t.Fatal("expired or unbounded grant")
		}
	}
	save(t, d, g)
	if os.Chmod(path, 0644) != nil {
		t.Fatal("chmod")
	}
	if _, ok := v.load(g.User); ok {
		t.Fatal("shared file")
	}
	if os.Chmod(path, 0600) != nil || os.Rename(path, path+".saved") != nil || os.Symlink(path+".saved", path) != nil {
		t.Fatal("symlink setup")
	}
	if _, ok := v.load(g.User); ok {
		t.Fatal("linked grant")
	}
	link := filepath.Join(t.TempDir(), "linked")
	if err := os.Symlink(d, link); err != nil {
		t.Fatal(err)
	}
	if _, err := openGrants(link); err == nil {
		t.Fatal("linked directory")
	}
	if os.Chmod(d, 0755) != nil {
		t.Fatal("chmod")
	}
	if _, err := openGrants(d); err == nil {
		t.Fatal("shared directory")
	}
	for _, addr := range []string{"0.0.0.0:8775", "localhost:0", "127.0.0.2:0", "[::1]:0"} {
		if _, err := parseListen(addr); err == nil {
			t.Fatal("bad bind")
		}
	}
}

func TestOnlyLiveVirtualDestinations(t *testing.T) {
	r := &relay{ports: map[int]*packet{}}
	a, _, _ := r.AllocatePacketConn("udp4", 0)
	defer a.Close()
	b, addr, _ := r.AllocatePacketConn("udp4", 0)
	defer b.Close()
	for _, dest := range []net.Addr{&net.UDPAddr{IP: local, Port: 80}, &net.UDPAddr{IP: net.IPv4(192, 0, 2, 1), Port: addr.(*net.UDPAddr).Port}, a.LocalAddr(), &net.TCPAddr{IP: local, Port: addr.(*net.UDPAddr).Port}} {
		if _, err := a.WriteTo([]byte("x"), dest); err == nil {
			t.Fatal("unexpected destination")
		}
	}
	b.Close()
	if _, err := a.WriteTo([]byte("x"), addr); err == nil {
		t.Fatal("closed destination")
	}
}

type peer struct {
	net.PacketConn
	client *turn.Client
}

func allocate(t *testing.T, address string, g grant) (*peer, error) {
	t.Helper()
	conn, err := net.DialTimeout("tcp4", address, 2*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	c, err := turn.NewClient(&turn.ClientConfig{TURNServerAddr: address, Conn: turn.NewSTUNConn(conn), Username: g.User, Password: g.Credential, Realm: realm})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(c.Close)
	if err := c.Listen(); err != nil {
		t.Fatal(err)
	}
	p, err := c.Allocate()
	if err != nil {
		return nil, err
	}
	t.Cleanup(func() { p.Close() })
	return &peer{p, c}, nil
}

func TestTwoClientsAndRevocation(t *testing.T) {
	d, g := fixture(t)
	other := g
	other.User = strings.Repeat("c", 32)
	save(t, d, other)
	r, s, err := start("127.0.0.1:0", d)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	a, err := allocate(t, r.Addr().String(), g)
	if err != nil {
		t.Fatal(err)
	}
	b, err := allocate(t, r.Addr().String(), other)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := b.WriteTo([]byte("create permission"), a.LocalAddr()); err != nil {
		t.Fatal(err)
	}
	if _, err := a.WriteTo([]byte("synthetic message"), b.LocalAddr()); err != nil {
		t.Fatal(err)
	}
	b.SetReadDeadline(time.Now().Add(2 * time.Second))
	buf := make([]byte, 100)
	n, from, err := b.ReadFrom(buf)
	if err != nil || string(buf[:n]) != "synthetic message" || from.String() != a.LocalAddr().String() {
		t.Fatal("forwarding failed", err)
	}
	if err := os.Remove(filepath.Join(d, g.User+".json")); err != nil {
		t.Fatal(err)
	}
	r.sweep()
	deadline := time.Now().Add(2 * time.Second)
	for s.AllocationCount() != 1 && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond * 5)
	}
	if s.AllocationCount() != 1 {
		t.Fatal("revocation failed")
	}
}

// Each TV uses its own short pass on two independent TURN/TCP connections.
// Keep all six allocations open and send on every path before reading any.
func TestThreeTVsSharingOnePassPerTV(t *testing.T) {
	d, a := fixture(t)
	a.Expires = time.Now().Unix() + 600
	b := grant{strings.Repeat("c", 32), strings.Repeat("d", 64), a.Expires}
	c := grant{strings.Repeat("e", 32), strings.Repeat("f", 64), a.Expires}
	for _, g := range []grant{a, b, c} {
		save(t, d, g)
	}
	r, s, err := start("127.0.0.1:0", d)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	open := func(g grant) *peer {
		t.Helper()
		p, err := allocate(t, r.Addr().String(), g)
		if err != nil {
			t.Fatal(err)
		}
		return p
	}
	type route struct {
		from, to *peer
	}
	var routes []route
	for _, pair := range [][2]grant{{a, b}, {a, c}, {b, c}} {
		x, y := open(pair[0]), open(pair[1])
		for _, path := range []route{{x, y}, {y, x}} {
			if err := path.from.client.CreatePermission(path.to.LocalAddr()); err != nil {
				t.Fatal(err)
			}
			routes = append(routes, path)
		}
	}
	if s.AllocationCount() != 6 {
		t.Fatal("expected two live paths per TV")
	}
	exchange := func(paths []route) {
		t.Helper()
		messages := make([][]byte, len(paths))
		for i, path := range paths {
			messages[i] = bytes.Repeat([]byte{byte(i + 1)}, 1200)
			if _, err := path.from.WriteTo(messages[i], path.to.LocalAddr()); err != nil {
				t.Fatal(err)
			}
		}
		for i, path := range paths {
			if err := path.to.SetReadDeadline(time.Now().Add(2 * time.Second)); err != nil {
				t.Fatal(err)
			}
			buf := make([]byte, 1600)
			n, from, err := path.to.ReadFrom(buf)
			if err != nil || !bytes.Equal(messages[i], buf[:n]) || from.String() != path.from.LocalAddr().String() {
				t.Fatalf("route %d failed to deliver its own packet: %v", i, err)
			}
		}
	}
	exchange(routes)
	if err := os.Remove(filepath.Join(d, a.User+".json")); err != nil {
		t.Fatal(err)
	}
	r.sweep()
	deadline := time.Now().Add(2 * time.Second)
	remaining := func() bool {
		r.Lock()
		defer r.Unlock()
		for _, path := range routes {
			port := path.from.LocalAddr().(*net.UDPAddr).Port
			_, live := r.ports[port]
			wantLive := string(path.from.client.Username()) != a.User
			if live != wantLive {
				return false
			}
		}
		return true
	}
	for !remaining() && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	if !remaining() {
		t.Fatal("only the revoked TV's two allocations should close")
	}
	if _, err := allocate(t, r.Addr().String(), a); err == nil {
		t.Fatal("revoked TV reconnected")
	}
	exchange(routes[4:]) // B and C can still reach each other.
}

func TestPerGrantQuotaAndWrongPassword(t *testing.T) {
	d, g := fixture(t)
	r, s, err := start("127.0.0.1:0", d)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	wrong := g
	wrong.Credential = strings.Repeat("d", 64)
	if _, err := allocate(t, r.Addr().String(), wrong); err == nil {
		t.Fatal("wrong password accepted")
	}
	for i := 0; i < maxUser; i++ {
		if _, err := allocate(t, r.Addr().String(), g); err != nil {
			t.Fatal("valid allocation denied", err)
		}
	}
	if _, err := allocate(t, r.Addr().String(), g); err == nil {
		t.Fatal("over quota")
	}
	other := g
	other.User = strings.Repeat("c", 32)
	save(t, d, other)
	if _, err := allocate(t, r.Addr().String(), other); err != nil {
		t.Fatal("unrelated grant denied", err)
	}
}

func TestServerLimit(t *testing.T) {
	r := &relay{ports: map[int]*packet{}}
	for i := 0; i < maxTotal; i++ {
		p, _, err := r.AllocatePacketConn("udp4", 0)
		if err != nil {
			t.Fatal(err)
		}
		defer p.Close()
	}
	if _, _, err := r.AllocatePacketConn("udp4", 0); err == nil {
		t.Fatal("over capacity")
	}
}
