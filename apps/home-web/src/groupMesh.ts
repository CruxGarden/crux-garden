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
  const local = stream.getTracks();
  const setupTime = 25000;
  const expires = Date.now() + setupTime;
  const deadline = window.setTimeout(fail, setupTime);
  function close() {
    if (signal.aborted) return;
    stop.abort();
    window.clearTimeout(deadline);
    window.clearTimeout(poll);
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
      const arrived = await Promise.all(tracks.map(receiving));
      if (!pending()) return;
      if (arrived.every(Boolean)) {
        window.clearTimeout(deadline);
        for (const [from, { receivers }] of links) {
          remote(
            from,
            new MediaStream(Array.from(receivers.values(), (r) => r.track)),
          );
          if (signal.aborted) return;
        }
        live = true;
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
      const pc = new RTCPeerConnection(
        relay
          ? { iceServers: [relay], iceTransportPolicy: 'relay' }
          : { iceServers: [] },
      );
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
      pc.addTrack(mic);
      // Only the lower seat creates the offer. The answerer's addTrack
      // reuses the matching transceiver when the offer arrives.
      if (seat < to) {
        if (camera)
          pc.addTransceiver(camera, {
            direction: incomingVideo ? 'sendrecv' : 'sendonly',
          });
        else if (incomingVideo)
          pc.addTransceiver('video', { direction: 'recvonly' });
        void describe(to, link).catch(fail);
      } else if (camera) pc.addTrack(camera);
    }
    void check().catch(fail);
  } catch {
    fail();
  }
  return { receive, close };
}
