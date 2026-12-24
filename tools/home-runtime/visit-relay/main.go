// Loopback or two isolated Docker bridges. Never publish a port.
package main

import (
	"fmt"
	"log"
	"net"
	"os"

	"github.com/pion/turn/v4"
)

func localOnly(_ net.Addr, peer net.IP) bool { return peer.Equal(net.IPv4(127, 0, 0, 1)) }

func auth(pass string) turn.AuthHandler {
	key := turn.GenerateAuthKey("visit", "local", pass)
	return func(user, realm string, _ net.Addr) ([]byte, bool) { return key, user == "visit" && realm == "local" }
}

func main() {
	const host = "127.0.0.1"
	pass := os.Getenv("CG_VISIT_FIXTURE_PASS")
	if len(pass) < 32 {
		log.Fatal("Missing fixture secret")
	}
	if len(os.Args) == 2 && os.Args[1] == "--isolated-tcp" {
		if _, err := os.Stat("/.dockerenv"); err != nil {
			log.Fatal("Requires the isolated Docker test")
		}
		listener, err := net.Listen("tcp4", ":3478")
		if err != nil {
			log.Fatal(err)
		}
		server, err := turn.NewServer(turn.ServerConfig{
			Realm:       "local",
			AuthHandler: auth(pass),
			ListenerConfigs: []turn.ListenerConfig{{
				Listener:              listener,
				PermissionHandler:     localOnly,
				RelayAddressGenerator: &turn.RelayAddressGeneratorStatic{RelayAddress: net.ParseIP(host), Address: host},
			}},
		})
		if err != nil {
			log.Fatal(err)
		}
		defer server.Close()
		fmt.Println("ready")
		select {}
	}
	listener, err := net.ListenPacket("udp4", host+":0")
	if err != nil {
		log.Fatal(err)
	}

	server, err := turn.NewServer(turn.ServerConfig{
		Realm:       "local",
		AuthHandler: auth(pass),
		PacketConnConfigs: []turn.PacketConnConfig{{
			PacketConn:        listener,
			PermissionHandler: localOnly,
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
