import { streamPlayback, type Frame } from './visitPlayback';

// Decode only the established remote receivers. Keep at most one small
// thumbnail per seat, never a reference to a full-resolution VideoFrame.
export function sendGroupPlayback(
  remote: Map<number, MediaStream>,
  cameraOff: Set<number>,
  send: (frame: Frame) => Promise<void>,
  fail: () => void,
) {
  let update = (_off: Set<number>) => {};
  const stop = streamPlayback(
    [...remote.values()],
    send,
    fail,
    ({ signal, read, show, takePicture, failed }) => {
      const blocked = new Set(cameraOff);
      const pictures = new Map<
        number,
        { image: HTMLCanvasElement; at: number }
      >();
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 360;
      const context = canvas.getContext('2d', { alpha: false })!;
      let dirty = false;

      function erase(seat: number) {
        if (pictures.delete(seat)) {
          // Discard queued composites containing a withdrawn camera, even
          // when some other participant is still on screen.
          show();
          dirty = true;
        }
      }
      update = (off) => {
        for (const seat of off) {
          blocked.add(seat);
          erase(seat);
        }
      };
      for (const [seat, stream] of remote) {
        const [track] = stream.getVideoTracks();
        if (!track || blocked.has(seat)) continue;
        const image = document.createElement('canvas');
        const tile = image.getContext('2d', { alpha: false })!;
        const clear = () => erase(seat);
        track.addEventListener('mute', clear, { signal });
        track.addEventListener('ended', clear, { signal });
        void read(track, (frame) => {
          if (
            blocked.has(seat) ||
            track.muted ||
            !track.enabled ||
            track.readyState !== 'live' ||
            stream.getVideoTracks()[0] !== track
          )
            return clear();
          const at = performance.now();
          if (at - (pictures.get(seat)?.at ?? -Infinity) < 65) return;
          const scale = Math.min(
            640 / frame.displayWidth,
            360 / frame.displayHeight,
          );
          const width = Math.max(1, Math.round(frame.displayWidth * scale));
          const height = Math.max(1, Math.round(frame.displayHeight * scale));
          if (image.width !== width || image.height !== height) {
            image.width = width;
            image.height = height;
          }
          tile.drawImage(frame, 0, 0, width, height);
          pictures.set(seat, { image, at });
          dirty = true;
        }).then(clear, failed);
      }

      // Fixed seat order keeps tiles stable when different cameras deliver
      // their frames at different rates. Never copy the UI or local preview.
      const timer = window.setInterval(() => {
        try {
          const now = performance.now();
          for (const [seat, { at }] of pictures)
            if (now - at > 500) erase(seat);
          if (!dirty || !pictures.size || !takePicture()) return;
          dirty = false;
          const seats = [...pictures.keys()].sort((a, b) => a - b);
          const cols = Math.ceil(Math.sqrt(seats.length));
          const w = 640 / cols,
            h = 360 / Math.ceil(seats.length / cols);
          context.clearRect(0, 0, 640, 360);
          seats.forEach((seat, index) => {
            const { image } = pictures.get(seat)!;
            const scale = Math.min(w / image.width, h / image.height);
            const row = Math.floor(index / cols);
            const count = Math.min(cols, seats.length - row * cols);
            const x = 320 + ((index % cols) + 0.5 - count / 2) * w;
            const y = (row + 0.5) * h;
            const width = scale * image.width,
              height = scale * image.height;
            context.drawImage(
              image,
              x - width / 2,
              y - height / 2,
              width,
              height,
            );
          });
          show(canvas);
        } catch {
          failed();
        }
      }, 1000 / 12);
      signal.addEventListener('abort', () => {
        clearInterval(timer);
        pictures.clear();
      });
    },
  );
  return { update, stop };
}
