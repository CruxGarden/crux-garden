// A private loop between two disposable data channels. Nothing from a visit
// (including SDP) is sent to these peers. Only the relay test uses a server.
export function selectedRoute(stats: RTCStatsReport) {
  for (const row of stats.values()) {
    if (row.type !== 'transport' || !row.selectedCandidatePairId) continue;
    const pair = stats.get(row.selectedCandidatePairId);
    const local = stats.get(pair?.localCandidateId)?.candidateType;
    const remote = stats.get(pair?.remoteCandidateId)?.candidateType;
    if (local === 'relay' || remote === 'relay') return 'Via relay';
    const direct = ['host', 'srflx', 'prflx'];
    if (direct.includes(local) && direct.includes(remote)) return 'Direct';
  }
  return '';
}

export function checkConnection(signal: AbortSignal, server?: RTCIceServer) {
  return new Promise<void>((resolve, reject) => {
    const peers: RTCPeerConnection[] = [];
    let done = false;
    function finish(ok = false) {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      for (const pc of peers) pc.close();
      if (ok) resolve();
      else reject(Error('Connection check incomplete'));
    }
    const stop = () => finish();
    const timer = window.setTimeout(stop, server ? 15000 : 8000);
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });

    function open() {
      const pc = new RTCPeerConnection({
        iceServers: server ? [server] : [],
        iceTransportPolicy: server ? 'relay' : 'all',
      });
      peers.push(pc);
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed') stop();
      };
      return pc;
    }

    // Keep candidates in this page. Queue them until the other end has
    // received the description, including on browsers with slow gathering.
    async function describe(from: RTCPeerConnection, to: RTCPeerConnection) {
      const queue: RTCIceCandidate[] = [];
      let ready = false;
      from.onicecandidate = ({ candidate }) => {
        if (!candidate || done) return;
        if (!ready) queue.push(candidate);
        else void to.addIceCandidate(candidate).catch(stop);
      };
      await from.setLocalDescription();
      if (done) return;
      await to.setRemoteDescription(from.localDescription!);
      if (done) return;
      ready = true;
      for (const item of queue) await to.addIceCandidate(item);
    }

    async function run() {
      const a = open();
      const b = open();
      const channel = (pc: RTCPeerConnection) =>
        pc.createDataChannel('check', { negotiated: true, id: 0 });
      const sender = channel(a);
      const echo = channel(b);
      sender.onerror = echo.onerror = stop;
      sender.onopen = () => {
        if (!done) sender.send('ping');
      };
      echo.onmessage = ({ data }) => {
        if (!done && data === 'ping') echo.send('pong');
      };
      sender.onmessage = ({ data }) => {
        if (done || data !== 'pong') return;
        // Both transports are relay-only when a server is supplied.
        finish(true);
      };
      await describe(a, b);
      if (!done) await describe(b, a);
    }
    void run().catch(stop);
  });
}
