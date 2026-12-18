import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LightingPicker, skyHour, type Lighting } from './GardenLighting';
import './home.css';

type Item = {
  id: string;
  parent: string | null;
  title: string;
  garden: boolean;
  text?: string;
};
type Garden = { items: Item[]; revision: string; focus: string };
type Draft = {
  op: 'create' | 'edit';
  id: string;
  title: string;
  garden: boolean;
  text: string;
  revision: string;
};
const key = location.hash.slice(1) || sessionStorage.getItem('home');
history.replaceState(null, '', '/');
if (key) sessionStorage.setItem('home', key);

async function files(draft?: Draft, revision?: string): Promise<Garden | null> {
  const response = await fetch('/api/files', {
    method: draft ? 'POST' : 'GET',
    headers: {
      Authorization: 'Bearer ' + key,
      ...(revision ? { 'If-None-Match': '"' + revision + '"' } : {}),
      ...(draft ? { 'Content-Type': 'application/json' } : {}),
    },
    body: draft ? JSON.stringify(draft) : undefined,
  });
  if (response.status === 304) return null;
  if (response.status === 409)
    throw Error(
      'Files changed or a migration is in progress. Copy your draft before reloading.',
    );
  if (response.status === 401)
    throw Error('Open this page again from Files in Crux Garden Home.');
  if (!response.ok)
    throw Error('Couldn’t complete that change. Check Files on the desktop.');
  return response.json();
}
const message = (e: unknown) =>
  e instanceof Error && !(e instanceof TypeError)
    ? e.message
    : 'Can’t reach Home. Check that the desktop app is running.';
function period(mode: Lighting) {
  const time = new Date();
  const hour = skyHour(mode, time.getHours() + time.getMinutes() / 60);
  return hour < 4
    ? 'midnight'
    : hour < 7
      ? 'dawn'
      : hour < 18
        ? 'day'
        : hour < 21
          ? 'twilight'
          : 'night';
}
function App() {
  const [mode, setMode] = useState<Lighting>('Local time');
  const [garden, setGarden] = useState<Garden>();
  const [selected, select] = useState('');
  const [draft, edit] = useState<Draft>();
  const editing = !!draft;
  const [error, report] = useState('');
  const [saving, save] = useState(false);
  const version = useRef('');
  const [light, tick] = useState(() => period(mode));
  useEffect(() => {
    tick(period(mode));
    const timer = setInterval(() => tick(period(mode)), 60000);
    return () => clearInterval(timer);
  }, [mode]);
  useEffect(() => {
    if (editing) {
      const guard = (event: BeforeUnloadEvent) => event.preventDefault();
      window.addEventListener('beforeunload', guard);
      return () => window.removeEventListener('beforeunload', guard);
    }
    let active = true,
      pending = false;
    async function refresh() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const next = await files(undefined, version.current);
        if (!active) return;
        report('');
        if (next) {
          version.current = next.revision;
          setGarden(next);
        }
      } catch (e) {
        if (active) report(message(e));
      } finally {
        pending = false;
      }
    }
    void refresh();
    const interval = setInterval(refresh, 2000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [editing]);
  const items = garden?.items ?? [];
  const current = items.find((i) => i.id === selected) ?? items[0];
  const folder = current?.garden
    ? current
    : items.find((i) => i.id === current?.parent);
  const children = items.filter((i) => i.parent === folder?.id);
  const path: Item[] = [];
  for (let item = folder; item; item = items.find((i) => i.id === item?.parent))
    path.unshift(item);
  function create(gardenType: boolean) {
    if (!folder || !garden) return;
    edit({
      op: 'create',
      id: folder.id,
      revision: garden.revision,
      title: '',
      text: '',
      garden: gardenType,
    });
  }
  async function submit() {
    if (!draft || saving) return;
    save(true);
    try {
      const next = await files(draft);
      if (next) {
        version.current = next.revision;
        setGarden(next);
        select(next.focus);
        report('');
        edit(undefined);
      }
    } catch (e) {
      report(message(e));
    } finally {
      save(false);
    }
  }
  return (
    <main data-light={light}>
      <header>
        <img src="/mark.png" alt="" />
        <span>Crux Garden</span>
        <LightingPicker mode={mode} onChange={setMode} />
      </header>
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      {!garden && !error && <p role="status">Opening your Garden…</p>}
      {folder && current && garden && (
        <>
          <nav aria-label="Location">
            {path.map((i) => (
              <button
                key={i.id}
                disabled={!!draft}
                onClick={() => select(i.id)}
              >
                {i.title}
              </button>
            ))}
          </nav>
          <div className="panes">
            <section aria-label="Files" hidden={!!draft}>
              <div className="actions">
                <button className="primary" onClick={() => create(false)}>
                  New Crux
                </button>
                <button onClick={() => create(true)}>New Garden</button>
              </div>
              {children.length === 0 && <p>This Garden is empty.</p>}
              {children.map((i) => (
                <button
                  key={i.id}
                  className="row"
                  aria-current={current.id === i.id}
                  onClick={() => select(i.id)}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      d={
                        i.garden
                          ? 'M2 6Q2 4 4 4H9L12 7H20Q22 7 22 9V18Q22 20 20 20H4Q2 20 2 18Z'
                          : 'M5 3H15L19 7V21H5Z M9 11H15 M9 15H14'
                      }
                    />
                  </svg>
                  {i.title}
                </button>
              ))}
            </section>
            <article>
              {draft ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void submit();
                  }}
                >
                  <h1>
                    {draft.op === 'edit'
                      ? draft.title
                      : draft.garden
                        ? 'New Garden'
                        : 'New Crux'}
                  </h1>
                  {draft.op === 'create' && (
                    <label>
                      Name
                      <input
                        autoFocus
                        required
                        maxLength={120}
                        value={draft.title}
                        onChange={(e) =>
                          edit({ ...draft, title: e.target.value })
                        }
                      />
                    </label>
                  )}
                  {!draft.garden && (
                    <label>
                      Note
                      <textarea
                        autoFocus={draft.op === 'edit'}
                        maxLength={12000}
                        value={draft.text}
                        onChange={(e) =>
                          edit({ ...draft, text: e.target.value })
                        }
                      />
                    </label>
                  )}
                  <div className="actions">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => {
                        edit(undefined);
                        report('');
                      }}
                    >
                      Cancel
                    </button>
                    <button
                      className="primary"
                      disabled={saving || !draft.title.trim()}
                    >
                      {saving ? 'Saving…' : 'Save'}
                    </button>
                  </div>
                </form>
              ) : current.garden ? (
                <div className="center">
                  <img src="/mark.png" alt="" />
                  <h1>{current.title}</h1>
                  <p>
                    {children.length
                      ? children.length +
                        (children.length === 1 ? ' item' : ' items')
                      : 'Create a Crux to start a note.'}
                  </p>
                </div>
              ) : (
                <>
                  <h1>{current.title}</h1>
                  {current.text !== undefined ? (
                    <>
                      <p className="note">{current.text || 'Empty note'}</p>
                      <button
                        className="primary"
                        onClick={() =>
                          edit({
                            op: 'edit',
                            id: current.id,
                            revision: garden.revision,
                            title: current.title,
                            garden: false,
                            text: current.text ?? '',
                          })
                        }
                      >
                        Edit note
                      </button>
                    </>
                  ) : (
                    <p>Open this file in the desktop app.</p>
                  )}
                </>
              )}
            </article>
          </div>
        </>
      )}
    </main>
  );
}
createRoot(document.getElementById('home')!).render(<App />);
