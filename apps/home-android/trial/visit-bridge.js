// The Activity sends one private WebMessagePort to this exact origin.
// Nothing from Home, including credentials, enters the visit renderer.
(() => {
  let next = 0;
  const requests = new Map();
  const port = new Promise(resolve => {
    function receive(event) {
      if (event.data !== 'visit' || event.ports.length !== 1) return;
      window.removeEventListener('message', receive);
      const native = event.ports[0];
      native.onmessage = ({ data }) => {
        const response = JSON.parse(data);
        requests.get(response.id)?.(response);
      };
      resolve(native);
    }
    window.addEventListener('message', receive);
  });

  async function post(body, signal) {
    const native = await port;
    if (signal?.aborted) throw new Error();
    const id = ++next;
    return new Promise((resolve, reject) => {
      const abort = () => {
        requests.delete(id);
        reject(new Error());
      };
      signal?.addEventListener('abort', abort, { once: true });
      requests.set(id, response => {
        requests.delete(id);
        signal?.removeEventListener('abort', abort);
        resolve(response);
      });
      native.postMessage(JSON.stringify({ id, body }));
    });
  }

  window.fetch = async (url, init) => {
    if (url !== '/exchange' || init.method !== 'POST') throw new Error();
    const { status, data } = await post(JSON.parse(init.body), init.signal);
    return new Response(JSON.stringify(data), { status });
  };

  // Never keep capturing while another app is choosing a document.
  const media = navigator.mediaDevices;
  const tracks = new Set();
  if (media) {
    const request = media.getUserMedia.bind(media);
    media.getUserMedia = async constraints => {
      if (window.visitChoosingDocument) throw new Error();
      const stream = await request(constraints);
      if (window.visitChoosingDocument || document.hidden) {
        stream.getTracks().forEach(t => t.stop());
        throw new Error();
      }
      for (const track of stream.getTracks()) tracks.add(track);
      return stream;
    };
  }
  function allowPicker() {
    for (const track of tracks) if (track.readyState === 'ended') tracks.delete(track);
    if (tracks.size) {
      window.alert('Turn off your microphone and camera before choosing a file.');
      return false;
    }
    return !window.visitChoosingDocument && !document.hidden;
  }
  document.addEventListener('click', event => {
    if (!event.target.matches?.('input[type=file]')) return;
    if (!allowPicker()) event.preventDefault();
    else window.visitChoosingDocument = true;
  }, true);

  window.saveVisitFile = async (name, blob) => {
    if (!allowPicker()) return false;
    window.visitChoosingDocument = true;
    try {
      const result = await post({ action: 'save-open', name, size: blob.size });
      if (result.status !== 200) return false;
    } finally {
      window.visitChoosingDocument = false;
    }
    try {
      for (let offset = 0; offset < blob.size; offset += 32768) {
        const bytes = new Uint8Array(await blob.slice(offset, offset + 32768).arrayBuffer());
        const chunk = btoa(String.fromCharCode(...bytes));
        if ((await post({ action: 'save-chunk', chunk })).status !== 200) throw new Error();
      }
      return (await post({ action: 'save-end' })).status === 200;
    } catch {
      await post({ action: 'save-cancel' });
      return false;
    }
  };
})();
