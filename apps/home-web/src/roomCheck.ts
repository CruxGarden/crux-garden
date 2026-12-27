import {
  ConnectionState,
  Track,
  LocalAudioTrack,
  LocalVideoTrack,
  LogLevel,
  Room,
  RoomEvent,
  setLogLevel,
} from 'livekit-client';

import { switchSenders } from './groupMesh';
import type { Media, ReplaceSource } from './serviceReview';
type Forward = Media & {
  seat: number;
  roster?: string[];
  prepare: (
    publish: () => Promise<void>,
    unpublish: () => Promise<void>,
    replace: ReplaceSource,
  ) => void;
};
type Ticket = { room: string; sid: string; identity: string; token: string };

// Only use the configured service. LiveKit Cloud endpoints enable automatic
// region discovery, which would take this check outside the agreed route.
function validService(url: string) {
  if (
    !/^wss?:\/\/(?:\[[a-fA-F\d:]+\]|[a-zA-Z\d.-]+)(?::[1-9]\d{0,4})?\/?$/.test(
      url,
    )
  )
    return false;
  const endpoint = new URL(url);
  return (
    !/(^|\.)livekit\.(cloud|run|io)\.?$/.test(endpoint.hostname) &&
    (endpoint.protocol === 'wss:' ||
      /^ws:\/\/127\.0\.0\.1:\d{1,5}\/?$/.test(url))
  );
}

// Chromium can recheck the selected ICE pair even during the first sample.
// Wait only on the same connected transport. Admission still requires a
// succeeded direct pair before any room check completes or media is sent.
const verified = new WeakMap<object, string>();

async function direct(
  room: Room,
  retry?: { publisher: object; path: string; attempts: number },
): Promise<boolean> {
  const manager = room.engine?.pcManager;
  if (!manager || manager.subscriber) return false;
  const pc = manager.publisher;
  const stats = await pc.getStats();
  if (
    !stats ||
    pc.getConnectionState() !== 'connected' ||
    !['connected', 'completed'].includes(pc.getICEConnectionState())
  )
    return false;
  let path: string | undefined;
  let checking = false;
  for (const row of stats.values()) {
    if (row.type !== 'transport' || !row.selectedCandidatePairId) continue;
    if (path) return false;
    const pair = stats.get(row.selectedCandidatePairId);
    if (!pair || !pair.localCandidateId || !pair.remoteCandidateId)
      return false;
    const local = stats.get(pair.localCandidateId)?.candidateType;
    const remote = stats.get(pair.remoteCandidateId)?.candidateType;
    for (const kind of [local, remote])
      if (kind !== 'host' && kind !== 'prflx') return false;
    path = JSON.stringify([
      row.selectedCandidatePairId,
      pair.localCandidateId,
      pair.remoteCandidateId,
      local,
      remote,
    ]);
    checking = pair.state === 'in-progress';
    if (!checking && pair.state !== 'succeeded') return false;
  }
  if (!path || (retry && (retry.publisher !== pc || retry.path !== path)))
    return false;
  if (checking) {
    const attempts = retry?.attempts ?? 0;
    const prior = verified.get(pc);
    if (attempts >= 5 || (prior !== undefined && prior !== path)) return false;
    await new Promise((resolve) => setTimeout(resolve, 50));
    return direct(room, { publisher: pc, path, attempts: attempts + 1 });
  }
  verified.set(pc, path);
  return true;
}

export async function joinCheck(
  url: string,
  ticket: Ticket,
  signal: AbortSignal,
  onLost: () => void,
  media?: Forward,
): Promise<() => void> {
  setLogLevel(LogLevel.silent);
  const room = new Room({
    publishDefaults: { dtx: false, simulcast: false, videoCodec: 'vp8' },
    reconnectPolicy: { nextRetryDelayInMs: () => null },
  });
  const initialEngine = room.engine;
  const roster = media?.roster;
  const sessions = new Map<string, string>();
  const required = (seat: number) =>
    media?.video[seat]
      ? [Track.Source.Microphone, Track.Source.Camera]
      : [Track.Source.Microphone];
  // Seed mute before LiveKit initializes the wrappers. Use the original
  // disabled capture so mute and camera withdrawal never leave a clone live.
  const tracks = media?.stream.getTracks().map((t) => {
    const track =
      t.kind === 'audio' ? new LocalAudioTrack(t) : new LocalVideoTrack(t);
    track.isMuted = true;
    return track;
  });
  let joined = false;
  let closed = false;
  let timer: number;
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    signal.removeEventListener('abort', close);
    void room.dispose().catch(() => {});
  }
  function lost() {
    if (closed) return;
    close();
    if (joined) onLost();
  }
  function allowed() {
    if (
      !roster ||
      !media ||
      roster.length !== media.video.length ||
      roster[media.seat] !== ticket.identity ||
      new Set(roster).size !== roster.length
    )
      return false;
    const grants = room.localParticipant.permissions;
    const sources = required(media.seat);
    if (
      !grants?.canPublish ||
      !grants.canSubscribe ||
      grants.canPublishData ||
      grants.canPublishSources.length !== sources.length ||
      !sources.every((s) =>
        grants.canPublishSources.includes(Track.sourceToProto(s)),
      )
    )
      return false;
    for (const peer of room.remoteParticipants.values()) {
      const seat = roster.indexOf(peer.identity);
      if (
        seat === -1 ||
        seat === media.seat ||
        !peer.sid ||
        (sessions.has(peer.identity) &&
          sessions.get(peer.identity) !== peer.sid)
      )
        return false;
      sessions.set(peer.identity, peer.sid);
    }
    return true;
  }
  function valid() {
    const local = room.localParticipant;
    const grants = local.permissions;
    return (
      !closed &&
      room.state === ConnectionState.Connected &&
      room.name === ticket.room &&
      local.identity === ticket.identity &&
      (media
        ? allowed()
        : grants?.canPublish === false &&
          grants.canPublishData === false &&
          grants.canSubscribe === false &&
          !local.trackPublications.size)
    );
  }
  async function monitor() {
    if (closed) return;
    if (!(await direct(room).catch(() => false)) || !valid()) return lost();
    timer = window.setTimeout(monitor, 1000);
  }
  try {
    if (
      signal.aborted ||
      !ticket.token ||
      !ticket.sid ||
      !ticket.room ||
      !ticket.identity ||
      (media &&
        (!roster ||
          roster.length !== media.video.length ||
          roster[media.seat] !== ticket.identity)) ||
      !validService(url)
    )
      throw Error();
    signal.addEventListener('abort', close, { once: true });
    room.on(RoomEvent.Disconnected, lost);
    room.on(RoomEvent.Reconnecting, lost);
    room.on(RoomEvent.SignalReconnecting, lost);
    if (media && roster && tracks) {
      const seen = new Set<string>();
      room.on(RoomEvent.ParticipantDisconnected, lost);
      room.on(RoomEvent.ParticipantConnected, (peer) => {
        if (!roster.includes(peer.identity)) lost();
      });
      room.on(RoomEvent.TrackPublished, (pub, peer) => {
        const index = roster.indexOf(peer.identity);
        const key = peer.identity + ':' + pub.source;
        if (
          index < 0 ||
          index === media.seat ||
          seen.has(key) ||
          !required(index).includes(pub.source) ||
          pub.kind !== (pub.source === Track.Source.Camera ? 'video' : 'audio')
        )
          return lost();
        seen.add(key);
        pub.setSubscribed(true);
      });
      room.on(RoomEvent.TrackUnsubscribed, (track) => {
        if (track.kind === 'audio') lost();
      });
      room.on(RoomEvent.ParticipantPermissionsChanged, () => {
        if (joined && !valid()) lost();
      });
      media.prepare(
        async () => {
          const local = room.localParticipant;
          // The server can see every seat before its participant updates
          // reach the first browser. Wait within the shared connection deadline.
          while (
            !closed &&
            valid() &&
            room.remoteParticipants.size < roster.length - 1
          )
            await new Promise((resolve) => setTimeout(resolve, 100));
          if (
            !valid() ||
            !(await direct(room)) ||
            closed ||
            room.remoteParticipants.size !== roster.length - 1
          )
            throw Error();
          local.setTrackSubscriptionPermissions(
            false,
            Array.from(room.remoteParticipants.values(), (peer) => ({
              participantSid: peer.sid,
              allowAll: true,
            })),
          );
          for (const track of tracks) {
            if (
              closed ||
              track.mediaStreamTrack.enabled ||
              track.mediaStreamTrack.readyState !== 'live'
            )
              throw Error();
            track.isMuted = false;
            await local.publishTrack(track, {
              source:
                track.kind === 'audio'
                  ? Track.Source.Microphone
                  : Track.Source.Camera,
            });
          }
          // Do not enable capture merely because the server accepted a
          // publication. Require actual inbound packets on each chosen track.
          while (!closed && valid()) {
            const streams = new Map<number, MediaStream>();
            for (const [seat, id] of roster.entries()) {
              if (seat === media.seat) continue;
              const peer = room.remoteParticipants.get(id);
              const received: MediaStreamTrack[] = [];
              for (const source of required(seat)) {
                const publication = peer?.getTrackPublication(source);
                const track = publication?.track;
                if (!track?.receiver || !publication?.isSubscribed) continue;
                const stats = await track.receiver.getStats();
                if (
                  !closed &&
                  !track.mediaStreamTrack.muted &&
                  track.mediaStreamTrack.readyState === 'live' &&
                  Array.from(stats.values()).some(
                    (row) =>
                      row.type === 'inbound-rtp' &&
                      row.kind === track.kind &&
                      row.bytesReceived > 0 &&
                      row.packetsReceived > 0,
                  )
                )
                  received.push(track.mediaStreamTrack);
              }
              if (received.length === required(seat).length)
                streams.set(seat, new MediaStream(received));
            }
            if (
              streams.size === roster.length - 1 &&
              (await direct(room)) &&
              valid()
            ) {
              for (const [seat, stream] of streams) media.remote(seat, stream);
              return;
            }
            await new Promise((resolve) => setTimeout(resolve, 120));
          }
          throw Error();
        },
        async () => {
          const camera = tracks.find((track) => track.kind === 'video');
          if (camera && !closed)
            await room.localParticipant.unpublishTrack(camera);
        },
        async (from, to, cameraStopped) => {
          if (
            !valid() ||
            !joined ||
            !(await direct(room).catch(() => false)) ||
            !valid()
          )
            return false;
          // LiveKit's LocalTrack.replaceTrack can re-enable a muted source.
          // Swap the existing sender directly, without republishing or giving
          // the service any new tracks. Keep the original SDK capture disabled.
          const track = tracks.find((t) => t.kind === from.kind);
          if (!track || track.mediaStreamTrack.enabled) return false;
          const sender = track.sender;
          const changed = await switchSenders(
            [sender],
            from,
            to,
            signal,
            lost,
            cameraStopped,
          );
          return changed && valid() && sender === track.sender;
        },
      );
    } else {
      room.on(RoomEvent.TrackSubscribed, lost);
      room.on(RoomEvent.TrackPublished, lost);
    }
    timer = window.setTimeout(close, 12000);
    await room.connect(url, ticket.token, {
      autoSubscribe: false,
      maxRetries: 0,
      rtcConfig: { iceServers: [] },
      websocketTimeout: 4000,
      peerConnectionTimeout: 6000,
    });
    if (
      (await room.getSid()) !== ticket.sid ||
      !(await direct(room)) ||
      !valid()
    )
      throw Error();
    clearTimeout(timer);
    joined = true;
    timer = window.setTimeout(monitor, 1000);
    return close;
  } catch {
    close();
    // 2.26 builds an offer before the WebSocket opens. If that fails, Room
    // replaces its still-closed engine without closing the provisional PC.
    if (initialEngine.isClosed && initialEngine.pcManager)
      await initialEngine.cleanupPeerConnections().catch(() => {});
    // SDK failures may contain the signaling URL or a credential.
    throw Error('Could not verify the call service.');
  }
}
