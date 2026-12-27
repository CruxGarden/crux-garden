import { receivingRtp, setStreamMuted } from './media.js';

// One coordinator epoch, one fixed roster. Each pair exchanges exactly one
// complete offer and answer. Route changes always get new connections.
function gathered(pc, signal) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve, reject) => {
    function finish() {
      if (!signal.aborted && pc.iceGatheringState !== 'complete') return;
      signal.removeEventListener('abort', finish);
      pc.removeEventListener('icegatheringstatechange', finish);
      if (signal.aborted) reject(signal.reason);
      else resolve();
    }
    signal.addEventListener('abort', finish);
    pc.addEventListener('icegatheringstatechange', finish);
    finish();
  });
}

export function connectDirect({
  id,
  stream,
  expected,
  onChange = () => {},
  onLost = () => {},
  onShare,
  signal,
  send,
}) {
  signal?.throwIfAborted();
  const mic = stream.getAudioTracks()[0];
  const camera = stream.getVideoTracks()[0];
  if (
    !mic ||
    mic.readyState !== 'live' ||
    (camera && camera.readyState !== 'live')
  )
    throw new Error('Capture has ended.');
  const stop = new AbortController();
  const peers = new Map();
  const streams = new Map();

  function close() {
    if (stop.signal.aborted) return;
    signal?.removeEventListener('abort', close);
    stop.abort();
    for (const { pc } of peers.values()) pc.close();
    peers.clear();
    streams.clear();
  }
  function lost() {
    if (stop.signal.aborted) return;
    close();
    onLost();
  }
  async function describe(to, pc) {
    // setLocalDescription generates the right type for the signaling state.
    await pc.setLocalDescription();
    await gathered(pc, stop.signal);
    if (!stop.signal.aborted) await send(to, pc.localDescription.toJSON());
  }
  async function receive(from, sdp) {
    const peer = peers.get(from);
    if (
      !peer ||
      peer.received ||
      sdp?.type !== (id < from ? 'answer' : 'offer')
    )
      return;
    peer.received = true;
    try {
      await peer.pc.setRemoteDescription(sdp);
      if (id > from && !stop.signal.aborted) await describe(from, peer.pc);
    } catch {
      lost();
    }
  }
  async function ready(roster = expected) {
    if (stop.signal.aborted || peers.size !== roster.length) return false;
    const receivers = [];
    for (const { id: remote, video } of roster) {
      const peer = peers.get(remote);
      if (
        !peer ||
        peer.pc.connectionState !== 'connected' ||
        !peer.receivers.has('audio') ||
        peer.receivers.has('video') !== !!video
      )
        return false;
      receivers.push(...peer.receivers.values());
    }
    try {
      const arrived = await Promise.all(receivers.map(receivingRtp));
      return !stop.signal.aborted && arrived.every(Boolean);
    } catch {
      return false;
    }
  }

  signal?.addEventListener('abort', close, { once: true });
  try {
    for (const { id: remote, video } of expected) {
      const pc = new RTCPeerConnection({ iceServers: [] });
      const receivers = new Map();
      peers.set(remote, { pc, receivers, received: false });
      if (onShare) {
        // Negotiate SCTP with the original direct route. No file traffic
        // uses this channel. Open a fresh ordered channel to just one peer
        // for each exchange, without renegotiating the media connection.
        const setup = pc.createDataChannel('file-setup', {
          negotiated: true,
          id: 0,
        });
        setup.onopen = setup.onclose = () => {
          if (!stop.signal.aborted) onChange();
        };
        pc.ondatachannel = ({ channel }) => {
          if (
            stop.signal.aborted ||
            channel.label !== 'family-files' ||
            !channel.ordered ||
            channel.maxRetransmits !== null ||
            channel.maxPacketLifeTime !== null
          )
            return channel.close();
          onShare(remote, channel);
        };
      }
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed')
          lost();
      };
      pc.ontrack = ({ receiver, track }) => {
        if (stop.signal.aborted) return;
        if (receivers.has(track.kind) || (!video && track.kind === 'video'))
          return lost();
        receivers.set(track.kind, receiver);
        track.onended = lost;
        streams.set(
          remote,
          new MediaStream(Array.from(receivers.values(), (r) => r.track)),
        );
        onChange();
      };
      // addTrack lets the answerer reuse the incoming offer's transceivers.
      // Only the offerer needs to explicitly reserve a receive-only camera.
      pc.addTrack(mic);
      if (camera) pc.addTrack(camera);
      if (id < remote) {
        if (!camera && video)
          pc.addTransceiver('video', { direction: 'recvonly' });
        void describe(remote, pc).catch(lost);
      }
    }
  } catch (error) {
    close();
    throw error;
  }

  return {
    streams,
    ready,
    close,
    receive,
    canShare(remote) {
      return !!onShare && peers.get(remote)?.pc.sctp?.state === 'connected';
    },
    share(remote) {
      try {
        return peers.get(remote).pc.createDataChannel('family-files');
      } catch {
        // A transport closing or out of channels cannot start an exchange.
        return null;
      }
    },
    setMuted(muted) {
      if (!stop.signal.aborted) setStreamMuted(stream, muted);
    },
  };
}
