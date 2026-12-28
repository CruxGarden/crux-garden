// WebKit's origin only serves a bundled document. This bridge never talks to
// Home or accepts an arbitrary URL. Keep the call UI's existing RPC contract.
window.fetch = async function (resource, init) {
  if (resource !== '/exchange' || init?.method !== 'POST') throw Error();
  init.signal?.throwIfAborted();
  const reply = await window.webkit.messageHandlers.exchange.postMessage(
    JSON.parse(init.body),
  );
  init.signal?.throwIfAborted();
  return new Response(JSON.stringify(reply.data), { status: reply.status });
};

// WKUIDelegate permits only individual capture requests. If the camera is
// declined after microphone approval, release that microphone immediately.
(() => {
  const devices = navigator.mediaDevices;
  if (!devices?.getUserMedia) return;
  const capture = devices.getUserMedia.bind(devices);
  const live = new Set();
  // A remote hangup or group handoff can happen between iOS's separate
  // microphone and camera prompts. Cancel even if a new call starts before
  // the OS responds, and release an already granted mic without waiting.
  const pending = new Set();
  let generation = 0;
  function authorized() {
    return document.title === 'TV call' || document.title === 'Call connected';
  }
  function revoke() {
    generation++;
    for (const track of pending) track.stop();
    pending.clear();
  }
  new MutationObserver(() => {
    if (!authorized()) revoke();
  }).observe(document.querySelector('title'), {
    childList: true,
    characterData: true,
    subtree: true,
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) revoke();
  });
  window.addEventListener('pagehide', revoke);
  function permitted(request) {
    if (
      generation !== request ||
      !authorized() ||
      window.visitChoosingDocument ||
      document.hidden
    )
      throw Error();
  }
  devices.getUserMedia = async (constraints) => {
    const request = generation;
    const tracks = [];
    try {
      for (const kind of ['audio', 'video']) {
        if (!constraints[kind]) continue;
        permitted(request);
        const stream = await capture({ [kind]: constraints[kind] });
        for (const track of stream.getTracks()) {
          pending.add(track);
          tracks.push(track);
        }
        permitted(request);
      }
      if (!tracks.length) throw Error();
      const stream = new MediaStream(tracks);
      tracks.forEach((track) => {
        pending.delete(track);
        live.add(track);
      });
      return stream;
    } catch (error) {
      for (const track of tracks) if (pending.delete(track)) track.stop();
      throw error;
    }
  };
  document.addEventListener(
    'click',
    (event) => {
      const picker = event.target;
      if (!(picker instanceof HTMLInputElement) || picker.type !== 'file')
        return;
      window.visitChoosingDocument = true;
      revoke();
      for (const track of live) {
        if (track.readyState === 'live') {
          track.stop();
          track.dispatchEvent(new Event('ended'));
        }
      }
      live.clear();
      const done = () => {
        window.visitChoosingDocument = false;
        picker.removeEventListener('change', done);
        picker.removeEventListener('cancel', done);
      };
      picker.addEventListener('change', done);
      picker.addEventListener('cancel', done);
    },
    true,
  );
})();
