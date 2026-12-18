# Continue a task away from Home

[Product direction and open questions](../../ROADMAP.md#remote-access-to-home)

This is a test-only Iroh experiment. Run it separately from Home with Rust 1.91 or newer.

```sh
cd experiments/remote-task
cargo test --locked
cargo clippy --locked --tests -- -D warnings
```

Each of the two default tests creates three ephemeral endpoints in one process. Home already knows one phone identity. The third endpoint has no permissions. Tests cover both fresh connections and multiple requests on a single connection. No account, live AI, local database, user file, public listener or deployment is involved.

- **Independent direct** disables address lookup and relays. It uses the supplied endpoint identity and a loopback UDP address.
- **Operator relay only** disables direct IP transports and public discovery. A temporary local relay stands in for a future managed or self-hosted operator. The relay fixture uses a self-signed certificate with test-only verification bypass constrained to loopback. Never copy that TLS configuration to a deployed service. The endpoints authenticate each other's keys separately.

### Home permissions in the trial

The fixture starts with one simulated running AI Task and no remote grants.
The local test driver changes policy at Home. A phone can request status,
pause or resume, list records and read the [test draft](draft.txt) by ID.
It cannot change Home policy or choose a filesystem path.

- The member and paired device must both have status access. Pause and resume also require control grants from both because the replies include Task status.
- A file read has its own scope. In the two-record fixture both grants must name the same Crux. The stored draft test below uses the intersection of two subtrees.
- Switching AI Off at Home pauses the Task even while disconnected. An authorized phone can still see that AI is off and read its permitted draft. Enabling AI leaves the Task paused until a fresh resume request.
- A policy change advances the Task revision. A command queued before revocation remains stale after access is restored. Removing the pairing denies subsequent requests on the same connection and after reconnect. A device losing access does not stop local work.

The trial models these transitions in memory. It has no live model to
interrupt, durable command receipts, or simultaneous streams in flight.

### Stored draft integration

Use [Crux Garden Build](../../tools/parity/README.md#crux-garden-build) and its sibling local API checkout. Run from the repository root with Node 22.19.0 and Rust. The Build target prepares the local runtime. To run the last two steps manually after that build, use the second and third commands.

```sh
npm run --silent crux-build -- run remote-task --json
node --test experiments/remote-task/reader.test.cjs
cargo test --manifest-path experiments/remote-task/Cargo.toml --locked -- --include-ignored
```

The additional test starts a [private child](bridge.cjs) with a fresh database in a temporary directory. It creates a stored note through the existing Files owner. The test transmits only a read request with an opaque ID. Both direct and relay-only routes reject the unknown endpoint, return the note to the paired endpoint, and deny the same ID after Home moves the note outside the permitted Garden. The phone tries again on the existing connection and after reconnecting. The move is a local fixture action.

[The reader](reader.cjs) intersects two host-supplied roots, one for a member and one for a device. It only exposes scoped titles, IDs, parents, visible links and bounded plain text. The Node tests also exercise a trashed ancestor, hidden graph references and permission removal while a read is in flight. Requests run serially against one owner. These test grants assume one fully shared subtree per principal and have no per-item exceptions. Never forward the owner's raw responses or expose its write interface.

Pairing, durable household authorization, concurrent writers, real tasks, binary streaming, provider billing, push delivery, self-host setup, NAT traversal and mobile background behavior still need implementation or separate tests. Keep this crate outside the shipped runtime.
