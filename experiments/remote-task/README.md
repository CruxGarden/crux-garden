# Continue a task away from Home

[Product direction and open questions](../../ROADMAP.md#remote-access-to-home)

This is a test-only Iroh experiment. Run it separately from Home with Rust 1.91 or newer.

```sh
cd experiments/remote-task
cargo test --locked
cargo clippy --locked --tests -- -D warnings
```

Each test creates three ephemeral endpoints in one process. Home already knows one phone identity. The third endpoint has no permissions. Every request reconnects. No account, live AI, local database, user file, public listener or deployment is involved.

- **Independent direct** disables address lookup and relays. It uses the supplied endpoint identity and a loopback UDP address.
- **Operator relay only** disables direct IP transports and public discovery. A temporary local relay stands in for a future managed or self-hosted operator. The relay fixture uses a self-signed certificate with test-only verification bypass constrained to loopback. Never copy that TLS configuration to a deployed service. The endpoints authenticate each other's keys separately.

Both tests exercise status, read-only denial, pause and resume with expected revision, replay rejection, listing and reading the [test draft](draft.txt), inaccessible and missing IDs, and revocation. Task control and permission to see files are independent. The test uses one in-memory task and two static records. It never resolves a supplied filesystem path.

This proves a small message exchange. Pairing, durable authorization, real tasks, file content heads, graph filtering, live streams, provider billing, push delivery, self-host setup, NAT traversal and mobile background behavior still need implementation or separate tests. Keep this crate outside the shipped runtime.
