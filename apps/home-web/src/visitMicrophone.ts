const rate = 24000;
const samples = 1200;
const frameDuration = samples / rate;
const lead = 0.04;
const maxDelay = 0.25;

// Created in the owner's approval click. The only destination is a new
// outgoing call track. Never open a capture device or monitor it locally.
export function receiveMicrophone(fail: () => void): {
  track: MediaStreamTrack;
  feed: (data: string) => void;
  stop: () => void;
} {
  const options = { sampleRate: rate, sinkId: { type: 'none' } };
  const context = new AudioContext(options);
  const sources = new Map<AudioBufferSourceNode, number>();
  let output: MediaStreamAudioDestinationNode;
  let track: MediaStreamTrack | undefined;
  let next: number | undefined;
  let stopped = false;

  function stop() {
    if (stopped) return;
    stopped = true;
    window.removeEventListener('pagehide', failed);
    context.onstatechange = null;
    track?.stop();
    for (const source of sources.keys()) {
      source.onended = null;
      source.stop();
      source.disconnect();
    }
    sources.clear();
    void context.close().catch(() => {});
  }

  function failed() {
    if (stopped) return;
    stop();
    fail();
  }

  function feed(data: string) {
    if (stopped) return;
    try {
      // Exactly 2,400 bytes fill 800 base64 groups with no padding.
      if (
        typeof data !== 'string' ||
        data.length !== 3200 ||
        /[^A-Za-z0-9+/]/.test(data) ||
        track?.readyState !== 'live'
      )
        return failed();

      // Keep a little lead at startup and after small gaps. After a whole
      // frame of silence, start immediately. Adding the lead again there
      // can push the next batch of fresh TV frames past the queue limit.
      const now = context.currentTime;
      let start = now + lead;
      if (next !== undefined) {
        if (next > now) start = next;
        else if (now - next >= frameDuration) start = now;
      }
      const end = start + frameDuration;
      // The audio clock can advance before the main thread receives ended.
      // Only retire buffers that have already played. A late callback must
      // never make an active mic look like it has six queued buffers.
      for (const [source, until] of sources) {
        if (until > now) break;
        source.onended = null;
        source.disconnect();
        sources.delete(source);
      }
      if (
        (next !== undefined && now - next > maxDelay) ||
        end - now > maxDelay ||
        sources.size >= 6
      )
        return failed();

      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const pcm = new DataView(bytes.buffer);
      const buffer = context.createBuffer(1, samples, rate);
      const channel = buffer.getChannelData(0);
      for (let i = 0; i < samples; i++)
        channel[i] = pcm.getInt16(i * 2, true) / 32768;

      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(output);
      source.onended = () => {
        source.disconnect();
        sources.delete(source);
      };
      source.start(start);
      sources.set(source, end);
      next = end;
    } catch {
      failed();
    }
  }

  try {
    output = context.createMediaStreamDestination();
    track = output.stream.getAudioTracks()[0];
    if (!track) throw Error();
    output.channelCount = 1;
    context.onstatechange = () => {
      if (context.state !== 'running') failed();
    };
    window.addEventListener('pagehide', failed);
    void context.resume().catch(failed);
    return { track, feed, stop };
  } catch (error) {
    stop();
    throw error;
  }
}
