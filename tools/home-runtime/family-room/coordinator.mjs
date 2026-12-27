// The room controller outlives a media server. In this trial all admissions
// are local and in memory. It never accepts a server URL from a participant.
import { randomUUID } from 'node:crypto';
import { AccessToken, TrackSource } from 'livekit-server-sdk';
import { chooseHost } from './policy.mjs';

export const direct = 'Direct';
export class Membership {
  members = new Map();
  current = null;
  pending = null;
  serial = 0;
  constructor(hosts, { timeout = 15000 } = {}) {
    this.hosts = hosts;
    this.timeout = timeout;
  }
  roster() {
    return [...this.members.values()].map(({ id, video }) => ({ id, video }));
  }
  broadcast(message) {
    for (const member of this.members.values()) member.send(message);
  }
  routes(requested) {
    const members = [...this.members.values()];
    const mesh = members.every((m) => m.allowDirect);
    const { primary, backup } = chooseHost({
      members,
      hosts: this.hosts,
      current: this.current?.host,
      requested: requested === direct ? undefined : requested,
    });
    const preferDirect =
      mesh &&
      (requested === direct ||
        (!requested &&
          (members.length <= 2 || members.every((m) => !m.video) || !primary)));
    if (requested === direct && !mesh) return {};
    return preferDirect
      ? { primary: direct, backup: primary }
      : { primary, backup: backup || (mesh ? direct : null) };
  }
  admit(member) {
    if (this.members.has(member.id)) return false;
    this.members.set(member.id, member);
    if (this.routes().primary) return true;
    this.members.delete(member.id);
    return false;
  }
}

export class FamilyRoom extends Membership {
  async ticket(route, member) {
    if (route.host === direct) return {};
    const host = this.hosts.find((h) => h.id === route.host);
    const token = new AccessToken(host.apiKey, host.secret, {
      identity: member.id,
      ttl: 60,
    });
    token.addGrant({
      room: route.name,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: false,
      canPublishSources: member.video
        ? [TrackSource.MICROPHONE, TrackSource.CAMERA]
        : [TrackSource.MICROPHONE],
    });
    return { url: host.url, token: await token.toJwt() };
  }
  abort() {
    if (!this.pending) return;
    clearTimeout(this.pending.timer);
    this.broadcast({ type: 'abort', epoch: this.pending.epoch });
    this.pending = null;
  }
  clear() {
    this.abort();
    this.current = null;
    this.broadcast({ type: 'clear' });
  }
  prepare(requested, fallback = false) {
    this.abort();
    if (!this.members.size) {
      this.current = null;
      return;
    }
    const { primary, backup } = this.routes(requested);
    if (!primary) {
      this.broadcast({
        type: 'notice',
        text: 'No permitted connection. Choose another route.',
      });
      return;
    }
    const route = {
      host: primary,
      backup,
      canRetry: !requested && !fallback,
      epoch: ++this.serial,
      name: randomUUID(),
      ready: new Set(),
    };
    this.pending = route;
    const members = this.roster();
    route.timer = setTimeout(() => this.failed(route), this.timeout);
    Promise.all([...this.members.values()].map((m) => this.ticket(route, m)))
      .then((tickets) => {
        if (this.pending !== route) return;
        route.offered = true;
        let i = 0;
        for (const m of this.members.values())
          m.send({
            type: 'prepare',
            epoch: route.epoch,
            host: primary,
            members,
            ...tickets[i++],
          });
      })
      .catch(() => this.failed(route));
  }
  failed(route) {
    if (this.pending !== route) return;
    this.abort();
    // Never retry an explicit failed move. Auto can try one other eligible
    // path if there is no working route for the entire group.
    if (
      route.canRetry &&
      route.backup &&
      (!this.current || this.current.ready.size !== this.members.size) &&
      this.routes(route.backup).primary === route.backup
    ) {
      this.prepare(route.backup, true);
      return;
    }
    // Nobody should be left unknowingly transmitting to an old subset
    // after a failed admission. Preserve a healthy route on a failed move.
    if (this.current && this.current.ready.size !== this.members.size)
      this.clear();
    this.broadcast({
      type: 'notice',
      text: this.current
        ? 'Could not move. Still on the previous connection.'
        : 'Connection interrupted. Try Auto again.',
    });
  }
  join(member) {
    if (!this.admit(member)) return false;
    this.prepare();
    return true;
  }
  leave(id) {
    if (!this.members.delete(id)) return;
    // Isolate the next media room by giving the survivors a fresh, unguessable
    // room name and fresh scoped grants. An old token cannot join it.
    this.clear();
    this.prepare();
  }
  offline(host) {
    const candidate = this.hosts.find((h) => h.id === host);
    if (!candidate || !candidate.online) return;
    candidate.online = false;
    if (this.current?.host === host) {
      this.current = null;
      this.broadcast({ type: 'lost', host });
    }
    if (this.pending && this.pending.host !== host) return;
    if (this.pending?.host === host || !this.current) this.prepare();
  }
  receive(id, message) {
    const member = this.members.get(id);
    if (!member) return;
    if (message.type === 'move' && member.owner && !this.pending) {
      const host = message.host;
      if (
        host === 'Auto' ||
        host === direct ||
        this.hosts.some((h) => h.id === host)
      )
        this.prepare(host === 'Auto' ? undefined : host);
      return;
    }
    if (message.type === 'lost' && this.current?.epoch === message.epoch) {
      // Stop calling a broken path a working fallback. A participant can
      // request recovery but cannot mark a server offline for everyone.
      this.current = null;
      this.broadcast({ type: 'clearActive' });
      if (!this.pending) this.prepare();
      return;
    }
    const route = this.pending;
    if (!route?.offered || message.epoch !== route.epoch) return;
    if (
      message.type === 'signal' &&
      route.host === direct &&
      id !== message.to &&
      ['offer', 'answer'].includes(message.sdp?.type) &&
      typeof message.sdp.sdp === 'string'
    ) {
      this.members.get(message.to)?.send({
        type: 'signal',
        epoch: route.epoch,
        from: id,
        sdp: message.sdp,
      });
    }
    if (message.type === 'failed') this.failed(route);
    if (message.type !== 'ready') return;
    route.ready.add(id);
    if (route.ready.size !== this.members.size) return;
    if (this.routes(route.host).primary !== route.host)
      return this.failed(route);
    clearTimeout(route.timer);
    this.current = route;
    this.pending = null;
    this.broadcast({
      type: 'commit',
      epoch: route.epoch,
      host: route.host,
      backup: route.backup,
    });
  }
  close() {
    this.clear();
    this.members.clear();
  }
}
