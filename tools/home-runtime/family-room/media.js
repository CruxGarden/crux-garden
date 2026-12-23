import {
  ConnectionState,
  LogLevel,
  Room,
  RoomEvent,
  Track,
  setLogLevel,
} from 'livekit-client';

// The test room has a dedicated bundle. Keep endpoint and participant data
// (including any credentials in signaling errors) out of its console.
setLogLevel(LogLevel.silent);

// A replacement room may still be connecting when the person presses Mute.
// Publish clones so disconnecting either room can never stop the other's
// devices. Apply mic changes synchronously to all copies including pending ones.
const copies = new WeakMap();
const pausedCameras = new WeakSet();

export function setStreamMuted(stream, muted, suspended = false) {
  // Pause the source and every published copy together during control loss.
  // Only the tracks the participant already chose can be resumed.
  for (const source of [stream, ...(copies.get(stream) ?? [])]) {
    for (const track of source.getAudioTracks())
      track.enabled = !muted && !suspended;
    for (const track of source.getVideoTracks()) {
      if (suspended && track.enabled) {
        pausedCameras.add(track);
        track.enabled = false;
      } else if (!suspended && pausedCameras.delete(track)) {
        track.enabled = true;
      }
    }
  }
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
    await room.connect(url, token, {
      rtcConfig: { iceServers: [] },
      autoSubscribe: true,
      maxRetries: 0,
      websocketTimeout: 5000,
      peerConnectionTimeout: 8000,
    });
    if (!connected()) throw new Error();
    await Promise.all(
      local.getTracks().map((track) =>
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
