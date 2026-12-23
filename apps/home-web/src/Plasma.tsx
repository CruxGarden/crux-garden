import { useEffect, useRef } from 'react';
import source from '../../home-scene/plasma.frag';
import moods from '../../home-scene/lighting.json';
import { weatherInputs, type Weather } from './Weather';
export type Light = keyof typeof moods;
const vertex = `#version 300 es
void main(){
  gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);
}`;

// Stay mounted across route changes. No canvas input or access to Home data.
export function Plasma({ light, weather }: { light: Light; weather: Weather }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const update = useRef<(name: Light) => void>(() => {});
  const setClimate = useRef<(name: Weather) => void>(() => {});
  useEffect(() => {
    const canvas = ref.current!;
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      powerPreference: 'low-power',
    });
    if (!gl) return;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let handle = 0,
      start = 0,
      previous = 0,
      elapsed = 0;
    let program: WebGLProgram | null = null;
    let pending: WebGLSync | null = null;
    let frame: WebGLUniformLocation | null,
      anchor: WebGLUniformLocation | null,
      climate: WebGLUniformLocation | null,
      sky: WebGLUniformLocation | null;
    let weatherStart = 0;
    let goal = weatherInputs[canvas.parentElement!.dataset.weather as Weather];
    let currentWeather: readonly number[] = goal;
    let lastWeather = currentWeather;
    const initial = canvas.parentElement!.dataset.light as Light;
    let from = moods[initial].light,
      target = from,
      current = from;
    function draw(now: number) {
      handle = 0;
      if (document.hidden || !program || !gl) return;
      const delta = Math.min(80, Math.max(0, now - previous));
      if (!motion.matches) handle = requestAnimationFrame(draw);
      if (previous && delta < 30 && !motion.matches) return;
      // Never queue a backlog behind a slow integrated or software GPU.
      if (pending) {
        if (
          !motion.matches &&
          gl.clientWaitSync(pending, 0, 0) === gl.TIMEOUT_EXPIRED
        )
          return;
        gl.deleteSync(pending);
        pending = null;
      }
      if (previous && !motion.matches) elapsed += delta / 1000;
      previous = now;
      const k = motion.matches
        ? 1
        : Math.min(1, Math.max(0, (now - start) / 620));
      current =
        k === 1
          ? target
          : from.map((a, i) => a + (target[i]! - a) * k * k * (3 - 2 * k));
      const { width: w, height: h } = canvas.getBoundingClientRect();
      if (!w || !h) return;
      const scale = Math.min(devicePixelRatio, Math.sqrt(1550000 / (w * h)));
      const width = Math.round(w * scale),
        height = Math.round(h * scale);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        gl.viewport(0, 0, width, height);
      }
      const mark = canvas
        .parentElement!.querySelector('.presence')
        ?.getBoundingClientRect();
      const radius = mark ? mark.width * 0.45 * scale : 0;
      const x = mark ? (mark.x + mark.width / 2) / w : 0.5;
      const y = mark ? (mark.y + mark.height / 2) / h : 0.35;
      gl.uniform4f(frame, width, height, elapsed, radius);
      gl.uniform4f(anchor, x, y, current[0]!, current[1]!);
      gl.uniform4f(sky, current[2]!, current[3]!, current[4]!, current[5]!);
      // Interrupt either transition without restarting the other one.
      const fraction = motion.matches
        ? 1
        : Math.min(1, Math.max(0, (now - weatherStart) / 1000));
      currentWeather = fraction === 1 ? goal : lastWeather.map(
        (v, i) => v + (goal[i]! - v) * fraction * fraction * (3 - 2 * fraction),
      );
      gl.uniform4f(climate, currentWeather[0]!, currentWeather[1]!, currentWeather[2]!, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!motion.matches)
        pending = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!canvas.dataset.ready) canvas.dataset.ready = 'true';
    }
    function repaint() {
      cancelAnimationFrame(handle);
      previous = 0;
      if (!document.hidden) handle = requestAnimationFrame(draw);
    }
    function setup() {
      if (!gl) return;
      const next = gl.createProgram();
      if (!next) return;
      for (const [type, text] of [
        [gl.VERTEX_SHADER, vertex],
        [gl.FRAGMENT_SHADER, source],
      ] as const) {
        const shader = gl.createShader(type);
        if (!shader) {
          gl.deleteProgram(next);
          return;
        }
        gl.shaderSource(shader, text);
        gl.compileShader(shader);
        gl.attachShader(next, shader);
        gl.deleteShader(shader);
      }
      gl.linkProgram(next);
      if (!gl.getProgramParameter(next, gl.LINK_STATUS)) {
        console.warn('Plasma unavailable', gl.getProgramInfoLog(next));
        gl.deleteProgram(next);
        return;
      }
      program = next;
      gl.useProgram(program);
      frame = gl.getUniformLocation(program, 'frame');
      anchor = gl.getUniformLocation(program, 'anchor');
      sky = gl.getUniformLocation(program, 'sky');
      climate = gl.getUniformLocation(program, 'climate');
      repaint();
    }
    function lost(e: Event) {
      e.preventDefault();
      cancelAnimationFrame(handle);
      pending = null;
      program = null;
      delete canvas.dataset.ready;
    }
    setClimate.current = (name) => {
      lastWeather = currentWeather;
      goal = weatherInputs[name];
      weatherStart = performance.now();
      repaint();
    };
    update.current = (name) => {
      from = current;
      target = moods[name].light;
      start = performance.now();
      repaint();
    };
    const observer = new ResizeObserver(repaint);
    observer.observe(canvas);
    observer.observe(canvas.parentElement!);
    const scroll = () => {
      if (motion.matches) repaint();
    };
    // Reduced motion has no continuous frame loop. A route change can
    // remove the pearl slot without resizing the outer document.
    const changes = new MutationObserver(scroll);
    changes.observe(canvas.parentElement!, { childList: true, subtree: true });
    document.addEventListener('scroll', scroll, true);
    document.addEventListener('visibilitychange', repaint);
    motion.addEventListener('change', repaint);
    canvas.addEventListener('webglcontextlost', lost);
    canvas.addEventListener('webglcontextrestored', setup);
    setup();
    return () => {
      cancelAnimationFrame(handle);
      changes.disconnect();
      observer.disconnect();
      document.removeEventListener('scroll', scroll, true);
      document.removeEventListener('visibilitychange', repaint);
      motion.removeEventListener('change', repaint);
      canvas.removeEventListener('webglcontextlost', lost);
      canvas.removeEventListener('webglcontextrestored', setup);
      if (pending) gl.deleteSync(pending);
      if (program) gl.deleteProgram(program);
    };
  }, []);
  useEffect(() => {
    update.current(light);
  }, [light]);
  useEffect(() => {
    setClimate.current(weather);
  }, [weather]);
  return <canvas ref={ref} className="understory" aria-hidden="true" />;
}
