export type Frame = { audio: string } | { video: string } | { clear: true };

// The window version of this API is available in Chromium. Home's CSP
// disallows blob worklets. Never fall back to capturing a tab or device.
type TrackProcessor = new <T extends AudioData | VideoFrame>(init: {
  track: MediaStreamTrack;
  maxBufferSize: number;
}) => { readable: ReadableStream<T> };
const Processor = (
  globalThis as typeof globalThis & {
    MediaStreamTrackProcessor?: TrackProcessor;
  }
).MediaStreamTrackProcessor;

export function canSendPlayback() {
  return (
    typeof Processor === 'function' &&
    typeof AudioContext === 'function' &&
    typeof AudioData === 'function' &&
    typeof VideoFrame === 'function'
  );
}

function picture(canvas: HTMLCanvasElement, frame: VideoFrame) {
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const scale = Math.min(640 / frame.displayWidth, 360 / frame.displayHeight);
  const w = frame.displayWidth * scale,
    h = frame.displayHeight * scale;
  ctx.clearRect(0, 0, 640, 360);
  ctx.drawImage(frame, (640 - w) / 2, (360 - h) / 2, w, h);
  return jpeg(canvas);
}

function jpeg(canvas: HTMLCanvasElement) {
  const prefix = 'data:image/jpeg;base64,';
  for (const quality of [0.68, 0.35, 0.12]) {
    const url = canvas.toDataURL('image/jpeg', quality);
    // 49,152 bytes is exactly 65,536 base64 characters.
    if (url.startsWith(prefix) && url.length <= prefix.length + 65536)
      return url.slice(prefix.length);
  }
  throw Error();
}

// Frame the downmixed receiver audio separately from capture and consent.
export function tvAudioPackets(
  offer: (frame: { audio: string }, at: number) => void,
) {
  const bytes = new Uint8Array(2400); // 50 ms of 24 kHz mono S16LE.
  let used = 0;
  let started = 0;
  let lastPacket: number | undefined;
  return (block: AudioData, now: number) => {
    if (block.sampleRate !== 24000 || block.numberOfChannels !== 1)
      throw Error();
    if (now - started > 150) used = 0;
    for (let offset = 0; offset < block.numberOfFrames; ) {
      if (!used) started = now;
      const count = Math.min(
        block.numberOfFrames - offset,
        (bytes.length - used) / 2,
      );
      block.copyTo(bytes.subarray(used), {
        planeIndex: 0,
        frameOffset: offset,
        frameCount: count,
        format: 's16',
      });
      used += count * 2;
      offset += count;
      // A busy renderer can lose 10 ms input blocks. After 75 ms
      // without a packet, pad the current tail instead of repeatedly
      // discarding every partial packet at the 150 ms freshness limit.
      // Only a new live block can send audio, never a timer.
      if (used === bytes.length || now - (lastPacket ?? started) >= 75) {
        if (used < bytes.length) bytes.fill(0, used);
        offer({ audio: btoa(String.fromCharCode(...bytes)) }, started);
        lastPacket = now;
        used = 0;
      }
    }
  };
}

export function sendPlayback(
  remote: MediaStream,
  send: (frame: Frame) => Promise<void>,
  fail: () => void,
): () => void {
  return streamPlayback([remote], send, fail);
}

type Gallery = (options: {
  signal: AbortSignal;
  read: (
    track: MediaStreamTrack,
    accept: (frame: VideoFrame) => void,
  ) => Promise<void>;
  takePicture: () => boolean;
  show: (canvas?: HTMLCanvasElement) => void;
  failed: () => void;
}) => void;

// Both kinds of call use the same bounded sender and receiver-only audio
// graph. The group compositor supplies a single picture at the same size.
export function streamPlayback(
  sources: MediaStream[],
  send: (frame: Frame) => Promise<void>,
  fail: () => void,
  gallery?: Gallery,
): () => void {
  const audio = sources.flatMap((s) => s.getAudioTracks());
  const video = gallery ? undefined : sources[0]?.getVideoTracks()[0];
  const controller = new AbortController();
  const { signal } = controller;
  let context: AudioContext | undefined;
  let output: MediaStreamTrack | undefined;
  let sending = false;
  // Encoding a picture is expensive. Let audio through first and prefer
  // encoding between sends. On a saturated link, allow a picture after
  // three audio replies so a continuously busy sender cannot starve video.
  let audioReplies = 0;
  function takePicture() {
    if (!audioReplies || (sending && audioReplies < 3)) return false;
    audioReplies = 0;
    return true;
  }
  let pending: { frame: Frame; at: number }[] = [];

  function stop() {
    if (signal.aborted) return;
    controller.abort();
    pending = [];
    output?.stop();
    void context?.close().catch(() => {});
  }

  function failed() {
    if (signal.aborted) return;
    stop();
    fail();
  }

  function live(track: MediaStreamTrack) {
    return (
      track.enabled &&
      track.readyState === 'live' &&
      sources.some((s) => s.getTrackById(track.id) === track)
    );
  }

  // One send in flight. Keep only the latest sound and picture behind
  // it. A clear takes precedence and invalidates any unsent picture.
  async function flush() {
    if (sending) return;
    sending = true;
    try {
      while (pending.length && !signal.aborted) {
        const { frame, at } = pending.shift()!;
        if (!audio.every(live)) throw Error();
        if (!('clear' in frame) && performance.now() - at > 150) continue;
        if (
          'video' in frame &&
          !gallery &&
          (!video || !live(video) || video.muted)
        )
          continue;
        await send(frame);
        if ('audio' in frame) audioReplies = Math.min(3, audioReplies + 1);
      }
    } catch {
      failed();
    } finally {
      sending = false;
    }
  }

  function offer(frame: Frame, at = performance.now()) {
    if (signal.aborted) return;
    const entry = { frame, at };
    if ('clear' in frame) {
      pending = pending.filter((p) => 'audio' in p.frame);
      pending.unshift(entry);
    } else {
      // Replace in place so the faster track cannot starve the other.
      const slot = pending.findIndex((p) =>
        'audio' in frame ? 'audio' in p.frame : 'video' in p.frame,
      );
      if (slot < 0) pending.push(entry);
      else pending[slot] = entry;
    }
    void flush();
  }

  async function read<T extends AudioData | VideoFrame>(
    track: MediaStreamTrack,
    consume: (frame: T) => void,
  ) {
    if (!Processor) throw Error();
    const reader = new Processor<T>({
      track,
      maxBufferSize: 1,
    }).readable.getReader();
    signal.addEventListener(
      'abort',
      () => void reader.cancel().catch(() => {}),
    );
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) return;
      try {
        if (!signal.aborted) consume(value);
      } finally {
        value.close();
      }
    }
  }

  try {
    if (
      !canSendPlayback() ||
      !sources.length ||
      sources.length > 7 ||
      (!gallery && sources.length !== 1) ||
      sources.some(
        (s) => s.getAudioTracks().length !== 1 || s.getVideoTracks().length > 1,
      ) ||
      new Set(audio).size !== audio.length ||
      !audio.every(live)
    )
      throw Error();
    for (const track of audio)
      track.addEventListener('ended', failed, { signal });
    window.addEventListener('pagehide', failed, { signal });

    // Downmix and resample only this call's receiver. The destination is
    // an internal stream, never the computer's speakers.
    context = new AudioContext({ sampleRate: 24000 });
    void context.resume().catch(failed);
    const mono = context.createMediaStreamDestination();
    mono.channelCount = 1;
    // Chromium selects just one audio track per MediaStreamSource.
    // Mix each participant once with headroom for simultaneous speech.
    const mix = context.createGain();
    mix.gain.value = 1 / Math.sqrt(audio.length);
    mix.connect(mono);
    for (const track of audio)
      context.createMediaStreamSource(new MediaStream([track])).connect(mix);
    output = mono.stream.getAudioTracks()[0]!;
    const pack = tvAudioPackets(offer);
    let cleared = false;
    function clear() {
      if (cleared) return;
      cleared = true;
      offer({ clear: true });
    }
    void read<AudioData>(output, (block) => {
      if (!audio.every(live)) throw Error();
      if (video && (!live(video) || video.muted)) clear();
      pack(block, performance.now());
    }).then(failed, failed);

    if (gallery) {
      gallery({
        signal,
        read: read<VideoFrame>,
        takePicture,
        failed,
        show(canvas) {
          if (!canvas) return clear();
          cleared = false;
          offer({ video: jpeg(canvas) });
        },
      });
    } else if (video) {
      video.addEventListener('ended', clear, { signal });
      video.addEventListener('mute', clear, { signal });
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 360;
      let next = performance.now();
      void read<VideoFrame>(video, (frame) => {
        if (!live(video) || video.muted) return clear();
        const now = performance.now();
        if (now < next || !takePicture()) return;
        next = Math.max(now + 60, next + 1000 / 12);
        cleared = false;
        offer({ video: picture(canvas, frame) }, now);
      }).then(clear, failed);
    }
  } catch {
    queueMicrotask(failed);
  }
  return stop;
}
