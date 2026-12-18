//! Local transport experiment only. No public listener, provider or production data.
#![cfg(test)]
use iroh::{Endpoint, EndpointAddr, EndpointId, RelayMode, endpoint::presets};
use std::time::Duration;
use tokio::time::timeout;

const PROTOCOL: &[u8] = b"crux-garden/test-task/1";

// One disposable task. Pairing is injected by the test, never asserted by a client.
// Both routes use the same Home-side decision for every message.
struct Task {
    paired: Option<EndpointId>,
    revision: u64,
    state: &'static str,
    can_control: bool,
    read_crux: Option<&'static str>,
}

impl Task {
    fn handle(&mut self, peer: EndpointId, message: &[u8]) -> String {
        if self.paired != Some(peer) {
            return "denied".into();
        }
        // Fixed records keep the wire experiment independent of personal
        // storage. Authorize the containing Crux before disclosing metadata.
        if message == b"list" || message.starts_with(b"read ") {
            let Some(scope) = self.read_crux else {
                return "denied".into();
            };
            let files = [
                (
                    "journal",
                    "f1",
                    "draft.txt",
                    include_str!("../draft.txt").trim_end(),
                ),
                ("private", "f2", "private.txt", "Unrelated fixture"),
            ];
            let mut visible = files.iter().filter(|entry| entry.0 == scope);
            if message == b"list" {
                return visible
                    .map(|(_, id, name, _)| format!("{id} {name}"))
                    .collect::<Vec<_>>()
                    .join("\n");
            }
            return visible
                .find(|entry| entry.1.as_bytes() == &message[5..])
                .map_or("denied", |entry| entry.3)
                .into();
        }
        if message != b"status" {
            if !self.can_control {
                return "denied".into();
            }
            let Ok(text) = std::str::from_utf8(message) else {
                return "invalid".into();
            };
            let Some((verb, revision)) = text.split_once(' ') else {
                return "invalid".into();
            };
            if revision.parse() != Ok(self.revision) {
                return "refresh".into();
            }
            self.state = match (verb, self.state) {
                ("pause", "running") => "paused",
                ("resume", "paused") => "running",
                _ => return "invalid".into(),
            };
            self.revision += 1;
        }
        format!("{} {}", self.state, self.revision)
    }
}

async fn exchange(
    home: &Endpoint,
    phone: &Endpoint,
    address: EndpointAddr,
    handle: impl FnOnce(EndpointId, &[u8]) -> String,
    request: &[u8],
) -> String {
    let client = async {
        let conn = phone.connect(address, PROTOCOL).await.unwrap();
        assert_eq!(conn.remote_id(), home.id());
        let (mut send, mut recv) = conn.open_bi().await.unwrap();
        send.write_all(request).await.unwrap();
        send.finish().unwrap();
        let bytes = recv.read_to_end(256).await.unwrap();
        conn.close(0u32.into(), b"done");
        String::from_utf8(bytes).unwrap()
    };
    let server = async {
        let conn = home.accept().await.unwrap().await.unwrap();
        let (mut send, mut recv) = conn.accept_bi().await.unwrap();
        let bytes = recv.read_to_end(256).await.unwrap();
        let answer = handle(conn.remote_id(), &bytes);
        send.write_all(answer.as_bytes()).await.unwrap();
        send.finish().unwrap();
        conn.closed().await;
    };
    tokio::join!(client, server).0
}

async fn trial(relay: bool, with_database: bool) {
    // An ephemeral loopback-only relay stands in for either operator.
    let fixture = if relay {
        Some(
            iroh::test_utils::run_relay_server_with(false)
                .await
                .unwrap(),
        )
    } else {
        None
    };
    let build = || {
        let builder = Endpoint::builder(presets::Minimal)
            .clear_address_lookup()
            .clear_ip_transports()
            .alpns(vec![PROTOCOL.to_vec()]);
        if let Some((map, url, _)) = &fixture {
            assert_eq!(url.host_str(), Some("127.0.0.1"));
            // Self-signed test fixture only. Endpoint identities are still checked.
            builder
                .relay_mode(RelayMode::Custom(map.clone()))
                .ca_tls_config(iroh::tls::CaTlsConfig::insecure_skip_verify())
        } else {
            builder
                .relay_mode(RelayMode::Disabled)
                .bind_addr("127.0.0.1:0")
                .unwrap()
        }
    };
    let home = build().bind().await.unwrap();
    let phone = build().bind().await.unwrap();
    let other = build().bind().await.unwrap();
    let addr = if let Some((_, url, _)) = &fixture {
        home.online().await;
        assert!(home.bound_sockets().is_empty());
        EndpointAddr::new(home.id()).with_relay_url(url.clone())
    } else {
        let socket = home.bound_sockets()[0];
        assert!(socket.ip().is_loopback());
        EndpointAddr::new(home.id()).with_ip_addr(socket)
    };
    if with_database {
        database_check(&home, &phone, &other, addr.clone()).await;
    }
    let mut task = Task {
        paired: Some(phone.id()),
        revision: 1,
        state: "running",
        can_control: false,
        read_crux: None,
    };
    macro_rules! check {
        ($peer:ident,$req:literal,$expected:literal) => {
            assert_eq!(
                exchange(
                    &home,
                    &$peer,
                    addr.clone(),
                    |id, msg| task.handle(id, msg),
                    $req
                )
                .await,
                $expected
            );
        };
    }
    check!(other, b"status", "denied");
    check!(phone, b"status", "running 1");
    check!(phone, b"pause 1", "denied");
    check!(phone, b"list", "denied");
    task.can_control = true;
    check!(phone, b"read f1", "denied");
    check!(phone, b"pause 1", "paused 2");
    check!(phone, b"pause 1", "refresh");
    check!(phone, b"status", "paused 2");
    check!(phone, b"resume 2", "running 3");
    task.can_control = false;
    task.read_crux = Some("journal");
    check!(other, b"read f1", "denied");
    check!(phone, b"list", "f1 draft.txt");
    check!(phone, b"read f1", "Morning in the Garden");
    check!(phone, b"read f2", "denied");
    check!(phone, b"read missing", "denied");
    check!(phone, b"read ../f1", "denied");
    check!(phone, b"pause 3", "denied");
    task.read_crux = None;
    check!(phone, b"read f1", "denied");
    task.read_crux = Some("journal");
    task.paired = None;
    check!(phone, b"read f1", "denied");
    check!(phone, b"pause 3", "denied");
    assert_eq!(task.revision, 3);
    tokio::join!(phone.close(), home.close(), other.close());
}

#[tokio::test]
async fn independent_direct() {
    timeout(Duration::from_secs(20), trial(false, false))
        .await
        .unwrap();
}

#[tokio::test]
async fn operator_relay_only() {
    timeout(Duration::from_secs(20), trial(true, false))
        .await
        .unwrap();
}

// An optional integration test uses Node's existing local API owner. Only
// the server side of exchange supplies the authenticated transport identity.
async fn database_check(home: &Endpoint, phone: &Endpoint, other: &Endpoint, addr: EndpointAddr) {
    use std::io::{BufRead, BufReader, Write};
    use std::process::{Command, Stdio};
    let mut fixture = Command::new("node")
        .arg("bridge.cjs")
        .arg(phone.id().to_string())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut lines = BufReader::new(fixture.stdout.take().unwrap()).lines();
    let mut receive = || serde_json::from_str::<String>(&lines.next().unwrap().unwrap()).unwrap();
    let draft = receive();
    let request = format!("read {draft}");
    let mut input = fixture.stdin.take().unwrap();
    let mut dispatch = |peer: Option<EndpointId>, msg: &[u8]| {
        let line = serde_json::to_string(&(
            peer.map(|p| p.to_string()),
            std::str::from_utf8(msg).unwrap(),
        ))
        .unwrap();
        writeln!(input, "{line}").unwrap();
        receive()
    };
    for (source, expected) in [(other, "denied"), (phone, "Morning in the Garden")] {
        assert_eq!(
            exchange(
                home,
                source,
                addr.clone(),
                |peer, msg| dispatch(Some(peer), msg),
                request.as_bytes()
            )
            .await,
            expected
        );
    }
    assert_eq!(dispatch(None, b"move-out"), "moved");
    assert_eq!(
        exchange(
            home,
            phone,
            addr,
            |peer, msg| dispatch(Some(peer), msg),
            request.as_bytes()
        )
        .await,
        "denied"
    );
    drop(input);
    assert!(fixture.wait().unwrap().success());
}

#[tokio::test]
#[ignore = "requires Node 22 and the sibling local API runtime"]
async fn stored_draft_both_routes() {
    for relay in [false, true] {
        timeout(Duration::from_secs(30), trial(relay, true))
            .await
            .unwrap();
    }
}
