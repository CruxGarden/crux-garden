import type { Route, ServiceReview } from './serviceReview';

type Step =
  | 'ask'
  | 'waiting'
  | 'joining'
  | 'ready'
  | 'armed'
  | 'live'
  | 'closed';
type Options = {
  seat: number;
  size: number;
  route: Route;
  microphone: MediaStreamTrack;
  video: boolean;
  camera?: MediaStreamTrack;
  allowed: (seat: number) => boolean;
  send: (to: number, action: string | boolean[]) => void;
  current: () => boolean;
  show: () => void;
  cancel: () => void;
  end: (controlExpired?: boolean) => void;
  commit: (
    room: ServiceReview,
    stream: MediaStream,
    remote: Map<number, MediaStream>,
    cameras: boolean[],
  ) => void;
};

// The old call remains audible during review and admission. The new
// service gets silence and black frames until the switch is confirmed.
export class ServiceMove {
  private step: Step = 'ask';
  private votes = new Map<number, boolean>();
  private cameras: boolean[] = [];
  get video() {
    return this.options.video;
  }
  private ready = new Set<number>();
  private armed = new Set<number>();
  private remote = new Map<number, MediaStream>();
  private stream?: MediaStream;
  private room?: ServiceReview;
  private timer?: number;
  private deadline = 0;

  constructor(
    readonly id: string,
    private options: Options,
  ) {}
  view() {
    const { url, host } = this.options.route;
    return { id: this.id, url, host, step: this.step, video: this.video };
  }
  get switching() {
    return this.step === 'armed';
  }
  start() {
    this.limit(45000);
    document.addEventListener('visibilitychange', this.check);
    if (this.check()) this.options.show();
  }
  private limit(ms: number) {
    this.deadline = Date.now() + ms;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.cancel(), ms);
  }
  private check = (): boolean => {
    if (this.step === 'closed' || this.step === 'live') return false;
    if (
      document.hidden ||
      Date.now() >= this.deadline ||
      !this.options.current() ||
      this.options.microphone.readyState !== 'live' ||
      (this.votes.get(this.options.seat) &&
        (!this.options.camera?.enabled ||
          this.options.camera.readyState !== 'live' ||
          !this.options.allowed(this.options.seat))) ||
      this.stream?.getTracks().some((t) => t.readyState !== 'live')
    ) {
      this.cancel();
      return false;
    }
    return true;
  };
  private broadcast(action: string | boolean[]) {
    for (let i = 1; i < this.options.size && this.step !== 'closed'; i++)
      this.options.send(i, action);
  }
  async approve(camera = false) {
    if (this.step !== 'ask' || !this.check()) return;
    if (
      camera &&
      (!this.video ||
        !this.options.camera?.enabled ||
        this.options.camera.readyState !== 'live' ||
        !this.options.allowed(this.options.seat))
    )
      return this.cancel();
    this.step = 'waiting';
    this.options.show();
    const ok = await this.options.route.current().catch(() => false);
    if (!this.check()) return;
    if (!ok) return this.cancel();
    const { seat, send } = this.options;
    this.votes.set(seat, camera);
    if (!this.check()) return;
    if (seat) send(0, camera ? 'yes-camera' : 'yes');
    else this.beginIfAgreed();
  }
  receive(from: number, action: unknown) {
    if (!this.check()) return;
    const { seat, send, size } = this.options;
    if (action === 'stop') return this.cancel();
    if (!seat) {
      if (
        (action === 'yes' || action === 'yes-camera') &&
        (this.step === 'ask' || this.step === 'waiting') &&
        !this.votes.has(from)
      ) {
        const camera = action === 'yes-camera';
        if (camera && (!this.video || !this.options.allowed(from)))
          return this.cancel();
        this.votes.set(from, camera);
        this.beginIfAgreed();
      } else if (
        action === 'ready' &&
        (this.step === 'joining' || this.step === 'ready')
      ) {
        this.arrived(from);
      } else if (action === 'armed' && this.switching) {
        this.armed.add(from);
        if (this.armed.size === size) {
          this.broadcast('commit');
          this.commit();
        }
      }
    } else if (
      (action === 'begin' || Array.isArray(action)) &&
      this.step === 'waiting' &&
      this.votes.has(seat)
    ) {
      if (this.video !== Array.isArray(action)) return this.cancel();
      this.join(action === 'begin' ? Array(size).fill(false) : action);
    } else if (action === 'arm' && this.step === 'ready') {
      this.arm();
      send(0, 'armed');
    } else if (action === 'commit' && this.switching) this.commit();
  }
  control(from: number, action: unknown, data: unknown) {
    if (this.check()) this.room?.receive(from, action, data);
  }
  private beginIfAgreed() {
    if (this.votes.size !== this.options.size) return;
    const cameras = Array.from(
      { length: this.options.size },
      (_, i) => this.votes.get(i) === true,
    );
    this.broadcast(this.video ? cameras : 'begin');
    this.join(cameras);
  }
  private join(cameras: boolean[]) {
    if (!this.check()) return;
    // Each Home checks its own vote before cloning anything. No seat can
    // add a camera that was absent or withdrawn on the original service.
    if (
      cameras.length !== this.options.size ||
      cameras[this.options.seat] !== this.votes.get(this.options.seat) ||
      !cameras.every(
        (value, i) =>
          typeof value === 'boolean' &&
          (!value || (this.video && this.options.allowed(i))),
      )
    )
      return this.cancel();
    this.cameras = cameras.slice();
    this.step = 'joining';
    this.limit(30000);
    const { route, microphone, seat, send, show, end } = this.options;
    show();
    try {
      const track = microphone.clone();
      track.enabled = false;
      this.stream = new MediaStream([track]);
      if (cameras[seat]) {
        const picture = this.options.camera!.clone();
        picture.enabled = false;
        this.stream.addTrack(picture);
      }
      const room = route.connect(
        this.id,
        {
          stream: this.stream,
          video: this.cameras,
          remote: (i, stream) => this.remote.set(i, stream),
          arrived: () => {
            if (!this.check() || this.step !== 'joining') return;
            this.step = 'ready';
            if (seat) send(0, 'ready');
            else this.arrived(0);
          },
          lost: (expired) =>
            this.step === 'live' ? end(expired) : this.cancel(),
        },
        () => this.step === 'live' || this.check(),
      );
      if (this.check()) this.room = room;
      else room.close();
    } catch {
      this.cancel();
    }
  }
  private arrived(i: number) {
    this.ready.add(i);
    if (this.ready.size !== this.options.size || this.step !== 'ready') return;
    this.arm();
    this.armed.add(0);
    this.broadcast('arm');
  }
  // Deleting the old room can beat the commit message to another Home.
  // Only tolerate that after every seat has joined the new room.
  private arm() {
    this.step = 'armed';
    this.limit(5000);
    this.options.show();
  }
  private commit() {
    if (!this.check() || !this.room || !this.stream) return;
    if (!this.room.live() || this.remote.size !== this.options.size - 1)
      return this.options.end();
    this.clear();
    this.step = 'live';
    this.options.commit(this.room, this.stream, this.remote, this.cameras);
  }
  cancel() {
    if (this.step === 'closed' || this.step === 'live') return;
    if (this.switching) return this.options.end();
    if (this.options.seat) this.options.send(0, 'stop');
    else this.broadcast('stop');
    this.close();
    this.options.cancel();
  }
  private clear() {
    window.clearTimeout(this.timer);
    document.removeEventListener('visibilitychange', this.check);
  }
  close() {
    this.step = 'closed';
    this.clear();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.room?.close();
  }
}
