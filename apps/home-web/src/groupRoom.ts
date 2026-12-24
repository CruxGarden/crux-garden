import { deferUntilOpen } from './channelOpen';
// Personal Home owns the review and signs exact descriptions. No owner
// credential, saved label or review capability goes onto a data channel.
import { codeLimit, gather, messageLimit, visitCode } from './gardenPeer';
import { GroupCalls, type CallView } from './groupCalls';
import { type Contact, contactRequest } from './VisitContacts';

export type RoomPlan = {
  names: string[];
  peers: Contact[];
  expires: number;
} & (
  | { seat: 0; review: string }
  | { seat: number; id: string; code: string; contacts: Contact[] }
);
export type GuestRoute = {
  signal: AbortSignal;
  seat: number;
  code: string;
  relay?: RTCIceServer;
  contacts: Contact[];
};
export type RoomLine = { seat: number; text: string };
type Link = {
  pc: RTCPeerConnection;
  channel: RTCDataChannel;
  admitted: boolean;
};
type Update = {
  code: (seat: number, value: string) => void;
  joined: (seat: number) => void;
  ready: () => void;
  call: (view: CallView | undefined, notice: string) => void;
  line: (line: RoomLine) => void;
  ended: (reason: string) => void;
};

export async function digest(value: string) {
  const hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(hash), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}

// Only one data section and candidates for the chosen route. The room does not negotiate
// media or import a relay. Signaling is separate from the selected route.
export function routeSdp(sdp: string, relay: boolean) {
  const candidates = sdp.match(/^a=candidate:.*$/gm);
  if (
    !sdp.startsWith('v=0\r\n') ||
    sdp.match(/^m=\S+/gm)?.join() !== 'm=application' ||
    !candidates?.length ||
    candidates.some((line) => {
      const fields = line.split(/\s+/);
      return fields[6] !== 'typ' || fields[7] !== (relay ? 'relay' : 'host');
    })
  )
    throw Error();
  return sdp;
}
function unpack(raw: string) {
  const code = visitCode(raw);
  const [kind, payload, proof, ...extra] = code.split('.');
  if (
    code.length > codeLimit ||
    kind !== 'crux-chat-2' ||
    !payload ||
    !proof ||
    extra.length ||
    !/^[A-Za-z0-9_-]{86}$/.test(proof)
  )
    throw Error();
  return { payload, proof };
}
const valid = (text: unknown): text is string =>
  typeof text === 'string' && text.length <= messageLimit && !!text.trim();

export class GroupRoom {
  private links = new Map<number, Link>();
  private stopped = new AbortController();
  private deadline: number;
  private live = false;
  calls?: GroupCalls;
  filePeers?: ReadonlyMap<number, RTCPeerConnection>;
  guestRoute?: GuestRoute;
  private starting = false;
  private route = 'direct';

  constructor(
    private token: string,
    private plan: RoomPlan,
    private update: Update,
    private relay?: RTCIceServer,
    private automatic = false,
  ) {
    this.deadline = window.setTimeout(
      () => this.end('The group invitation expired.'),
      Math.max(0, plan.expires - Date.now()),
    );
    window.addEventListener('pagehide', this.leave);
  }
  private leave = () => this.end();
  // Only the explicit Leave action announces a departure. Closing a window
  // or losing a link isn't evidence that someone chose to leave.
  leaveChat = () => this.shutdown(this.plan.seat);
  close = () => this.shutdown();
  private shutdown(departure?: number) {
    if (this.stopped.signal.aborted) return;
    this.stopped.abort();
    this.guestRoute = undefined;
    this.calls?.close();
    window.removeEventListener('pagehide', this.leave);
    this.relay = undefined;
    window.clearTimeout(this.deadline);
    for (const [seat, { pc, channel }] of this.links) {
      pc.ondatachannel = pc.onconnectionstatechange = null;
      channel.onclose =
        channel.onerror =
        channel.onopen =
        channel.onmessage =
          null;
      if (this.live && departure !== undefined && departure !== seat) {
        // Media is already stopped. Give the ordered data channel a bounded
        // chance to drain the final notice before closing its transport.
        try {
          this.write(
            channel,
            this.plan.seat === 0 ? 'left:' + departure : 'leave',
          );
          const timer = window.setTimeout(() => pc.close(), 1000);
          channel.onclose = () => {
            window.clearTimeout(timer);
            pc.close();
          };
          channel.close();
          continue;
        } catch {
          // Best effort. If this fails, the peer reports a lost connection.
        }
      }
      channel.close();
      pc.close();
    }
    this.links.clear();
  }
  private departed(seat: number) {
    if (seat === this.plan.seat || !this.plan.names[seat]) throw Error();
    this.shutdown(this.plan.seat === 0 ? seat : undefined);
    this.update.ended(
      this.plan.names[seat] +
        ' left the group. Start a new review to chat again.',
    );
  }
  private end(
    reason = 'The group connection was lost. Start a new review to chat again.',
  ) {
    if (this.stopped.signal.aborted) return;
    this.close();
    this.update.ended(reason);
  }
  private pending() {
    if (
      this.stopped.signal.aborted ||
      this.live ||
      Date.now() >= this.plan.expires
    )
      throw Error();
  }
  private async request<T>(body: object) {
    this.pending();
    const result = await contactRequest<T>(
      this.token,
      body,
      this.stopped.signal,
    );
    this.pending();
    return result;
  }

  // Organizer has one independent link per guest. A guest talks only to
  // the organizer. Derive the author from that link, never guest input.
  private link(seat: number) {
    this.pending();
    if (this.links.has(seat)) throw Error();
    const pc = new RTCPeerConnection(
      this.relay
        ? { iceServers: [this.relay], iceTransportPolicy: 'relay' }
        : { iceServers: [] },
    );
    const channel = pc.createDataChannel('group-text', {
      negotiated: true,
      id: 0,
    });
    const link = { pc, channel, admitted: false };
    this.links.set(seat, link);
    pc.onconnectionstatechange = () => {
      if (['disconnected', 'failed', 'closed'].includes(pc.connectionState))
        this.end();
    };
    channel.onclose = channel.onerror = () => this.end();
    channel.onopen = () => {
      this.update.joined(seat);
      void this.tryStart();
    };
    channel.onmessage = ({ data }) => {
      try {
        if (typeof data !== 'string') throw Error();
        // A guest's chat input is always framed as text. Only a live,
        // admitted participant can send typed call control messages.
        // A guest can announce only its own exit. Only the organizer
        // can tell a guest which other seat left.
        if (this.live && seat !== 0 && data === 'leave')
          return this.departed(seat);
        if (this.live && seat === 0 && /^left:[0-9]$/.test(data))
          return this.departed(Number(data.slice(5)));
        if (this.live && data.startsWith('call:')) {
          if (data.length > 96 * 1024) throw Error();
          this.calls?.receive(seat, JSON.parse(data.slice(5)));
          return;
        }
        if (data.length > messageLimit * 6 + 32) throw Error();
        if (!this.live) {
          this.pending();
          if (seat !== 0 || data !== 'ready' || !link.admitted) throw Error();
          this.start();
        } else if (seat !== 0) {
          const text = data.slice(5);
          if (!data.startsWith('text:') || !valid(text)) throw Error();
          this.broadcast({ seat, text });
        } else {
          const line = JSON.parse(data);
          if (
            !Number.isInteger(line.seat) ||
            line.seat < 0 ||
            line.seat >= this.plan.names.length ||
            !valid(line.text)
          )
            throw Error();
          this.update.line({ seat: line.seat, text: line.text });
        }
      } catch {
        this.end();
      }
    };
    // The organizer can send ready followed immediately by room traffic.
    if (seat === 0) deferUntilOpen(channel, () => this.end(), 4, 96 * 1024);
    return link;
  }
  private description(payload: string) {
    const data = JSON.parse(atob(payload));
    if (
      !Array.isArray(data) ||
      data.length !== 2 ||
      data[0] !== this.route ||
      typeof data[1] !== 'string'
    )
      throw Error();
    return routeSdp(data[1], !!this.relay);
  }
  private async local(pc: RTCPeerConnection) {
    await pc.setLocalDescription();
    await gather(pc);
    this.pending();
    const payload = btoa(
      JSON.stringify([
        this.route,
        routeSdp(pc.localDescription!.sdp, !!this.relay),
      ]),
    );
    if (payload.length > codeLimit - 128) throw Error();
    return payload;
  }
  private async exchange(seat: number, phase: 'offer' | 'answer', data = '') {
    const peer = this.plan.peers[seat === 0 ? 0 : seat - 1];
    if (!peer?.meeting) throw Error();
    const result = await this.request<{ data: string }>({
      op: 'exchangeRoom',
      id: peer.id,
      setup: peer.setup,
      origin: peer.meeting,
      ...('review' in this.plan
        ? { review: this.plan.review, seat }
        : { code: this.plan.code }),
      phase,
      data,
    });
    return result.data;
  }
  async open(code?: string) {
    try {
      if (this.relay)
        this.route = await digest(JSON.stringify(this.relay.urls));
      if ('review' in this.plan) {
        const { review, names } = this.plan;
        await Promise.all(
          names.slice(1).map(async (_, i) => {
            const seat = i + 1;
            const payload = await this.local(this.link(seat).pc);
            const { proof } = await this.request<{ proof: string }>({
              op: 'offerRoom',
              review,
              seat,
              offer: await digest(payload),
            });
            const invitation = 'crux-chat-2.' + payload + '.' + proof;
            if (!this.automatic) return this.update.code(seat, invitation);
            await this.exchange(seat, 'offer', invitation);
            await this.admit(seat, await this.exchange(seat, 'answer'));
          }),
        );
      } else {
        const { payload, proof } = unpack(
          this.automatic ? await this.exchange(0, 'offer') : (code ?? ''),
        );
        const request = {
          id: this.plan.id,
          code: this.plan.code,
          offer: await digest(payload),
          proof,
        };
        await this.request({ op: 'checkRoom', ...request });
        const offer = this.description(payload);
        const link = this.link(0);
        await link.pc.setRemoteDescription({ type: 'offer', sdp: offer });
        const answer = await this.local(link.pc);
        const signed = await this.request<{ proof: string }>({
          op: 'answerRoom',
          ...request,
          answer: await digest(answer),
        });
        link.admitted = true;
        const reply = 'crux-chat-2.' + answer + '.' + signed.proof;
        if (this.automatic) await this.exchange(0, 'answer', reply);
        else this.update.code(0, reply);
      }
    } catch {
      // The organizer can finish admission before the final HTTP receipt.
      if (this.live) return;
      this.end(
        this.automatic
          ? 'Couldn’t connect everyone. Check the meeting server and route, then start a new review.'
          : 'Couldn’t verify or reach the group. Check that everyone chose the same route and start a new review.',
      );
    }
  }
  async admit(seat: number, code: string) {
    try {
      if (!('review' in this.plan)) throw Error();
      const link = this.links.get(seat);
      if (!link || link.admitted) throw Error();
      const { payload, proof } = unpack(code);
      await this.request({
        op: 'admitRoom',
        review: this.plan.review,
        seat,
        answer: await digest(payload),
        proof,
      });
      await link.pc.setRemoteDescription({
        type: 'answer',
        sdp: this.description(payload),
      });
      this.pending();
      link.admitted = true;
      void this.tryStart();
    } catch {
      this.end(
        'Couldn’t verify this reply. Start a fresh review with everyone.',
      );
    }
  }
  private async tryStart() {
    if (
      !('review' in this.plan) ||
      this.starting ||
      this.live ||
      this.links.size !== this.plan.names.length - 1
    )
      return;
    for (const { admitted, channel } of this.links.values())
      if (!admitted || channel.readyState !== 'open') return;
    try {
      this.starting = true;
      await this.request({ op: 'startRoom', review: this.plan.review });
      for (const { channel } of this.links.values())
        this.write(channel, 'ready');
      this.start();
    } catch {
      this.end();
    }
  }
  private start() {
    this.live = true;
    this.filePeers = new Map(
      [...this.links].map(([seat, link]) => [seat, link.pc]),
    );
    if ('code' in this.plan) {
      const { seat, code, contacts, id } = this.plan;
      this.guestRoute = {
        seat,
        code,
        signal: this.stopped.signal,
        relay: this.relay,
        contacts: contacts.filter(
          (person) => person.id !== id && person.meeting,
        ),
      };
    }
    this.calls = new GroupCalls(
      this.plan.seat,
      this.plan.names.length,
      this.relay,
      (to, frame) => {
        if (this.stopped.signal.aborted) return;
        try {
          this.write(
            this.links.get(to)!.channel,
            'call:' + JSON.stringify(frame),
          );
        } catch {
          this.end();
        }
      },
      this.update.call,
    );
    this.relay = undefined;
    window.clearTimeout(this.deadline);
    this.update.ready();
  }
  private write(channel: RTCDataChannel, data: string) {
    if (channel.readyState !== 'open' || channel.bufferedAmount > 65536)
      throw Error();
    channel.send(data);
  }
  private broadcast(line: RoomLine) {
    const data = JSON.stringify(line);
    for (const { channel } of this.links.values()) this.write(channel, data);
    this.update.line(line);
  }
  send(text: string) {
    if (!this.live || !valid(text) || this.stopped.signal.aborted) return;
    try {
      if (this.plan.seat === 0) this.broadcast({ seat: 0, text });
      else this.write(this.links.get(0)!.channel, 'text:' + text);
    } catch {
      this.end(
        'The connection ended. Your last message may not have reached everyone.',
      );
    }
  }
}
