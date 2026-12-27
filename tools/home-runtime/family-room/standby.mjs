import { createServer } from 'node:net';
import { once } from 'node:events';

// Single-use barrier for one explicitly approved backup. Both gateways
// must be in the same network namespace for exclusive binding to work.
export class Standby {
  #snapshot;
  #revoked = new Set();
  revoke(id) {
    this.#revoked.add(id);
    if (this.#snapshot?.roster.some((member) => member.id === id))
      this.#discard();
  }
  #following = false;
  #sealed = false;
  #reservation;
  #wallDeadline;
  #waiting = new Map();
  #deadline;
  #timer;

  checkpoint(snapshot) {
    if (this.#sealed) return;
    // A checkpoint already in transit must not revive a forgotten contact.
    this.#snapshot = snapshot?.roster.some((m) => this.#revoked.has(m.id))
      ? null
      : snapshot;
  }

  // The checkpoint channel closing triggers one attempt. A frozen primary
  // still owns its signaling port. No timeout or reported exit can override
  // the kernel, and the reservation stays held throughout the new call.
  follow(channel, port) {
    if (this.#following || this.#sealed)
      throw Error('A standby can follow only one primary');
    if (!Number.isInteger(port) || port < 1 || port > 65535)
      throw Error('Missing primary signaling port');
    this.#following = true;
    return new Promise((resolve) => {
      const update = (msg) => {
        if (Object.hasOwn(msg, 'snapshot')) this.checkpoint(msg.snapshot);
      };
      const finish = (error) => {
        // Freeze the last roster in this callback, before any queued update.
        channel.off('message', update);
        channel.off('disconnect', finish);
        channel.off('error', finish);
        if (error) this.close();
        resolve(this.#claim(port));
      };
      channel.on('message', update);
      channel.once('disconnect', finish);
      channel.once('error', finish);
    });
  }

  async #claim(port) {
    if (this.#sealed) return false;
    this.#sealed = true;
    if (!this.#snapshot) return false;
    this.#deadline = performance.now() + 5000;
    this.#wallDeadline = Date.now() + 5000;
    this.#timer = setTimeout(() => this.close(), 5000);
    const lock = createServer((socket) => socket.destroy());
    try {
      lock.listen({ host: '127.0.0.1', port, exclusive: true });
      await once(lock, 'listening');
      this.#reservation = lock;
      if (this.#ready()) return true;
    } catch {
      // A busy port or any uncertainty ends this transfer.
    }
    this.close();
    return false;
  }

  #ready() {
    if (!this.#reservation?.listening || !this.#snapshot) return false;
    if (Date.now() < this.#wallDeadline && performance.now() < this.#deadline)
      return true;
    // A clock correction cannot revive a transfer that already expired.
    this.close();
    return false;
  }

  pinFor(id) {
    if (this.#ready())
      return this.#snapshot?.roster.find((member) => member.id === id)?.pin;
  }

  present({ id, ticket }, socket, grant) {
    if (!this.#ready() || this.#waiting.has(id)) return false;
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
      this.#discard();
      // Preserve the committed seating order even when replies were reversed.
      for (const member of roster)
        ready.get(member.id).grant(member, epoch, member === roster.at(-1));
    }
    return true;
  }
  close() {
    this.#sealed = true;
    this.#reservation?.close();
    this.#reservation = null;
    this.#discard();
  }
  #discard() {
    clearTimeout(this.#timer);
    this.#snapshot = null;
    for (const { socket } of this.#waiting.values()) socket.close(4003);
    this.#waiting.clear();
  }
}
