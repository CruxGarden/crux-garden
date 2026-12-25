import {
  ConnectionState,
  LogLevel,
  Room,
  RoomEvent,
  setLogLevel,
} from 'livekit-client';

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

async function direct(room: Room) {
  // LiveKit's single peer connection carries data even when all media grants
  // are denied. Chromium can report the local address as peer-reflexive.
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
  let selected = false;
  for (const row of stats.values()) {
    if (row.type !== 'transport' || !row.selectedCandidatePairId) continue;
    const pair = stats.get(row.selectedCandidatePairId);
    if (pair?.state !== 'succeeded') return false;
    for (const id of [pair.localCandidateId, pair.remoteCandidateId]) {
      const kind = stats.get(id)?.candidateType;
      if (kind !== 'host' && kind !== 'prflx') return false;
    }
    selected = true;
  }
  return selected;
}

export async function joinCheck(
  url: string,
  ticket: Ticket,
  signal: AbortSignal,
  onLost: () => void,
): Promise<() => void> {
  setLogLevel(LogLevel.silent);
  const room = new Room({
    reconnectPolicy: { nextRetryDelayInMs: () => null },
  });
  const initialEngine = room.engine;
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
  function valid() {
    const local = room.localParticipant;
    const grants = local.permissions;
    return (
      !closed &&
      room.state === ConnectionState.Connected &&
      room.name === ticket.room &&
      local.identity === ticket.identity &&
      grants?.canPublish === false &&
      grants.canPublishData === false &&
      grants.canSubscribe === false &&
      !local.trackPublications.size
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
      !validService(url)
    )
      throw Error();
    signal.addEventListener('abort', close, { once: true });
    room.on(RoomEvent.Disconnected, lost);
    room.on(RoomEvent.Reconnecting, lost);
    room.on(RoomEvent.SignalReconnecting, lost);
    room.on(RoomEvent.TrackSubscribed, lost);
    room.on(RoomEvent.TrackPublished, lost);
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
