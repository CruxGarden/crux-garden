// Local TURN/TCP endpoint for a family-operated TLS proxy. No UDP egress.
package main

import (
	"crypto/rand"
	"encoding/binary"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/netip"
	"os"
	"path/filepath"
	"regexp"
	"sync"
	"syscall"
	"time"

	"github.com/pion/logging"
	"github.com/pion/turn/v4"
)

const realm = "family"
const maxUser = 16
const maxTotal = 128

var idPattern = regexp.MustCompile("^[0-9a-f]{32}$")
var secretPattern = regexp.MustCompile("^[0-9a-f]{64}$")
var local = net.IPv4(127, 0, 0, 1)
var denied = errors.New("relay unavailable")

type grant struct {
	User       string `json:"user"`
	Credential string `json:"credential"`
	Expires    int64  `json:"expires"`
}

type grants struct {
	path string
	root os.FileInfo
}

func private(f os.FileInfo, dir bool) bool {
	if f == nil {
		return false
	}
	stat, ok := f.Sys().(*syscall.Stat_t)
	if !ok || stat.Uid != uint32(os.Geteuid()) {
		return false
	}
	if dir {
		return f.IsDir() && f.Mode().Perm() == 0700
	}
	return f.Mode().IsRegular() && f.Mode().Perm() == 0600 && stat.Nlink == 1 && f.Size() <= 1024
}

func openGrants(path string) (grants, error) {
	if path == "" {
		return grants{}, denied
	}
	path, err := filepath.Abs(path)
	if err != nil {
		return grants{}, denied
	}
	root, err := os.Lstat(path)
	if err != nil || !private(root, true) {
		return grants{}, denied
	}
	return grants{path, root}, nil
}

func (g grants) load(id string) (grant, bool) {
	if !idPattern.MatchString(id) {
		return grant{}, false
	}
	dir, err := os.Lstat(g.path)
	if err != nil || !private(dir, true) || !os.SameFile(g.root, dir) {
		return grant{}, false
	}
	path := filepath.Join(g.path, id+".json")
	before, err := os.Lstat(path)
	if err != nil || !private(before, false) {
		return grant{}, false
	}
	file, err := os.OpenFile(path, os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
	if err != nil {
		return grant{}, false
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !private(info, false) || !os.SameFile(before, info) {
		return grant{}, false
	}
	var v grant
	b, err := io.ReadAll(io.LimitReader(file, 1025))
	now := time.Now().Unix()
	if err != nil || len(b) > 1024 || json.Unmarshal(b, &v) != nil || v.User != id || !secretPattern.MatchString(v.Credential) || v.Expires <= now || v.Expires > now+90*86400 {
		return grant{}, false
	}
	return v, true
}

type relay struct {
	net.Listener
	grants
	sync.Mutex
	clients map[string]*client
	ports   map[int]*packet
}

type client struct {
	net.Conn
	r                *relay
	verified, active grant
}

// One TURN allocation per TCP session. Bound unauthenticated and active
// connections together, with a short initial authentication deadline.
func (r *relay) Accept() (net.Conn, error) {
	for {
		c, err := r.Listener.Accept()
		if err != nil {
			return nil, err
		}
		key := c.RemoteAddr().String()
		r.Lock()
		if len(r.clients) < maxTotal && r.clients[key] == nil {
			cc := &client{Conn: c, r: r}
			r.clients[key] = cc
			c.SetDeadline(time.Now().Add(20 * time.Second))
			r.Unlock()
			return cc, nil
		}
		r.Unlock()
		c.Close()
	}
}

func (c *client) Close() error {
	c.r.Lock()
	key := c.RemoteAddr().String()
	if c.r.clients[key] == c {
		delete(c.r.clients, key)
	}
	c.r.Unlock()
	return c.Conn.Close()
}

func (r *relay) auth(user, scope string, src net.Addr) ([]byte, bool) {
	if scope != realm {
		return nil, false
	}
	g, ok := r.load(user)
	if !ok {
		return nil, false
	}
	r.Lock()
	defer r.Unlock()
	c := r.clients[src.String()]
	if c == nil || (c.active.User != "" && c.active != g) {
		return nil, false
	}
	c.verified = g
	return turn.GenerateAuthKey(user, scope, g.Credential), true
}

// Pion invokes quota only after it has verified request integrity.
func (r *relay) quota(user, scope string, src net.Addr) bool {
	r.Lock()
	defer r.Unlock()
	c := r.clients[src.String()]
	if scope != realm || c == nil || c.active.User != "" || c.verified.User != user || c.verified.Expires <= time.Now().Unix() {
		return false
	}
	count := 0
	for _, other := range r.clients {
		if other.active.User == user {
			count++
		}
	}
	if count >= maxUser {
		return false
	}
	c.active = c.verified
	return c.SetDeadline(time.Unix(c.active.Expires, 0)) == nil
}

// Channel data need not carry a fresh TURN authentication exchange.
// Terminate existing connections after deletion or rotation, too.
func (r *relay) sweep() {
	r.Lock()
	list := make(map[*client]grant)
	for _, c := range r.clients {
		if c.active.User != "" {
			list[c] = c.active
		}
	}
	r.Unlock()
	for c, old := range list {
		if fresh, ok := r.load(old.User); !ok || fresh != old {
			c.Conn.Close()
		}
	}
}

// Virtual datagrams never open or dial a network socket. TURN permissions
// only cover IPs, so check the exact live destination again on each send.
type datagram struct {
	body []byte
	from *net.UDPAddr
}

type packet struct {
	r     *relay
	addr  *net.UDPAddr
	queue chan datagram
	done  chan struct{}
}

func (r *relay) Validate() error { return nil }

func (r *relay) AllocateConn(string, int) (net.Conn, net.Addr, error) { return nil, nil, denied }

func (r *relay) AllocatePacketConn(network string, port int) (net.PacketConn, net.Addr, error) {
	if network != "udp4" || port != 0 {
		return nil, nil, denied
	}
	r.Lock()
	defer r.Unlock()
	if len(r.ports) >= maxTotal {
		return nil, nil, denied
	}
	for {
		var b [2]byte
		if _, err := rand.Read(b[:]); err != nil {
			return nil, nil, denied
		}
		n := int(binary.BigEndian.Uint16(b[:]))
		if n < 1024 || r.ports[n] != nil {
			continue
		}
		addr := &net.UDPAddr{IP: local, Port: n}
		p := &packet{r, addr, make(chan datagram, 64), make(chan struct{})}
		r.ports[n] = p
		return p, addr, nil
	}
}

func (p *packet) LocalAddr() net.Addr { return p.addr }

func (p *packet) Close() error {
	p.r.Lock()
	defer p.r.Unlock()
	if p.r.ports[p.addr.Port] == p {
		delete(p.r.ports, p.addr.Port)
		close(p.done)
	}
	return nil
}

func (p *packet) WriteTo(b []byte, a net.Addr) (int, error) {
	dst, ok := a.(*net.UDPAddr)
	if !ok || dst == nil || !dst.IP.Equal(local) || dst.Zone != "" || len(b) > 1600 {
		return 0, denied
	}
	p.r.Lock()
	defer p.r.Unlock()
	q := p.r.ports[dst.Port]
	if q == nil || q == p || p.r.ports[p.addr.Port] != p {
		return 0, denied
	}
	select {
	case q.queue <- datagram{append([]byte(nil), b...), p.addr}:
	default:
	}
	return len(b), nil
}

func (p *packet) ReadFrom(b []byte) (int, net.Addr, error) {
	select {
	case <-p.done:
		return 0, nil, net.ErrClosed
	case d := <-p.queue:
		return copy(b, d.body), d.from, nil
	}
}

func (p *packet) SetDeadline(time.Time) error { return denied }

func (p *packet) SetReadDeadline(time.Time) error { return denied }

func (p *packet) SetWriteDeadline(time.Time) error { return denied }

func parseListen(address string) (netip.AddrPort, error) {
	ap, err := netip.ParseAddrPort(address)
	if err != nil || ap.Addr() != netip.MustParseAddr("127.0.0.1") {
		return netip.AddrPort{}, denied
	}
	return ap, nil
}

func start(address, path string) (*relay, *turn.Server, error) {
	ap, err := parseListen(address)
	if err != nil {
		return nil, nil, err
	}
	g, err := openGrants(path)
	if err != nil {
		return nil, nil, err
	}
	l, err := net.Listen("tcp4", ap.String())
	if err != nil {
		return nil, nil, err
	}
	r := &relay{Listener: l, grants: g, clients: map[string]*client{}, ports: map[int]*packet{}}
	s, err := turn.NewServer(turn.ServerConfig{
		Realm:         realm,
		AuthHandler:   r.auth,
		QuotaHandler:  r.quota,
		LoggerFactory: &logging.DefaultLoggerFactory{Writer: io.Discard},
		ListenerConfigs: []turn.ListenerConfig{{
			Listener:              r,
			RelayAddressGenerator: r,
			PermissionHandler:     func(_ net.Addr, peer net.IP) bool { return local.Equal(peer) },
		}},
	})
	if err != nil {
		l.Close()
		return nil, nil, err
	}
	return r, s, nil
}

func main() {
	addr := flag.String("listen", "127.0.0.1:8775", "loopback TCP address")
	dir := flag.String("grants", "", "private grant directory")
	supervised := flag.Bool("supervised", false, "stop when the supervisor pipe closes")
	flag.Parse()
	if *supervised {
		go func() { var b [1]byte; _, _ = os.Stdin.Read(b[:]); os.Exit(0) }()
	}
	r, _, err := start(*addr, *dir)
	if err != nil {
		fmt.Fprintln(os.Stderr, "Cannot start family relay. Check the loopback port and private grant directory.")
		os.Exit(1)
	}
	fmt.Println("ready", r.Addr())
	for range time.Tick(time.Second) {
		r.sweep()
	}
}
