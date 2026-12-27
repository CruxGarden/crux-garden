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
  function permitted() {
    if (window.visitChoosingDocument || document.hidden) throw Error();
  }
  devices.getUserMedia = async (constraints) => {
    const tracks = [];
    try {
      for (const kind of ['audio', 'video']) {
        if (!constraints[kind]) continue;
        permitted();
        const stream = await capture({ [kind]: constraints[kind] });
        tracks.push(...stream.getTracks());
        permitted();
      }
      if (!tracks.length) throw Error();
      tracks.forEach((track) => live.add(track));
      return new MediaStream(tracks);
    } catch (error) {
      tracks.forEach((track) => track.stop());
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
