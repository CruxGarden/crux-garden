import { useLayoutEffect, useState } from 'react';

// A remote name only suggests a photo. Before letting the browser decode
// anything, check the raster header and bound both axes and the pixel count.
export function raster(bytes: DataView) {
  const checked = (type: string, width: number, height: number) =>
    width && height && width <= 8192 && height <= 8192 && width * height <= 16 * 1024 * 1024
      ? type
      : undefined;
  if (
    bytes.getUint32(0) === 0x89504e47 &&
    bytes.getUint32(4) === 0x0d0a1a0a &&
    bytes.getUint32(8) === 13 &&
    bytes.getUint32(12) === 0x49484452
  ) {
    for (let at = 33; at + 12 <= bytes.byteLength; at += 12 + bytes.getUint32(at)) {
      const tag = bytes.getUint32(at + 4);
      if (tag === 0x6163544c) return; // Animation
      if (tag === 0x49444154) return checked('image/png', bytes.getUint32(16), bytes.getUint32(20));
    }
  }
  if (bytes.getUint16(0) !== 0xffd8 || bytes.getUint16(bytes.byteLength - 2) !== 0xffd9) return;
  for (let at = 2; at + 4 <= bytes.byteLength - 2;) {
    if (bytes.getUint8(at) !== 0xff) return;
    const marker = bytes.getUint8(at + 1);
    const size = bytes.getUint16(at + 2);
    if (size < 2 || at + 2 + size > bytes.byteLength - 2) return;
    if ((marker === 0xc0 || marker === 0xc2) && size >= 8)
      return checked('image/jpeg', bytes.getUint16(at + 7), bytes.getUint16(at + 5));
    if (![0xc4, 0xdb, 0xdd, 0xfe].includes(marker) && (marker < 0xe0 || marker > 0xef)) return;
    at += 2 + size;
  }
}

export function VisitPhoto({ file }: { file: File }) {
  const [open, show] = useState(false);
  const [source, set] = useState<string>();
  const [error, fail] = useState(false);
  useLayoutEffect(() => {
    if (!open) return;
    let active = true,
      url: string | undefined;
    void file
      .arrayBuffer()
      .then((buffer) => {
        if (!active) return;
        const type = raster(new DataView(buffer));
        if (!type) return fail(true);
        url = URL.createObjectURL(file.slice(0, file.size, type));
        set(url);
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [file, open]);
  if (!/\.(png|jpe?g)$/i.test(file.name) || file.size > 16 * 1024 * 1024) return null;
  if (error) return <small>Image preview unavailable.</small>;
  return (
    <>
      <button
        type="button"
        onClick={() => {
          set(undefined);
          show(!open);
        }}
      >
        {open ? 'Hide image' : 'View image'}
      </button>
      {open && source && (
        <img className="visit-photo" src={source} alt={file.name} onError={() => fail(true)} />
      )}
    </>
  );
}
