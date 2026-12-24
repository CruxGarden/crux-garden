import { fork } from 'node:child_process';
import { Membership } from './coordinator.mjs';

// The invitation gateway retains only authenticated, connected members and
// the last committed route. A worker can die without owning anyone's socket.
// This is a single-machine supervisor, not distributed leader election.
export class SupervisedRoom extends Membership {
  revision = 0;
  restarts = 0;
  running = false;
  stopped = false;
  constructor(hosts, onFailure) {
    super(hosts);
    this.onFailure = onFailure;
  }
  get pid() {
    return this.worker?.pid;
  }
  start() {
    const child = fork(new URL('./controller.mjs', import.meta.url), [], {
      env: {},
      execArgv: [],
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    this.worker = child;
    const kill = () => child.kill('SIGKILL');
    process.once('exit', kill);
    child.on('error', kill);
    // A frozen process never fires close. Limit the number of unanswered
    // probes to one and never let an old process kill its replacement.
    let waiting = false;
    const probe = setInterval(() => {
      if (waiting) return kill();
      waiting = true;
      this.post({ type: 'probe' });
    }, 2000);
    child.on('message', (packet) => {
      if (
        this.stopped ||
        child !== this.worker ||
        packet.revision !== this.revision
      )
        return;
      if (packet.pong || packet.restored) waiting = false;
      if (packet.pong) return;
      if (packet.restored) {
        clearTimeout(this.deadline);
        this.running = true;
        return;
      }
      const { message, id } = packet;
      if (message.type === 'prepare') {
        this.serial = message.epoch;
        const firstOffer = !this.pending;
        this.pending = { epoch: message.epoch, host: message.host };
        if (firstOffer) this.onRouteChanging?.();
      } else if (message.type === 'commit') {
        this.current = {
          epoch: message.epoch,
          host: message.host,
          backup: message.backup,
          ids: [...this.members.keys()],
        };
        this.pending = null;
      } else if (message.type === 'abort') this.abortMove();
      else if (message.type === 'clear' || message.type === 'clearActive')
        this.clearCurrent();
      if (id) this.members.get(id)?.send(message);
      else this.broadcast(message);
      if (message.type === 'commit') this.onCommit?.(message.epoch);
    });
    this.exited = new Promise((resolve) =>
      child.once('close', () => {
        process.off('exit', kill);
        clearInterval(probe);
        clearTimeout(this.deadline);
        this.running = false;
        resolve();
        if (this.stopped) return;
        if (++this.restarts <= 2) this.start();
        else {
          this.stopped = true;
          this.current = this.pending = null;
          this.members.clear();
          this.onFailure();
        }
      }),
    );
    this.restore();
  }
  post(data) {
    const child = this.worker;
    if (child?.connected && !this.stopped)
      child.send({ ...data, revision: this.revision }, (err) => {
        if (err && this.worker === child) child.kill('SIGKILL');
      });
  }
  abortMove() {
    if (!this.pending) return;
    this.pending = null;
    if (this.current?.ids.length === this.members.size) this.onRouteKept?.();
  }
  restore() {
    if (this.stopped) return;
    ++this.revision;
    // Fence old offers even if this happens during admission or removal.
    if (this.pending) {
      this.broadcast({ type: 'abort', epoch: this.pending.epoch });
      if (this.current?.ids.length === this.members.size)
        this.broadcast({ type: 'notice', text: 'Connected' });
      this.abortMove();
    }
    this.running = false;
    clearTimeout(this.deadline);
    this.deadline = setTimeout(() => this.worker.kill('SIGKILL'), 5000);
    this.post({
      type: 'restore',
      current: this.current,
      serial: this.serial,
      members: [...this.members.values()].map(({ send, ...m }) => m),
      hosts: this.hosts.map(
        ({
          id,
          url,
          apiKey,
          secret,
          online,
          willing,
          uploadMbps,
          load,
          links,
        }) => ({
          id,
          url,
          apiKey,
          secret,
          online,
          willing,
          uploadMbps,
          load,
          links,
        }),
      ),
    });
  }
  join(member) {
    if (this.stopped || !this.admit(member)) return false;
    this.restore();
    return true;
  }
  clearCurrent() {
    if (!this.current) return;
    this.current = null;
    this.onRouteLost?.();
  }
  invalidate() {
    this.pending = null;
    this.clearCurrent();
    this.broadcast({ type: 'clear' });
    this.restore();
  }
  leave(id) {
    if (this.members.delete(id)) this.invalidate();
  }
  offline(id) {
    const host = this.hosts.find((h) => h.id === id);
    if (!host?.online) return;
    host.online = false;
    if (this.current?.host === id) this.invalidate();
    else this.restore();
  }
  receive(id, message) {
    if (!this.members.has(id)) return;
    // Record the loss before contacting the worker. Otherwise its restart
    // could reinstate a path the browser already discarded.
    if (
      message.type === 'lost' &&
      message.epoch === this.current?.epoch &&
      this.current
    ) {
      this.invalidate();
      return;
    }
    this.post({ type: 'receive', id, message });
  }
  close() {
    this.stopped = true;
    clearTimeout(this.deadline);
    this.current = this.pending = null;
    this.members.clear();
    this.worker?.kill('SIGKILL');
    return this.exited;
  }
}
