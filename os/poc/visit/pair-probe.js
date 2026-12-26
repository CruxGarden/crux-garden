// Prepended only to scratch bundles. The fixture sockets bind
// loopback. Give the two screens a common example subnet for code entry.
(() => {
  const exchange = window.fetch.bind(window);
  let ticket = false;
  let groupRings = 0;
  let forwards = 0;
  let assisted = false;
  let offers = 0;
  let receipts = 0;
  window.fetch = async (url, options) => {
    if (url !== '/exchange') throw Error('Unexpected request');
    const request = JSON.parse(options.body);
    if (/^(family|group|contact)-/.test(request.action)) assisted = true;
    if (request.action === 'group-ring') groupRings++;
    if (request.action === 'contact-relay') forwards++;
    if (request.action === 'join') {
      if (request.address !== '192.168.1.20') throw Error('Wrong destination');
      request.address = '127.0.0.1';
    }
    const negotiation = request.action === 'contact-start' || request.action === 'family-reply';
    if (negotiation) offers++;
    const response = await exchange(url, { ...options, body: JSON.stringify(request) });
    if (!response.ok) return response;
    const data = await response.json();
    if (negotiation) receipts++;
    if ('token' in data || 'signingKey' in data || 'peerKey' in data ||
        'credential' in data || 'pass' in data) throw Error('Native secret in page response');
    if (request.action === 'options' && data.groupSeat === undefined && !data.contact) {
      // Home can approve Answer before this window exists. Exercise Qt's
      // native dialog on startup without a click or a real relay pass.
      const address = 'turns:relay.example:5349';
      const take = () => window.prompt('TV family relay', address);
      ticket = !document.hidden && !window.prompt('Unrelated', address) &&
        JSON.parse(take() || '{}').fixture === true && !take();
    }
    if (data.address === '127.0.0.1') data.address = '192.168.1.20';
    return new Response(JSON.stringify(data));
  };
  const peers = [];
  let gathered = 0;
  let mapped = false;
  const Peer = window.RTCPeerConnection;
  window.RTCPeerConnection = class extends Peer {
    constructor(options) {
      super(options);
      if (this.getConfiguration().iceServers?.length) assisted = true;
      peers.push(this);
      this.addEventListener('icecandidate', ({candidate}) => {
        if (candidate?.candidate) gathered++;
        if (candidate?.type === 'srflx' && /^198\.18\.[01]\.2$/.test(candidate.address)) mapped = true;
      });
    }
    get localDescription() {
      // Exercise a TV with no usable local address, before any offer exists.
      const description = super.localDescription;
      if (!window.noLocalRoute || !description) return description;
      return {type: description.type, sdp: description.sdp.replace(/^a=candidate:.*\r\n/gm, '')};
    }
    setRemoteDescription(description) {
      // Simulate an unreachable direct peer without dialing a public network.
      if (window.blockBoth || (window.blockDirect && this.getConfiguration().iceTransportPolicy !== 'relay')) {
        description = {...description, sdp:description.sdp.replace(/^a=(?:candidate:.*|end-of-candidates)\r\n/gm,'')};
      }
      return super.setRemoteDescription(description);
    }
  };
  // The devices and data channels are real WebEngine objects. Change only
  // the connection-state notification, leaving the private transport alive.
  let reconnected = false;
  function connection(state) {
    const pc = peers.at(-1);
    if (!pc) throw Error('Missing live connection');
    Object.defineProperty(pc, 'connectionState', { configurable: true, value: state });
    pc.dispatchEvent(new Event('connectionstatechange'));
    delete pc.connectionState;
    if (state === 'connected') reconnected = true;
  }
  if (window.testRecovery || window.testGroupRecovery) window.addEventListener('keydown', (event) => {
    if (event.key === 'F8') connection('disconnected');
    if (event.key === 'F9') connection('connected');
    if (event.key === 'F10') connection('failed');
  });
  const tracks = [];
  let unavailable;
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'F6' && event.key !== 'F7') return;
    const kind = event.key === 'F6' ? 'audio' : 'video';
    const track = tracks.find(t => t.kind === kind && t.readyState === 'live');
    if (!track) throw Error('Missing test capture');
    unavailable = kind;
    // stop() alone does not emit the ended event a physical unplug triggers.
    track.stop();
    track.dispatchEvent(new Event('ended'));
  });
  let captures = 0;
  const devices = navigator.mediaDevices;
  const capture = devices.getUserMedia.bind(devices);
  devices.getUserMedia = async (constraints) => {
    captures++;
    // First retry is too early. Only the next retry finds a working device.
    if (unavailable && constraints[unavailable]) {
      const reason = unavailable === 'audio' ? 'NotFoundError' : 'NotReadableError';
      unavailable = undefined;
      throw new DOMException('Synthetic device failure', reason);
    }
    // The second TV asks for its microphone after the first recovery.
    // Simulate another loss while Qt is still awaiting a decision.
    if (window.testRecovery && reconnected && captures === 2) setTimeout(() => connection('disconnected'), 750);
    const stream = await capture(constraints);
    tracks.push(...stream.getTracks());
    return stream;
  };
  // This stream stays on the private pipe to the synthetic key driver.
  // Check actual inbound media on the current route. Keep candidate and
  // device details out of the report. Never unmute local playback.
  let receiving = false;
  async function sampleMedia() {
    const pc = peers.at(-1);
    if (pc?.connectionState === 'connected' && tracks.length) {
      try {
        const reports = [...(await pc.getStats()).values()]
          .filter(stat => stat.type === 'inbound-rtp');
        receiving = pc === peers.at(-1) &&
          reports.some(stat => stat.kind === 'audio' && stat.packetsReceived > 2) &&
          reports.some(stat => stat.kind === 'video' && stat.framesDecoded > 2);
      } catch { receiving = false; }
    } else receiving = false;
    setTimeout(sampleMedia, 250);
  }
  sampleMedia();
  let last;
  setInterval(() => {
    const state = JSON.stringify({
      buttons: [...document.querySelectorAll('button:enabled')].map(b => b.innerText),
      text: document.body.innerText,
      focus: document.activeElement?.innerText?.slice(0, 32),
      code: document.querySelector('output.visit-number')?.innerText.replace(/\D/g, ''),
      numbers: document.querySelector('strong.visit-number')?.innerText,
      live: tracks.filter(t => t.readyState === 'live').length,
      speakingTo: peers.filter(pc => pc.getSenders().some(({track}) =>
        track?.kind === 'audio' && track.enabled && track.readyState === 'live')).length,
      relayOnly: peers.length === 2 && peers.every(pc => pc.getConfiguration().iceTransportPolicy === 'relay'),
      captures,
      groupRings,
      forwards, assisted,
      offers,
      receipts,
      peerCount: peers.length,
      gathered, mapped, receiving,
      connected: peers.some(peer => peer.connectionState === 'connected'),
      ticket,
      entered: document.querySelector('output[aria-label="Join code"]')?.innerText.replace(/\D/g, ''),
      playing: [...document.querySelectorAll('figure audio, figure video')]
        .filter(el => !el.paused && el.currentTime > 0).length,
      videos: [...document.querySelectorAll('figure video')].filter(el => el.videoWidth > 0).length,
      video: document.querySelector('video')?.videoWidth > 0,
    });
    if (state !== last) console.warn('PAIR-STATE ' + state);
    last = state;
  }, 30);
})();
