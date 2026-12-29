export const voices = ['soft', 'pluck', 'bell'] as const;
export type Voice = (typeof voices)[number];
export type Lane = { body: string; voice: Voice };
export type JamState = {
  phase: 'idle' | 'asking' | 'offered' | 'active';
  mine: Lane;
  peer: Lane;
  notice: string;
  column: number;
};
export const initial: JamState = {
  phase: 'idle',
  notice: '',
  column: -1,
  mine: { body: Array(8).fill('0'.repeat(16)).join('\n'), voice: 'soft' },
  peer: { body: Array(8).fill('0'.repeat(16)).join('\n'), voice: 'soft' },
};
export function validLane(lane: Lane) {
  if (
    typeof lane.body !== 'string' ||
    !voices.includes(lane.voice) ||
    !/^(?:[01]{16}\n){7}[01]{16}$/.test(lane.body)
  )
    return false;
  const rows = lane.body.split('\n');
  for (let col = 0; col < 16; col++)
    if (rows.filter((row) => row[col] === '1').length > 1) return false;
  return true;
}
export function toggle(lane: Lane, row: number, col: number) {
  const mark = lane.body[row * 17 + col] === '0';
  const body = lane.body
    .split('\n')
    .map(
      (r, i) =>
        r.slice(0, col) + (mark && i === row ? '1' : '0') + r.slice(col + 1),
    )
    .join('\n');
  return { ...lane, body };
}

const step = 240;
// Both lanes are rendered locally. The network carries a bounded pattern,
// never audio samples or executable synth definitions.
function play(ctx: AudioContext, lane: Lane, column: number, at: number) {
  const row = lane.body.split('\n').findIndex((r) => r[column] === '1');
  if (row < 0) return;
  const hz = 261.625565 * 2 ** ([12, 11, 9, 7, 5, 4, 2, 0][row]! / 12);
  const bell = lane.voice === 'bell',
    pluck = lane.voice === 'pluck';
  const duration = bell ? 0.56 : pluck ? 0.15 : 0.25;
  for (const ratio of bell ? [1, 2.01] : [1]) {
    const osc = ctx.createOscillator(),
      amp = ctx.createGain();
    osc.type = pluck ? 'triangle' : 'sine';
    osc.frequency.value = hz * ratio;
    amp.gain.setValueAtTime(0, at);
    amp.gain.linearRampToValueAtTime(
      ratio === 1 ? 0.085 : 0.024,
      at + (pluck ? 0.004 : 0.018),
    );
    amp.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    osc.connect(amp).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + duration);
  }
}

// A fresh invitation owns both lanes. Ordered messages can replace a lane
// only inside the same round. Neither player can write the other's notes.
export class Jam {
  state = initial;
  private id = '';
  private ctx?: AudioContext;
  private timer?: number;
  private epoch?: number;
  private last = -1;
  private inviter = false;
  private ping = 0;
  private best = Infinity;
  private updated = 0;
  private heard = 0;
  private rateAt = 0;
  private budget = 0;
  private nextInvite = 0;
  private dirty = false;
  private sent = 0;
  busy = false;
  linked = false;
  constructor(
    private wire: RTCDataChannel,
    private render: (s: JamState) => void,
  ) {
    wire.addEventListener('message', this.receive);
    wire.addEventListener('close', this.lost);
    wire.addEventListener('error', this.lost);
    window.addEventListener('pagehide', this.stop);
  }
  dispose() {
    this.wire.removeEventListener('message', this.receive);
    this.wire.removeEventListener('close', this.lost);
    this.wire.removeEventListener('error', this.lost);
    window.removeEventListener('pagehide', this.stop);
    this.stop();
  }
  private show(delta: Partial<JamState>) {
    this.state = { ...this.state, ...delta };
    this.render(this.state);
  }
  private send(action: string, ...args: unknown[]) {
    if (!this.id) return;
    try {
      if (this.wire.readyState !== 'open' || this.wire.bufferedAmount > 16384)
        throw Error();
      this.wire.send(JSON.stringify([action, this.id, ...args]));
    } catch {
      this.lost();
    }
  }
  private lost = () => this.reset('Music disconnected.');
  private reset(notice: string) {
    window.clearInterval(this.timer);
    this.id = '';
    this.epoch = undefined;
    this.last = -1;
    this.best = Infinity;
    this.ping = 0;
    this.linked = this.dirty = false;
    void this.ctx?.close().catch(() => {});
    this.ctx = undefined;
    this.show({ ...initial, notice });
  }
  stop = () => {
    this.send('end');
    this.reset('');
  };
  private wait() {
    this.timer = window.setTimeout(() => this.stop(), 30000);
  }
  get inviting() {
    return this.state.phase === 'asking' && this.inviter;
  }
  join(seed?: Lane) {
    const inviting = this.state.phase === 'idle';
    if (!inviting && this.state.phase !== 'offered') return;
    if (seed && (!inviting || !validLane(seed))) return;
    if (inviting) this.id = crypto.randomUUID();
    this.inviter = inviting;
    try {
      const ctx = (this.ctx = new AudioContext());
      void ctx.resume().catch(() => {
        if (this.ctx === ctx) this.stop();
      });
    } catch {
      this.stop();
      this.show({ notice: 'Could not start audio.' });
      return;
    }
    if (inviting) {
      this.wait();
      // The invitation carries no notes. Send the reviewed lane on the
      // first tick only after both people have agreed to play.
      this.dirty = !!seed;
      this.show({ phase: 'asking', notice: '', mine: seed ?? initial.mine });
      this.send('invite');
    } else {
      this.send('accept');
      if (this.id) this.start();
    }
  }
  setLane(mine: Lane) {
    if (this.state.phase !== 'active' || !validLane(mine)) return;
    if (
      mine.body === this.state.mine.body &&
      mine.voice === this.state.mine.voice
    )
      return;
    this.show({ mine });
    this.dirty = true;
  }
  get beatEpoch() {
    return this.epoch === undefined
      ? 0
      : Math.round(Date.now() - performance.now() + this.epoch);
  }
  private start() {
    window.clearTimeout(this.timer);
    this.heard = performance.now();
    if (this.inviter) this.epoch = this.heard + 500;
    this.show({ phase: 'active' });
    this.timer = window.setInterval(this.tick, 25);
    this.tick();
  }
  private tick = () => {
    const now = performance.now();
    if (now - this.heard > 8000) return this.stop();
    if (this.dirty && now - this.sent >= 50) {
      this.dirty = false;
      this.sent = now;
      this.send('lane', this.state.mine.body, this.state.mine.voice);
    }
    if (!this.inviter && (!this.ping || now - this.ping >= 1000)) {
      this.ping = now;
      this.send('ping', now);
    }
    const ctx = this.ctx;
    if (!ctx || this.epoch === undefined) return;
    const elapsed = now - this.epoch;
    const column = elapsed < 0 ? -1 : Math.floor(elapsed / step) % 16;
    if (column !== this.state.column) this.show({ column });
    // Skip missed steps when a tab wakes instead of playing a backlog.
    const index = Math.floor((elapsed + 75) / step);
    if (index <= this.last || index < 0) return;
    this.last = index;
    if (this.linked || ctx.state !== 'running') return;
    const at = ctx.currentTime + Math.max(0, index * step - elapsed) / 1000;
    play(ctx, this.state.mine, index % 16, at);
    play(ctx, this.state.peer, index % 16, at);
  };
  private receive = ({ data }: MessageEvent) => {
    const now = performance.now();
    if (now - this.rateAt >= 1000) {
      this.rateAt = now;
      this.budget = 0;
    }
    if (++this.budget > 48) {
      if (this.id) this.stop();
      return;
    }
    if (typeof data !== 'string' || data.length > 256) return;
    let msg;
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    if (!Array.isArray(msg)) return;
    const [action, id, arg, voice] = msg;
    if (
      typeof id !== 'string' ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id)
    )
      return;
    if (action === 'invite' && msg.length === 2) {
      if (this.busy) return;
      if (this.id) {
        if (this.state.phase === 'asking' && this.id !== id) this.stop();
        return;
      }
      if (now < this.nextInvite) return;
      this.nextInvite = now + 3000;
      this.id = id;
      this.wait();
      this.show({ phase: 'offered', notice: '' });
      return;
    }
    if (id !== this.id) return;
    if (action === 'end' && msg.length === 2)
      return this.reset('Music session ended.');
    if (
      this.state.phase === 'asking' &&
      action === 'accept' &&
      msg.length === 2
    )
      return this.start();
    if (this.state.phase !== 'active') return;
    if (
      action === 'lane' &&
      msg.length === 4 &&
      validLane({ body: arg, voice })
    )
      this.show({ peer: { body: arg, voice } });
    // Compare monotonic clocks, keeping the lowest-latency sample from
    // each short window. Wall clocks in different homes need not agree.
    if (
      this.inviter &&
      action === 'ping' &&
      msg.length === 3 &&
      Number.isFinite(arg)
    ) {
      this.heard = now;
      this.send('phase', arg, now - this.epoch!);
    } else if (
      !this.inviter &&
      action === 'phase' &&
      msg.length === 4 &&
      arg === this.ping &&
      Number.isFinite(voice) &&
      voice >= -1000 &&
      voice < 86400000
    ) {
      const rtt = now - this.ping;
      this.heard = now;
      if (rtt < this.best || now - this.updated > 10000) {
        this.epoch = now - rtt / 2 - voice;
        this.best = rtt;
        this.updated = now;
      }
    }
  };
}
