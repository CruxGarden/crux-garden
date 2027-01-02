// Compact offline edition for the phone trials and bundled browser.
// Each decoded loop fits Android SoundPool's 1 MiB per sample limit.
// Generate only natural sounds. No recordings, microphone or playback at build time.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const rate = 16000, frames = 24 * rate;
export const channels = ['air', 'water', 'leaves', 'rain', 'wildlife'];

export function forestWave(channel) {
  let seed = 1943 + channels.indexOf(channel);
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const signal = new Float32Array(frames);
  const turn = 2 * Math.PI;
  if (channel !== 'wildlife') {
    const [low, high] = {
      air: [65, 390], water: [340, 1850], leaves: [740, 3600], rain: [560, 5100],
    }[channel];
    const cutoff = hz => 1 - Math.exp(-turn * hz / rate);
    const a = cutoff(low), b = cutoff(high);
    let fast = 0, slow = 0;
    for (let i = 0; i < frames; ++i) {
      const noise = random() * 2 - 1;
      fast += b * (noise - fast);
      slow += a * (fast - slow);
      const w = turn * i / frames;
      const breeze = .62 + .23*Math.sin(3*w) + .13*Math.cos(5*w);
      const rustle = (.5 + .5*Math.sin(8*w + Math.sin(15*w))) ** 3;
      const gain = channel === 'air' ? breeze : channel === 'leaves' ?
        .1 + breeze * rustle : channel === 'water' ? .68 + .2*Math.cos(4*w) : .8;
      signal[i] = gain * (fast - slow);
    }
  }
  // Sparse chirps and water droplets. The quietest hours silence wildlife.
  const calls = channel === 'wildlife';
  const count = calls ? 6 : channel === 'rain' ? 570 : channel === 'water' ? 95 : 0;
  for (let j = 0; j < count; ++j) {
    const at = Math.floor(random() * frames);
    const length = (calls ? .36 : .08) * (.65 + random());
    const hz = calls ? 1100 + random()*2200 : 340 + random()*1600;
    for (let i=0; i<length*rate; ++i) {
      const t = i/rate, x = t/length;
      const envelope = calls ? Math.sin(Math.PI*x)**3 : 1.1*Math.exp(-6*x)*(1-Math.exp(-30*x));
      const phase = hz*t*(1+(calls ? -.12 : .08)*x) + (calls ? .42*Math.sin(51*t) : 0);
      signal[(at+i)%frames] += envelope*Math.sin(turn*phase);
    }
  }
  const wave = Buffer.alloc(44 + frames * 2);
  wave.write('RIFF'); wave.writeUInt32LE(wave.length - 8, 4);
  wave.write('WAVEfmt ', 8); wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20); wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(rate, 24); wave.writeUInt32LE(2*rate, 28);
  wave.writeUInt16LE(2, 32); wave.writeUInt16LE(16, 34);
  wave.write('data', 36); wave.writeUInt32LE(frames * 2, 40);
  const peak = signal.reduce((p,v) => Math.max(p, Math.abs(v)), 0);
  for (let i=0; i<frames; ++i) {
    const edge = Math.min(1, i/512, (frames-1-i)/512);
    wave.writeInt16LE(Math.round(signal[i]*edge*5800/peak), 44+i*2);
  }
  return wave;
}

export function writeForest(directory) {
  for (const channel of channels) writeFileSync(join(directory, channel+'.wav'), forestWave(channel));
}
