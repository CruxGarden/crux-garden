// A planned visit between three owner-provisioned TVs. No browser
// contact store or household API. Native code verifies each exchange.
import { useLayoutEffect, useRef, useState } from 'react';
import { GardenPeer, type VisitEvent } from './gardenPeer';
import { RoutePicker, takeRelay, type Family, type Route } from './TvRoute';
import { Playback } from './PeerCall';

declare const __MOBILE_VISIT__: boolean;
const mobile = typeof __MOBILE_VISIT__ !== 'undefined' && __MOBILE_VISIT__;
const participant = mobile ? 'Seat' : 'TV';

type Display = { seat: number; stream: MediaStream };
type View =
  | 'review'
  | 'ringing'
  | 'connecting'
  | 'choose'
  | 'waiting'
  | 'capture'
  | 'ready'
  | 'live'
  | 'handoff'
  | 'paused'
  | 'missed'
  | 'ended';
type Mode = 'audio' | 'video';
type Mic = 'on' | 'muted' | 'lost' | 'retrying' | 'unavailable';
const micStatus: Record<Mic, string> = {
  on: 'Microphone on',
  muted: 'Muted',
  lost: 'Microphone disconnected',
  retrying: 'Checking microphone…',
  unavailable: 'Microphone unavailable',
};
type Camera = 'on' | 'off' | 'lost' | 'retrying' | 'unavailable';
const cameraStatus: Record<Camera, string> = {
  on: 'Camera on',
  off: 'Camera off',
  lost: 'Camera disconnected',
  retrying: 'Checking camera…',
  unavailable: 'Camera unavailable',
};
type Pair = { other: number; gone: number; planned: boolean };
type Member = {
  seat: number;
  peer: GardenPeer;
  nonce?: string;
  roster?: string;
  mode?: Mode;
  ready?: boolean;
};
type Post = (
  body: object,
  signal?: AbortSignal,
) => Promise<{
  code?: unknown;
  verifiedPair?: unknown;
  verifiedGroup?: unknown;
}>;

function room(
  seat: number,
  selected: Family,
  ring: boolean,
  post: Post,
  change: (phase: View, reason?: string) => void,
  play: (tiles: Display[]) => void,
  microphone: (state: Mic) => void,
  setCamera: (state: Camera) => void,
  temporary: boolean,
  paired: (pair: Pair) => void,
) {
  const control = new AbortController();
  const { signal } = control;
  const members: Member[] = [];
  let nonce = crypto.randomUUID();
  const interrupted = new Set<number>();
  let resumed = false;
  let pair: Pair | undefined;
  let departure: { seat: number; proof: string } | undefined;
  let proposal:
    | { sender: Member; gone: number; proof: string; nonce: string }
    | undefined;
  let relay: RTCIceServer | undefined;
  let session = '',
    mode: Mode | undefined,
    local: MediaStream | undefined;
  let state: View = ring ? 'ringing' : 'connecting';
  let timer = window.setTimeout(
    () =>
      state === 'ringing'
        ? fail()
        : leave('The three devices didn’t meet in time. Start again together.'),
    120000,
  );
  function close(stopped?: () => void) {
    if (signal.aborted) return;
    control.abort();
    clearTimeout(timer);
    local?.getTracks().forEach((t) => t.stop());
    members.forEach((m) => m.peer.close());
    // The host can open a new review only after the old native invitation
    // has been torn down. Return Home is available even if cleanup fails.
    void post({ action: 'stop' })
      .then(stopped)
      .catch(() => {});
  }
  function leave(
    reason = 'A participant left or the connection was interrupted. Start a new visit on all three devices.',
  ) {
    if (signal.aborted) return;
    close(state === 'ringing' ? () => change('missed', reason) : undefined);
    play([]);
    change('ended', reason);
  }
  function hangUp() {
    if (signal.aborted) return;
    // A working edge can still tell the other TV to end immediately
    // during a partial outage. Never wait for delivery to release devices.
    for (const { peer } of members) {
      try {
        if (peer.calls.readyState === 'open') peer.calls.send('left');
      } catch {
        // The remote peer also ends on channel closure or pause expiry.
      }
    }
    close();
  }
  // Saved groups and one-time codes share the same short-lived call profile.
  function retryGroup(reason: string) {
    if (mobile)
      return leave(
        'Couldn’t connect all three participants. Check the meeting service and choose the same connection on each device before trying again.',
      );
    return leave(
      reason +
        ' Return Home. Open your saved group and choose Try a relay. For a new code, choose Meet on three TVs, then Try a relay. All three TVs must agree.',
    );
  }
  function fail() {
    if (state === 'ringing')
      return leave(
        'We couldn’t reach both TVs. Ask TVs 2 and 3 to stop waiting, then wait again on the same connection before you ring.',
      );
    if (state === 'connecting' && temporary)
      return retryGroup(
        selected.relay
          ? 'Couldn’t reach all three TVs through the relay.'
          : 'Couldn’t reach all three TVs directly.',
      );
    if (state === 'connecting' && selected.relay)
      return leave(
        'Couldn’t reach all three TVs. Check that everyone chose the same family relay and has a valid pass.',
      );
    if (state === 'connecting')
      return leave(
        'Couldn’t connect all three TVs. Check that everyone chose the same connection and start again together.',
      );
    leave();
  }
  function phase(next: View) {
    state = next;
    change(next);
  }
  function send(value: string) {
    for (const m of members) {
      if (m.peer.calls.readyState !== 'open') throw Error();
      m.peer.calls.send(value);
    }
  }
  function stopMedia() {
    published = false;
    reconnecting = undefined;
    resumed = true;
    local?.getTracks().forEach((track) => track.stop());
    local = undefined;
    mode = undefined;
    play([]);
    microphone('muted');
    clearTimeout(timer);
    nonce = crypto.randomUUID();
    session = 'joining';
    for (const m of members) {
      m.nonce = m.roster = m.mode = undefined;
      m.ready = false;
    }
  }
  // Only the two remaining TVs can still have a common authenticated
  // link. Neither can remove a third TV by sending a roster claim alone.
  function beginHandoff(proof: string) {
    // A shared relay lease revokes all three grants on exit.
    if (
      document.hidden ||
      pair ||
      (selected.relay && (temporary || proof === 'lost'))
    )
      throw Error();
    if (state === 'handoff') return;
    if (!published && state !== 'paused') throw Error();
    stopMedia();
    phase('handoff');
    const timeout = () => leave('The devices couldn’t confirm who stayed.');
    timer = window.setTimeout(() => {
      // One edge can close immediately while the other waits for ICE's
      // 30-second deadline. Give that deadline time to report a real loss.
      // A peer's claim alone never extends the wait or removes a member.
      if (
        proof === 'lost' &&
        (departure || (proposal && interrupted.has(proposal.gone)))
      ) {
        timer = window.setTimeout(timeout, 30000);
      } else timeout();
    }, 15000);
  }
  function matchPair() {
    if (!departure || !proposal) return;
    const [other] = members;
    if (
      other !== proposal.sender ||
      departure.seat !== proposal.gone ||
      departure.proof !== proposal.proof ||
      interrupted.size
    )
      throw Error();
    pair = {
      other: other.seat,
      gone: departure.seat,
      planned: departure.proof !== 'lost',
    };
    paired(pair);
    other.nonce = proposal.nonce;
    advance();
  }
  function removeMember(m: Member, proof: string) {
    beginHandoff(proof);
    if (departure || members.length !== 2 || !members.includes(m))
      throw Error();
    departure = { seat: m.seat, proof };
    members.splice(members.indexOf(m), 1);
    interrupted.delete(m.seat);
    m.peer.close();
    send('pair:' + m.seat + ':' + proof + ':' + nonce);
    matchPair();
  }
  function leaveAlone() {
    if (
      !published ||
      signal.aborted ||
      pair ||
      document.hidden ||
      (temporary && selected.relay)
    )
      return;
    // Stop devices first. The same one-time departure ID must arrive on
    // both links. Allow the recipients to close their links after reading.
    stopMedia();
    phase('handoff');
    leaving = true;
    try {
      send('depart:' + nonce);
      timer = window.setTimeout(() => leave('You left the call.'), 2000);
    } catch {
      leave('You left the call.');
    }
  }
  let leaving = false;
  function pause() {
    if (state === 'paused') return;
    if (!published || document.hidden) throw Error();
    stopMedia();
    phase('paused');
    const timeout = () =>
      leave('The devices couldn’t reconnect. Start a new visit.');
    timer = window.setTimeout(() => {
      // A pause from the healthy guest may have started this clock before
      // our own ICE disconnect. Let the silent leg's independent timeout
      // fire first. A pause alone never proves a departure.
      if (
        !selected.relay &&
        !pair &&
        interrupted.size === 1 &&
        members.some((m) => interrupted.has(m.seat) && !m.nonce)
      ) {
        timer = window.setTimeout(timeout, 15000);
      } else timeout();
    }, 30000);
    send('pause:' + nonce);
  }

  function linkStatus(other: number, down: boolean) {
    if (signal.aborted || leaving || !members.some((m) => m.seat === other))
      return;
    try {
      if (state === 'handoff') {
        // A connection to the proposed survivor must stay healthy. A
        // temporary interruption to the missing TV isn't proof of loss.
        if (down) {
          if (departure || other !== proposal?.gone) throw Error();
          interrupted.add(other);
        } else if (interrupted.delete(other)) throw Error();
        return;
      }
      if (down) {
        interrupted.add(other);
        pause();
      } else if (interrupted.delete(other)) {
        advance();
      }
    } catch {
      fail();
    }
  }

  // Per-link ordering alone cannot tell us whether both links on a TV
  // belong to the same visit. Match the fresh IDs before consent.
  function advance() {
    if (signal.aborted || members.length !== (pair ? 1 : 2)) return;
    if (
      (state === 'connecting' ||
        state === 'paused' ||
        (state === 'handoff' && pair)) &&
      !interrupted.size &&
      session &&
      members.every((m) => m.nonce)
    ) {
      if (session === 'joining') {
        const roster: string[] = [];
        roster[seat] = nonce;
        members.forEach((m) => {
          roster[m.seat] = m.nonce!;
        });
        const ids = roster.filter(Boolean);
        if (new Set(ids).size !== members.length + 1) throw Error();
        session = ids.join('.');
        send(session);
      }
      if (members.some((m) => m.roster && m.roster !== session)) throw Error();
      if (members.every((m) => m.roster === session)) {
        if (state === 'paused' || state === 'handoff') {
          clearTimeout(timer);
          timer = window.setTimeout(
            () => leave('The group didn’t resume in time.'),
            state === 'handoff' ? 30000 : 120000,
          );
        }
        phase('choose');
      }
    }
    if (state === 'waiting' && members.every((m) => m.mode)) {
      phase('capture');
      void capture().catch(() =>
        leave(
          'Couldn’t use the selected devices. Start another visit to try again.',
        ),
      );
    }
    if (state === 'ready' && members.every((m) => m.ready)) {
      phase('live');
      void publish().catch(fail);
    }
  }
  function receive(m: Member, value: unknown) {
    if (signal.aborted) return;
    try {
      if (typeof value !== 'string' || value.length > 112) throw Error();
      if (value === 'left')
        return leave(
          participant + ' ' + (m.seat + 1) + ' ended the visit for everyone.',
        );
      if (leaving || !members.includes(m)) return;
      if (/^depart:[0-9a-f-]{36}$/.test(value))
        return removeMember(m, value.slice(7));
      const claim = /^pair:([0-2]):(lost|[0-9a-f-]{36}):([0-9a-f-]{36})$/.exec(
        value,
      );
      if (claim) {
        const gone = Number(claim[1]);
        if (proposal || gone === seat || gone === m.seat) throw Error();
        beginHandoff(claim[2]!);
        proposal = { sender: m, gone, proof: claim[2]!, nonce: claim[3]! };
        return matchPair();
      }
      if (state === 'handoff' && !pair) {
        // A final camera or pause notice can precede the claim on this
        // ordered channel while the other TV is still detecting the loss.
        if (
          value === 'camera-off' ||
          value === 'camera-on' ||
          /^pause:[0-9a-f-]{36}$/.test(value)
        )
          return;
        throw Error();
      }
      if (/^pause:[0-9a-f-]{36}$/.test(value)) {
        pause();
        if (m.nonce) throw Error();
        m.nonce = value.slice(6);
      } else if (state === 'paused' && !m.nonce) {
        // A camera update sent before this peer heard the pause can cross
        // our notice. Its old media is already disconnected.
        if (value === 'camera-off' || value === 'camera-on') return;
        throw Error();
      } else if (!m.nonce && /^[0-9a-f-]{36}$/.test(value)) m.nonce = value;
      else if (m.nonce && !m.roster && value.length === (pair ? 73 : 110))
        m.roster = value;
      else if (m.roster && !m.mode && (value === 'audio' || value === 'video'))
        m.mode = value;
      else if (m.mode && !m.ready && value === 'ready') m.ready = true;
      else if (
        m.ready &&
        ((m.mode === 'video' && value === 'camera-off') ||
          (m.mode === 'audio' && value === 'camera-on'))
      ) {
        m.mode = value === 'camera-on' ? 'video' : 'audio';
        if (published) play(remoteStreams());
      } else throw Error();
      advance();
    } catch {
      fail();
    }
  }
  // The native helper handles one exchange at a time. All TVs process
  // the same order of links (1–2, 1–3, 2–3) and never reuse an answer.
  async function connectOne(other: number) {
    const host = seat < other;
    let receipt: Promise<void> | undefined;
    async function verified(action: string, code?: string) {
      const result = await post(
        { action, other, ...(action !== 'group-reply' && selected), code },
        signal,
      );
      if (signal.aborted || result.verifiedPair !== true) throw Error();
      if (action === 'group-reply') return '';
      if (typeof result.code !== 'string') throw Error();
      return result.code;
    }
    let resolve!: () => void;
    async function update(e: VisitEvent) {
      if (signal.aborted) return;
      switch (e.state) {
        case 'invite':
          return peer.finish(await verified('group-host', e.value));
        case 'reply':
          receipt = verified('group-reply', e.value).then(() => {});
          return receipt;
        case 'compare':
          if (!host) {
            if (!receipt) throw Error();
            await receipt;
          }
          if (!signal.aborted) peer.confirm();
          return;
        case 'connected':
          return resolve();
        case 'error':
          if (leaving) {
            if (members.every((m) => m.peer.calls.readyState !== 'open'))
              leave('You left the call.');
            return;
          }
          if (
            e.transportLost &&
            !selected.relay &&
            !pair &&
            (published || state === 'paused' || state === 'handoff')
          )
            return removeMember(member, 'lost');
          throw Error();
        case 'message':
          throw Error();
      }
    }
    const peer = new GardenPeer(
      (e) => void update(e).catch(fail),
      relay,
      (notice) => {
        if (notice) linkStatus(other, true);
        // Closing a failed peer also clears its notice. Give the terminal
        // error priority so a closed connection can never lift a pause.
        else
          queueMicrotask(() => {
            if (peer.calls.readyState === 'open') linkStatus(other, false);
          });
      },
      undefined,
      !relay,
      selected.discovery,
      !!relay,
    );
    const member = { seat: other, peer };
    members.push(member);
    peer.calls.onmessage = (e) => receive(member, e.data);
    peer.files.onmessage = fail;
    // If WebRTC setup throws there is no pending link to cancel.
    const linked = new Promise<void>((yes, no) => {
      resolve = yes;
      signal.addEventListener('abort', () => no(Error()), { once: true });
    });
    if (host) void peer.start().catch(fail);
    else
      void verified('group-join')
        .then((code) => peer.start(code))
        .catch(fail);
    await linked;
  }
  async function connect() {
    if (ring) {
      if (seat !== 0) throw Error();
      // Wait for both authenticated receipts before contacting the address
      // helper, taking a relay pass, or preparing either peer connection.
      const result = await post({ action: 'group-ring', ...selected }, signal);
      if (result.verifiedGroup !== true || signal.aborted || document.hidden)
        throw Error();
      phase('connecting');
    }
    try {
      relay = takeRelay(selected.relay);
    } catch {
      if (temporary) return retryGroup('The relay approval expired.');
      return leave(
        'The family relay pass is missing or expired. Ask the owner for a new pass.',
      );
    }
    for (const other of [0, 1, 2]) {
      if (other !== seat) await connectOne(other);
      if (signal.aborted) return;
    }
    session = 'joining';
    send(nonce);
    advance();
  }
  function choose(kind: Mode) {
    if (signal.aborted || state !== 'choose' || document.hidden) return;
    mode = kind;
    phase('waiting');
    try {
      send(kind);
      advance();
    } catch {
      fail();
    }
  }
  async function capture() {
    if (signal.aborted || document.hidden) throw Error();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: mode === 'video',
    });
    if (signal.aborted || document.hidden) {
      stream.getTracks().forEach((t) => t.stop());
      return fail();
    }
    local = stream;
    if (
      stream.getAudioTracks().length !== 1 ||
      stream.getVideoTracks().length !== (mode === 'video' ? 1 : 0)
    )
      throw Error();
    for (const track of stream.getTracks()) {
      if (track.readyState !== 'live') throw Error();
      track.enabled = false;
      watch(track);
    }
    phase('ready');
    send('ready');
    advance();
  }
  let published = false;
  function watch(track: MediaStreamTrack) {
    track.onended = () => {
      if (signal.aborted || !local?.getTracks().includes(track)) return;
      // Device loss during setup still fails closed. Once live, keep
      // listening on the same two authenticated links.
      if (!published) return fail();
      if (track.kind === 'video') {
        stopCamera();
        setCamera('lost');
      } else {
        local.removeTrack(track);
        microphone('lost');
      }
    };
  }
  function stopCamera() {
    if (signal.aborted || !local) return;
    const camera = local.getVideoTracks()[0];
    if (!camera) return;
    camera.stop();
    local.removeTrack(camera);
    try {
      send('camera-off');
    } catch {
      fail();
    }
  }
  let reconnecting: Mode | undefined;
  async function reconnectDevice(kind: Mode) {
    if (
      !published ||
      signal.aborted ||
      document.hidden ||
      reconnecting ||
      !local ||
      local.getTracks().some((track) => track.kind === kind)
    )
      return;
    // The stream belongs to one consent round. A browser may resolve an
    // old permission after the same three TVs have already rejoined.
    const round = local;
    reconnecting = kind;
    const report = kind === 'audio' ? microphone : setCamera;
    report('retrying');
    let capture: MediaStream | undefined;
    try {
      capture = await navigator.mediaDevices.getUserMedia({ [kind]: true });
      const [track] = capture.getTracks();
      if (
        signal.aborted ||
        local !== round ||
        document.hidden ||
        track?.kind !== kind ||
        track.readyState !== 'live' ||
        capture.getTracks().length !== 1
      )
        throw Error();
      // close() must release this device even while the senders switch.
      // Keep the new track silent or black until both links are ready.
      // The other device and its permission are never changed here.
      track.enabled = false;
      round.addTrack(track);
      const results = await Promise.allSettled(
        members.map(({ peer }) => peer[kind].sender.replaceTrack(track)),
      );
      if (
        signal.aborted ||
        local !== round ||
        document.hidden ||
        track.readyState !== 'live' ||
        results.some((result) => result.status === 'rejected')
      )
        throw Error();
      watch(track);
      if (kind === 'audio') {
        microphone('muted');
      } else {
        try {
          send('camera-on');
        } catch {
          // If only one notice got through, the roster no longer agrees.
          return fail();
        }
        track.enabled = true;
        setCamera('on');
      }
    } catch {
      capture?.getTracks().forEach((track) => {
        track.stop();
        round.removeTrack(track);
      });
      if (!signal.aborted && local === round) report('unavailable');
    } finally {
      if (local === round) reconnecting = undefined;
    }
  }
  function remoteStreams() {
    return members.map(({ seat, peer, mode }) => {
      const tracks = [peer.audio.receiver.track];
      if (mode === 'video') tracks.push(peer.video.receiver.track);
      return { seat, stream: new MediaStream(tracks) };
    });
  }
  async function publish() {
    const stream = local!;
    const [audio] = stream.getAudioTracks(),
      [camera] = stream.getVideoTracks();
    await Promise.all(
      members.map(async ({ peer }) => {
        await peer.audio.sender.replaceTrack(audio!);
        if (camera && !signal.aborted)
          await peer.video.sender.replaceTrack(camera);
      }),
    );
    if (signal.aborted) return;
    if (
      document.hidden ||
      stream.getTracks().some((t) => t.readyState !== 'live')
    )
      return fail();
    clearTimeout(timer);
    stream.getTracks().forEach((t) => {
      t.enabled = !resumed || t.kind !== 'audio';
    });
    published = true;
    play(remoteStreams());
  }
  void connect().catch(fail);
  return {
    choose,
    hangUp,
    leaveAlone,
    endForEveryone() {
      hangUp();
      play([]);
      change('ended', 'You ended the call for everyone.');
    },
    reconnectDevice,
    stopCamera,
    mute(muted: boolean) {
      const track = local?.getAudioTracks()[0];
      if (
        !published ||
        !track ||
        track.readyState !== 'live' ||
        signal.aborted ||
        reconnecting === 'audio'
      )
        return;
      track.enabled = !muted;
      microphone(muted ? 'muted' : 'on');
    },
  };
}

export function TvGroup({
  seat,
  temporary,
  incoming,
  reviewAgain,
  post,
  ...options
}: Family & {
  seat: number;
  temporary?: boolean;
  incoming?: Route;
  reviewAgain?: () => void;
  post: Post;
}) {
  const { family, relay, discovery } = options;
  // A phone may have a pass available without choosing to use it.
  const fixedRelay = !!(!mobile && temporary && relay);
  const [route, choose] = useState<Route>(
    fixedRelay ? 'relay' : (incoming ?? 'direct'),
  );
  const [inviting, markInviting] = useState(false);
  const [phase, setPhase] = useState<View>('review');
  const [reason, setReason] = useState('');
  const [tiles, play] = useState<Display[]>([]);
  const [pair, paired] = useState<Pair>();
  const [mic, microphone] = useState<Mic>('on');
  const [camera, video] = useState<Camera>('off');
  const call = useRef<ReturnType<typeof room> | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  function start(ring = false) {
    if (call.current || document.hidden || (temporary && ring)) return;
    markInviting(ring);
    setPhase(ring ? 'ringing' : 'connecting');
    try {
      if ((route === 'lookup' && !discovery) || (route === 'relay' && !relay))
        throw Error();
      call.current = room(
        seat,
        {
          family,
          ...(route === 'lookup' && { discovery }),
          ...(route === 'relay' && { relay }),
        },
        ring,
        post,
        (next, message) => {
          if (
            next === 'missed' &&
            (!call.current || !reviewAgain || document.hidden)
          )
            return;
          if (next === 'paused' || next === 'handoff') video('off');
          if (
            (next === 'ended' || next === 'paused' || next === 'handoff') &&
            document.title === 'Call connected'
          )
            document.title = 'Call paused';
          if (next === 'choose') document.title = 'Call connected';
          setPhase(next);
          setReason(message || '');
        },
        play,
        microphone,
        video,
        !!temporary,
        paired,
      );
    } catch {
      setPhase('ended');
      setReason(
        'Couldn’t use this connection. Check your setup and start a new visit.',
      );
    }
  }
  useLayoutEffect(
    () => () => {
      call.current?.hangUp();
      call.current = null;
    },
    [],
  );
  useLayoutEffect(() => {
    if (!incoming || phase !== 'review') return;
    const expire = window.setTimeout(() => {
      if (call.current) return;
      setReason('This invitation expired. Ask TV 1 to ring again.');
      setPhase('ended');
    }, 40000);
    return () => window.clearTimeout(expire);
  }, [incoming, phase]);
  useLayoutEffect(() => {
    const dialog = panel.current?.closest('dialog');
    dialog
      ?.querySelector<HTMLButtonElement>(
        tiles.length ? '[data-hangup]' : '[data-default]',
      )
      ?.focus();
  }, [phase, tiles.length]);
  if (phase === 'ended' || phase === 'missed')
    return (
      <>
        <div ref={panel} className="tv-group">
          <h2>
            Group visit ended · {participant} {seat + 1}
          </h2>
          <p role="alert">{reason}</p>
        </div>
        {phase === 'missed' && reviewAgain && (
          <button
            onClick={(event) => {
              if (event.isTrusted && !document.hidden) reviewAgain();
            }}
          >
            Review group again
          </button>
        )}{' '}
      </>
    );
  return (
    <div ref={panel} className="tv-group">
      <h2>
        Family call · {participant} {seat + 1}
      </h2>
      {phase === 'review' && (
        <>
          <p>
            <bdi>{family}</bdi> introduces the three{' '}
            {mobile ? 'devices' : 'TVs'} and sees your address.
          </p>
          {!incoming && !fixedRelay && (discovery || relay) && (
            <RoutePicker options={options} route={route} choose={choose} />
          )}
          <p role="status">
            {route === 'relay' ? (
              <>
                Encrypted calls go through <bdi>{relay}</bdi>, which sees your
                address.
              </>
            ) : route === 'lookup' ? (
              <>
                Ask <bdi>{discovery}</bdi> for your public address to try a
                direct call.
              </>
            ) : mobile ? (
              'Calls go directly between devices.'
            ) : (
              'Calls go directly between the TVs.'
            )}
          </p>
          <p>
            {mobile
              ? 'Choose the same connection on all three devices, then tap Start together. Your microphone and camera are off.'
              : fixedRelay
                ? 'Select Start together on all three TVs. Your camera and microphone are off.'
                : temporary
                  ? 'Choose the same connection on all three TVs, then select Start together. Your camera and microphone are off.'
                  : incoming
                    ? 'TV 1 invited TVs 2 and 3. Your microphone and camera are off.'
                    : seat === 0
                      ? 'Ring TVs 2 and 3 if both are waiting on this connection. Otherwise start together.'
                      : 'Choose the same connection on all three TVs.'}{' '}
            {mobile
              ? 'Close visit ends the call for everyone.'
              : 'Back ends the call for everyone.'}
            {!fixedRelay &&
              ' Choose Leave call to let the others decide whether to stay.'}
          </p>
          <div className="visit-choices">
            {seat === 0 && !temporary && (
              <button onClick={() => start(true)}>Ring both TVs</button>
            )}
            <button onClick={() => start()}>Start together</button>
          </div>
        </>
      )}
      {phase === 'ringing' && (
        <p role="status">
          Ringing TVs 2 and 3… Your microphone and camera are off.
        </p>
      )}
      {phase === 'connecting' && (
        <p role="status">
          {inviting
            ? 'Both invitations delivered. Waiting for everyone to join…'
            : mobile
              ? 'Checking all three participants…'
              : 'Checking all three TVs…'}
        </p>
      )}
      {phase === 'handoff' && (
        <p role="status">
          Checking who is still here. Microphone and camera off.
        </p>
      )}
      {phase === 'paused' && (
        <p role="status">
          Call paused. Microphone and camera off. Reconnecting the same{' '}
          {mobile ? 'devices' : 'TVs'}…
        </p>
      )}
      {phase === 'choose' && (
        <>
          <p>
            {pair ? (
              <>
                {participant} {pair.gone + 1}{' '}
                {pair.planned ? 'left' : 'disconnected'}. Continue with{' '}
                {participant} {pair.other + 1} only?
              </>
            ) : mobile ? (
              'All three participants verified.'
            ) : (
              'All three TVs verified.'
            )}{' '}
            {route === 'relay'
              ? 'Using the family relay.'
              : 'Connected directly.'}{' '}
            {mic === 'muted'
              ? 'Choose again to resume. Your microphone will start muted. Share video turns your camera on.'
              : mobile
                ? 'Other participants can hear you and see any video you share.'
                : 'Anyone on the other two TVs can hear you and see any video you share.'}
          </p>
          <button onClick={() => call.current?.choose('audio')}>
            Audio only
          </button>
          <button
            onClick={() => {
              video('on');
              call.current?.choose('video');
            }}
          >
            Share video
          </button>
        </>
      )}
      {phase === 'waiting' && (
        <p role="status">Waiting for everyone to choose…</p>
      )}
      {phase === 'capture' && (
        <p role="status">Check your device permissions.</p>
      )}
      {(phase === 'ready' || (phase === 'live' && !tiles.length)) && (
        <p role="status">
          Waiting for everyone to allow their devices. Nothing is shared yet.
        </p>
      )}
      {phase === 'live' && tiles.length > 0 && (
        <>
          <div className="tv-tiles">
            {tiles.map((tile) => (
              <figure key={tile.seat}>
                <Playback stream={tile.stream} />
                <figcaption>
                  {participant} {tile.seat + 1}
                  {!tile.stream.getVideoTracks().length ? ' · Audio only' : ''}
                </figcaption>
              </figure>
            ))}
          </div>
          <p role="status">
            {micStatus[mic]} · {cameraStatus[camera]}
          </p>
          {mic === 'on' || mic === 'muted' ? (
            <button onClick={() => call.current?.mute(mic === 'on')}>
              {mic === 'muted' ? 'Unmute' : 'Mute'}
            </button>
          ) : (
            <button
              disabled={mic === 'retrying' || camera === 'retrying'}
              onClick={() => void call.current?.reconnectDevice('audio')}
            >
              Reconnect mic
            </button>
          )}
          {camera === 'on' ? (
            <button
              onClick={() => {
                call.current?.stopCamera();
                video('off');
                panel.current
                  ?.querySelector<HTMLButtonElement>('[data-hangup]')
                  ?.focus();
              }}
            >
              Stop video
            </button>
          ) : (
            <button
              disabled={camera === 'retrying' || mic === 'retrying'}
              onClick={() => {
                panel.current
                  ?.querySelector<HTMLButtonElement>('[data-hangup]')
                  ?.focus();
                void call.current?.reconnectDevice('video');
              }}
            >
              {camera === 'off' ? 'Start video' : 'Reconnect camera'}
            </button>
          )}
          {!pair && !fixedRelay && (
            <button onClick={() => call.current?.leaveAlone()}>
              Leave call
            </button>
          )}
          <button data-hangup onClick={() => call.current?.endForEveryone()}>
            End for everyone
          </button>
        </>
      )}
    </div>
  );
}
