// A small compressed input can describe an enormous image. Check the JPEG
// frame header before asking the browser to allocate decoded pixels.
function jpeg(data: string) {
  if (typeof data !== 'string' || !data.length || data.length > 65536)
    throw Error();
  const raw = atob(data);
  if (btoa(raw) !== data) throw Error();
  const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  if (
    view.getUint16(0) !== 0xffd8 ||
    view.getUint16(bytes.length - 2) !== 0xffd9
  )
    throw Error();
  for (let pos = 2; pos < bytes.length - 2; ) {
    if (bytes[pos++] !== 0xff) throw Error();
    const marker = view.getUint8(pos++);
    const size = view.getUint16(pos);
    if (size < 2 || pos + size > bytes.length - 2) throw Error();
    if (marker === 0xc0 || marker === 0xc2) {
      const height = view.getUint16(pos + 3);
      const width = view.getUint16(pos + 5);
      if (size < 8 || !width || !height || width > 640 || height > 360)
        throw Error();
      return { width, height, blob: new Blob([bytes], { type: 'image/jpeg' }) };
    }
    // Permit tables, metadata and comments before the first frame.
    if (
      marker !== 0xc4 &&
      marker !== 0xdb &&
      marker !== 0xdd &&
      marker !== 0xfe &&
      (marker < 0xe0 || marker > 0xef)
    )
      throw Error();
    pos += size;
  }
  throw Error();
}

// Only the approved TV's frames enter this detached canvas. Neither the
// page nor the computer's camera is a source for the replacement track.
export function receiveCamera() {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 360;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw Error();
  const track = canvas
    .captureStream(0)
    .getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
  if (!track) throw Error();
  const clear = () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    track.requestFrame();
  };

  const feed = async (data: string, created: number) => {
    const { width, height, blob } = jpeg(data);
    const image = await createImageBitmap(blob, { imageOrientation: 'none' });
    try {
      if (
        track.readyState !== 'live' ||
        document.hidden ||
        performance.now() - created > 250 ||
        image.width !== width ||
        image.height !== height
      )
        throw Error();
      const scale = Math.min(canvas.width / width, canvas.height / height);
      const w = width * scale,
        h = height * scale;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(
        image,
        (canvas.width - w) / 2,
        (canvas.height - h) / 2,
        w,
        h,
      );
      track.requestFrame();
    } finally {
      image.close();
    }
  };

  function stop() {
    track.stop();
    canvas.width = 0;
  }
  return { track, clear, feed, stop };
}
