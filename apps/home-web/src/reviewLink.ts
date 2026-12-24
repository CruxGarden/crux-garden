import { deferUntilOpen } from './channelOpen';
// A temporary data-only link between two saved contacts. The family server
// sees their signed connection descriptions. Only the link carries aliases.
import { ContactSession, type Contact } from './VisitContacts';
import { codeLimit, fingerprintsOf, gather } from './gardenPeer';
import { digest, routeSdp } from './groupRoom';

export class ReviewLink {
  private session: ContactSession;
  private pc?: RTCPeerConnection;
  private channel?: RTCDataChannel;
  private buffer: string[] = [];
  private reader?: (value: string) => void;
  private closed = false;
  private settled = false;
  private timer: number;
  private until = Date.now() + 90000;
  private elapsed = performance.now() + 90000;

  constructor(
    token: string,
    contact: Contact,
    private organizer: boolean,
    private failed: () => void,
  ) {
    this.session = new ContactSession(
      token,
      contact,
      () => {},
      undefined,
      true,
    );
    this.timer = window.setTimeout(this.lost, 90000);
    window.addEventListener('pagehide', this.lost);
  }
  private lost = () => {
    if (this.closed) return;
    this.close();
    if (!this.settled) this.failed();
  };
  close = () => {
    if (this.closed) return;
    this.closed = true;
    window.clearTimeout(this.timer);
    window.removeEventListener('pagehide', this.lost);
    this.session.close();
    if (this.channel) {
      this.channel.onopen = this.channel.onmessage = null;
      this.channel.close();
    }
    this.pc?.close();
    this.buffer = [];
    this.reader?.('');
    this.reader = undefined;
  };
  private check() {
    if (
      this.closed ||
      Date.now() >= this.until ||
      performance.now() >= this.elapsed
    )
      throw Error();
  }
  expireAt(expires: number) {
    this.check();
    const ms = Math.min(300000, expires - Date.now());
    if (ms <= 0) throw Error();
    this.until = Date.now() + ms;
    this.elapsed = performance.now() + ms;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(this.lost, ms);
  }

  async open(relay?: RTCIceServer) {
    const offer = await this.session.meet();
    const route = relay ? await digest(JSON.stringify(relay.urls)) : 'direct';
    this.check();
    const pc = (this.pc = new RTCPeerConnection(
      relay
        ? { iceServers: [relay], iceTransportPolicy: 'relay' }
        : { iceServers: [] },
    ));
    const channel = (this.channel = pc.createDataChannel('private-review', {
      negotiated: true,
      id: 0,
    }));
    channel.onerror = channel.onclose = this.lost;
    pc.onconnectionstatechange = () => {
      if (['failed', 'closed', 'disconnected'].includes(pc.connectionState))
        this.lost();
    };
    channel.onmessage = ({ data }) => {
      if (
        this.settled ||
        typeof data !== 'string' ||
        !data ||
        data.length > 1024 ||
        this.buffer.length >= 2
      )
        return this.lost();
      const reader = this.reader;
      if (reader) {
        this.reader = undefined;
        reader(data);
      } else this.buffer.push(data);
    };
    let proofSent: Promise<void> | undefined;
    channel.onopen = () => {
      proofSent = (async () => {
        try {
          const proof = await this.session.proof(...fingerprintsOf(pc));
          this.send('proof.' + proof);
        } catch {
          this.lost();
        }
      })();
    };
    deferUntilOpen(channel, this.lost, 2, 1024);
    const apply = async (code: string, type: 'offer' | 'answer') => {
      const [kind, payload, proof, ...extra] = code.split('.');
      if (
        kind !== 'crux-review-1' ||
        !payload ||
        !proof ||
        extra.length ||
        code.length > codeLimit
      )
        throw Error();
      await this.session.open(payload, proof);
      this.check();
      const values = JSON.parse(atob(payload));
      if (
        !Array.isArray(values) ||
        values.length !== 5 ||
        values[0] !== 'private review' ||
        values[1] !== this.session.meeting ||
        values[2] !== !this.organizer ||
        values[3] !== route ||
        typeof values[4] !== 'string'
      )
        throw Error();
      await pc.setRemoteDescription({
        type,
        sdp: routeSdp(values[4], !!relay),
      });
    };
    if (offer) await apply(offer, 'offer');
    this.check();
    await pc.setLocalDescription();
    await gather(pc);
    this.check();
    const code = btoa(
      JSON.stringify([
        'private review',
        this.session.meeting,
        this.organizer,
        route,
        routeSdp(pc.localDescription!.sdp, !!relay),
      ]),
    );
    const signed = await this.session.seal(code);
    this.check();
    const answer = await this.session.deliver(
      !offer,
      'crux-review-1.' + code + '.' + signed,
    );
    if (!offer) {
      if (!answer) throw Error();
      await apply(answer, 'answer');
    }
    const proof = await this.read();
    if (!/^proof\.[a-zA-Z0-9_-]{86}$/.test(proof)) throw Error();
    if (!proofSent) throw Error();
    await proofSent;
    this.check();
    await this.session.verify(...fingerprintsOf(pc), proof.slice(6));
    this.check();
  }

  async read() {
    this.check();
    if (this.reader) throw Error();
    const message =
      this.buffer.shift() ??
      (await new Promise<string>((resolve) => (this.reader = resolve)));
    this.check();
    return message;
  }
  send(value: string) {
    this.check();
    if (this.channel?.readyState !== 'open') throw Error();
    this.channel.send(value);
  }
  finish(result: 'ready' | 'declined') {
    this.send(result);
    this.settled = true;
    // Let the guest receive the result and close first.
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(this.close, 3000);
  }
}
