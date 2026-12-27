// One media-free check. A separately approved call uses a new instance.
// The existing organizer introduces the volunteer to the admitted seats.
// No received URL or admin credentials are ever used to open a connection.
type Phase =
  | 'idle'
  | 'asking'
  | 'waiting'
  | 'joining'
  | 'joined'
  | 'leaving'
  | 'passed'
  | 'failed'
  | 'declined';
type State = {
  phase: Phase;
  url?: string;
  canHost?: boolean;
  configured?: boolean;
};
type Pass = { identity: string; token: string };
type Tickets = { room: string; sid: string; tickets: Pass[] };
type Ticket = Pass & { room: string; sid: string; roster?: string[] };
export type ReplaceSource = (
  from: MediaStreamTrack,
  to: MediaStreamTrack,
  cameraStopped?: AbortSignal,
) => Promise<boolean>;
export type Media = {
  video: boolean[];
  stream: MediaStream;
  remote: (seat: number, stream: MediaStream) => void;
  arrived: () => void;
  lost: (controlExpired: boolean) => void;
};
export type Route = {
  url: string;
  host: number;
  current: () => Promise<boolean>;
  connect: (id: string, media: Media, active: () => boolean) => ServiceReview;
};
const chatTimeout = 5000;
const uuid =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
function roomId(room: unknown, sid: unknown) {
  return (
    typeof room === 'string' &&
    uuid.test(room) &&
    typeof sid === 'string' &&
    /^RM_\w{1,64}$/.test(sid)
  );
}
function pass(value: unknown): value is Pass {
  const item = value as Pass;
  return (
    typeof item?.identity === 'string' &&
    uuid.test(item.identity) &&
    typeof item.token === 'string' &&
    item.token.length <= 4096 &&
    /^[\w-]+\.[\w-]+\.[\w-]+$/.test(item.token)
  );
}

export class ServiceReview {
  private state: State = { phase: 'idle' };
  private listeners = new Set<() => void>();
  private controller = new AbortController();
  private departures = new Set<number>();
  private approvals = new Set<number>();
  private arrivals = new Set<number>();
  private proposed?: string;
  private token?: string;
  private revision?: string;
  private started = false;
  private checking = false;
  private issued = false;
  private verifying = false;
  private verified = false;
  private stopped = false;
  private deadline?: number;
  private disconnect?: () => void;
  private heartbeat?: number;
  private pending = new Map<number, string>();
  private sentAt = 0;
  private replyBy = 0;
  private launched = false;
  private media?: Media;
  private publish?: () => Promise<void>;
  private renewal?: number;
  private unpublish?: () => Promise<void>;
  private replaceSource?: ReplaceSource;
  async replaceTrack(...args: Parameters<ReplaceSource>) {
    if (
      !this.media ||
      !this.replaceSource ||
      !this.ready() ||
      this.state.phase !== 'joined'
    )
      return false;
    return this.replaceSource(...args);
  }
  cameraOff() {
    const remove = this.unpublish;
    this.unpublish = undefined;
    if (remove) void remove().catch(() => this.fail());
  }

  route(): Route | undefined {
    const { url, phase } = this.state;
    if (!url || phase !== 'passed' || !this.active()) return;
    return {
      url,
      host: this.host,
      current: async () => {
        const status = await this.request('status', AbortSignal.timeout(5000));
        return (
          status.url === url &&
          status.revision === this.revision &&
          (!this.volunteerSeat || status.canHost === true)
        );
      },
      connect: (id, media, active) => {
        const next = new ServiceReview(
          id,
          this.seat,
          this.size,
          this.host,
          this.send,
          active,
          this.alternate,
        );
        next.media = media;
        next.token = this.token;
        next.revision = this.revision;
        next.proposed = url;
        next.state = { phase: 'waiting', url };
        // GroupCalls already collected fresh device choices on this round.
        next.command('run', null);
        return next;
      },
    };
  }
  live() {
    if (!this.media || !this.ready() || this.state.phase !== 'joined')
      return false;
    window.clearTimeout(this.deadline);
    if (this.volunteerSeat)
      this.renewal = window.setTimeout(() => void this.renew(), 5000);
    return true;
  }
  private async renew() {
    if (!this.ready()) return;
    const result = await this.request('renew').catch(() => null);
    if (!this.ready()) return;
    if (result?.passed !== true) return this.fail();
    this.renewal = window.setTimeout(() => void this.renew(), 5000);
  }

  constructor(
    private id: string,
    private seat: number,
    private size: number,
    private host: number,
    private send: (to: number, frame: unknown[]) => void,
    private active: () => boolean,
    readonly alternate = false,
  ) {}

  snapshot = () => this.state;
  get volunteerSeat() {
    return this.seat === this.host;
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private show(phase: Phase) {
    this.state = { ...this.state, phase };
    for (const listener of this.listeners) listener();
  }
  private ready() {
    if (this.controller.signal.aborted || !this.active()) return false;
    // A suspended browser may receive a reply or a join before its timer.
    if (this.replyBy && Date.now() >= this.replyBy) {
      this.fail('failed', true);
      return false;
    }
    return true;
  }

  // The room connection says nothing about the independent chat links.
  // Both ends require a fresh round trip. No retry of a missing challenge.
  private probe() {
    if (!this.ready()) return;
    this.heartbeat = window.setTimeout(() => this.probe(), 1000);
    if (this.pending.size) return;
    this.sentAt = Date.now();
    for (let peer = 0; peer < this.size; peer++) {
      if (peer !== this.seat && (this.seat === 0 || peer === 0))
        this.pending.set(peer, crypto.randomUUID());
    }
    for (const [peer, challenge] of this.pending) {
      if (!this.ready()) return;
      this.tell(peer, 'ping', challenge);
    }
  }
  private async request(
    op: 'status' | 'start' | 'verify' | 'stop' | 'renew',
    signal?: AbortSignal,
  ) {
    const response = await fetch('/api/visit-service', {
      method: 'POST',
      redirect: 'error',
      signal:
        op === 'stop'
          ? AbortSignal.timeout(6000)
          : (signal ?? this.controller.signal),
      headers: {
        Authorization: 'Bearer ' + this.token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ...(this.alternate && { alternate: true }),
        ...(op === 'status'
          ? { op }
          : op === 'start'
            ? {
                op: this.media ? 'startCall' : op,
                video: this.media?.video,
                id: this.id,
                size: this.size,
                approved: true,
                revision: this.revision,
              }
            : { op, id: this.id, revision: this.revision }),
      }),
    });
    if (!response.ok) throw Error();
    return response.json();
  }
  async attach(token: string) {
    if (this.token || !token || !this.ready()) return;
    this.token = token;
    const result = await this.request('status').catch(() => null);
    if (!this.ready()) return;
    this.revision = result?.revision;
    this.state = {
      ...this.state,
      configured: true,
      url: result?.url,
      canHost: result?.canHost === true,
    };
    this.prompt();
  }
  private prompt() {
    if (this.proposed && this.state.configured) {
      if (
        !this.state.url ||
        this.state.url !== this.proposed ||
        (this.seat === this.host && !this.state.canHost)
      )
        return this.fail();
      this.show('asking');
    } else this.show('idle');
  }
  ask() {
    const { phase, url, canHost } = this.state;
    if (
      !this.ready() ||
      phase !== 'idle' ||
      this.seat !== this.host ||
      !url ||
      !canHost ||
      this.proposed
    )
      return;
    this.proposed = url;
    this.prompt();
    if (this.seat === 0) this.broadcast('ask', url);
    else this.tell(0, 'ask', url);
  }
  answer(allow: boolean) {
    if (!this.ready() || this.state.phase !== 'asking') return;
    if (allow !== true) return this.fail('declined');
    this.show('waiting');
    this.report('allow');
  }
  private tell(to: number, action: string, data: unknown = null) {
    this.send(to, [
      this.id,
      this.media ? 'call-service' : 'host-service',
      action,
      data,
    ]);
  }
  private broadcast(action: string, data: unknown = null) {
    for (let i = 1; i < this.size && this.ready(); i++)
      this.tell(i, action, data);
  }
  private report(action: string, data: unknown = null) {
    if (this.seat === 0) this.collect(0, action, data);
    else this.tell(0, action, data);
  }
  private volunteer(action: string) {
    if (this.host === 0) this.command(action, null);
    else this.tell(this.host, action);
  }
  // HostReview checks admission, review ID and the original expiry first.
  receive(from: number, action: unknown, data: unknown) {
    if (!this.ready() || typeof action !== 'string') return;
    if (action === 'ask') {
      if (
        this.proposed ||
        from !== (this.seat === 0 ? this.host : 0) ||
        this.seat === this.host ||
        typeof data !== 'string' ||
        !data ||
        data.length > 280
      )
        return;
      this.proposed = data;
      if (this.seat === 0) this.broadcast('ask', data);
      this.prompt();
      return;
    }
    if (!this.proposed) return;
    if (action === 'ping' || action === 'pong') {
      if (!this.replyBy || typeof data !== 'string' || !uuid.test(data)) return;
      if (action === 'ping') return this.tell(from, 'pong', data);
      if (this.pending.get(from) !== data) return;
      this.pending.delete(from);
      if (this.pending.size) return;
      // A delayed response cannot buy another full timeout.
      this.replyBy = this.sentAt + chatTimeout;
      if (this.seat === 0 && !this.launched) {
        this.launched = true;
        this.volunteer('launch');
      }
      return;
    }
    if (this.seat === 0) this.collect(from, action, data);
    else if (from === 0) this.command(action, data);
  }
  private collect(from: number, action: string, data: unknown) {
    const { phase } = this.state;
    if (action === 'declined' || action === 'failed') return this.fail(action);
    if (
      action === 'allow' &&
      data === null &&
      ['idle', 'asking', 'waiting'].includes(phase)
    ) {
      this.approvals.add(from);
      if (this.approvals.size === this.size && phase === 'waiting') {
        this.broadcast('run');
        this.command('run', null);
      }
      return;
    }
    if (
      action === 'tickets' &&
      this.launched &&
      from === this.host &&
      phase === 'joining' &&
      !this.issued
    ) {
      const { room, sid, tickets, volunteer } = (data ?? {}) as Tickets & {
        volunteer?: string;
      };
      if (
        !roomId(room, sid) ||
        !Array.isArray(tickets) ||
        tickets.length !== this.size ||
        !tickets.every((t, i) => (i === this.host ? t === null : pass(t))) ||
        new Set(tickets.map((t) => t?.identity)).size !== this.size
      )
        return this.fail();
      const roster = this.media
        ? tickets.map((t, i) => (i === this.host ? volunteer! : t.identity))
        : undefined;
      if (
        roster &&
        (!roster.every((id) => typeof id === 'string' && uuid.test(id)) ||
          new Set(roster).size !== this.size)
      )
        return this.fail();
      this.issued = true;
      for (let i = 0; i < this.size && this.ready(); i++) {
        if (i === this.host) continue;
        const { identity, token } = tickets[i]!;
        const ticket = {
          room,
          sid,
          identity,
          token,
          ...(roster && { roster }),
        };
        if (i === 0) this.accept(ticket);
        else this.tell(i, 'join', ticket);
      }
      return;
    }
    if (data !== null) return;
    if (
      action === 'joined' &&
      this.issued &&
      (phase === 'joining' || phase === 'joined')
    ) {
      this.arrivals.add(from);
      if (this.arrivals.size === this.size && phase === 'joined')
        this.volunteer('verify');
    } else if (
      action === 'verified' &&
      from === this.host &&
      phase === 'joined' &&
      this.arrivals.size === this.size
    ) {
      if (this.media) {
        this.broadcast('publish');
        this.command('publish', null);
        return;
      }
      // Close every browser before deleting the room. Otherwise a normal
      // disconnect could race the success message on a slower chat link.
      this.broadcast('leave');
      this.command('leave', null);
    } else if (action === 'left' && phase === 'leaving') {
      this.departures.add(from);
      if (this.departures.size === this.size) this.volunteer('stop');
    } else if (
      action === 'stopped' &&
      from === this.host &&
      phase === 'leaving' &&
      this.departures.size === this.size
    ) {
      this.broadcast('passed');
      this.command('passed', null);
    }
  }
  private command(action: string, data: unknown) {
    if (!this.ready()) return;
    const phase = this.state.phase;
    if (action === 'failed' || action === 'declined')
      return this.finish(action);
    if (action === 'run' && phase === 'waiting' && data === null) {
      this.show('joining');
      this.deadline = window.setTimeout(() => this.fail(), 28000);
      this.replyBy = Date.now() + chatTimeout;
      this.probe();
    } else if (action === 'launch' && phase === 'joining' && data === null) {
      if (this.seat === this.host && !this.started) {
        this.started = true;
        void this.request('start')
          .then(({ room, sid, tickets }: Tickets) => {
            if (!this.ready()) return;
            // The volunteer keeps its own server-issued invitation. Even
            // the organizer cannot redirect it or replace its identity.
            const own = tickets[this.host];
            if (!pass(own) || !roomId(room, sid)) return this.fail();
            this.report('tickets', {
              room,
              sid,
              ...(this.media && { volunteer: own.identity }),
              tickets: tickets.map((t, i) => (i === this.host ? null : t)),
            });
            if (this.ready())
              this.accept({
                ...own,
                room,
                sid,
                ...(this.media && { roster: tickets.map((t) => t.identity) }),
              });
          })
          .catch(() => this.fail());
      }
    } else if (action === 'join' && this.seat !== this.host) {
      this.accept(data);
    } else if (
      action === 'verify' &&
      phase === 'joined' &&
      this.started &&
      !this.verifying
    ) {
      this.verifying = true;
      void this.verify();
    } else if (
      action === 'publish' &&
      phase === 'joined' &&
      this.media &&
      this.publish
    ) {
      if (this.volunteerSeat && !this.verified) return this.fail();
      const publish = this.publish;
      this.publish = undefined;
      void publish()
        .then(() => {
          if (this.ready()) this.media?.arrived();
        })
        .catch(() => this.fail());
    } else if (action === 'leave' && phase === 'joined' && !this.media) {
      if (this.seat === this.host && !this.verified) return this.fail();
      this.show('leaving');
      this.disconnect?.();
      this.disconnect = undefined;
      this.report('left');
    } else if (action === 'stop' && phase === 'leaving' && this.started) {
      this.started = false;
      void this.request('stop')
        .then((result) => {
          if (!this.ready() || result.stopped !== true) return this.fail();
          this.stopped = true;
          this.report('stopped');
        })
        .catch(() => this.fail());
    } else if (
      action === 'passed' &&
      phase === 'leaving' &&
      (this.seat !== this.host || this.stopped)
    )
      this.finish('passed');
  }
  private accept(data: unknown) {
    if (this.state.phase !== 'joining' || this.checking || !this.state.url)
      return;
    const ticket = data as Ticket;
    if (!pass(ticket) || !roomId(ticket.room, ticket.sid)) return this.fail();
    this.checking = true;
    void this.join(this.state.url, ticket);
  }
  private async join(url: string, ticket: Ticket) {
    try {
      // A second tab may have forgotten or replaced the setup while
      // this person was considering the invitation.
      if (this.revision || this.media) {
        const current = await this.request('status');
        if (current.revision !== this.revision || current.url !== url)
          return this.fail();
      }
      const { joinCheck } = await import('./roomCheck');
      if (!this.ready()) return;
      const close = await joinCheck(
        url,
        ticket,
        this.controller.signal,
        () => this.fail(),
        this.media
          ? {
              ...this.media,
              seat: this.seat,
              roster: ticket.roster,
              prepare: (publish, unpublish, replace) => {
                this.replaceSource = replace;
                this.publish = publish;
                this.unpublish = unpublish;
              },
            }
          : undefined,
      );
      if (!this.ready()) return close();
      this.disconnect = close;
      this.show('joined');
      this.report('joined');
    } catch {
      this.fail();
    }
  }
  private async verify() {
    try {
      for (
        let n = 0;
        n < 10 && this.ready() && this.state.phase === 'joined';
        n++
      ) {
        const result = await this.request('verify');
        if (!this.ready()) return;
        if (result.passed === true) {
          this.verified = true;
          return this.report('verified');
        }
        await new Promise((resolve) => window.setTimeout(resolve, 300));
      }
    } catch {
      /* fail closed */
    }
    this.fail();
  }
  private fail(
    phase: 'declined' | 'failed' = 'failed',
    controlExpired = false,
  ) {
    this.replyBy = 0;
    if (!this.ready()) return;
    if (this.seat === 0) this.broadcast(phase);
    else this.tell(0, phase);
    this.finish(phase, controlExpired);
  }
  private finish(phase: Phase, controlExpired = false) {
    this.close();
    this.show(phase);
    this.media?.lost(controlExpired);
  }
  close() {
    if (this.controller.signal.aborted) return;
    window.clearTimeout(this.deadline);
    window.clearTimeout(this.heartbeat);
    window.clearTimeout(this.renewal);
    this.pending.clear();
    this.controller.abort();
    this.replaceSource = undefined;
    this.unpublish = undefined;
    this.publish = undefined;
    this.disconnect?.();
    if (this.started) {
      this.started = false;
      void this.request('stop').catch(() => {});
    }
  }
}
