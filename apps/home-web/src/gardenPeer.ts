import { selectedRoute } from './connectionCheck';
import type { ContactSession } from './VisitContacts';

// This is a single visit. Neither a Home credential nor a personal device
// grant belongs in an invitation. Exchange descriptions outside Home.
const prefix = 'crux-visit-1.';
const returning = 'crux-return-1.';
// Private messaging clients may wrap pasted codes. Only remove ASCII
// transport whitespace, leaving every signed byte for the owner to check.
export function visitCode(input: string) {
  return input.replace(/[\t\n\f\r ]/g, '');
}
export function isFirstVisit(code: string) {
  return code.startsWith(prefix);
}
export function requiresContact(code: string) {
  return code.startsWith(returning);
}
const lifetime = 5 * 60_000;
export const codeLimit = 64 * 1024;
export const messageLimit = 2000;
const confirmation = 'confirm';
const contactError =
  'Could not verify the saved contact. Check that you both selected each other and exchange new codes.';
const noCandidates =
  'No direct route available. Try another network or browser.';
const noRoute =
  'No working route. Check both Homes are online, then try a new visit on a shared network or with a family relay.';
const candidate = /^a=candidate:/m;
const validText = (text: unknown): text is string =>
  typeof text === 'string' && text.length <= messageLimit && !!text.trim();

function description(
  code: string,
  type: RTCSdpType,
  meeting?: string,
): {
  until: number;
  description: RTCSessionDescriptionInit;
  voiceOnly: boolean;
  callReady: boolean;
  receipts: boolean;
  jam: boolean;
  project: boolean;
  contact?: 'available' | 'return';
} {
  if (!code.startsWith(prefix) || code.length > codeLimit) throw Error();
  const data = JSON.parse(atob(code.slice(prefix.length)));
  if (
    data.type !== type ||
    data.meeting !== meeting ||
    typeof data.sdp !== 'string' ||
    !Number.isSafeInteger(data.until) ||
    data.until <= Date.now() ||
    data.until > Date.now() + lifetime + 60_000 ||
    !data.sdp.startsWith('v=0\r\n') ||
    data.sdp
      .match(/^m=.*/gm)
      ?.map((v: string) => v.split(' ')[0])
      .join() !== 'm=audio,m=video,m=application' ||
    !candidate.test(data.sdp)
  )
    throw Error();
  return {
    until: data.until,
    description: { type, sdp: data.sdp },
    voiceOnly: data.voiceOnly === true,
    callReady: data.callReady === true,
    receipts: data.receipts === true,
    jam: data.jam === 1,
    project: data.project === 1,
    contact:
      data.contact === 'available' || data.contact === 'return'
        ? data.contact
        : undefined,
  };
}

// Address discovery is a per-visit choice, separate from forwarding.
// Only accept a single STUN endpoint entered here by the owner.
export function discoveryServer(address: string): RTCIceServer {
  const parts = /^stun:([a-zA-Z0-9.-]{1,253}):([1-9]\d{0,4})$/.exec(address);
  if (
    !parts ||
    Number(parts[2]) > 65535 ||
    !parts[1]!
      .split('.')
      .every((label) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label))
  )
    throw Error();
  return { urls: [address] };
}

// Bare TURN addresses allow both transports at this exact endpoint.
// Preserve an explicit restriction, especially TLS. No external defaults.
export function relayUrls(address: string): string[] {
  const match =
    /^(turns?):(?:[a-z0-9.-]+|\[[0-9a-f:]+\])(?::(\d{1,5}))?(?:\?transport=(udp|tcp))?$/i.exec(
      address,
    );
  if (!match?.[1] || (match[2] && (+match[2] < 1 || +match[2] > 65535)))
    return [];
  if (match[1].toLowerCase() === 'turns' || match[3]) return [address];
  return [address + '?transport=udp', address + '?transport=tcp'];
}

export function gather(pc: RTCPeerConnection) {
  return new Promise<void>((resolve) => {
    // The code carries a snapshot. Give TURN time to respond, then use the
    // candidates already available even if a relay keeps ICE gathering.
    const timer = window.setTimeout(finish, 6000);
    function finish() {
      window.clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', check);
      resolve();
    }
    function check() {
      if (pc.iceGatheringState === 'complete') finish();
    }
    pc.addEventListener('icegatheringstatechange', check);
    check();
  });
}

// Compare the fingerprints of these two sessions out of band before exposing
// any messaging, media or file controls. This does not create a saved contact.
export function fingerprintsOf(pc: RTCPeerConnection) {
  const ids = [pc.localDescription, pc.remoteDescription].map((desc) => {
    const fingerprints = new Set(
      Array.from(
        desc!.sdp.matchAll(/^a=fingerprint:sha-256 ([A-Fa-f0-9:]+)\r?$/gm),
        (m) => m[1],
      ),
    );
    if (fingerprints.size !== 1) throw Error();
    return [...fingerprints][0]!.toUpperCase();
  });
  return ids as [string, string];
}
async function comparison(ids: string[]) {
  const hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(ids.sort().join(' ')),
  );
  const number = String(new DataView(hash).getUint32(0) % 100000000).padStart(
    8,
    '0',
  );
  return number.slice(0, 4) + ' ' + number.slice(4);
}

export type VisitState =
  | 'meeting'
  | 'preparing'
  | 'invite'
  | 'reply'
  | 'connecting'
  | 'compare'
  | 'waiting'
  | 'connected';
export type VisitEvent =
  | { state: VisitState; value?: string; relayUnavailable?: boolean }
  | {
      state: 'error';
      value: string;
      review?: boolean;
      transportLost?: true;
      noCandidates?: true;
    }
  | { state: 'message'; value: string }
  | { state: 'receipt'; sequence: number };

export class GardenPeer {
  private pc: RTCPeerConnection;
  private readonly requestedRelay: boolean;
  private text: RTCDataChannel;
  readonly calls: RTCDataChannel;
  readonly files: RTCDataChannel;
  jam?: RTCDataChannel;
  private projectLane?: RTCDataChannel;
  get project() {
    return this.projectLane;
  }
  // Only a new visit can negotiate fresh collaboration channels.
  blockBuilder() {
    this.music = this.projects = false;
    this.jam?.close();
    this.projectLane?.close();
  }
  private projects: boolean;
  private music: boolean;
  private local = false;
  private remote = false;
  private closed = false;
  private comparing = false;
  private applyingAnswer = false;
  private digits?: string;
  private expires = Date.now() + lifetime;
  private deadline?: number;
  get deadlineAt() {
    return this.expires;
  }
  private expire() {
    this.fail('The invitation expired. Start a new visit.');
  }
  private setDeadline(until: number) {
    this.expires = Math.min(until, this.expires);
    window.clearTimeout(this.deadline);
    this.deadline = window.setTimeout(
      () => this.expire(),
      Math.max(0, this.expires - Date.now()),
    );
  }
  private connectingTimer?: number;
  private disconnectTimer?: number;
  private emit: (event: VisitEvent) => void;

  constructor(
    emit: (event: VisitEvent) => void,
    relay?: RTCIceServer,
    private status?: (notice: string) => void,
    private contacts?: ContactSession,
    private directOnly = false,
    private discovery = '',
    private relayOnly = false,
    collaboration = false,
    private callReady = false,
  ) {
    this.emit = emit;
    this.music = collaboration && typeof AudioContext !== 'undefined';
    this.projects = collaboration;
    if ((directOnly && relay) || (!directOnly && discovery)) throw Error();
    if (relayOnly && !relay) throw Error();
    this.requestedRelay = !!relay;
    // ICE checks direct paths and, only when opted in locally, a family relay.
    // Never import relay addresses or credentials from someone else's code.
    this.pc = new RTCPeerConnection({
      iceServers: discovery
        ? [discoveryServer(discovery)]
        : relay
          ? [relay]
          : [],
      ...(relayOnly ? { iceTransportPolicy: 'relay' as const } : {}),
      bundlePolicy: 'max-bundle',
    });
    this.text = this.pc.createDataChannel('messages', {
      negotiated: true,
      id: 0,
    });
    this.calls = this.pc.createDataChannel('calls', {
      negotiated: true,
      id: 1,
    });
    this.files = this.pc.createDataChannel('files', {
      negotiated: true,
      id: 2,
    });
    this.setDeadline(this.expires);
    for (const c of [this.text, this.calls, this.files]) {
      c.onopen = () => void this.opened();
      // A channel can close before the browser reports a failed route.
      // Offer a local review only once the signed contact reached comparison.
      c.onclose = () => this.fail(undefined, !!this.digits, true);
      // Chromium reports an abrupt transport shutdown as an SCTP
      // failure before close. Keep malformed messages and refusals final.
      c.onerror = (event) =>
        this.fail(
          undefined,
          !!this.digits,
          (event as RTCErrorEvent).error?.errorDetail === 'sctp-failure',
        );
    }
    this.text.onmessage = ({ data }) => {
      if (
        this.contacts?.selected &&
        typeof data === 'string' &&
        data.startsWith('p:')
      ) {
        if (this.remoteProof || !/^p:[a-zA-Z0-9_-]{86}$/.test(data))
          return this.fail(contactError);
        this.remoteProof = data.slice(2);
        void this.checkProof();
      } else if (data === confirmation && !this.remote) {
        this.remote = true;
        if (this.local) this.connected();
      } else if (this.local && this.remote && typeof data === 'string') {
        this.receiveText(data);
      } else this.fail();
    };
    this.pc.onconnectionstatechange = () => {
      const state = this.pc.connectionState;
      if (state === 'failed' || state === 'closed') {
        if (this.local && this.remote) this.fail(undefined, false, true);
        else this.fail(noRoute);
      } else if (state === 'connected') {
        this.clearInterruption();
      } else if (
        state === 'disconnected' &&
        this.disconnectTimer === undefined
      ) {
        // ICE can switch candidate pairs without another code exchange.
        // A transition through 'connecting' must not extend this deadline.
        this.disconnectTimer = window.setTimeout(
          () =>
            this.fail(
              'Could not reconnect. Start a new visit when both Homes are online.',
              true,
              true,
            ),
          30000,
        );
        this.status?.('Connection interrupted. Trying to reconnect…');
      }
    };
  }
  private clearInterruption() {
    if (this.disconnectTimer === undefined) return;
    window.clearTimeout(this.disconnectTimer);
    this.disconnectTimer = undefined;
    this.status?.('');
  }
  get discoveryResult() {
    if (!this.discovery) return '';
    return /^a=candidate:.* typ srflx\b/m.test(
      this.pc.localDescription?.sdp ?? '',
    )
      ? 'The address helper found a route to try. Only a connected visit confirms it works.'
      : 'The address helper found no additional route. You can still try the code.';
  }
  async route() {
    return selectedRoute(await this.pc.getStats());
  }
  // Offer audio-only answers and camera release only when both Homes
  // understand them. The flag never grants access to any device.
  private voiceOnly = false;
  get supportsVoiceOnly() {
    return this.voiceOnly;
  }
  get supportsCallReady() {
    return this.callReady;
  }
  private remoteProof?: string;
  private signed = false;
  private verifying = false;
  private contactEnabled = false;
  get canSaveContact() {
    return this.contactEnabled && !this.contacts?.selected;
  }
  saveContact(name: string) {
    if (this.closed || !this.local || !this.remote || !this.canSaveContact)
      return;
    void this.contacts?.offer(name, (data) => this.text.send(data));
  }
  private async checkProof() {
    if (!this.signed || this.closed || this.verifying || !this.remoteProof)
      return;
    this.verifying = true;
    try {
      await this.contacts!.verify(...fingerprintsOf(this.pc), this.remoteProof);
      if (!this.closed) await this.showComparison();
    } catch {
      this.fail(contactError);
    }
  }
  private async showComparison() {
    window.clearTimeout(this.connectingTimer);
    this.digits = await comparison(fingerprintsOf(this.pc));
    if (!this.closed) this.emit({ state: 'compare', value: this.digits });
  }
  private async applyCode(code: string, type: RTCSdpType) {
    if (this.contacts?.selected || code.startsWith(returning)) {
      try {
        const [kind, payload, proof, extra] = code.split('.');
        if (
          !this.contacts?.selected ||
          code.length > codeLimit ||
          kind + '.' !== returning ||
          !payload ||
          !proof ||
          extra !== undefined
        )
          throw Error();
        await this.contacts.open(payload, proof);
        if (this.closed) throw Error();
        code = prefix + payload;
      } catch {
        this.fail(contactError);
        throw Error();
      }
    }
    const remote = description(code, type, this.contacts?.meeting);
    if (!!this.contacts?.selected !== (remote.contact === 'return')) {
      this.fail(contactError);
      throw Error();
    }
    if (
      this.directOnly &&
      /^a=candidate:.*\btyp\s+relay\b/im.test(remote.description.sdp!)
    ) {
      this.fail(
        'The other Home offered a relay. Choose Direct only on both Homes and exchange new codes.',
      );
      throw Error();
    }
    if (this.relayOnly) {
      const candidates = remote.description.sdp!.match(/^a=candidate:.*$/gim);
      if (
        !candidates?.length ||
        candidates.some((line) => !/\btyp\s+relay\b/i.test(line))
      )
        throw Error();
    }
    // A late answer must not restart the invitation's five-minute clock.
    if (remote.until < this.expires) this.setDeadline(remote.until);
    this.contactEnabled = !!this.contacts && !!remote.contact;
    this.voiceOnly = remote.voiceOnly;
    this.callReady &&= remote.callReady;
    this.receipts = remote.receipts;
    this.music &&= remote.jam;
    this.projects &&= remote.project;
    await this.pc.setRemoteDescription(remote.description);
  }
  get audio() {
    return this.pc.getTransceivers()[0]!;
  }
  get video() {
    return this.pc.getTransceivers()[1]!;
  }
  private async opened() {
    if (
      this.closed ||
      this.comparing ||
      this.applyingAnswer ||
      [this.text, this.calls, this.files].some((c) => c.readyState !== 'open')
    )
      return;
    const media = this.pc.getTransceivers();
    if (
      media.length !== 2 ||
      this.audio.receiver.track.kind !== 'audio' ||
      this.video.receiver.track.kind !== 'video' ||
      media.some((t) => t.currentDirection !== 'sendrecv')
    )
      return this.fail('This browser cannot negotiate both audio and video.');
    this.comparing = true;
    window.clearTimeout(this.connectingTimer);
    try {
      if (this.contacts?.selected) {
        this.connectingTimer = window.setTimeout(
          () => this.fail(contactError),
          15000,
        );
        this.emit({ state: 'connecting' });
        const proof = await this.contacts.proof(...fingerprintsOf(this.pc));
        if (this.closed) return;
        this.text.send('p:' + proof);
        this.signed = true;
        return void this.checkProof();
      }
      await this.showComparison();
    } catch {
      this.fail(this.contacts?.selected ? contactError : undefined);
    }
  }
  async meet() {
    this.emit({ state: 'meeting' });
    try {
      const offer = await this.contacts!.meet();
      if (!this.closed) await this.start(offer);
    } catch {
      this.fail(
        'Couldn’t meet. Choose each other and try again, or exchange codes privately.',
        true,
      );
    }
  }
  async start(invitation?: string) {
    try {
      if (invitation === undefined) {
        for (const kind of ['audio', 'video'])
          this.pc.addTransceiver(kind, { direction: 'sendrecv' });
      } else {
        await this.applyCode(invitation, 'offer');
        for (const t of this.pc.getTransceivers()) t.direction = 'sendrecv';
      }
      await this.pc.setLocalDescription();
      await gather(this.pc);
      if (this.closed || this.comparing) return;
      const { type, sdp } = this.pc.localDescription!;
      if (!candidate.test(sdp)) return this.fail(noCandidates, true);
      const payload = btoa(
        JSON.stringify({
          type,
          sdp,
          until: this.expires,
          meeting: this.contacts?.meeting,
          voiceOnly: true,
          ...(this.callReady ? { callReady: true } : {}),
          ...(this.music ? { jam: 1 } : {}),
          ...(this.projects ? { project: 1 } : {}),
          contact:
            this.contacts && (invitation === undefined || this.contactEnabled)
              ? this.contacts.selected
                ? 'return'
                : 'available'
              : undefined,
          receipts: invitation === undefined || this.receipts,
        }),
      );
      let value = prefix + payload;
      if (this.contacts?.selected) {
        try {
          value =
            returning + payload + '.' + (await this.contacts.seal(payload));
          if (this.closed) return;
        } catch {
          return this.fail(contactError);
        }
      }
      if (Date.now() >= this.expires) return this.expire();
      if (value.length > codeLimit) throw Error();
      if (this.contacts?.meeting) {
        try {
          const answer = await this.contacts.deliver(
            invitation === undefined,
            value,
          );
          if (this.closed || this.comparing) return;
          if (answer) await this.finish(answer);
          else {
            this.emit({ state: 'connecting' });
            this.connectingTimer = window.setTimeout(
              () => this.fail(noRoute),
              30000,
            );
          }
        } catch {
          this.fail(
            'The invitation could not be exchanged. Try again with a new visit.',
            true,
          );
        }
        return;
      }
      this.emit({
        state: invitation === undefined ? 'invite' : 'reply',
        relayUnavailable:
          this.requestedRelay && !/^a=candidate:.* typ relay\b/m.test(sdp),
        value,
      });
    } catch {
      this.fail(
        invitation === undefined
          ? 'Could not create an invitation.'
          : 'This invitation is invalid or expired. Ask for a new one.',
      );
    }
  }
  async finish(reply: string) {
    if (this.closed || this.connectingTimer !== undefined) return;
    // Allow five minutes to exchange codes, but don't make a caller wait
    // that long for an unreachable address after submitting the reply.
    this.connectingTimer = window.setTimeout(() => this.fail(noRoute), 30000);
    this.emit({ state: 'connecting' });
    try {
      // The data channel events can race the browser's completion of the
      // answer. Check the negotiated media only after both have settled.
      this.applyingAnswer = true;
      await this.applyCode(reply, 'answer');
      this.applyingAnswer = false;
      void this.opened();
    } catch {
      this.fail('This reply is invalid or expired. Start a new visit.');
    }
  }
  cancelConnection() {
    if (this.local && this.remote) return;
    this.fail('Visit cancelled.', true);
  }
  confirm() {
    if (this.closed || this.local || !this.digits) return;
    if (Date.now() >= this.expires) return this.expire();
    try {
      this.text.send(confirmation);
      this.local = true;
      if (this.remote) this.connected();
      else this.emit({ state: 'waiting', value: this.digits });
    } catch {
      this.fail();
    }
  }
  private connected() {
    if (Date.now() >= this.expires) return this.expire();
    clearTimeout(this.deadline);
    // Optional, ordered lane. Never extend the text protocol or involve
    // a microphone, and never require music support to complete a visit.
    if (this.music) {
      try {
        this.jam = this.pc.createDataChannel('jam-v1', {
          negotiated: true,
          id: 3,
        });
      } catch {
        this.jam = undefined;
      }
    }
    if (this.projects) {
      try {
        this.projectLane = this.pc.createDataChannel('project-v1', {
          negotiated: true,
          id: 4,
        });
      } catch {
        this.projectLane = undefined;
      }
    }
    this.emit({ state: 'connected' });
  }
  // One reliable, ordered channel for one visit. Count each direction
  // independently. A receipt confirms arrival at Home, never a human read.
  private receipts = false;
  private sent = 0;
  private received = 0;
  private delivered = 0;
  get lastSent() {
    return this.receipts ? this.sent : undefined;
  }
  private receiveText(data: string) {
    if (this.canSaveContact && data.startsWith('k:')) {
      this.contacts?.receive(data.slice(2));
      return;
    }
    if (this.receipts && data.startsWith('a:')) {
      if (this.delivered >= this.sent || data !== 'a:' + (this.delivered + 1))
        return this.fail();
      this.emit({ state: 'receipt', sequence: ++this.delivered });
      return;
    }
    const prefix = this.receipts ? 'm:' + (this.received + 1) + ':' : 't:';
    if (!data.startsWith(prefix) || data.length > prefix.length + messageLimit)
      return this.fail();
    const value = data.slice(prefix.length);
    if (!validText(value)) return this.fail();
    this.emit({ state: 'message', value });
    if (this.receipts) {
      try {
        this.text.send('a:' + ++this.received);
      } catch {
        this.fail();
      }
    }
  }
  send(text: string) {
    if (
      this.closed ||
      this.disconnectTimer !== undefined ||
      !this.local ||
      !this.remote ||
      !validText(text) ||
      this.text.bufferedAmount > 65536
    )
      return false;
    try {
      const prefix = this.receipts ? 'm:' + (this.sent + 1) + ':' : 't:';
      this.text.send(prefix + text);
      this.sent++;
      return true;
    } catch {
      return false;
    }
  }
  private fail(
    value = 'They left or the connection was lost.',
    review = value === noRoute,
    transportLost = false,
  ) {
    if (this.closed) return;
    this.close();
    if (this.directOnly && value === noRoute)
      value =
        'No direct connection this time. Check both Homes are online. To try a family relay, choose normal settings on both Homes first.';
    this.emit({
      state: 'error',
      value,
      review,
      ...(transportLost && { transportLost: true }),
      ...(value === noCandidates && { noCandidates: true }),
    });
  }
  close() {
    this.closed = true;
    this.jam?.close();
    this.projectLane?.close();
    this.contacts?.close();
    window.clearTimeout(this.connectingTimer);
    clearTimeout(this.deadline);
    this.clearInterruption();
    for (const c of [this.text, this.files, this.calls]) {
      c.onopen = c.onmessage = c.onclose = c.onerror = null;
      c.close();
    }
    this.pc.onconnectionstatechange = null;
    for (const t of this.pc.getTransceivers()) t.sender.track?.stop();
    this.pc.close();
  }
}
