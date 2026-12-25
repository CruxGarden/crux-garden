import type { Route, ServiceReview } from './serviceReview';

type Step =
  'ask' | 'waiting' | 'joining' | 'ready' | 'armed' | 'live' | 'closed';
type Options = {
  seat: number;
  size: number;
  route: Route;
  microphone: MediaStreamTrack;
  send: (to: number, action: string) => void;
  current: () => boolean;
  show: () => void;
  cancel: () => void;
  end: (controlExpired?: boolean) => void;
  commit: (
    room: ServiceReview,
    stream: MediaStream,
    remote: Map<number, MediaStream>,
  ) => void;
};

// The old call remains audible during review and admission. Only a silent
// microphone copy can be published while the new service is being checked.
export class ServiceMove {
  private step: Step = 'ask';
  private votes = new Set<number>();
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
    return { id: this.id, url, host, step: this.step };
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
      this.stream?.getTracks().some((t) => t.readyState !== 'live')
    ) {
      this.cancel();
      return false;
    }
    return true;
  };
  private broadcast(action: string) {
    for (let i = 1; i < this.options.size && this.step !== 'closed'; i++)
      this.options.send(i, action);
  }
  async approve() {
    if (this.step !== 'ask' || !this.check()) return;
    this.step = 'waiting';
    this.options.show();
    const ok = await this.options.route.current().catch(() => false);
    if (!this.check()) return;
    if (!ok) return this.cancel();
    const { seat, send } = this.options;
    this.votes.add(seat);
    if (seat) send(0, 'yes');
    else this.beginIfAgreed();
  }
  receive(from: number, action: unknown) {
    if (!this.check()) return;
    const { seat, send, size } = this.options;
    if (action === 'stop') return this.cancel();
    if (!seat) {
      if (
        action === 'yes' &&
        (this.step === 'ask' || this.step === 'waiting')
      ) {
        this.votes.add(from);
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
      action === 'begin' &&
      this.step === 'waiting' &&
      this.votes.has(seat)
    ) {
      this.join();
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
    this.broadcast('begin');
    this.join();
  }
  private join() {
    if (!this.check()) return;
    this.step = 'joining';
    this.limit(30000);
    const { route, microphone, seat, size, send, show, end } = this.options;
    show();
    try {
      const track = microphone.clone();
      track.enabled = false;
      this.stream = new MediaStream([track]);
      const room = route.connect(
        this.id,
        {
          stream: this.stream,
          video: Array(size).fill(false),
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
    this.options.commit(this.room, this.stream, this.remote);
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
