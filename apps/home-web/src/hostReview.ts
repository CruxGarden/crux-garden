// Planning only. This uses the existing group control channels and cannot
// start capture, run a server, change the agreed route or grant access.
type Review = {
  id: string;
  video: boolean;
  submitted: boolean;
  result?: readonly number[];
};
type Action = 'ask' | 'answer' | 'cancel' | 'result';

// Same planning rates as family-room/policy.mjs. Each remote Home receives
// everyone except itself. Keep one fifth of available upload free.
export function hostUploadMbps(size: number, video: boolean) {
  return ((size - 1) ** 2 * (video ? 26 : 1)) / 10;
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
  private view?: Review;
  private sequence = 0;
  private deadline = 0;
  private timer?: number;
  private closed = false;
  private choices = new Map<number, number[]>();
  private listeners = new Set<() => void>();

  constructor(
    private seat: number,
    private size: number,
    private send: (to: number, frame: unknown[]) => void,
    private available: () => boolean = () => true,
  ) {}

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
    window.clearTimeout(this.timer);
    this.choices.clear();
    this.show();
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

  private broadcast(id: string, kind: Action, data: unknown) {
    for (let to = 1; to < this.size && !this.closed; to++) {
      if (kind !== 'cancel' && this.view?.id !== id) break;
      this.send(to, [id, 'host-review', kind, data]);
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
    const ballot = list.filter((n) => n !== this.seat || willing);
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
      frame[1] !== 'host-review'
    )
      return;
    const [id, , kind, data] = frame;
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) return;
    if (kind === 'ask' && from === 0) {
      if (
        !this.view &&
        Array.isArray(data) &&
        data.length === 2 &&
        Number.isSafeInteger(data[0]) &&
        data[0] > this.sequence &&
        typeof data[1] === 'boolean'
      )
        this.begin(id, data[0], data[1]);
      return;
    }
    if (!this.view || !this.active(id)) return;
    if (kind === 'cancel' && data === null) {
      if (this.seat === 0) this.cancel(id);
      else this.reset();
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
