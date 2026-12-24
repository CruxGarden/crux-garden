import {
  ConnectionState,
  LocalAudioTrack,
  LocalVideoTrack,
  LogLevel,
  Room,
  RoomEvent,
  Track,
  setLogLevel,
} from 'livekit-client';

// The test room has a dedicated bundle. Keep endpoint and participant data
// (including any credentials in signaling errors) out of its console.
setLogLevel(LogLevel.silent);

// The source feeds direct peers. Each hosted route has its own clone,
// including any replacement being negotiated. Apply each choice to all
// of them synchronously without changing the other choice.
const copies = new WeakMap();

export function setStreamMuted(stream, muted) {
  for (const source of [stream, ...(copies.get(stream) ?? [])])
    for (const track of source.getAudioTracks()) track.enabled = !muted;
}

export function setVideoPaused(stream, paused) {
  for (const source of [stream, ...(copies.get(stream) ?? [])])
    for (const track of source.getVideoTracks()) track.enabled = !paused;
}

export async function receivingRtp(receiver) {
  if (!receiver) return false;
  const stats = await receiver.getStats();
  const { track } = receiver;
  if (track.readyState !== 'live' || track.muted) return false;
  return Array.from(stats.values()).some(
    (row) =>
      row.type === 'inbound-rtp' &&
      row.kind === track.kind &&
      row.packetsReceived > 0 &&
      row.bytesReceived > 0,
  );
}

async function receiving(publication) {
  const track = publication?.track;
  if (!track || !publication.isSubscribed) return false;
  return (
    (await receivingRtp(track.receiver)) &&
    track === publication.track &&
    publication.isSubscribed
  );
}

// Capture and playback belong to the caller. Never attach a second set of
// players while the old room is still audible. Abort a pending join on exit.
export async function connectMedia({
  url,
  token,
  stream,
  signal,
  onChange = () => {},
  onLost = () => {},
}) {
  if (!/^ws:\/\/127\.0\.0\.1:\d{1,5}\/?$/.test(url))
    throw new Error('A local family room is required.');
  signal?.throwIfAborted();
  const mic = stream.getAudioTracks()[0];
  const camera = stream.getVideoTracks()[0];
  if (
    !mic ||
    mic.readyState !== 'live' ||
    (camera && camera.readyState !== 'live')
  )
    throw new Error('Capture has ended.');

  const room = new Room({
    // The coordinator decides whether to join a replacement. An old room
    // must never independently rejoin after a host change or removal.
    reconnectPolicy: { nextRetryDelayInMs: () => null },
    publishDefaults: { dtx: false, simulcast: false, videoCodec: 'vp8' },
  });
  const streams = new Map();
  const local = stream.clone();
  const sessions = copies.get(stream) ?? new Set();
  copies.set(stream, sessions);
  sessions.add(local);
  let closed = false;
  let joined = false;

  function setMuted(muted) {
    if (!closed) setStreamMuted(stream, muted);
  }

  function refresh() {
    if (closed) return;
    streams.clear();
    for (const participant of room.remoteParticipants.values()) {
      const tracks = Array.from(participant.trackPublications.values())
        .filter((pub) => pub.isSubscribed && pub.track)
        .map((pub) => pub.track.mediaStreamTrack);
      if (tracks.length)
        streams.set(participant.identity, new MediaStream(tracks));
    }
    if (joined) onChange();
  }

  const connected = () => !closed && room.state === ConnectionState.Connected;
  async function ready(expected) {
    if (!connected() || room.remoteParticipants.size !== expected.length)
      return false;
    const checks = [];
    for (const { id, video } of expected) {
      const peer = room.remoteParticipants.get(id);
      if (!peer || peer.trackPublications.size !== (video ? 2 : 1))
        return false;
      checks.push(peer.getTrackPublication(Track.Source.Microphone));
      if (video) checks.push(peer.getTrackPublication(Track.Source.Camera));
    }
    // A peer can leave during getStats. The next roster update will retry.
    const results = await Promise.all(checks.map(receiving)).catch(() => []);
    return (
      connected() &&
      results.length === checks.length &&
      results.every(Boolean) &&
      room.remoteParticipants.size === expected.length &&
      expected.every(({ id }) => streams.has(id))
    );
  }

  function release() {
    closed = true;
    signal?.removeEventListener('abort', close);
    sessions.delete(local);
    local.getTracks().forEach((track) => track.stop());
    streams.clear();
    room.removeAllListeners();
  }

  async function close() {
    if (closed) return;
    release();
    await room.disconnect();
  }

  room.on(RoomEvent.TrackSubscribed, refresh);
  room.on(RoomEvent.TrackUnsubscribed, refresh);
  room.on(RoomEvent.ParticipantDisconnected, refresh);
  room.on(RoomEvent.Disconnected, () => {
    if (closed) return;
    release();
    if (joined) onLost();
  });
  signal?.addEventListener('abort', close, { once: true });

  try {
    // LiveKit initializes enabled from isMuted asynchronously. Seed the
    // wrapper before initialization so a disabled clone stays disabled
    // throughout the handshake, even before it has a sender.
    const tracks = local.getTracks().map((track) => {
      const wrapper =
        track.kind === 'audio'
          ? new LocalAudioTrack(track)
          : new LocalVideoTrack(track);
      wrapper.isMuted = !track.enabled;
      return wrapper;
    });
    await room.connect(url, token, {
      rtcConfig: { iceServers: [] },
      autoSubscribe: true,
      maxRetries: 0,
      websocketTimeout: 5000,
      peerConnectionTimeout: 8000,
    });
    if (!connected()) throw new Error();
    // Publish the usual continuous tracks (silence or black frames when
    // disabled). Account for any new choices made during the handshake.
    for (const track of tracks) {
      track.isMuted = false;
      track.mediaStreamTrack.enabled =
        track.kind === 'audio' ? mic.enabled : camera.enabled;
    }
    await Promise.all(
      tracks.map((track) =>
        room.localParticipant.publishTrack(track, {
          source:
            track.kind === 'audio'
              ? Track.Source.Microphone
              : Track.Source.Camera,
        }),
      ),
    );
    if (!connected()) throw new Error();
    refresh();
    joined = true;
    return { streams, ready, close, setMuted };
  } catch {
    await close();
    throw new Error('Could not join the family room.');
  }
}
