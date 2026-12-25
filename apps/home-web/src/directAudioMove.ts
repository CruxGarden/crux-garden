import { connectGroupMesh } from './groupMesh';

type Mesh = ReturnType<typeof connectGroupMesh>;
type Step = 'vote' | 'testing' | 'ready' | 'armed' | 'direct' | 'closed';
export type MoveView = {
  sequence: number;
  stage: 'ask' | 'waiting' | 'checking' | 'switching';
};

type Options = {
  seat: number;
  size: number;
  microphone: MediaStreamTrack;
  send: (to: number, data: unknown[]) => void;
  show: () => void;
  cancelled: () => void;
  failed: () => void;
  commit: (
    mesh: Mesh,
    stream: MediaStream,
    remote: Map<number, MediaStream>,
  ) => void;
};

// Only the authenticated, ordered group chat carries proposals, votes and
// readiness. A failure of the forwarding service is never a vote to switch.
export class DirectAudioMove {
  private step: Step = 'vote';
  private votes = new Set<number>();
  private ready = new Set<number>();
  private armed = new Set<number>();
  private local?: MediaStream;
  private mesh?: Mesh;
  private remote = new Map<number, MediaStream>();
  private deadline = 0;
  private timer?: number;

  constructor(
    readonly sequence: number,
    private options: Options,
  ) {}

  start() {
    this.limit(45000);
    document.addEventListener('visibilitychange', this.check);
    if (!this.check()) return;
    if (!this.options.seat) {
      this.votes.add(0);
      this.broadcast(['ask']);
    }
    this.options.show();
  }
  view(): MoveView {
    if (this.armedForCommit)
      return { sequence: this.sequence, stage: 'switching' };
    return {
      sequence: this.sequence,
      stage:
        this.step !== 'vote'
          ? 'checking'
          : this.votes.has(this.options.seat)
            ? 'waiting'
            : 'ask',
    };
  }
  private limit(ms: number) {
    window.clearTimeout(this.timer);
    this.deadline = Date.now() + ms;
    this.timer = window.setTimeout(() => this.cancel(), ms);
  }
  private check = () => {
    if (this.step === 'closed' || this.step === 'direct') return false;
    if (
      document.hidden ||
      Date.now() >= this.deadline ||
      this.options.microphone.readyState !== 'live' ||
      (this.local && this.local.getAudioTracks()[0]?.readyState !== 'live')
    ) {
      this.cancel();
      return false;
    }
    return true;
  };
  private broadcast(data: unknown[]) {
    for (let i = 1; i < this.options.size && this.step !== 'closed'; i++)
      this.options.send(i, data);
  }
  agree() {
    const { seat, send, show } = this.options;
    if (!seat || this.step !== 'vote' || this.votes.has(seat) || !this.check())
      return;
    this.votes.add(seat);
    show();
    send(0, ['yes']);
  }
  receive(from: number, data: unknown) {
    const { seat, size, send } = this.options;
    if (
      !Array.isArray(data) ||
      !Number.isInteger(from) ||
      from < 0 ||
      from >= size ||
      from === seat ||
      (seat !== 0 && from !== 0) ||
      !this.check()
    )
      return;
    const [action, other, desc] = data;
    if (action === 'stop') return this.cancel();
    if (
      action === 'signal' &&
      (this.step === 'testing' || this.step === 'ready') &&
      this.mesh &&
      Number.isInteger(other) &&
      other >= 0 &&
      other < size
    ) {
      if (seat) {
        if (other !== seat) this.mesh.receive(other, desc);
      } else if (other === 0) this.mesh.receive(from, desc);
      else if (other !== from) send(other, ['signal', from, desc]);
      return;
    }
    if (!seat) {
      if (action === 'yes' && this.step === 'vote') {
        this.votes.add(from);
        if (this.votes.size === size) {
          this.broadcast(['begin']);
          this.begin();
        }
      } else if (
        action === 'ready' &&
        (this.step === 'testing' || this.step === 'ready')
      ) {
        this.arrived(from);
      } else if (action === 'armed' && this.step === 'armed') {
        this.armed.add(from);
        if (this.armed.size === size) {
          this.broadcast(['commit']);
          this.commit();
        }
      }
    } else if (
      action === 'begin' &&
      this.step === 'vote' &&
      this.votes.has(seat)
    )
      this.begin();
    else if (action === 'arm' && this.step === 'ready') {
      this.arm();
      send(0, ['armed']);
    } else if (action === 'commit' && this.step === 'armed') this.commit();
  }
  private begin() {
    if (!this.check()) return;
    const { seat, size, microphone, send, show, failed } = this.options;
    this.step = 'testing';
    this.limit(30000);
    show();
    try {
      const clone = microphone.clone();
      clone.enabled = false;
      this.local = new MediaStream([clone]);
      const mesh = connectGroupMesh({
        seat,
        video: Array(size).fill(false),
        stream: this.local,
        relay: undefined,
        send: (to, desc) => {
          if (this.check())
            send(seat ? 0 : to, ['signal', seat ? to : 0, desc]);
        },
        remote: (i, stream) => this.remote.set(i, stream),
        ready: () => {
          if (!this.check()) return;
          this.step = 'ready';
          if (seat) send(0, ['ready']);
          else this.arrived(0);
        },
        lost: () => (this.step === 'direct' ? failed() : this.cancel()),
      });
      if (this.check()) this.mesh = mesh;
      else mesh.close();
    } catch {
      this.cancel();
    }
  }
  private arrived(seat: number) {
    this.ready.add(seat);
    if (this.ready.size !== this.options.size) return;
    this.arm();
    this.armed.add(0);
    this.broadcast(['arm']);
  }
  // Require every participant to be waiting for commit before any Home
  // closes its old service. Closing it can notify peers faster than chat.
  private arm() {
    this.step = 'armed';
    this.limit(5000);
    this.options.show();
  }
  get armedForCommit() {
    return this.step === 'armed';
  }
  private commit() {
    if (!this.check() || !this.local || !this.mesh) return;
    this.step = 'direct';
    this.clearTimer();
    this.options.commit(this.mesh, this.local, this.remote);
  }
  cancel() {
    if (this.step === 'closed' || this.step === 'direct') return;
    if (this.armedForCommit) return this.options.failed();
    if (this.options.seat) this.options.send(0, ['stop']);
    else this.broadcast(['stop']);
    this.close();
    this.options.cancelled();
  }
  private clearTimer() {
    window.clearTimeout(this.timer);
    document.removeEventListener('visibilitychange', this.check);
  }
  close() {
    if (this.step === 'direct') return;
    this.step = 'closed';
    this.clearTimer();
    this.mesh?.close();
    this.local?.getTracks().forEach((t) => t.stop());
  }
}
