import { connectGroupMesh } from './groupMesh';
import { DirectMove, type MoveView } from './directMove';
import { ServiceMove } from './serviceMove';
import { HostReview } from './hostReview';

import type { Route, ServiceReview } from './serviceReview';

export type CallView = {
  service?: { url: string; host: number };
  move?: MoveView;
  moveResult?: 'stayed' | 'moved' | 'recovered' | 'second';
  other?: HostReview;
  switching?: ReturnType<ServiceMove['view']>;
  round: symbol;
  phase: 'invite' | 'waiting' | 'permission' | 'connecting' | 'live';
  video: boolean;
  accepted?: number;
  local?: MediaStream;
  tvMic?: boolean;
  tvCamera?: boolean;
  remote: Map<number, MediaStream>;
  cameraOff: Set<number>;
};
type Session = CallView & {
  id: string;
  route?: Route;
  forward?: ServiceReview;
  moving?: DirectMove;
  change?: ServiceMove;
  secondId?: string;
  sequence: number;
  recovery?: { pending: Map<number, string>; timer: number };
  choices: Map<number, boolean>;
  prepared: Set<number>;
  arrived: Set<number>;
  mesh?: ReturnType<typeof connectGroupMesh>;
  pendingTracks?: MediaStreamTrack[];
  releaseMic?: () => void;
  releaseCamera?: () => void;
  deadline?: number;
  expires?: number;
};
type Send = (seat: number, frame: unknown[]) => void;

const stop = (stream?: MediaStream) =>
  stream?.getTracks().forEach((t) => t.stop());

// Control travels only over the live, authenticated chat links. The
// organizer identifies guests by their link and introduces each pair.
// Capture, SDP exchange and media use three separate barriers.
export class GroupCalls {
  readonly hostReview: HostReview;
  private current?: Session;
  private closed = false;
  constructor(
    private seat: number,
    private size: number,
    private relay: RTCIceServer | undefined,
    private send: Send,
    private update: (view: CallView | undefined, notice: string) => void,
  ) {
    this.hostReview = new HostReview(
      seat,
      size,
      send,
      () => !this.closed && !this.current,
      relay,
    );
  }
  // A local confirmation cannot transfer to the next call in this chat.
  matches(round: symbol | undefined) {
    return !this.closed && this.current?.round === round;
  }
  // A TV request cannot choose a family service, or follow a new invitation.
  canRequestTV(round: symbol | undefined) {
    if (!this.matches(round) || this.relay || document.hidden) return false;
    const s = this.current;
    return s
      ? this.seat !== 0 && s.phase === 'invite' && !s.route
      : this.seat === 0;
  }
  // Delayed remote commands only apply to the original live capture.
  ownsCapture(round: symbol, local: MediaStream) {
    const s = this.current;
    return this.matches(round) && s?.phase === 'live' && s.local === local;
  }
  private show(s: Session) {
    if (this.current === s)
      this.update(
        {
          move: s.moving?.view(),
          other: s.other,
          switching: s.change?.view(),
          moveResult: s.moveResult,
          round: s.round,
          service: s.route && { host: s.route.host, url: s.route.url },
          phase: s.phase,
          video: s.video,
          accepted: this.seat === 0 ? s.choices.size : undefined,
          local: s.local,
          tvMic: !!s.releaseMic,
          tvCamera: !!s.releaseCamera,
          remote: new Map(s.remote),
          cameraOff: new Set(s.cameraOff),
        },
        '',
      );
  }
  private everyone(s: Session, kind: string, ...data: unknown[]) {
    for (let to = 1; to < this.size && s === this.current; to++)
      this.send(to, [s.id, kind, ...data]);
  }
  private visibilityChanged = () => {
    if (this.current) this.active(this.current);
  };
  // A sleeping browser can receive a queued approval before the timer
  // runs. Recheck the wall clock before touching a device or another peer.
  private active(s: Session) {
    if (this.current !== s) return false;
    if (
      document.hidden &&
      (s.phase === 'permission' || s.phase === 'connecting')
    ) {
      this.end(
        'Home was hidden before the call connected. You can still chat.',
      );
      return false;
    }
    if (s.expires === undefined || Date.now() < s.expires) return true;
    this.end('Call timed out. You can still chat.');
    return false;
  }
  private timeout(s: Session, ms: number) {
    s.expires = Date.now() + ms;
    window.clearTimeout(s.deadline);
    s.deadline = window.setTimeout(() => {
      if (this.current === s) this.end('Call timed out. You can still chat.');
    }, ms);
  }
  private create(id: string, video: boolean, route?: Route) {
    // A fresh device vote can carry only a previously checked route.
    // Close the check and discard all of its earlier decisions.
    this.hostReview.endForCall();
    const s: Session = {
      sequence: 0,
      round: Symbol(),
      route,
      id,
      video,
      phase: 'invite',
      choices: new Map(),
      prepared: new Set(),
      arrived: new Set(),
      remote: new Map(),
      cameraOff: new Set(),
    };
    this.current = s;
    this.timeout(s, 60000);
    this.show(s);
    return s;
  }
  // Only a user action can start a round or supply this Home's choice.
  private checkedRoute(review: string, video: boolean) {
    const view = this.hostReview.snapshot();
    if (this.relay || view?.id !== review || (video && !view.video)) return;
    return this.hostReview.service?.route();
  }
  invite(video: boolean, review?: string) {
    if (this.closed || this.current || this.seat !== 0) return;
    const route =
      review === undefined ? undefined : this.checkedRoute(review, video);
    if (review !== undefined && !route) return;
    const s = this.create(crypto.randomUUID(), video, route);
    s.choices.set(0, video);
    s.phase = 'waiting';
    this.show(s);
    if (route) this.everyone(s, 'inviteForward', video, review);
    else this.everyone(s, 'invite', video);
    return this.matches(s.round) ? s.round : undefined;
  }
  answer(video: boolean, forwarded = false) {
    const s = this.current;
    if (
      !s ||
      !this.active(s) ||
      !this.seat ||
      s.phase !== 'invite' ||
      !!s.route !== forwarded ||
      (video && !s.video)
    )
      return;
    s.choices.set(this.seat, video);
    s.phase = 'waiting';
    this.show(s);
    this.send(0, [s.id, 'accept', video]);
    return this.matches(s.round) ? s.round : undefined;
  }
  private async capture(s: Session) {
    if (!this.active(s)) return;
    const video = s.choices.get(this.seat);
    if (s.phase !== 'waiting' || video === undefined || document.hidden)
      return this.end();
    s.phase = 'permission';
    document.addEventListener('visibilitychange', this.visibilityChanged);
    this.timeout(s, 45000);
    this.show(s);
    try {
      if (s.route) {
        const approved = await s.route.current().catch(() => false);
        if (!this.active(s)) return;
        if (!approved)
          return this.end(
            'Family service settings changed or are unavailable. Check the room again.',
          );
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: video
          ? {
              width: { ideal: 640 },
              height: { ideal: 360 },
              frameRate: { ideal: 15, max: 24 },
            }
          : false,
      });
      if (!this.active(s)) return stop(stream);
      s.local = stream;
      if (
        stream.getAudioTracks().length !== 1 ||
        stream.getVideoTracks().length !== Number(video)
      )
        return this.end();
      // Negotiate with silence and black frames. Only publish the original
      // enabled devices when every Home confirms its chosen paths and RTP.
      s.pendingTracks = stream.getTracks().filter((track) => track.enabled);
      for (const track of stream.getTracks()) {
        if (track.readyState !== 'live') return this.end();
        track.enabled = false;
        this.watch(s, track);
      }
      s.phase = 'connecting';
      this.show(s);
      if (this.seat) this.send(0, [s.id, 'prepared']);
      else this.prepared(s, 0);
    } catch {
      if (this.current === s)
        this.end('Couldn’t open the selected devices. You can still chat.');
    }
  }
  private watch(s: Session, track: MediaStreamTrack) {
    track.onended = () => {
      if (this.current !== s || !s.local?.getTracks().includes(track)) return;
      if (track.kind === 'video' && s.phase === 'live') this.stopCamera();
      else this.end('A device disconnected. The call ended.');
    };
  }
  private prepared(s: Session, seat: number) {
    if (s.prepared.has(seat)) return;
    s.prepared.add(seat);
    if (s.prepared.size !== this.size) return;
    const choices = Array.from(
      { length: this.size },
      (_, i) => s.choices.get(i)!,
    );
    this.everyone(s, 'begin', choices);
    this.connect(s, choices);
  }
  private connect(s: Session, choices: boolean[]) {
    if (
      !this.active(s) ||
      !s.local ||
      s.phase !== 'connecting' ||
      s.mesh ||
      s.forward
    )
      return;
    this.timeout(s, 30000);
    try {
      if (s.route) {
        choices.forEach((v, i) => s.choices.set(i, v));
        const room = s.route.connect(
          s.id,
          {
            stream: s.local,
            video: choices,
            remote: (from, stream) => {
              if (this.active(s)) {
                s.remote.set(from, stream);
                this.show(s);
              }
            },
            arrived: () => {
              if (this.active(s)) this.arrived(s, this.seat);
            },
            lost: (controlExpired) => {
              if (!s.secondId) this.serviceLost(s, controlExpired);
            },
          },
          () => this.active(s),
        );
        if (this.current === s) s.forward = room;
        else room.close();
        return;
      }
      const mesh = connectGroupMesh({
        seat: this.seat,
        video: choices,
        stream: s.local,
        relay: this.relay,
        send: (to, desc) => {
          if (!this.active(s)) return;
          if (this.seat) this.send(0, [s.id, 'signal', to, desc]);
          else this.send(to, [s.id, 'signal', 0, desc]);
        },
        remote: (from, stream) => {
          if (this.active(s)) {
            s.remote.set(from, stream);
            this.show(s);
          }
        },
        ready: () => {
          if (!this.active(s)) return;
          this.arrived(s, this.seat);
        },
        lost: () => {
          if (this.current === s)
            this.end('The call lost a connection. You can still chat.');
        },
      });
      if (this.current === s) s.mesh = mesh;
      else mesh.close();
    } catch {
      if (this.current === s) this.end();
    }
  }
  // A camera must stay available until every receiver has had its first
  // packet. Otherwise stopping it on a faster Home can strand a slower one.
  private arrived(s: Session, seat: number) {
    if (
      (!s.mesh && !s.forward) ||
      s.phase !== 'connecting' ||
      s.arrived.has(seat)
    )
      return;
    s.arrived.add(seat);
    if (this.seat) this.send(0, [s.id, 'arrived']);
    else if (s.arrived.size === this.size) {
      this.everyone(s, 'live');
      this.live(s);
    }
  }
  private live(s: Session) {
    if (s.phase !== 'connecting' || !s.arrived.has(this.seat)) return;
    if (!this.active(s)) return;
    if (
      !s.pendingTracks ||
      s.pendingTracks.some((t) => t.readyState !== 'live')
    )
      return this.end('A device disconnected. The call ended.');
    document.removeEventListener('visibilitychange', this.visibilityChanged);
    window.clearTimeout(s.deadline);
    s.expires = undefined;
    if (s.forward && !s.forward.live()) return this.end();
    s.phase = 'live';
    this.prepareSecond(s);
    for (const track of s.pendingTracks) track.enabled = true;
    s.pendingTracks = undefined;
    this.show(s);
  }
  private serviceLost(s: Session, controlExpired: boolean) {
    if (this.current !== s || !s.route) return;
    if (!controlExpired && (s.moving?.armedForCommit || s.change?.switching))
      return;
    if (!controlExpired && s.moving?.serviceLost()) {
      // The independent backup stays silent until all reply.
      stop(s.local);
      return;
    }
    this.end(
      'Family service disconnected. Chat stays open. The organizer can invite everyone again.',
    );
  }
  private prepareSecond(s: Session) {
    if (!s.route || this.relay) return;
    s.other = new HostReview(
      this.seat,
      this.size,
      (to, frame) => {
        if (this.current === s) this.send(to, [s.id, 'other', frame]);
      },
      () =>
        this.current === s &&
        !!s.forward &&
        !s.moving &&
        !s.releaseCamera &&
        !s.releaseMic,
      undefined,
      { host: s.route.host, url: s.route.url, video: s.video },
    );
  }
  suggestService(round: symbol, review: string) {
    const s = this.current;
    if (!s || s.round !== round || this.seat || document.hidden) return;
    const id = crypto.randomUUID();
    if (this.offerService(s, review, id))
      this.everyone(s, 'suggest-service', review, id);
  }
  answerService(id: string, approve: boolean, camera = false) {
    const change = this.current?.change;
    if (change?.id !== id) return;
    if (approve) void change.approve(camera);
    else change.cancel();
  }
  private offerService(s: Session, review: string, id: string) {
    const other = s.other;
    if (
      !other ||
      !s.route ||
      s.phase !== 'live' ||
      !s.forward ||
      s.change ||
      s.moving ||
      !s.local ||
      s.releaseMic ||
      s.releaseCamera ||
      document.hidden ||
      other.snapshot()?.id !== review ||
      id === s.id ||
      id === review ||
      !/^[a-f0-9-]{36}$/.test(id)
    )
      return false;
    const route = other.service?.route();
    if (!route || route.url === s.route.url || route.host === s.route.host)
      return false;
    const [microphone] = s.local.getAudioTracks();
    if (microphone?.readyState !== 'live') return false;
    s.moveResult = undefined;
    const change: ServiceMove = new ServiceMove(id, {
      video: other.snapshot()?.video === true,
      camera: s.local.getVideoTracks()[0],
      allowed: (i) => s.choices.get(i) === true && !s.cameraOff.has(i),
      seat: this.seat,
      size: this.size,
      route,
      microphone,
      send: (to, action) => {
        if (this.current === s)
          this.send(to, [s.id, 'service-vote', id, action]);
      },
      current: () =>
        this.current === s &&
        s.change === change &&
        other.snapshot()?.id === review,
      show: () => this.show(s),
      cancel: () => {
        if (s.change !== change) return;
        s.change = undefined;
        s.moveResult = 'stayed';
        this.show(s);
      },
      end: (controlExpired = false) => {
        if (this.current !== s) return;
        if (s.secondId === id) this.serviceLost(s, controlExpired);
        else this.end('The new service disconnected. You can still chat.');
      },
      commit: (room, stream, remote, cameras) => {
        if (this.current !== s || s.change !== change) return room.close();
        const enabled = microphone.enabled;
        microphone.enabled = false;
        stop(s.local);
        const old = s.forward;
        s.change = undefined;
        s.secondId = id;
        s.route = route;
        s.forward = room;
        s.local = stream;
        s.remote = remote;
        s.round = Symbol();
        s.video = cameras.some(Boolean);
        cameras.forEach((v, seat) => s.choices.set(seat, v));
        s.moveResult = 'second';
        s.other = undefined;
        other.close();
        old?.close();
        if (this.current !== s) return;
        for (const track of stream.getTracks()) {
          if (track.readyState !== 'live') return this.end();
          this.watch(s, track);
          track.enabled = track.kind === 'video' || enabled;
        }
        this.show(s);
      },
    });
    s.change = change;
    change.start();
    return s.change === change;
  }
  suggestDirect(round: symbol, video = false, backup = false) {
    const s = this.current;
    if (
      !s ||
      s.round !== round ||
      this.seat ||
      document.hidden ||
      s.releaseMic ||
      s.releaseCamera
    )
      return;
    this.propose(s, s.sequence + 1, video, backup);
  }
  answerMove(
    round: symbol,
    sequence: number,
    choice: 'stay' | 'microphone' | 'camera',
  ) {
    const s = this.current;
    if (!s || s.round !== round || s.sequence !== sequence) return;
    if (choice === 'stay') s.moving?.cancel();
    else s.moving?.agree(choice === 'camera');
  }
  private propose(
    s: Session,
    sequence: number,
    video: boolean,
    backup: boolean,
  ) {
    if (
      (backup && video) ||
      this.relay ||
      !s.forward ||
      s.phase !== 'live' ||
      !s.local ||
      s.moving ||
      s.change ||
      sequence !== s.sequence + 1
    )
      return;
    const allowed = (i: number) =>
      s.choices.get(i) === true && !s.cameraOff.has(i);
    const camera = s.local.getVideoTracks()[0];
    if (
      !this.seat &&
      video &&
      (!allowed(0) || !camera?.enabled || camera.readyState !== 'live')
    )
      return;
    s.other?.endForCall();
    s.sequence = sequence;
    s.moveResult = undefined;
    const [microphone] = s.local.getAudioTracks();
    const send = (to: number, data: unknown[]) => {
      if (this.current === s)
        this.send(to, [
          s.id,
          backup ? 'backup-audio' : video ? 'direct-video' : 'direct-audio',
          sequence,
          data,
        ]);
    };
    if (
      !microphone ||
      s.releaseMic ||
      s.releaseCamera ||
      (video && !allowed(0))
    ) {
      s.moveResult = 'stayed';
      this.show(s);
      if (this.seat) send(0, ['stop']);
      return;
    }
    const move = new DirectMove(sequence, {
      seat: this.seat,
      size: this.size,
      microphone,
      camera,
      allowed,
      video,
      backup,
      send,
      show: () => this.show(s),
      cancelled: () => {
        if (s.moving !== move) return;
        s.moving = undefined;
        s.moveResult = 'stayed';
        this.show(s);
      },
      failed: () => {
        if (this.current === s)
          this.end('The call lost a connection. You can still chat.');
      },
      commit: (mesh, stream, remote, cameras) => {
        if (this.current !== s || s.moving !== move) return;
        const next = stream.getAudioTracks()[0]!;
        const enabled = microphone.enabled;
        microphone.enabled = false;
        if (camera) camera.enabled = false;
        stop(s.local);
        const previous = s.forward;
        s.forward = undefined;
        s.other?.close();
        s.other = undefined;
        s.route = undefined;
        s.moving = undefined;
        s.moveResult = backup ? 'recovered' : 'moved';
        s.round = Symbol();
        s.mesh = mesh;
        s.local = stream;
        s.remote = remote;
        s.video = video;
        cameras.forEach((v, i) => s.choices.set(i, v));
        previous?.close();
        if (this.current !== s) return;
        for (const track of stream.getTracks()) this.watch(s, track);
        next.enabled = enabled;
        const picture = stream.getVideoTracks()[0];
        if (picture) picture.enabled = true;
        if (backup) this.watchRecovery(s);
        this.show(s);
      },
    });
    s.moving = move;
    move.start();
  }
  // The service used to check chat liveness. After recovery each Home
  // must still be able to deliver a hangup, even if media keeps flowing.
  private watchRecovery(s: Session) {
    const pending = new Map<number, string>();
    const probe = () => {
      if (!this.active(s) || pending.size) return;
      this.timeout(s, 5000);
      for (let peer = 0; peer < this.size; peer++) {
        if (peer !== this.seat && (!this.seat || !peer))
          pending.set(peer, crypto.randomUUID());
      }
      for (const [peer, challenge] of pending) {
        if (this.current !== s) return;
        this.send(peer, [s.id, 'recovery-ping', s.sequence, challenge]);
      }
    };
    s.recovery = { pending, timer: window.setInterval(probe, 1000) };
    probe();
  }
  // No guest can relay control commands or select a sender identity.
  receive(from: number, frame: unknown) {
    if (this.closed || !Array.isArray(frame) || frame.length > 4) return;
    const [id, kind, arg, desc] = frame;
    if (
      kind === 'host-review' ||
      kind === 'host-upload' ||
      kind === 'host-service'
    )
      return this.hostReview.receive(from, frame);
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) return;
    const s = this.current;
    if (!s) {
      if (
        this.seat &&
        from === 0 &&
        kind === 'inviteForward' &&
        typeof arg === 'boolean' &&
        typeof desc === 'string' &&
        desc !== id
      ) {
        const route = this.checkedRoute(desc, arg);
        if (route) this.create(id, arg, route);
        else this.send(0, [id, 'end']);
        return;
      }
      if (
        this.seat &&
        from === 0 &&
        kind === 'invite' &&
        typeof arg === 'boolean'
      )
        this.create(id, arg);
      return;
    }
    if (s.id !== id || !this.active(s)) return;
    if (
      s.recovery &&
      arg === s.sequence &&
      (this.seat
        ? from === 0
        : Number.isInteger(from) && from > 0 && from < this.size) &&
      typeof desc === 'string' &&
      desc.length === 36
    ) {
      if (kind === 'recovery-ping')
        return this.send(from, [id, 'recovery-pong', arg, desc]);
      if (kind === 'recovery-pong' && s.recovery.pending.get(from) === desc) {
        s.recovery.pending.delete(from);
        return;
      }
    }
    // A second service never receives frames from the previous room.
    if (
      this.seat
        ? from === 0
        : Number.isInteger(from) && from > 0 && from < this.size
    ) {
      if (kind === 'other' && Array.isArray(arg) && arg.length === 4) {
        if (arg[1] === 'call-service') {
          if (s.secondId && arg[0] === s.secondId)
            s.forward?.receive(from, arg[2], arg[3]);
          else if (s.change && arg[0] === s.change.id)
            s.change.control(from, arg[2], arg[3]);
        } else if (!s.change) s.other?.receive(from, arg);
        return;
      }
      if (
        kind === 'suggest-service' &&
        this.seat &&
        typeof arg === 'string' &&
        typeof desc === 'string'
      ) {
        if (!this.offerService(s, arg, desc))
          this.send(0, [id, 'service-vote', desc, 'stop']);
        return;
      }
      if (kind === 'service-vote' && s.change && arg === s.change.id)
        return s.change.receive(from, desc);
    }
    if (
      !s.secondId &&
      kind === 'call-service' &&
      (this.seat === 0 ? from > 0 && from < this.size : from === 0)
    )
      return s.forward?.receive(from, arg, desc);
    if (
      (kind === 'direct-audio' ||
        kind === 'direct-video' ||
        kind === 'backup-audio') &&
      s.phase === 'live' &&
      s.forward &&
      Number.isSafeInteger(arg)
    ) {
      const video = kind === 'direct-video';
      const backup = kind === 'backup-audio';
      if (this.seat && from === 0 && Array.isArray(desc) && desc[0] === 'ask')
        return this.propose(s, arg, video, backup);
      if (
        arg === s.sequence &&
        s.moving?.video === video &&
        s.moving.backup === backup
      )
        s.moving.receive(from, desc);
      return;
    }
    if (kind === 'end') return this.end('Group call ended.', this.seat === 0);
    if (!this.seat) {
      if (from <= 0 || from >= this.size) return;
      if (
        kind === 'accept' &&
        s.phase === 'waiting' &&
        typeof arg === 'boolean' &&
        (!arg || s.video) &&
        !s.choices.has(from)
      ) {
        s.choices.set(from, arg);
        this.show(s);
        if (s.choices.size === this.size) {
          this.everyone(s, 'capture');
          void this.capture(s);
        }
        return;
      }
      if (
        kind === 'prepared' &&
        (s.phase === 'permission' || s.phase === 'connecting')
      )
        return this.prepared(s, from);
      if (kind === 'arrived') return this.arrived(s, from);
      if (kind === 'off' && (s.mesh || s.forward)) {
        this.everyone(s, 'off', from);
        s.cameraOff.add(from);
        return this.show(s);
      }
    } else if (from === 0) {
      if (kind === 'live') return this.live(s);
      if (kind === 'capture' && s.phase === 'waiting')
        return void this.capture(s);
      if (
        kind === 'begin' &&
        Array.isArray(arg) &&
        arg.length === this.size &&
        arg.every((x) => typeof x === 'boolean' && (!x || s.video)) &&
        arg[this.seat] === s.choices.get(this.seat) &&
        arg[0] === s.video
      )
        return this.connect(s, arg);
      if (
        kind === 'off' &&
        (s.mesh || s.forward) &&
        Number.isInteger(arg) &&
        arg >= 0 &&
        arg < this.size &&
        arg !== this.seat // Only this Home can declare its own capture stopped.
      ) {
        s.cameraOff.add(arg);
        return this.show(s);
      }
    }
    if (
      kind === 'signal' &&
      s.mesh &&
      Number.isInteger(arg) &&
      arg >= 0 &&
      arg < this.size
    ) {
      if (this.seat) {
        if (from === 0 && arg !== this.seat) s.mesh.receive(arg, desc);
      } else if (arg === 0) s.mesh.receive(from, desc);
      else if (arg !== from) this.send(arg, [id, 'signal', from, desc]);
    }
  }
  // The computer mic stays in the original stream, disabled even after
  // revocation. A fresh private click is required to enable it again.
  async useTVMic(
    round: symbol,
    local: MediaStream,
    track: MediaStreamTrack,
    signal: AbortSignal,
  ): Promise<boolean> {
    const s = this.current;
    const transport = s?.mesh ?? s?.forward;
    const [mic] = local.getAudioTracks();
    if (
      !s ||
      !transport ||
      s.moving ||
      s.change ||
      s.other?.snapshot() ||
      s.releaseMic ||
      signal.aborted ||
      document.hidden ||
      !this.ownsCapture(round, local) ||
      mic?.readyState !== 'live' ||
      track === mic ||
      track.kind !== 'audio' ||
      track.readyState !== 'live' ||
      Array.from(s.remote.values()).some((stream) =>
        stream.getTracks().includes(track),
      )
    )
      return false;

    let installed = false;
    let revoked = false;
    const restore = async () => {
      if (s !== this.current) return;
      const restored = await transport.replaceTrack(track, mic);
      if (s !== this.current) return;
      if (!restored || local.getAudioTracks()[0] !== mic)
        return this.end('Couldn’t restore the microphone. The call ended.');
      s.releaseMic = undefined;
      this.show(s);
    };
    const release = () => {
      if (revoked) return;
      revoked = true;
      track.enabled = false;
      mic.enabled = false;
      signal.removeEventListener('abort', release);
      track.removeEventListener('ended', release);
      if (installed) void restore();
    };
    s.releaseMic = release;
    signal.addEventListener('abort', release);
    track.addEventListener('ended', release);
    mic.enabled = false;
    track.enabled = false;
    this.show(s);
    const replaced = await transport.replaceTrack(mic, track);
    if (
      !replaced ||
      revoked ||
      document.hidden ||
      !this.ownsCapture(round, local) ||
      local.getAudioTracks()[0] !== mic ||
      mic.readyState !== 'live' ||
      track.readyState !== 'live'
    ) {
      release();
      await restore();
      return false;
    }
    installed = true;
    track.enabled = true;
    return true;
  }
  toggleMic() {
    const s = this.current;
    const mic = s?.local?.getAudioTracks()[0];
    if (s?.phase !== 'live' || !mic || s.releaseMic) return;
    mic.enabled = !mic.enabled;
    this.show(s);
  }
  // A TV can replace only the camera this household already approved.
  // Retain the stopped track in local for identity, never as a fallback.
  async useTVCamera(
    round: symbol,
    local: MediaStream,
    track: MediaStreamTrack,
    signal: AbortSignal,
  ): Promise<boolean> {
    const s = this.current;
    const transport = s?.mesh ?? s?.forward;
    const [camera] = local.getVideoTracks();
    if (
      !s ||
      !transport ||
      s.moving ||
      s.change ||
      s.other?.snapshot() ||
      s.releaseCamera ||
      signal.aborted ||
      document.hidden ||
      !this.ownsCapture(round, local) ||
      !s.choices.get(this.seat) ||
      s.cameraOff.has(this.seat) ||
      !camera?.enabled ||
      camera.readyState !== 'live' ||
      track === camera ||
      track.kind !== 'video' ||
      track.readyState !== 'live' ||
      Array.from(s.remote.values()).some((stream) =>
        stream.getTracks().includes(track),
      )
    )
      return false;

    const stopped = new AbortController();
    const release = () => {
      track.enabled = false;
      track.stop();
      stopped.abort();
      s.releaseCamera = undefined;
    };
    const off = () => {
      if (s === this.current && s.releaseCamera === release) this.stopCamera();
    };
    s.releaseCamera = release;
    signal.addEventListener('abort', off, { signal: stopped.signal });
    track.addEventListener('ended', off, { signal: stopped.signal });
    track.enabled = false;
    camera.enabled = false;
    camera.onended = null;
    camera.stop();
    this.show(s);
    const replaced = await transport.replaceTrack(
      camera,
      track,
      stopped.signal,
    );
    if (
      !replaced ||
      stopped.signal.aborted ||
      document.hidden ||
      !this.ownsCapture(round, local) ||
      local.getVideoTracks()[0] !== camera ||
      track.readyState !== 'live'
    ) {
      off();
      return false;
    }
    track.enabled = true;
    return true;
  }
  stopCamera() {
    const s = this.current;
    const camera = s?.local?.getVideoTracks()[0];
    if (
      !s ||
      s.phase !== 'live' ||
      (!camera && !s.releaseCamera) ||
      s.cameraOff.has(this.seat)
    )
      return;
    if (s.moving?.video) s.moving.cancel();
    if (s.change?.video) s.change.cancel();
    if (this.current !== s) return;
    s.releaseCamera?.();
    if (camera) {
      camera.onended = null;
      camera.stop();
    }
    s.forward?.cameraOff();
    s.cameraOff.add(this.seat);
    this.show(s);
    if (this.seat) this.send(0, [s.id, 'off']);
    else this.everyone(s, 'off', 0);
  }
  end(message = 'Group call ended.', notify = true) {
    const s = this.current;
    if (!s) return;
    this.current = undefined;
    window.clearInterval(s.recovery?.timer);
    s.moving?.close();
    s.change?.close();
    s.other?.close();
    s.releaseMic?.();
    s.releaseCamera?.();
    document.removeEventListener('visibilitychange', this.visibilityChanged);
    window.clearTimeout(s.deadline);
    stop(s.local);
    s.mesh?.close();
    s.forward?.close();
    if (this.closed) return;
    this.update(undefined, message);
    if (notify) {
      if (this.seat) this.send(0, [s.id, 'end']);
      else
        for (let to = 1; to < this.size && !this.closed; to++)
          this.send(to, [s.id, 'end']);
    }
  }
  close() {
    this.closed = true;
    this.hostReview.close();
    this.relay = undefined;
    this.end('', false);
  }
}
