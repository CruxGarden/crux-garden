import { useEffect, useId, useRef, useState } from 'react';
import { useRouteProgress } from './routeMotion';
import { PlasmaIcon, type PlasmaItem } from './PlasmaIcon';

type Point = { x: number; y: number };
type Node = PlasmaItem & { id: string; title: string };
const rest = { x: 0, y: 0, zoom: 1, turn: 0, tilt: 0.42 };
const clamp = (v: number, limit: number) =>
  Math.max(-limit, Math.min(limit, v));
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

export function Neighborhood({
  item,
  near,
  go,
  inspect,
  spatial,
  setSpatial,
}: {
  item: Node;
  near: Node[];
  go: (id: string) => void;
  inspect: () => void;
  spatial: boolean;
  setSpatial: (value: boolean) => void;
}) {
  const [camera, setCamera] = useState(rest);
  const clearance = useId();
  const sky = useRef<HTMLDivElement>(null);
  const touches = useRef(new Map<number, Point>());
  const origin = useRef<Point>({ x: 0, y: 0 });
  const moved = useRef(false);

  // Store translations in fractions of the viewport so rotation and resizing
  // don't strand the focus offscreen. Zoom around the gesture centroid.
  function move(
    dx: number,
    dy: number,
    ratio = 1,
    anchor: Point = { x: 0, y: 0 },
  ) {
    setCamera((c) => {
      const zoom = Math.max(0.7, Math.min(3, c.zoom * ratio));
      const k = zoom / c.zoom;
      return {
        ...c,
        zoom,
        x: clamp(anchor.x + (c.x - anchor.x) * k + dx, 0.44),
        y: clamp(anchor.y + (c.y - anchor.y) * k + dy, 0.4),
      };
    });
  }
  useEffect(() => {
    const el = sky.current!;
    function wheel(e: WheelEvent) {
      const r = el.getBoundingClientRect();
      if (e.metaKey || e.altKey) return;
      e.preventDefault();
      if (
        e.ctrlKey ||
        e.deltaMode !== 0 ||
        (e.deltaX === 0 && Math.abs(e.deltaY) >= 80)
      ) {
        move(
          0,
          0,
          Math.exp(
            -clamp(
              e.deltaY * (e.deltaMode ? 0.08 : e.ctrlKey ? 0.01 : 0.002),
              0.55,
            ),
          ),
          {
            x: (e.clientX - r.left) / r.width - 0.5,
            y: (e.clientY - r.top) / r.height - 0.46,
          },
        );
      } else move(-e.deltaX / r.width, -e.deltaY / r.height);
    }
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  const { turn, tilt, x, y, zoom } = camera;
  const cx = 50 + x * 100,
    cy = 46 + y * 100;
  const projection = useRouteProgress(spatial);
  // Retain the 3D camera while taking the shortest turn to the flat view.
  const rotation = Math.atan2(Math.sin(turn), Math.cos(turn)) * projection;
  const points = near.map((node, i) => {
    const angle =
      (2 * Math.PI * i) / near.length - Math.PI / 2 + rotation;
    const t = tilt * projection;
    const depth = 1 / (1 - 0.3 * Math.sin(angle) * Math.sin(t));
    return {
      ...node,
      x: cx + Math.cos(angle) * 32 * zoom * depth,
      y: cy + Math.sin(angle) * 32 * zoom * depth * Math.cos(t),
      depth,
    };
  });
  const end = (e: React.PointerEvent) => {
    touches.current.delete(e.pointerId);
  };
  return (
    <>
      <div className="graph-tools" role="group" aria-label="Graph controls">
        <div className="switch">
          {[false, true].map((value) => (
            <button
              key={String(value)}
              aria-pressed={spatial === value}
              onClick={() => setSpatial(value)}
            >
              {value ? '3D' : '2D'}
            </button>
          ))}
        </div>
        <button
          aria-label="Zoom out"
          disabled={zoom <= 0.7}
          onClick={() => move(0, 0, 0.8)}
        >
          −
        </button>
        <button
          aria-label="Zoom in"
          disabled={zoom >= 3}
          onClick={() => move(0, 0, 1.25)}
        >
          +
        </button>
        <button onClick={() => setCamera(rest)}>Reset</button>
      </div>
      <div
        className="sky"
        role="group"
        aria-label="Connections"
        ref={sky}
        onPointerDown={(e) => {
          const active = touches.current;
          if (e.button !== 0 || active.size >= 2) return;
          const pos = { x: e.clientX, y: e.clientY };
          if (!active.size) {
            origin.current = pos;
            moved.current = false;
          } else moved.current = true;
          active.set(e.pointerId, pos);
          (e.target as Element).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const active = touches.current;
          const last = active.get(e.pointerId);
          if (!last) return;
          const pos = { x: e.clientX, y: e.clientY };
          if (!moved.current && distance(origin.current, pos) < 6) return;
          moved.current = true;
          const r = e.currentTarget.getBoundingClientRect();
          const dx = (pos.x - last.x) / r.width,
            dy = (pos.y - last.y) / r.height;
          active.set(e.pointerId, pos);
          const second = Array.from(active.values()).find((p) => p !== pos);
          if (second) {
            move(
              dx / 2,
              dy / 2,
              Math.max(8, distance(second, pos)) /
                Math.max(8, distance(second, last)),
              {
                x: ((second.x + last.x) / 2 - r.left) / r.width - 0.5,
                y: ((second.y + last.y) / 2 - r.top) / r.height - 0.46,
              },
            );
          } else if (!spatial || e.shiftKey) move(dx, dy);
          else
            setCamera((c) => ({
              ...c,
              turn: c.turn + dx * Math.PI * 2,
              tilt: clamp(c.tilt + dy * Math.PI, 0.96),
            }));
        }}
        onPointerCancel={end}
        onLostPointerCapture={end}
        onPointerUp={end}
        onClickCapture={(e) => {
          if (e.detail && moved.current) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        onFocusCapture={(e) => {
          const target = e.target.closest('button');
          if (!target?.matches(':focus-visible')) return;
          const button = target.getBoundingClientRect();
          const frame = e.currentTarget.getBoundingClientRect();
          if (
            button.left < frame.left ||
            button.right > frame.right ||
            button.top < frame.top ||
            button.bottom > frame.bottom
          )
            setCamera(rest);
        }}
        onKeyDown={(e) => {
          if (e.metaKey || e.ctrlKey || e.altKey) return;
          const dx =
            Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft');
          const dy =
            Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp');
          if (dx || dy) {
            if (!spatial || e.shiftKey) move(dx * 0.08, dy * 0.08);
            else
              setCamera((c) => ({
                ...c,
                turn: c.turn + (dx * Math.PI) / 8,
                tilt: clamp(c.tilt + dy * 0.15, 0.96),
              }));
          } else if (e.key === '+' || e.key === '=') move(0, 0, 1.25);
          else if (e.key === '-') move(0, 0, 0.8);
          else if (e.key === '0') setCamera(rest);
          else return;
          e.preventDefault();
        }}
      >
        <svg aria-hidden="true">
          {/* Keep clearances round in screen space on wide and narrow graphs. */}
          <defs>
            <mask id={clearance} maskUnits="userSpaceOnUse" x="0" y="0" width="100%" height="100%">
              <rect width="100%" height="100%" fill="white" />
              <circle cx={cx + '%'} cy={cy + '%'} r="1.6rem" fill="black" />
              {points.map((p) => (
                <circle key={p.id} cx={p.x + '%'} cy={p.y + '%'} r={1.15 * p.depth + 'rem'} fill="black" />
              ))}
            </mask>
          </defs>
          <g mask={`url(#${clearance})`}>
            {points.map((p) => (
              <line key={p.id} x1={cx + '%'} y1={cy + '%'} x2={p.x + '%'} y2={p.y + '%'} />
            ))}
          </g>
        </svg>
        <button
          className="pearl core"
          style={{ left: cx + '%', top: cy + '%' }}
          aria-label={'Inspect ' + item.title}
          onClick={inspect}
        >
          <PlasmaIcon item={item} />
        </button>
        {points.map((p) => (
          <button
            key={p.id}
            className="pearl"
            style={
              {
                left: p.x + '%',
                top: p.y + '%',
                '--depth': p.depth,
              } as React.CSSProperties
            }
            title={p.title}
            aria-label={p.title}
            onClick={() => go(p.id)}
          >
            <PlasmaIcon item={p} />
            <span>
              {p.title.length > 12 ? (
                <>
                  <span className="long">
                    {p.title.length > 23
                      ? Array.from(p.title).slice(0, 11).join('') +
                        '…' +
                        Array.from(p.title).slice(-9).join('')
                      : p.title}
                  </span>
                  <span className="short">
                    {Array.from(p.title).slice(0, 6).join('').trimEnd()}…<br />
                    {p.title.match(/\s(\S{1,7})$/)?.[1] ??
                      Array.from(p.title).slice(-7).join('')}
                  </span>
                </>
              ) : (
                p.title
              )}
            </span>
          </button>
        ))}
      </div>
    </>
  );
}
