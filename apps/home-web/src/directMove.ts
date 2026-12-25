import { connectGroupMesh } from './groupMesh';

type Mesh = ReturnType<typeof connectGroupMesh>;
type Step =
  'vote' | 'testing' | 'ready' | 'standby' | 'armed' | 'direct' | 'closed';
export type MoveView = {
  sequence: number;
  video: boolean;
  backup: boolean;
  stage:
    'standby' | 'recovering' | 'ask' | 'waiting' | 'checking' | 'switching';
};

type Options = {
  seat: number;
  size: number;
  microphone: MediaStreamTrack;
  camera?: MediaStreamTrack;
  allowed: (seat: number) => boolean;
  video: boolean;
  backup?: boolean;
  send: (to: number, data: unknown[]) => void;
  show: () => void;
  cancelled: () => void;
  failed: () => void;
  commit: (
    mesh: Mesh,
    stream: MediaStream,
    remote: Map<number, MediaStream>,
    cameras: boolean[],
  ) => void;
};

// Only the authenticated, ordered group chat carries proposals, votes and
// readiness. A failure of the forwarding service is never a vote to switch.
export class DirectMove {
  private step: Step = 'vote';
  private votes = new Map<number, boolean>();
  private cameras: boolean[] = [];
  get video() {
    return this.options.video;
  }
  get backup() {
    return this.options.backup === true;
  }
  private losses = new Set<number>();
  private challenge?: string;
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
      this.votes.set(0, this.video);
      this.broadcast(['ask']);
    }
    this.options.show();
  }
  view(): MoveView {
    const proposal = {
      sequence: this.sequence,
      video: this.video,
      backup: this.backup,
    };
    if (this.armedForCommit) return { ...proposal, stage: 'switching' };
    if (this.step === 'standby')
      return {
        ...proposal,
        stage: this.losses.size ? 'recovering' : 'standby',
      };
    return {
      ...proposal,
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
      // LiveKit stops the service track during disposal. Only a fully
      // prepared backup owns an independent, still-silent microphone.
      (this.options.microphone.readyState !== 'live' &&
        !(this.backup && (this.step === 'standby' || this.armedForCommit))) ||
      (this.votes.get(this.options.seat) &&
        (!this.options.camera?.enabled ||
          this.options.camera.readyState !== 'live')) ||
      this.local?.getTracks().some((track) => track.readyState !== 'live')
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
  agree(camera = false) {
    const { seat, send, show } = this.options;
    if (!seat || this.step !== 'vote' || this.votes.has(seat) || !this.check())
      return;
    if (
      camera &&
      (!this.video ||
        !this.options.allowed(seat) ||
        !this.options.camera?.enabled ||
        this.options.camera.readyState !== 'live')
    )
      return;
    this.votes.set(seat, camera);
    show();
    send(0, this.video ? ['yes', camera] : ['yes']);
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
      if (action === 'lost' && this.step === 'standby')
        return this.recordLoss(from);
      if (action === 'yes' && this.step === 'vote' && !this.votes.has(from)) {
        if (
          this.video &&
          (typeof other !== 'boolean' || (other && !this.options.allowed(from)))
        )
          return this.cancel();
        this.votes.set(from, this.video && other);
        if (this.votes.size === size) {
          const cameras = Array.from({ length: size }, (_, i) =>
            this.votes.get(i)!,
          );
          this.broadcast(this.video ? ['begin', cameras] : ['begin']);
          this.begin(cameras);
        }
      } else if (
        action === 'ready' &&
        (this.step === 'testing' || this.step === 'ready')
      ) {
        this.arrived(from);
      } else if (action === 'armed' && this.step === 'armed') {
        if (this.backup && other !== this.challenge) return;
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
      this.begin(this.video ? other : Array(size).fill(false));
    else if (action === 'standby' && this.backup && this.step === 'ready')
      this.waitForLoss();
    else if (action === 'arm') {
      if (this.backup) {
        if (
          this.step !== 'standby' ||
          !this.losses.has(seat) ||
          typeof other !== 'string' ||
          other.length !== 36
        )
          return;
      } else if (this.step !== 'ready') return;
      this.arm();
      send(0, this.backup ? ['armed', other] : ['armed']);
    } else if (action === 'commit' && this.step === 'armed') this.commit();
  }
  private begin(cameras: unknown) {
    if (!this.check()) return;
    const { seat, size, microphone, send, show, failed } = this.options;
    // The organizer cannot promote a listener, a withdrawn camera, or a
    // local microphone-only vote to a sending camera.
    if (
      !Array.isArray(cameras) ||
      cameras.length !== size ||
      cameras[0] !== this.video ||
      cameras[seat] !== this.votes.get(seat) ||
      !cameras.every(
        (v, i) => typeof v === 'boolean' && (!v || this.options.allowed(i)),
      )
    )
      return this.cancel();
    this.cameras = cameras.slice();
    this.step = 'testing';
    this.limit(30000);
    show();
    try {
      const clone = microphone.clone();
      clone.enabled = false;
      this.local = new MediaStream([clone]);
      if (this.cameras[seat]) {
        const camera = this.options.camera!.clone();
        camera.enabled = false;
        this.local.addTrack(camera);
      }
      const mesh = connectGroupMesh({
        seat,
        video: this.cameras,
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
    if (this.backup) {
      this.waitForLoss();
      this.broadcast(['standby']);
      return;
    }
    this.arm();
    this.armed.add(0);
    this.broadcast(['arm']);
  }
  private waitForLoss() {
    this.step = 'standby';
    window.clearTimeout(this.timer);
    this.deadline = Infinity;
    this.options.show();
  }
  // Only a fully prepared backup can outlive the forwarding service.
  // Keep the copies silent until each Home reports the outage and answers
  // a new challenge over the independent chat. A hangup closes both paths.
  serviceLost() {
    if (this.step !== 'standby' || !this.check()) return false;
    const { seat, send } = this.options;
    this.recordLoss(seat);
    if (seat) send(0, ['lost']);
    return true;
  }
  private recordLoss(from: number) {
    if (this.losses.has(from)) return;
    if (!this.losses.size) this.limit(5000);
    this.losses.add(from);
    if (this.losses.size === this.options.size) {
      this.challenge = crypto.randomUUID();
      this.arm();
      this.armed.add(0);
      this.broadcast(['arm', this.challenge]);
    }
    this.options.show();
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
    this.options.commit(this.mesh, this.local, this.remote, this.cameras);
  }
  cancel() {
    if (this.step === 'closed' || this.step === 'direct') return;
    if (this.armedForCommit || this.losses.size) return this.options.failed();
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
