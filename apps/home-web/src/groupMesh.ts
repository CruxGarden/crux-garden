import { codeLimit, gather } from './gardenPeer';

type GroupMedia = {
  seat: number;
  video: boolean[];
  stream: MediaStream;
  relay?: RTCIceServer;
  send: (to: number, desc: RTCSessionDescriptionInit) => void;
  remote: (seat: number, stream: MediaStream) => void;
  ready: () => void;
  lost: () => void;
};

type Link = {
  pc: RTCPeerConnection;
  receivers: Map<string, RTCRtpReceiver>;
  microphone?: RTCRtpSender;
  camera?: RTCRtpSender;
  sent: boolean;
  received: boolean;
};

// Check both ends before sending or applying SDP. A call may only use the
// agreed route and one microphone plus the camera directions for this pair.
function description(
  desc: RTCSessionDescriptionInit,
  type: 'offer' | 'answer',
  senderVideo: boolean,
  receiverVideo: boolean,
  relay: boolean,
) {
  const sdp = desc?.sdp;
  if (
    desc?.type !== type ||
    typeof sdp !== 'string' ||
    sdp.length > codeLimit ||
    !sdp.startsWith('v=0\r\n')
  )
    throw Error();
  const candidates = sdp.match(/^a=candidate:.*$/gm);
  if (
    !candidates?.length ||
    candidates.some((line) => {
      const fields = line.split(/\s+/);
      return fields[6] !== 'typ' || fields[7] !== (relay ? 'relay' : 'host');
    })
  )
    throw Error();
  const sections = sdp.split(/^m=/m).slice(1);
  const expected = ['sendrecv'];
  if (senderVideo || receiverVideo)
    expected.push(
      senderVideo ? (receiverVideo ? 'sendrecv' : 'sendonly') : 'recvonly',
    );
  if (
    sections.length !== expected.length ||
    sections.some(
      (section, i) =>
        !section.startsWith(i === 0 ? 'audio ' : 'video ') ||
        section
          .match(/^a=(?:sendrecv|sendonly|recvonly|inactive)$/gm)
          ?.join() !==
          'a=' + expected[i],
    )
  )
    throw Error();
  return { type, sdp };
}

// A track event only announces negotiation. A muted mic and a disabled
// camera still send silence and black frames, so test RTP, not volume.
async function receiving(receiver: RTCRtpReceiver) {
  const stats = await receiver.getStats();
  const { track } = receiver;
  return (
    track.readyState === 'live' &&
    Array.from(stats.values()).some(
      (row) =>
        row.type === 'inbound-rtp' &&
        row.kind === track.kind &&
        row.packetsReceived > 0 &&
        row.bytesReceived > 0,
    )
  );
}

// Descriptions restrict the offered paths. Verify what the browser actually
// selected on both ends of the bundled transport without retaining addresses.
export async function selectedPath(pc: RTCPeerConnection, relay: boolean) {
  const stats = await pc.getStats();
  let selected = false;
  for (const row of stats.values()) {
    if (row.type !== 'transport' || !row.selectedCandidatePairId) continue;
    const pair = stats.get(row.selectedCandidatePairId);
    const local = stats.get(pair?.localCandidateId)?.candidateType;
    const remote = stats.get(pair?.remoteCandidateId)?.candidateType;
    if (!local || !remote) return false;
    const expected = relay ? 'relay' : 'host';
    if (local !== expected || remote !== expected) throw Error();
    selected = true;
  }
  return selected;
}

// One fixed roster, one offer and answer per pair. No data channel, relay
// discovery or renegotiation. The caller owns consent and local capture.
export function connectGroupMesh({
  seat,
  video,
  stream,
  relay,
  send,
  remote,
  ready,
  lost,
}: GroupMedia) {
  const cameras = [...video];
  const stop = new AbortController();
  const { signal } = stop;
  const links = new Map<number, Link>();
  let live = false;
  let poll: number | undefined;
  let watchdog: number | undefined;
  const local = stream.getTracks();
  const setupTime = 25000;
  const expires = Date.now() + setupTime;
  const deadline = window.setTimeout(fail, setupTime);
  function close() {
    if (signal.aborted) return;
    stop.abort();
    window.clearTimeout(deadline);
    window.clearTimeout(poll);
    window.clearTimeout(watchdog);
    for (const { pc, receivers } of links.values()) {
      pc.close();
      for (const { track } of receivers.values()) track.stop();
    }
    links.clear();
  }
  function fail() {
    if (signal.aborted) return;
    close();
    lost();
  }
  function watch(track: MediaStreamTrack) {
    track.addEventListener(
      'ended',
      () => {
        if (!live || track.kind === 'audio') fail();
      },
      { signal },
    );
  }

  // stop() changes readyState without firing ended. Check capture again
  // after each wait, including when a background tab resumes late.
  function pending() {
    if (signal.aborted) return false;
    if (Date.now() >= expires || local.some((t) => t.readyState !== 'live')) {
      fail();
      return false;
    }
    return true;
  }
  function paths() {
    return Promise.all(
      Array.from(links.values(), ({ pc }) => selectedPath(pc, !!relay)),
    );
  }
  // ICE can nominate a new path even without renegotiation. Stop the call
  // on changed or unverifiable routes. The separate chat stays available.
  async function monitor() {
    if (signal.aborted) return;
    watchdog = window.setTimeout(fail, 5000);
    const verified = await paths();
    window.clearTimeout(watchdog);
    if (signal.aborted) return;
    if (!verified.every(Boolean)) return fail();
    poll = window.setTimeout(() => void monitor().catch(fail), 2000);
  }
  async function check() {
    if (!pending()) return;
    const waiting = Array.from(links).some(
      ([from, { pc, receivers, sent, received }]) =>
        !sent ||
        !received ||
        pc.connectionState !== 'connected' ||
        !receivers.has('audio') ||
        receivers.has('video') !== cameras[from],
    );
    if (!waiting) {
      const tracks = Array.from(links.values()).flatMap(({ receivers }) => [
        ...receivers.values(),
      ]);
      const [verified, arrived] = await Promise.all([
        paths(),
        Promise.all(tracks.map(receiving)),
      ]);
      if (!pending()) return;
      if (verified.every(Boolean) && arrived.every(Boolean)) {
        window.clearTimeout(deadline);
        for (const [from, { receivers }] of links) {
          remote(
            from,
            new MediaStream(Array.from(receivers.values(), (r) => r.track)),
          );
          if (signal.aborted) return;
        }
        live = true;
        poll = window.setTimeout(() => void monitor().catch(fail), 2000);
        ready();
        return;
      }
    }
    poll = window.setTimeout(() => void check().catch(fail), 150);
  }

  async function describe(to: number, link: Link) {
    const { pc } = link;
    await pc.setLocalDescription();
    if (!pending()) return;
    await gather(pc);
    if (!pending()) return;
    const desc = description(
      pc.localDescription!,
      seat < to ? 'offer' : 'answer',
      cameras[seat]!,
      cameras[to]!,
      !!relay,
    );
    link.sent = true;
    await send(to, desc);
  }
  async function apply(from: number, desc: RTCSessionDescriptionInit) {
    if (!pending()) return;
    const link = links.get(from);
    const offerer = seat < from;
    if (!link || link.received || (offerer && !link.sent)) throw Error();
    link.received = true;
    await link.pc.setRemoteDescription(
      description(
        desc,
        offerer ? 'answer' : 'offer',
        cameras[from]!,
        cameras[seat]!,
        !!relay,
      ),
    );
    if (!offerer && pending()) await describe(from, link);
  }
  function receive(from: number, desc: RTCSessionDescriptionInit) {
    void apply(from, desc).catch(fail);
  }

  try {
    const [mic, ...otherMics] = stream.getAudioTracks();
    const [camera, ...otherCameras] = stream.getVideoTracks();
    if (
      cameras.length < 3 ||
      cameras.length > 8 ||
      !Number.isInteger(seat) ||
      cameras.some((flag) => typeof flag !== 'boolean') ||
      !mic ||
      otherMics.length ||
      mic.readyState !== 'live' ||
      !!camera !== cameras[seat] ||
      otherCameras.length ||
      (camera && camera.readyState !== 'live')
    )
      throw Error();
    watch(mic);
    if (camera) watch(camera);
    for (const [to, incomingVideo] of cameras.entries()) {
      if (to === seat) continue;
      // One transport per pair. Separate audio and video gathering can
      // exhaust the organizer's family pass on multi-interface computers
      // before the second guest receives a usable relay candidate.
      const pc = new RTCPeerConnection({
        bundlePolicy: 'max-bundle',
        iceServers: relay ? [relay] : [],
        iceTransportPolicy: relay ? 'relay' : 'all',
      });
      const link: Link = {
        pc,
        receivers: new Map(),
        sent: false,
        received: false,
      };
      links.set(to, link);
      const interruption = () => {
        const ended = ['disconnected', 'failed', 'closed'];
        if (
          ended.includes(pc.connectionState) ||
          ended.includes(pc.iceConnectionState)
        )
          fail();
      };
      pc.addEventListener('connectionstatechange', interruption, { signal });
      pc.addEventListener('iceconnectionstatechange', interruption, { signal });
      pc.addEventListener(
        'track',
        ({ receiver, track }) => {
          if (
            link.receivers.has(track.kind) ||
            (track.kind !== 'audio' &&
              !(track.kind === 'video' && incomingVideo))
          ) {
            track.stop();
            return fail();
          }
          link.receivers.set(track.kind, receiver);
          watch(track);
        },
        { signal },
      );
      link.microphone = pc.addTrack(mic);
      // Only the lower seat creates the offer. The answerer's addTrack
      // reuses the matching transceiver when the offer arrives.
      if (seat < to) {
        if (camera)
          link.camera = pc.addTransceiver(camera, {
            direction: incomingVideo ? 'sendrecv' : 'sendonly',
          }).sender;
        else if (incomingVideo)
          pc.addTransceiver('video', { direction: 'recvonly' });
        void describe(to, link).catch(fail);
      } else if (camera) link.camera = pc.addTrack(camera);
    }
    void check().catch(fail);
  } catch {
    fail();
  }
  // No new track may transmit until every peer has switched. Microphone
  // restoration must wait for all pending replacements. A camera withdrawal
  // stops both sources permanently, so a late sender can only attach an ended track.
  async function replaceTrack(
    from: MediaStreamTrack,
    to: MediaStreamTrack,
    cameraStopped?: AbortSignal,
  ) {
    if (!live || links.size !== cameras.length - 1) return false;
    const senders = Array.from(links.values(), (link) =>
      to.kind === 'video' ? link.camera : link.microphone,
    );
    return switchSenders(senders, from, to, signal, fail, cameraStopped);
  }
  return { receive, close, replaceTrack };
}

// Both direct and forwarded calls keep each existing sender. Neither source
// may send until the caller has rechecked the local permission and device.
export async function switchSenders(
  senders: (RTCRtpSender | undefined)[],
  from: MediaStreamTrack,
  to: MediaStreamTrack,
  signal: AbortSignal,
  fail: () => void,
  cameraStopped?: AbortSignal,
) {
  if (
    signal.aborted ||
    cameraStopped?.aborted ||
    from.kind !== to.kind ||
    !senders.length ||
    from.enabled ||
    to.enabled ||
    to.readyState !== 'live'
  )
    return false;
  return new Promise<boolean>((resolve) => {
    const closed = () => finish(false);
    const timer = window.setTimeout(cameraStopped ? closed : fail, 4000);
    function finish(ok: boolean) {
      window.clearTimeout(timer);
      signal.removeEventListener('abort', closed);
      cameraStopped?.removeEventListener('abort', closed);
      resolve(ok);
    }
    signal.addEventListener('abort', closed);
    cameraStopped?.addEventListener('abort', closed);
    const changes = senders.map(async (sender) => {
      if (!sender) throw Error();
      if (sender.track === to) return; // Already restored on a failed peer.
      if (sender.track !== from) throw Error();
      await sender.replaceTrack(to);
      if (sender.track !== to) throw Error();
    });
    const switched = cameraStopped
      ? Promise.all(changes).then(
          () => true,
          () => false,
        )
      : Promise.allSettled(changes).then((results) =>
          results.every((result) => result.status === 'fulfilled'),
        );
    void switched.then((ok) =>
      finish(
        ok &&
          senders.every((sender) => sender?.track === to) &&
          to.readyState === 'live',
      ),
    );
  });
}
