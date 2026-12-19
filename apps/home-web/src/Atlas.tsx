import { useState, useEffect } from 'react';

type Node = {
  id: string;
  title: string;
  parentId?: string;
  role?: string;
  version?: boolean;
  garden: boolean;
  note?: boolean;
};
type Branch = {
  nodes: Node[];
  edges: { src: string; dst: string; placement: boolean }[];
  window: { focus: string; ids: string[]; total: number; start: number };
  detail: {
    id: string;
    title: string;
    location?: string;
    size?: number;
    type?: string;
    children: number;
    tags: string[];
    album?: string;
    captured?: number;
    tracks?: number;
  };
};
type Props = {
  token: string;
  selected: string;
  results?: { title: string; items: Node[] };
  revision: string;
  open: (id: string) => void;
  search: (tag: string) => void;
};

export function Atlas({
  token,
  selected,
  revision,
  open,
  search,
  results,
}: Props) {
  const [trail, visit] = useState<string[]>([]);
  const focus = trail.at(-1) ?? selected;
  const [meta, inspect] = useState(false);
  const [start, page] = useState(0);
  const [branch, show] = useState<Branch>();
  const [failed, fail] = useState(false);
  // A filter is a temporary center. Clicking through follows the real
  // relationships and Back returns to this search without moving any files.
  const matches = trail.length === 0 ? results : undefined;
  useEffect(() => {
    if (matches) return;
    const controller = new AbortController();
    fail(false);
    const params = new URLSearchParams({ id: focus, start: String(start) });
    fetch('/api/atlas?' + params, {
      headers: { Authorization: 'Bearer ' + token },
      signal: controller.signal,
    })
      .then((r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then((value) => {
        if (!controller.signal.aborted) show(value);
      })
      .catch(() => {
        if (!controller.signal.aborted) fail(true);
      });
    return () => controller.abort();
  }, [token, focus, revision, start, matches]);
  if (failed) return <p role="alert">Reopen Atlas to reconnect to Home.</p>;
  const source: Branch | undefined = matches
    ? {
        nodes: [
          { id: 'search', title: matches.title, garden: true, role: 'search' },
          ...matches.items,
        ],
        edges: [],
        window: {
          focus: 'search',
          ids: matches.items.map((item) => item.id),
          start: 0,
          total: matches.items.length,
        },
        detail: {
          id: 'search',
          title: matches.title,
          children: matches.items.length,
          tags: [],
        },
      }
    : branch;
  if (!source) return <p role="status">Opening Atlas…</p>;
  const { nodes, edges, window: range, detail } = source;
  const item = nodes.find((n) => n.id === range.focus);
  if (!item || !detail || detail.id !== item.id)
    return <p>Selection unavailable.</p>;
  const go = (id: string) => {
    page(0);
    show(undefined);
    visit((old) => [...old.slice(-63), id]);
  };
  const linked = edges
    .filter((e) => !e.placement && (e.src === item.id || e.dst === item.id))
    .map((e) => (e.src === item.id ? e.dst : e.src));
  const context = [...new Set([item.parentId, ...linked])].filter(
    (id): id is string => !!id && id !== item.id,
  );
  const extra = context.filter((id) => !range.ids.includes(id));
  const section = range.start + range.ids.length;
  const group = range.ids.slice(
    Math.max(0, start - range.start),
    Math.max(0, start - range.start) + 6,
  );
  const near = [...new Set([...extra.slice(0, 2), ...group])].flatMap((id) =>
    nodes.filter((n) => n.id === id),
  );
  const points = near.map((n, i) => {
    const angle = (i * 2 * Math.PI) / near.length - Math.PI / 2;
    return { ...n, x: 50 + Math.cos(angle) * 36, y: 48 + Math.sin(angle) * 36 };
  });
  const location = detail.location;
  return (
    <div className="atlas" role="region" aria-label="Atlas">
      <div className="actions">
        {trail.length > 0 && (
          <button
            onClick={() => {
              page(0);
              show(undefined);
              visit((t) => t.slice(0, -1));
            }}
          >
            Back
          </button>
        )}
        <div className="switch" role="group" aria-label="Atlas view">
          <button aria-pressed={!meta} onClick={() => inspect(false)}>
            Graph
          </button>
          <button aria-pressed={meta} onClick={() => inspect(true)}>
            Meta
          </button>
        </div>
      </div>
      <div className="atlas-title">
        <h1>{item.title}</h1>
        {(!item.role || item.role === 'library') && !item.version && (
          <button className="primary" onClick={() => open(item.id)}>
            Open in Files
          </button>
        )}
      </div>
      {meta ? (
        <dl className="facts" key={item.id}>
          <dt>Kind</dt>
          <dd>
            {matches
              ? 'Search results on this page'
              : item.version
                ? 'Version'
                : item.garden
                  ? 'Folder'
                  : item.note
                    ? 'Note'
                    : detail.type || 'App'}
          </dd>
          {location && (
            <>
              <dt>Location</dt>
              <dd>{location}</dd>
            </>
          )}
          {item.garden && (
            <>
              <dt>Contents</dt>
              <dd>{detail.children.toLocaleString()}</dd>
            </>
          )}
          {detail.size != null && (
            <>
              <dt>Size</dt>
              <dd>{detail.size.toLocaleString()} bytes</dd>
            </>
          )}
          {detail.album && (
            <>
              <dt>Album</dt>
              <dd>{detail.album}</dd>
            </>
          )}
          {detail.captured != null && (
            <>
              <dt>Captured</dt>
              <dd>{new Date(detail.captured).toLocaleString()}</dd>
            </>
          )}
          {detail.tracks != null && (
            <>
              <dt>Tracks</dt>
              <dd>{detail.tracks}</dd>
            </>
          )}
          {detail.tags.length > 0 && (
            <>
              <dt>Tags</dt>
              <dd>
                {detail.tags.map((tag) => (
                  <button key={tag} onClick={() => search('#' + tag)}>
                    #{tag}
                  </button>
                ))}
              </dd>
            </>
          )}
        </dl>
      ) : (
        <>
          <div
            key={item.id}
            className="sky"
            role="group"
            aria-label="Connections"
          >
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              {points.map((p) => (
                <line key={p.id} x1="50" y1="48" x2={p.x} y2={p.y} />
              ))}
            </svg>
            <button
              className="pearl core"
              aria-label={'Inspect ' + item.title}
              onClick={() => inspect(true)}
            />
            {points.map((p) => (
              <button
                key={p.id}
                className="pearl"
                style={{ left: p.x + '%', top: p.y + '%' }}
                title={p.title}
                aria-label={p.title}
                onClick={() => go(p.id)}
              >
                <span>
                  {p.title.length > 23
                    ? p.title.slice(0, 11) + '…' + p.title.slice(-9)
                    : p.title}
                </span>
              </button>
            ))}
          </div>
          {range.total > 6 && (
            <div className="actions">
              <button
                disabled={start === 0}
                onClick={() => page(Math.max(0, start - 6))}
              >
                Previous
              </button>
              <small>
                {start + 1}–{Math.min(start + 6, section)} of {range.total}
              </small>
              <button
                disabled={start + 6 >= range.total}
                onClick={() => page(start + 6)}
              >
                Next
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

type Directory = {
  id: string;
  title: string;
  parent: string | null;
  items: Node[];
  start: number;
  total: number;
};
export function Destination({
  token,
  root,
  exclude,
  parent,
  choose,
}: {
  token: string;
  root: string;
  exclude: string;
  parent?: string;
  choose: (id: string) => void;
}) {
  const [at, set] = useState({ id: root, start: 0 });
  const [dir, show] = useState<Directory>();
  const [failed, fail] = useState(false);
  useEffect(() => {
    const ctl = new AbortController();
    const params = new URLSearchParams({
      id: at.id,
      start: String(at.start),
      exclude,
    });
    fetch('/api/destinations?' + params, {
      headers: { Authorization: 'Bearer ' + token },
      signal: ctl.signal,
    })
      .then((r) => r.json())
      .then((data) => {
        if (!data.directory) throw Error();
        if (!ctl.signal.aborted) show(data.directory);
      })
      .catch(() => {
        if (!ctl.signal.aborted) fail(true);
      });
    return () => ctl.abort();
  }, [at, exclude, token]);
  if (failed) return <p role="alert">Reopen Move to refresh folders.</p>;
  if (!dir) return <p>Finding folders…</p>;
  function navigate(id: string, start = 0) {
    choose('');
    show(undefined);
    set({ id, start });
  }
  return (
    <fieldset>
      <legend>Destination</legend>
      {dir.parent && (
        <button type="button" onClick={() => navigate(dir.parent!)}>
          Up
        </button>
      )}
      <label>
        <input
          required
          type="radio"
          name="to"
          disabled={dir.id === parent}
          onChange={() => choose(dir.id)}
        />
        {dir.title}
      </label>
      {dir.items.map((i) => (
        <button key={i.id} type="button" onClick={() => navigate(i.id)}>
          {i.title}
        </button>
      ))}
      {dir.start > 0 && (
        <button type="button" onClick={() => navigate(dir.id, dir.start - 24)}>
          Previous
        </button>
      )}
      {dir.start + dir.items.length < dir.total && (
        <button type="button" onClick={() => navigate(dir.id, dir.start + 24)}>
          Next
        </button>
      )}
    </fieldset>
  );
}
