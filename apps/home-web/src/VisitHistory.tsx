import { headerLocation } from './homeLocations';
import { GyroButton } from './GyroButton';
import { useRef, useState } from 'react';

export type Line = { mine: boolean; body: string; at: number; alias?: string };
type Saved = { id: string; title: string; at: number; count: number };

async function request(token: string, input: object, locate?: (id?:string|null)=>void) {
  const response = await fetch('/api/visits', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw Error();
  locate?.(headerLocation(response));
  return response.json();
}

export function SaveVisit({ token, lines }: { token: string; lines: Line[] }) {
  const [name, rename] = useState('');
  const submitting = useRef(false);
  const [busy, wait] = useState(false);
  const [saved, remember] = useState<Line>();
  const [uncertain, report] = useState<{
    title: string;
    last: Line;
    nonce: string;
  }>();
  const last = lines.at(-1);
  if (!last) return null;
  const title = name.trim();
  // The live transcript only appends and drops old lines. A new last line
  // or title is a different save, never a retry of the previous snapshot.
  const retry = uncertain?.last === last && uncertain.title === title;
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
          if (submitting.current || !title || saved === last) return;
          const nonce = retry
            ? uncertain.nonce
            : crypto.randomUUID().replaceAll('-', '');
          submitting.current = true;
          wait(true);
          try {
            // Delivery numbers belong only to the live visit.
            const result = await request(token, {
              op: 'save',
              nonce,
              title,
              lines: lines.map(({ mine, body, at, alias }) => ({
                mine,
                body,
                at,
                alias,
              })),
            });
            if (
              typeof result?.id !== 'string' ||
              !/^[a-f0-9]{32}$/.test(result.id)
            )
              throw Error();
            report(undefined);
            remember(last);
          } catch {
            report({ title, last, nonce });
          } finally {
            submitting.current = false;
            wait(false);
          }
        }}
      >
        <input
          aria-label="Conversation name"
          placeholder="Conversation name"
          value={name}
          disabled={busy}
          maxLength={80}
          onChange={(e) => rename(e.target.value)}
        />
        <button disabled={busy || !title || saved === last}>
          Save on this Home
        </button>
      </form>
      {uncertain && !busy && (
        <p role="alert">
          Save not confirmed.{' '}
          {retry
            ? 'Try saving again to keep just one copy.'
            : 'The name or messages changed. Saving now creates a separate copy.'}
        </p>
      )}
      {saved === last && <p role="status">Conversation saved.</p>}
    </details>
  );
}

export function VisitHistory({
  embedded,
  token,
  back,
}: {
  token: string;
  back: () => void;
  embedded?: boolean;
}) {
  const [place, locate] = useState<string | null>();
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
    const result = await request(token, { op: 'list' }, locate);
    list(result.items);
    setLoaded(true);
  }
  return (
    <>
      <button onClick={back}>Back to visit</button>
      <h3>Saved conversations</h3>
      {!embedded && loaded && !error && <GyroButton title="Saved conversations" area="visits" location={place} />}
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
