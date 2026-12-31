import { ToolIcon } from './ToolIcon';
import { type CSSProperties, useRef } from 'react';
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
  // Center the occupied span, from the smallest back card to the full-size
  // front caption. A partial page has a different back angle.
  const slots = Math.min(5, count);
  const stepAngle = (2 * Math.PI) / slots;
  const back = Math.cos(Math.floor(slots / 2) * stepAngle);
  const lensAt = (depth: number) => 1 / (1 - 0.36 * depth);
  const offset = (depth: number) => 18 * depth * lensAt(depth);
  const middle = 50 - (offset(1) + offset(back)) / 2;
  const lift = (1 - 0.64 * lensAt(back)) / 4;

  const spread = (angle: number) => 31 * Math.sin(angle) * lensAt(Math.cos(angle));
  // The front has a row to itself. Paired captions share a row, and the
  // back row passes between the two side icons on a four or five item page.
  const wing = `calc(${spread(stepAngle)}cqi - var(--orbit-size) * ${0.32 * lensAt(Math.cos(stepAngle))})`;
  function captionSpace(step: number) {
    const backRow = Math.abs(step) === 2;
    const outer = backRow ? wing : '50cqi';
    if (!step || slots <= 2 || (backRow && slots === 4)) return [outer, outer];
    const inner = !backRow && slots >= 4 ? 'calc(var(--orbit-size) / -2)' : '0px';
    return step < 0 ? [outer, inner] : [inner, outer];
  }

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
        style={{
          '--orbit-center': `calc(${middle}% - var(--orbit-card) * ${lift})`,
        } as CSSProperties}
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
          const angle = step * stepAngle;
          const depth = Math.cos(angle);
          const scale = 0.64 * lensAt(depth);
          const x = spread(angle);
          const [left, right] = captionSpace(step);
          return (
            <button
              key={e.id}
              title={e.title}
              data-index={k}
              style={{
                left: 50 + x + '%',
                '--caption-left': `calc((${left} + ${x}cqi - 3px) / ${scale})`,
                '--caption-right': `calc((${right} - ${x}cqi - 3px) / ${scale})`,
                top: `calc(var(--orbit-center) + ${offset(depth)}%)`,
                transform: 'translate(-50%,-50%) scale(' + scale + ')',
                zIndex: Math.round(100 + depth * 50),
              } as CSSProperties}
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
          <ToolIcon name="back" label="Turn left" />
        </button>
        <button className="primary" onClick={() => go(front.id)}>
          <ToolIcon name="open" label="Open" />
        </button>
        <button
          disabled={count < 2}
          aria-label="Turn right"
          onClick={() => turn(1)}
        >
          <ToolIcon name="forward" label="Turn right" />
        </button>
      </div>
    </div>
  );
}
