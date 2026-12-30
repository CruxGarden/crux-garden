import { useEffect, useRef, useState } from 'react';

type Props = {
  token: string;
  note: string;
  snapshot?: string;
  revision: string;
  visit: (id: string) => void;
};

type Comparison = { current: string; text: string; identical: boolean };

// Unmount on a change of focus or revision. Never reuse a comparison to
// authorize a restore against a newer note.
export function NoteVersions({
  token,
  note,
  snapshot,
  revision,
  visit,
}: Props) {
  const [title, rename] = useState('');
  const [naming, showName] = useState(false);
  const [pair, compare] = useState<Comparison>();
  const [busy, wait] = useState(false);
  const [error, report] = useState('');
  const pending = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => pending.current?.abort(), []);

  async function action(op: 'version' | 'mark' | 'restoreVersion') {
    if (pending.current) return;
    const request = new AbortController();
    pending.current = request;
    wait(true);
    report('');
    try {
      const response = await fetch('/api/note-version', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          op,
          cruxId: note,
          revision,
          ...(op === 'mark'
            ? { title: title.trim() }
            : { snapshotId: snapshot }),
        }),
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(20000)]),
      });
      if (response.status === 409) {
        compare(undefined);
        report(
          'This note changed or is unavailable. Reopen the note before trying again.',
        );
        return;
      }
      if (!response.ok) throw Error();
      const result = await response.json();
      if (request.signal.aborted) return;
      if (op === 'version') compare(result);
      else visit(op === 'mark' ? result.snapshotId : note);
    } catch {
      if (!request.signal.aborted)
        report(
          'Couldn’t confirm the result. Check the note in Home before trying again.',
        );
    } finally {
      pending.current = undefined;
      wait(false);
    }
  }
  return (
    <div role="group" aria-label="Note history" aria-busy={busy}>
      {!snapshot &&
        (naming ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void action('mark');
            }}
          >
            <input
              autoFocus
              maxLength={120}
              aria-label="Version name"
              placeholder="Version name"
              value={title}
              onChange={(event) => rename(event.target.value)}
            />
            <button disabled={!title.trim() || busy} type="submit">
              Save version
            </button>
            <button
              disabled={busy}
              type="button"
              onClick={() => {
                showName(false);
                report('');
              }}
            >
              Cancel
            </button>
          </form>
        ) : (
          <button onClick={() => showName(true)}>Save version</button>
        ))}
      {snapshot && !pair && (
        <button disabled={busy} onClick={() => action('version')}>
          Compare with current
        </button>
      )}
      {pair && (
        <>
          <h3>Saved text</h3>
          <div className="original-text">{pair.text || 'Empty note'}</div>
          {pair.identical ? (
            <p>Matches the current note.</p>
          ) : (
            <>
              {pair.current === pair.text && (
                <p>
                  The visible text matches, but the underlying links or
                  formatting differ.
                </p>
              )}
              <h3>Current text</h3>
              <div className="original-text">
                {pair.current || 'Empty note'}
              </div>
              <button
                disabled={busy}
                onClick={() => {
                  if (
                    window.confirm(
                      'Replace the current note with this saved text? Home keeps a recovery copy.',
                    )
                  )
                    void action('restoreVersion');
                }}
              >
                Restore this version
              </button>
            </>
          )}
          <button disabled={busy} onClick={() => compare(undefined)}>
            Close comparison
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
