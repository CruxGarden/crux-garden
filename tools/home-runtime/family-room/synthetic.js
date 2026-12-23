// No hardware input. A live timestamp pattern exercises the actual video
// encoders. Audio goes into the stream only, never to local speakers.
export function synthetic(id, video) {
  const ctx = new AudioContext();
  const tone = ctx.createOscillator(),
    gain = ctx.createGain(),
    out = ctx.createMediaStreamDestination();
  tone.frequency.value = 200 + id.charCodeAt(0);
  gain.gain.value = 0.015;
  tone.connect(gain).connect(out);
  // A silent track keeps the transport stable without starting the test
  // source. Only a separate microphone decision may produce a signal.
  let started = false;
  function enableAudio() {
    if (!started) tone.start();
    started = true;
  }
  const stream = out.stream;
  let timer;
  if (video) {
    const c = document.createElement('canvas');
    c.width = 480;
    c.height = 270;
    const g = c.getContext('2d');
    const hue = (id.charCodeAt(0) * 19) % 360;
    function frame() {
      const t = performance.now() / 1750;
      const x = 240 + Math.cos(t) * 45,
        y = 135 + Math.sin(t) * 12;
      const light = g.createRadialGradient(x, y, 4, x, y, 250);
      for (const [at, color] of [
        [0, '#ffffff'],
        [0.11, 'hsl(' + hue + ' 66% 82%)'],
        [0.12, 'hsl(' + hue + ' 42% 48%)'],
        [0.35, 'hsl(' + hue + ' 40% 22%)'],
        [1, '#061415'],
      ])
        light.addColorStop(at, color);
      g.fillStyle = light;
      g.fillRect(0, 0, c.width, c.height);
    }
    frame();
    timer = setInterval(frame, 80);
    stream.addTrack(c.captureStream(12).getVideoTracks()[0]);
  }
  return {
    stream,
    enableAudio,
    stop() {
      stream.getTracks().forEach((t) => t.stop());
      clearInterval(timer);
      if (started) tone.stop();
      void ctx.close();
    },
  };
}
