import { useId, useRef } from 'react';
import type { Projection } from './navigation';

type Entry = { id: string; title: string; garden: boolean };
type Props = {
  entries: Entry[];
  graph: Projection;
  project: (change: Partial<Projection>) => void;
  go: (id: string) => void;
};

// A stable silhouette follows the same Crux across views and renames.
function Bloom({ item }: { item: Entry }) {
  const key = useId();
  const seed = Array.from(item.id).reduce(
    (s, c) => (31 * s + c.charCodeAt(0)) >>> 0,
    0,
  );
  const lobes = (item.garden ? 6 : 3) + (seed % 3);
  return (
    <svg viewBox="-60 -60 120 120" aria-hidden="true" className="atlas-bloom">
      <defs>
        <linearGradient id={key + 'leaf'} x2="1" y2="1">
          <stop stopColor="var(--quiet)" />
          <stop offset=".52" stopColor="var(--ink)" />
          <stop offset="1" stopColor="var(--glow)" />
        </linearGradient>
        <radialGradient id={key + 'light'} cx=".36" cy=".27" r=".78">
          <stop stopColor="var(--ink)" />
          <stop offset=".5" stopColor="var(--quiet)" />
          <stop offset=".85" stopColor="var(--glow)" />
          <stop offset="1" stopColor="var(--ink)" />
        </radialGradient>
        <g id={key + 'petal'} stroke={'url(#' + key + 'leaf)'} fill="none">
          {Array.from({ length: 10 }, (_, k) => (
            <path
              key={k}
              strokeWidth={k ? 0.28 : 0.78}
              d={`M0 0 Q${-31 + k * 3} -28 4 -51 C${30 - k * 2} -44 20 -14 0 0`}
            />
          ))}
        </g>
      </defs>
      <g transform={'rotate(' + (seed % 360) + ')'}>
        {Array.from({ length: lobes }, (_, k) => (
          <use
            key={k}
            href={'#' + key + 'petal'}
            transform={`rotate(${(k * 360) / lobes}) scale(${k % 2 === 0 ? 1 : 0.77})`}
          />
        ))}
      </g>
      <circle r={item.garden ? 13 : 10} fill={'url(#' + key + 'light)'} />
    </svg>
  );
}

export function AtlasCollection({ entries, graph, project, go }: Props) {
  const row = useRef<HTMLDivElement>(null);
  const pointer = useRef<{ x: number; id: number } | null>(null);
  const swiped = useRef(false);
  const current = Math.max(
    0,
    entries.findIndex((e) => e.id === graph.front),
  );
  const front = entries[current];
  if (!front) return <p role="status">Nothing here yet.</p>;
  if (graph.view === 'Browse')
    return (
      <>
        <div className="actions" role="group" aria-label="Browse layout">
          <div className="switch">
            <button
              aria-pressed={!graph.list}
              onClick={() => project({ list: false })}
            >
              Grid
            </button>
            <button
              aria-pressed={!!graph.list}
              onClick={() => project({ list: true })}
            >
              List
            </button>
          </div>
        </div>
        <div className="atlas-shelf" data-list={!!graph.list}>
          {entries.map((e) => (
            <button key={e.id} onClick={() => go(e.id)}>
              <Bloom item={e} />
              <span>{e.title}</span>
            </button>
          ))}
        </div>
      </>
    );
  const count = entries.length;
  function turn(delta: number) {
    const next = (current + count + delta) % count;
    project({ front: entries[next]!.id });
    row.current
      ?.querySelector<HTMLButtonElement>('[data-index="' + next + '"]')
      ?.focus({ preventScroll: true });
  }
  return (
    <div
      className="atlas-orbit"
      role="group"
      aria-label="Orbit"
      onKeyDown={(e) => {
        if (
          e.altKey ||
          e.ctrlKey ||
          e.metaKey ||
          !['ArrowLeft', 'ArrowRight'].includes(e.key)
        )
          return;
        e.preventDefault();
        turn(e.key === 'ArrowLeft' ? -1 : 1);
      }}
    >
      <div
        className="orbit-track"
        ref={row}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return;
          swiped.current = false;
          pointer.current = { x: e.clientX, id: e.pointerId };
        }}
        onPointerMove={(e) => {
          const start = pointer.current;
          if (!start || e.pointerId !== start.id || !e.buttons) return;
          if (Math.abs(e.clientX - start.x) > 12) {
            swiped.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
          }
        }}
        onPointerCancel={() => {
          pointer.current = null;
        }}
        onPointerUp={(e) => {
          const start = pointer.current;
          if (!start || e.pointerId !== start.id) return;
          pointer.current = null;
          if (swiped.current && count > 1) turn(e.clientX < start.x ? 1 : -1);
        }}
        onClickCapture={(e) => {
          if (e.detail && swiped.current) e.stopPropagation();
        }}
      >
        {entries.map((e, k) => {
          const delta = (k - current + count) % count;
          const step = delta > count / 2 ? delta - count : delta;
          if (Math.abs(step) > 2) return null;
          const angle = (step * 2 * Math.PI) / Math.min(5, count);
          const depth = Math.cos(angle);
          const lens = 1 / (1 - 0.36 * depth);
          return (
            <button
              key={e.id}
              title={e.title}
              data-index={k}
              style={{
                left: 50 + 31 * Math.sin(angle) * lens + '%',
                top: 43 + 18 * depth * lens + '%',
                transform: 'translate(-50%,-50%) scale(' + 0.64 * lens + ')',
                zIndex: Math.round(100 + depth * 50),
              }}
              tabIndex={step ? -1 : 0}
              aria-current={!step}
              onClick={() => (step ? turn(step) : go(e.id))}
            >
              <Bloom item={e} />
              <span>{e.title}</span>
            </button>
          );
        })}
      </div>
      <div className="orbit-controls">
        <button
          disabled={count < 2}
          aria-label="Turn left"
          onClick={() => turn(-1)}
        >
          ‹
        </button>
        <button className="primary" onClick={() => go(front.id)}>
          Open
        </button>
        <button
          disabled={count < 2}
          aria-label="Turn right"
          onClick={() => turn(1)}
        >
          ›
        </button>
      </div>
    </div>
  );
}
