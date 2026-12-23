// Loopback-only fallback fixture. This is not a deployed TURN service.
package main

import (
	"fmt"
	"log"
	"net"
	"os"

	"github.com/pion/turn/v4"
)

func main() {
	const host = "127.0.0.1"
	pass := os.Getenv("CG_VISIT_FIXTURE_PASS")
	if len(pass) < 32 {
		log.Fatal("Missing fixture secret")
	}
	listener, err := net.ListenPacket("udp4", host+":0")
	if err != nil {
		log.Fatal(err)
	}
	key := turn.GenerateAuthKey("visit", "local", pass)
	server, err := turn.NewServer(turn.ServerConfig{
		Realm: "local",
		AuthHandler: func(user, realm string, _ net.Addr) ([]byte, bool) {
			return key, user == "visit" && realm == "local"
		},
		PacketConnConfigs: []turn.PacketConnConfig{{
			PacketConn:        listener,
			PermissionHandler: func(_ net.Addr, peer net.IP) bool { return peer.IsLoopback() },
			RelayAddressGenerator: &turn.RelayAddressGeneratorStatic{
				RelayAddress: net.ParseIP(host), Address: host,
			},
		}},
	})
	if err != nil {
		log.Fatal(err)
	}
	defer server.Close()
	fmt.Println(listener.LocalAddr())
	select {}
}
