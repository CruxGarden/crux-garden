import { useState } from 'react';

export type Line = { mine: boolean; body: string; at: number; alias?: string };
type Saved = { id: string; title: string; at: number; count: number };

async function request(token: string, input: object) {
  const response = await fetch('/api/visits', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw Error();
  return response.json();
}

export function SaveVisit({ token, lines }: { token: string; lines: Line[] }) {
  const [name, rename] = useState('');
  const [busy, wait] = useState(false);
  const [saved, remember] = useState<Line>();
  const [error, report] = useState(false);
  if (!lines.length) return null;
  return (
    <details>
      <summary>Save conversation</summary>
      <p>
        Keep the last {lines.length}{' '}
        {lines.length === 1 ? 'message' : 'messages'} on this Home. Anyone using
        this owner session can read them. Calls, files and Home backups are
        excluded.
      </p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy || !name.trim()) return;
          wait(true);
          report(false);
          try {
            // Delivery numbers belong only to the live visit.
            await request(token, {
              op: 'save',
              title: name.trim(),
              lines: lines.map(({ mine, body, at, alias }) => ({
                mine,
                body,
                at,
                alias,
              })),
            });
            remember(lines.at(-1));
          } catch {
            report(true);
          } finally {
            wait(false);
          }
        }}
      >
        <input
          aria-label="Conversation name"
          placeholder="Conversation name"
          value={name}
          maxLength={80}
          onChange={(e) => rename(e.target.value)}
        />
        <button disabled={busy || !name.trim() || saved === lines.at(-1)}>
          Save on this Home
        </button>
      </form>
      {error && (
        <p role="alert">Could not save this conversation on this Home.</p>
      )}
      {saved === lines.at(-1) && <p role="status">Conversation saved.</p>}
    </details>
  );
}

export function VisitHistory({
  token,
  back,
}: {
  token: string;
  back: () => void;
}) {
  const [items, list] = useState<Saved[]>([]);
  const [selection, select] = useState<{ item: Saved; lines: Line[] }>();
  const [busy, wait] = useState(false);
  const [error, report] = useState(false);
  const [loaded, setLoaded] = useState(false);
  async function run(task: () => Promise<void>) {
    wait(true);
    report(false);
    try {
      await task();
    } catch {
      report(true);
    } finally {
      wait(false);
    }
  }
  async function refresh() {
    const result = await request(token, { op: 'list' });
    list(result.items);
    setLoaded(true);
  }
  return (
    <>
      <button onClick={back}>Back to visit</button>
      <h3>Saved conversations</h3>
      {!loaded ? (
        <>
          <p>Only open these local messages on a private screen.</p>
          <button disabled={busy} onClick={() => run(refresh)}>
            Show saved conversations
          </button>
        </>
      ) : selection ? (
        <>
          <h4>{selection.item.title}</h4>
          <div role="log" aria-label="Saved messages">
            {selection.lines.map(({ mine, body, at, alias }, i) => (
              <div key={i} className={mine ? 'mine' : 'theirs'}>
                <small>
                  {alias
                    ? mine
                      ? alias + ' (you)'
                      : alias
                    : mine
                      ? 'You'
                      : 'Visitor'}{' '}
                  · {new Date(at).toLocaleString()}
                </small>
                <div dir="auto">{body}</div>
              </div>
            ))}
          </div>
          <button onClick={() => select(undefined)}>
            Back to conversations
          </button>
          <button
            disabled={busy}
            onClick={() => {
              if (
                !window.confirm(
                  'Delete this saved conversation from this Home?',
                )
              )
                return;
              void run(async () => {
                await request(token, { op: 'delete', id: selection.item.id });
                select(undefined);
                await refresh();
              });
            }}
          >
            Delete conversation
          </button>
        </>
      ) : (
        <>
          {!items.length && <p>No saved conversations.</p>}
          {items.map((item) => (
            <p key={item.id}>
              <button
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const { lines } = await request(token, {
                      op: 'open',
                      id: item.id,
                    });
                    select({ item, lines });
                  })
                }
              >
                {item.title}
              </button>{' '}
              {new Date(item.at).toLocaleString()}
            </p>
          ))}
        </>
      )}
      {error && (
        <p role="alert">
          This history is unavailable. Use the owner’s personal Home.
        </p>
      )}
    </>
  );
}
