// Single-use barrier for one explicitly approved backup. The harness observes
// process exit. A missing ping or a participant's request cannot elect a host.
export class Standby {
  #snapshot;
  #revoked = new Set();
  revoke(id) {
    this.#revoked.add(id);
    if (this.#snapshot?.roster.some((member) => member.id === id)) this.close();
  }
  #active = false;
  #waiting = new Map();
  #deadline;
  #timer;

  checkpoint(snapshot) {
    if (this.#active) return;
    // A checkpoint already in transit must not revive a forgotten contact.
    this.#snapshot = snapshot?.roster.some((m) => this.#revoked.has(m.id))
      ? null
      : snapshot;
  }

  primaryExited() {
    if (this.#active) return;
    this.#active = true;
    this.#deadline = performance.now() + 5000;
    this.#timer = setTimeout(() => this.close(), 5000);
  }

  pinFor(id) {
    if (this.#active && performance.now() < this.#deadline)
      return this.#snapshot?.roster.find((member) => member.id === id)?.pin;
  }

  present({ id, ticket }, socket, grant) {
    if (
      !this.#active ||
      !this.#snapshot ||
      this.#waiting.has(id) ||
      performance.now() >= this.#deadline
    )
      return false;
    const { epoch, roster } = this.#snapshot;
    const entry = roster.find((m) => m.id === id);
    if (!entry || entry.ticket !== ticket) return false;
    this.#waiting.set(id, { socket, grant });
    socket.once('close', () => {
      if (this.#waiting.has(id)) this.close();
    });
    if (this.#waiting.size === roster.length) {
      if (
        [...this.#waiting.values()].some(
          (p) => p.socket.readyState !== p.socket.OPEN,
        )
      ) {
        this.close();
        return false;
      }
      const ready = this.#waiting;
      this.#waiting = new Map();
      this.close();
      // Preserve the committed seating order even when replies were reversed.
      for (const member of roster)
        ready.get(member.id).grant(member, epoch, member === roster.at(-1));
    }
    return true;
  }
  close() {
    clearTimeout(this.#timer);
    this.#snapshot = null;
    for (const { socket } of this.#waiting.values()) socket.close(4003);
    this.#waiting.clear();
  }
}
