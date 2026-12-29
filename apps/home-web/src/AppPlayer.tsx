import { useRef, useState } from 'react';
import type { AppPage } from '../../home-desktop/garden-view/BuilderFormat.js';

// Each player owns their values. Connect only sends edits to the document.
export function AppPlayer({ pages }: { pages: AppPage[] }) {
  const [index, setPage] = useState(0);
  const [values, set] = useState<Record<number, number>>({});
  const trail = useRef<number[]>([]);
  const heading = useRef<HTMLHeadingElement>(null);
  const page = pages[index];
  function turn(next?: number) {
    if (next == null || !pages[next] || next === index) return;
    if (next === trail.current.at(-1)) trail.current.pop();
    else trail.current = [...trail.current, index].slice(-32);
    setPage(next);
    heading.current?.focus();
  }
  if (!page) return null;
  return (
    <div className="app-player" role="region" aria-label="App preview">
      {trail.current.length > 0 && (
        <button onClick={() => turn(trail.current.at(-1))}>
          Previous page
        </button>
      )}
      <h2 tabIndex={-1} ref={heading} aria-live="polite" dir="auto">
        {page.title}
      </h2>
      <div key={index} className="app-page">
        {page.blocks.map(({ text, type, target }, i) => {
          const key = index * 100 + i;
          const value = values[key] ?? 0;
          const change = (n: number) => set((old) => ({ ...old, [key]: n }));
          if (type === 'link')
            return (
              <button key={key} onClick={() => turn(target)}>
                <bdi>{text}</bdi> →
              </button>
            );
          if (type === 'task')
            return (
              <button
                key={key}
                aria-pressed={!!value}
                onClick={() => change(1 - value)}
              >
                <span aria-hidden="true">{value ? '✓' : '○'}</span>{' '}
                <bdi>{text}</bdi>
              </button>
            );
          if (type === 'counter')
            return (
              <div key={key} className="actions">
                <bdi>{text}</bdi>
                <button
                  aria-label={'Decrease ' + text}
                  disabled={!value}
                  onClick={() => change(value - 1)}
                >
                  −
                </button>
                <output>{value}</output>
                <button
                  aria-label={'Increase ' + text}
                  disabled={value >= 9999}
                  onClick={() => change(value + 1)}
                >
                  +
                </button>
              </div>
            );
          return (
            <p key={key} dir="auto">
              {text}
            </p>
          );
        })}
      </div>
    </div>
  );
}
