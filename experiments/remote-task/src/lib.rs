//! Local transport experiment only. No public listener, provider or production data.
#![cfg(test)]
use iroh::{Endpoint, EndpointAddr, EndpointId, RelayMode, endpoint::presets};
use std::time::Duration;
use tokio::time::timeout;

const PROTOCOL: &[u8] = b"crux-garden/test-task/1";

// Only Home supplies these fixture grants. A paired endpoint by itself
// receives no task or file access.
#[derive(Clone, Copy, Default, PartialEq, Eq)]
struct Grant {
    status: bool,
    control: bool,
    read_crux: Option<&'static str>,
}

#[derive(Clone, Copy, Default, PartialEq, Eq)]
struct Policy {
    paired: Option<EndpointId>,
    member: Grant,
    device: Grant,
    ai_enabled: bool,
}

struct Task {
    policy: Policy,
    revision: u64,
    running: bool,
}

impl Task {
    fn new(policy: Policy) -> Self {
        Self {
            policy,
            revision: 1,
            running: policy.ai_enabled,
        }
    }

    // Update the live task at Home, even when no phone is connected.
    // Regranting access must not make an old instruction valid again.
    fn update_policy(&mut self, policy: Policy) {
        if policy == self.policy {
            return;
        }
        if !policy.ai_enabled {
            self.running = false;
        }
        self.policy = policy;
        self.revision += 1;
    }

    fn handle(&mut self, peer: EndpointId, message: &[u8]) -> String {
        let Policy {
            paired,
            member,
            device,
            ai_enabled,
        } = self.policy;
        if paired != Some(peer) {
            return "denied".into();
        }
        // Fixed records keep the wire experiment independent of personal
        // storage. Authorize the containing Crux before disclosing metadata.
        if message == b"list" || message.starts_with(b"read ") {
            let scope = match (member.read_crux, device.read_crux) {
                (Some(a), Some(b)) if a == b => a,
                _ => return "denied".into(),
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
        // Control replies disclose status, so require both status grants too.
        if !member.status || !device.status {
            return "denied".into();
        }
        if message != b"status" {
            if !ai_enabled || !member.control || !device.control {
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
            self.running = match (verb, self.running) {
                ("pause", true) => false,
                ("resume", false) => true,
                _ => return "invalid".into(),
            };
            self.revision += 1;
        }
        let status = if !ai_enabled {
            "ai-off"
        } else if self.running {
            "running"
        } else {
            "paused"
        };
        format!("{status} {}", self.revision)
    }
}

async fn exchange(
    home: &Endpoint,
    phone: &Endpoint,
    address: EndpointAddr,
    handle: impl FnMut(EndpointId, &[u8]) -> String,
    request: &[u8],
) -> String {
    session(home, phone, address, handle, &[request])
        .await
        .pop()
        .unwrap()
}

// Each request gets its own stream on the same authenticated connection.
// The server resolves the current policy per request, even without a reconnect.
async fn session(
    home: &Endpoint,
    phone: &Endpoint,
    address: EndpointAddr,
    mut handle: impl FnMut(EndpointId, &[u8]) -> String,
    requests: &[&[u8]],
) -> Vec<String> {
    let client = async {
        let conn = phone.connect(address, PROTOCOL).await.unwrap();
        assert_eq!(conn.remote_id(), home.id());
        let mut replies = Vec::new();
        for request in requests {
            let (mut send, mut recv) = conn.open_bi().await.unwrap();
            send.write_all(request).await.unwrap();
            send.finish().unwrap();
            let bytes = recv.read_to_end(256).await.unwrap();
            replies.push(String::from_utf8(bytes).unwrap());
        }
        conn.close(0u32.into(), b"done");
        replies
    };
    let server = async {
        let conn = home.accept().await.unwrap().await.unwrap();
        for _ in requests {
            let (mut send, mut recv) = conn.accept_bi().await.unwrap();
            let bytes = recv.read_to_end(256).await.unwrap();
            let answer = handle(conn.remote_id(), &bytes);
            send.write_all(answer.as_bytes()).await.unwrap();
            send.finish().unwrap();
        }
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
    let mut policy = Policy {
        paired: Some(phone.id()),
        ai_enabled: true,
        ..Policy::default()
    };
    let mut task = Task::new(policy);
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
    check!(phone, b"status", "denied");
    check!(phone, b"list", "denied");
    policy.member.status = true;
    task.update_policy(policy);
    check!(phone, b"status", "denied");
    policy.device.status = true;
    task.update_policy(policy);
    check!(phone, b"status", "running 3");
    check!(phone, b"pause 3", "denied");
    policy.member.control = true;
    task.update_policy(policy);
    check!(phone, b"pause 4", "denied");
    policy.device.control = true;
    task.update_policy(policy);
    check!(other, b"pause 5", "denied");
    check!(phone, b"read f1", "denied");
    check!(phone, b"pause 5", "paused 6");
    check!(phone, b"pause 5", "refresh");

    // A queued resume cannot cross a revoke and regrant, even if the
    // underlying task stayed paused the whole time.
    policy.member.control = false;
    task.update_policy(policy);
    check!(phone, b"resume 7", "denied");
    policy.member.control = true;
    task.update_policy(policy);
    check!(phone, b"resume 6", "refresh");
    check!(phone, b"status", "paused 8");
    check!(phone, b"resume 8", "running 9");

    policy.member.read_crux = Some("journal");
    policy.device.read_crux = Some("private");
    task.update_policy(policy);
    check!(phone, b"list", "denied");
    check!(phone, b"read f1", "denied");
    check!(phone, b"read f2", "denied");
    policy.device.read_crux = Some("journal");
    task.update_policy(policy);
    check!(other, b"read f1", "denied");
    check!(phone, b"list", "f1 draft.txt");
    check!(phone, b"read f2", "denied");
    check!(phone, b"read missing", "denied");
    check!(phone, b"read ../f1", "denied");

    // Home turns off AI during work. A reader can still check the draft.
    policy.ai_enabled = false;
    task.update_policy(policy);
    assert!(!task.running);
    check!(phone, b"status", "ai-off 12");
    check!(phone, b"resume 12", "denied");
    check!(phone, b"enable-ai 12", "denied");
    check!(phone, b"read f1", "Morning in the Garden");
    policy.ai_enabled = true;
    task.update_policy(policy);
    task.update_policy(policy);
    check!(phone, b"status", "paused 13");
    check!(phone, b"resume 12", "refresh");
    check!(phone, b"resume 13", "running 14");

    policy.member.status = false;
    task.update_policy(policy);
    check!(phone, b"status", "denied");
    check!(phone, b"pause 15", "denied");
    check!(phone, b"read f1", "Morning in the Garden");
    policy.member.status = true;
    policy.device.control = false;
    task.update_policy(policy);
    check!(phone, b"pause 16", "denied");
    policy.device.control = true;
    task.update_policy(policy);
    check!(phone, b"pause 14", "refresh");
    check!(phone, b"status", "running 17");
    // Remove the device at Home between the first and second request.
    let mut revoke = false;
    let replies = session(
        &home,
        &phone,
        addr.clone(),
        |peer, msg| {
            if revoke {
                policy.paired = None;
                task.update_policy(policy);
            }
            revoke = true;
            task.handle(peer, msg)
        },
        &[b"read f1", b"read f1", b"status", b"pause 17"],
    )
    .await;
    assert_eq!(
        replies,
        ["Morning in the Garden", "denied", "denied", "denied"]
    );
    check!(phone, b"read f1", "denied");
    check!(phone, b"pause 18", "denied");
    check!(phone, b"status", "denied");
    assert_eq!(task.revision, 18);
    assert!(task.running);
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
    assert_eq!(
        exchange(
            home,
            other,
            addr.clone(),
            |peer, msg| dispatch(Some(peer), msg),
            request.as_bytes()
        )
        .await,
        "denied"
    );
    // Move the stored note locally while the paired phone stays connected.
    // A remote sender cannot trigger this test-driver operation.
    let mut first = true;
    let replies = session(
        home,
        phone,
        addr.clone(),
        |peer, msg| {
            if first {
                first = false;
            } else {
                assert_eq!(dispatch(None, b"move-out"), "moved");
            }
            dispatch(Some(peer), msg)
        },
        &[request.as_bytes(), request.as_bytes()],
    )
    .await;
    assert_eq!(replies, ["Morning in the Garden", "denied"]);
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
