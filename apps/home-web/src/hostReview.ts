import { hostProbe } from './hostProbe';
import { ServiceReview } from './serviceReview';
import { uploadPlan } from './uploadPlan';

// Host selection never starts a connection. Each person separately agrees
// to a single data-only test of one candidate on the existing route.
type Phase =
  | 'asking'
  | 'waiting'
  | 'running'
  | 'passed'
  | 'failed'
  | 'declined';
type Review = {
  id: string;
  video: boolean;
  submitted: boolean;
  result?: readonly number[];
  test?: { host: number; phase: Phase; upload?: boolean };
};
type Action =
  | 'ask'
  | 'answer'
  | 'cancel'
  | 'result'
  | 'test'
  | 'run'
  | 'finish';

// Same planning rates as family-room/policy.mjs. Each remote Home receives
// everyone except itself. Keep one fifth of available upload free.
export function hostUploadMbps(size: number, video: boolean) {
  return uploadPlan(size, video).mbps;
}

function validChoices(value: unknown, size: number): value is number[] {
  return (
    Array.isArray(value) &&
    value.length <= size &&
    value.every(
      (n, i) =>
        Number.isInteger(n) &&
        n >= 0 &&
        n < size &&
        (i === 0 || n > value[i - 1]),
    )
  );
}

export class HostReview {
  service?: ServiceReview;
  private view?: Review;
  private sequence = 0;
  private deadline = 0;
  private timer?: number;
  private closed = false;
  private choices = new Map<number, number[]>();
  private approvals = new Set<number>();
  private successes = new Set<number>();
  private descriptions = new Set<number>();
  private probe?: ReturnType<typeof hostProbe>;
  private timeout?: number;
  private listeners = new Set<() => void>();

  constructor(
    private seat: number,
    private size: number,
    private send: (to: number, frame: unknown[]) => void,
    private available: () => boolean = () => true,
    private relay?: RTCIceServer,
    readonly replacing?: { host: number; url: string; video: boolean },
  ) {}

  get relayed() {
    return !!this.relay;
  }

  snapshot = () => this.view;
  subscribe = (callback: () => void) => {
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  };

  private show(view?: Review) {
    this.view = view;
    for (const listener of this.listeners) listener();
  }
  private reset() {
    this.service?.close();
    this.service = undefined;
    window.clearTimeout(this.timer);
    this.stopTest();
    this.choices.clear();
    this.show();
  }
  private stopTest() {
    window.clearTimeout(this.timeout);
    this.probe?.close();
    this.probe = undefined;
    this.approvals.clear();
    this.successes.clear();
    this.descriptions.clear();
  }
  // The invitation itself ends planning on each ordered link. No extra
  // cancellation traffic may interfere with the new round of device consent.
  endForCall() {
    if (this.view) this.reset();
  }
  close() {
    this.closed = true;
    this.reset();
    this.listeners.clear();
  }

  private get channel() {
    return this.view?.test?.upload ? 'host-upload' : 'host-review';
  }

  private broadcast(id: string, kind: Action, data: unknown) {
    for (let to = 1; to < this.size && !this.closed; to++) {
      if (kind !== 'cancel' && this.view?.id !== id) break;
      this.send(to, [id, this.channel, kind, data]);
    }
  }
  cancel(id: string) {
    if (!this.view || this.view.id !== id) return;
    this.reset();
    if (this.seat === 0) this.broadcast(id, 'cancel', null);
    else this.send(0, [id, 'host-review', 'cancel', null]);
  }
  private active(id: string) {
    if (this.closed || !this.view || this.view.id !== id) return false;
    if (Date.now() < this.deadline && this.available()) return true;
    this.cancel(id);
    return false;
  }

  private begin(id: string, sequence: number, video: boolean) {
    this.sequence = sequence;
    this.deadline = Date.now() + 120000;
    this.timer = window.setTimeout(() => this.cancel(id), 120000);
    this.show({ id, video, submitted: false });
  }
  start(video: boolean) {
    if (
      this.closed ||
      this.view ||
      !this.available() ||
      this.seat !== 0 ||
      !Number.isInteger(this.size) ||
      this.size < 3 ||
      this.size > 8 ||
      (this.replacing && video && !this.replacing.video) ||
      typeof video !== 'boolean'
    )
      return;
    const id = crypto.randomUUID();
    this.begin(id, this.sequence + 1, video);
    this.broadcast(id, 'ask', [this.sequence, video]);
  }

  submit(id: string, allowed: number[], availableMbps?: number) {
    const view = this.view;
    if (!view || view.submitted || !this.active(id)) return;
    const list = [...allowed].sort((a, b) => a - b);
    if (!validChoices(list, this.size)) return;
    // A Home appears on its own list only if its owner volunteered AND
    // entered enough capacity. Never put that measurement on the wire.
    const willing =
      availableMbps !== undefined &&
      Number.isFinite(availableMbps) &&
      availableMbps >= hostUploadMbps(this.size, view.video);
    const ballot = list.filter(
      (n) => n !== this.replacing?.host && (n !== this.seat || willing),
    );
    this.choices.set(this.seat, ballot);
    this.show({ ...view, submitted: true });
    if (this.seat === 0) this.finish(id);
    else this.send(0, [id, 'host-review', 'answer', ballot]);
  }

  private finish(id: string) {
    if (!this.view || this.choices.size !== this.size || !this.active(id))
      return;
    const result = this.choices
      .get(0)!
      .filter((seat) =>
        [...this.choices.values()].every((list) => list.includes(seat)),
      );
    this.show({ ...this.view, result });
    this.broadcast(id, 'result', result);
  }

  requestTest(id: string, host: number) {
    if (this.seat !== 0 || !this.active(id)) return;
    if (this.ask(host)) this.broadcast(id, 'test', host);
  }

  private ask(host: number) {
    const view = this.view;
    if (view?.test || !view?.result?.includes(host)) return false;
    this.show({ ...view, test: { host, phase: 'asking' } });
    return true;
  }

  // One optional paced check, only for the volunteer whose short test
  // completed. Bind all votes, launch, introductions and receipts to this
  // second phase so a delayed short-test message cannot grant more traffic.
  requestUpload(id: string) {
    if (this.seat !== 0 || !this.active(id)) return;
    const view = this.view;
    if (!view?.test || !this.askUpload(view.test.host, view.video, this.size))
      return;
    this.broadcast(id, 'test', [view.test.host, view.video, this.size]);
  }

  private askUpload(host: number, video: boolean, size: number) {
    const view = this.view;
    if (
      view?.test?.phase !== 'passed' ||
      view.test.upload ||
      view.test.host !== host ||
      video !== view.video ||
      size !== this.size
    )
      return false;
    this.show({ ...view, test: { host, phase: 'asking', upload: true } });
    return true;
  }

  answerTest(id: string, allow: boolean, upload = false) {
    if (
      !this.active(id) ||
      this.view?.test?.phase !== 'asking' ||
      !!this.view.test.upload !== upload ||
      typeof allow !== 'boolean'
    )
      return;
    const { host } = this.view.test;
    if (!allow) {
      // A delayed launch must never be able to cross a local refusal.
      this.finishTest('declined');
      if (this.seat !== 0)
        this.send(0, [id, this.channel, 'vote', [host, false]]);
      return;
    }
    this.show({ ...this.view, test: { ...this.view.test, phase: 'waiting' } });
    if (this.seat === 0) this.vote(0, allow);
    else this.send(0, [id, this.channel, 'vote', [host, allow]]);
  }

  private vote(from: number, allow: boolean) {
    const view = this.view;
    if (!view?.test || !['asking', 'waiting'].includes(view.test.phase)) return;
    if (!allow) return this.finishTest('declined');
    this.approvals.add(from);
    if (this.approvals.size !== this.size) return;
    // Queue launch on every ordered chat link before routing descriptions.
    this.broadcast(view.id, 'run', view.test.host);
    this.runTest();
  }

  private finishTest(phase: 'declined' | 'failed' | 'passed') {
    const view = this.view;
    if (
      !view?.test ||
      !['asking', 'waiting', 'running'].includes(view.test.phase)
    )
      return;
    const { host } = view.test;
    this.stopTest();
    if (phase === 'passed' && view.test.upload && !this.relayed) {
      this.service = new ServiceReview(
        view.id,
        this.seat,
        this.size,
        host,
        this.send,
        () => this.active(view.id),
        !!this.replacing,
      );
    }
    this.show({ ...view, test: { ...view.test, phase } });
    if (this.seat === 0) this.broadcast(view.id, 'finish', [host, phase]);
  }

  private report(from: number, ok: boolean) {
    if (this.view?.test?.phase !== 'running') return;
    if (!ok) return this.finishTest('failed');
    this.successes.add(from);
    if (this.successes.size === this.size) this.finishTest('passed');
  }

  private runTest() {
    const view = this.view;
    if (view?.test?.phase !== 'waiting') return;
    const {
      id,
      test: { host },
    } = view;
    const channel = this.channel;
    this.show({ ...view, test: { ...view.test, phase: 'running' } });
    const running = () =>
      this.active(id) &&
      this.channel === channel &&
      this.view?.test?.phase === 'running';
    const done = (ok: boolean) => {
      if (!running()) return;
      if (this.seat === 0) return this.report(0, ok);
      if (ok) this.successes.add(this.seat);
      else this.finishTest('failed');
      this.send(0, [id, channel, 'report', [host, ok]]);
    };
    this.timeout = window.setTimeout(() => done(false), 30000);
    try {
      const probe = hostProbe({
        seat: this.seat,
        size: this.size,
        host,
        relay: this.relay,
        upload: view.test.upload ? { video: view.video } : undefined,
        authorized: running,
        done,
        send: (to, desc) => {
          if (!running()) return;
          if (this.seat === 0) this.send(to, [id, channel, 'path', [0, desc]]);
          else this.send(0, [id, channel, 'path', [to, desc]]);
        },
      });
      if (running()) this.probe = probe;
      else probe.close();
    } catch {
      done(false);
    }
  }

  // Guests can only signal the selected host. The organizer derives the
  // source from the admitted link, and forwards one offer/answer per pair.
  private path(from: number, other: number, desc: RTCSessionDescriptionInit) {
    const view = this.view;
    if (
      view?.test?.phase !== 'running' ||
      !Number.isInteger(other) ||
      other < 0 ||
      other >= this.size
    )
      return;
    const source = this.seat === 0 ? from : other;
    const to = this.seat === 0 ? other : this.seat;
    const { host } = view.test;
    if (
      source === to ||
      (source !== host && to !== host) ||
      desc?.type !== (source === host ? 'offer' : 'answer') ||
      typeof desc.sdp !== 'string' ||
      desc.sdp.length > 8192
    )
      return;
    const pair = source * this.size + to;
    if (this.descriptions.has(pair)) return;
    this.descriptions.add(pair);
    const message = { type: desc.type, sdp: desc.sdp };
    if (to === this.seat) this.probe?.receive(source, message);
    else this.send(to, [view.id, this.channel, 'path', [source, message]]);
  }

  // The organizer sees individual lists. Guests get the intersection only.
  // Attribute every reply to its admitted channel, never a claimed identity.
  receive(from: number, frame: unknown[]) {
    if (
      this.closed ||
      !this.available() ||
      !Number.isInteger(from) ||
      from < 0 ||
      from >= this.size ||
      from === this.seat ||
      (this.seat !== 0 && from !== 0) ||
      frame.length !== 4 ||
      (frame[1] !== 'host-review' &&
        frame[1] !== 'host-upload' &&
        frame[1] !== 'host-service')
    )
      return;
    const [id, channel, kind, data] = frame;
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) return;
    if (channel === 'host-review' && kind === 'ask' && from === 0) {
      if (
        !this.view &&
        Array.isArray(data) &&
        data.length === 2 &&
        Number.isSafeInteger(data[0]) &&
        data[0] > this.sequence &&
        (!this.replacing || this.replacing.video || data[1] === false) &&
        typeof data[1] === 'boolean'
      )
        this.begin(id, data[0], data[1]);
      return;
    }
    if (!this.view || !this.active(id)) return;
    if (channel === 'host-service')
      return this.service?.receive(from, kind, data);
    if (channel === 'host-review' && kind === 'cancel' && data === null) {
      if (this.seat === 0) this.cancel(id);
      else this.reset();
      return;
    }
    if (channel === 'host-upload' && kind === 'test' && from === 0) {
      if (Array.isArray(data) && data.length === 3)
        this.askUpload(data[0], data[1], data[2]);
      return;
    }
    if (channel !== this.channel) return;
    if (kind === 'test' && from === 0 && typeof data === 'number')
      return void this.ask(data);
    const test = this.view.test;
    if (test) {
      if (kind === 'run' && from === 0 && data === test.host)
        return this.runTest();
      if (!Array.isArray(data) || data.length !== 2) return;
      const [host, value] = data;
      if (kind === 'path') return this.path(from, host, value);
      if (host !== test.host) return;
      if (this.seat === 0 && typeof value === 'boolean') {
        if (kind === 'vote') this.vote(from, value);
        if (kind === 'report') this.report(from, value);
      } else if (from === 0 && kind === 'finish') {
        if (value === 'declined' || value === 'failed') this.finishTest(value);
        else if (value === 'passed' && this.successes.has(this.seat))
          this.finishTest('passed');
      }
      return;
    }
    if (!validChoices(data, this.size)) return;
    if (kind === 'answer' && this.seat === 0) {
      const previous = this.choices.get(from);
      if (previous) {
        if (previous.join() !== data.join()) this.cancel(id);
        return;
      }
      this.choices.set(from, [...data]);
      this.finish(id);
    } else if (kind === 'result' && from === 0) {
      const own = this.choices.get(this.seat);
      if (!own || this.view.result || !data.every((n) => own.includes(n)))
        return;
      this.show({ ...this.view, result: [...data] });
    }
  }
}
