# Continue a task away from Home

[Product direction and open questions](../../ROADMAP.md#remote-access-to-home)

This is a test-only Iroh experiment. Run it separately from Home with Rust 1.91 or newer.

```sh
cd experiments/remote-task
cargo test --locked
cargo clippy --locked --tests -- -D warnings
```

Each of the two default tests creates three ephemeral endpoints in one process. Home already knows one phone identity. The third endpoint has no permissions. Every request reconnects. No account, live AI, local database, user file, public listener or deployment is involved.

- **Independent direct** disables address lookup and relays. It uses the supplied endpoint identity and a loopback UDP address.
- **Operator relay only** disables direct IP transports and public discovery. A temporary local relay stands in for a future managed or self-hosted operator. The relay fixture uses a self-signed certificate with test-only verification bypass constrained to loopback. Never copy that TLS configuration to a deployed service. The endpoints authenticate each other's keys separately.

Both tests exercise status, read-only denial, pause and resume with expected revision, replay rejection, listing and reading the [test draft](draft.txt), inaccessible and missing IDs, and revocation. Task control and permission to see files are independent. The test uses one in-memory task and two static records. It never resolves a supplied filesystem path.

### Stored draft integration

Use [Crux Garden Build](../../tools/parity/README.md#crux-garden-build) and its sibling local API checkout. Run from the repository root with Node 22.19.0 and Rust. The Build target prepares the local runtime. To run the last two steps manually after that build, use the second and third commands.

```sh
node "$BUILD_CLI" run remote-task --json
node --test experiments/remote-task/reader.test.cjs
cargo test --manifest-path experiments/remote-task/Cargo.toml --locked -- --include-ignored
```

The additional test starts a [private child](bridge.cjs) with a fresh database in a temporary directory. It creates a stored note through the existing Files owner. The test transmits only a read request with an opaque ID. Both direct and relay-only routes reject the unknown endpoint, return the note to the paired endpoint, and deny the same ID after Home moves the note outside the permitted Garden. The move is a local fixture action.

[The reader](reader.cjs) intersects two host-supplied roots, one for a member and one for a device. It only exposes scoped titles, IDs, parents, visible links and bounded plain text. The Node tests also exercise a trashed ancestor, hidden graph references and permission removal while a read is in flight. Requests run serially against one owner. These test grants assume one fully shared subtree per principal and have no per-item exceptions. Never forward the owner's raw responses or expose its write interface.

Pairing, durable household authorization, concurrent writers, real tasks, binary streaming, provider billing, push delivery, self-host setup, NAT traversal and mobile background behavior still need implementation or separate tests. Keep this crate outside the shipped runtime.
