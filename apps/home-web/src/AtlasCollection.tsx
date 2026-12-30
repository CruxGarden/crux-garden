import { useRef } from 'react';
import { PlasmaIcon, type PlasmaItem } from './PlasmaIcon';
import type { Projection } from './navigation';

type Entry = PlasmaItem & { id: string; title: string };
type Props = {
  entries: Entry[];
  graph: Projection;
  project: (change: Partial<Projection>) => void;
  go: (id: string) => void;
};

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
              <PlasmaIcon item={e} />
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
              <PlasmaIcon item={e} />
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
