import { useEffect, useRef, useState } from 'react';
import { AccessDenied, localError, localHome } from './LocalHome';
import { ToolIcon } from './ToolIcon';
import { GyroButton } from './GyroButton';

type Entry = { id: string; title: string };
type SharedView = {
  revision: string;
  folder: Entry & { parent?: string | null };
  rows: (Entry & { kind: 'folder' | 'note' | 'file'; by: string; size?: number })[];
  note?: Entry & { text: string; by: string };
};
type Draft = Entry & { op: 'save' | 'note' | 'folder'; text: string; revision: string };

export function Shared({ token, close }: { token: string; close: () => void }) {
  const panel = useRef<HTMLDialogElement>(null);
  const active = useRef<AbortController | undefined>(undefined);
  const [place, locate] = useState<string | null>();
  const [state, show] = useState<SharedView>();
  const [busy, wait] = useState(false);
  const [error, report] = useState('');
  const [draft, edit] = useState<Draft>();
  const original = draft?.op === 'save' ? state?.note : undefined;
  const dirty =
    !!draft && (draft.title !== (original?.title ?? '') || draft.text !== (original?.text ?? ''));
  useEffect(() => {
    if (!dirty) return;
    const guard = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty]);
  function discard() {
    if (active.current || (dirty && !window.confirm('Discard your changes?'))) return false;
    edit(undefined);
    report('');
    return true;
  }
  async function request(input: { op: 'list' | 'open'; id?: string } | Draft) {
    if (active.current) return;
    const controller = (active.current = new AbortController());
    wait(true);
    report('');
    try {
      const writing = 'revision' in input;
      const result = await localHome<SharedView>(
        token,
        'shared',
        writing
          ? {
              op: input.op,
              id: input.id,
              revision: input.revision,
              title: input.title.trim(),
              ...(input.op !== 'folder' && { text: input.text }),
            }
          : input,
        controller.signal, locate,
      );
      if (controller.signal.aborted) return;
      if (input.op === 'open' && (!result.note || result.note.id !== input.id))
        throw new Error('This note is unavailable.');
      show(result);
      edit(
        input.op === 'open' && result.note
          ? {
              op: 'save',
              id: result.note.id,
              title: result.note.title,
              text: result.note.text,
              revision: result.revision,
            }
          : undefined,
      );
      panel.current?.scrollTo(0, 0);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof AccessDenied) {
        show(undefined);
        edit(undefined);
      }
      report(localError(error));
    } finally {
      if (active.current === controller) {
        active.current = undefined;
        wait(false);
      }
    }
  }
  useEffect(() => {
    panel.current?.showModal();
    void request({ op: 'list' });
    return () => {
      active.current?.abort();
      active.current = undefined;
    };
  }, [token]);
  function create(op: 'folder' | 'note') {
    if (!state) return;
    report('');
    edit({ op, id: state.folder.id, title: '', text: '', revision: state.revision });
  }
  return (
    <dialog
      className="connections atlas-editor shared"
      ref={panel}
      aria-label="Shared"
      onCancel={(event) => {
        event.preventDefault();
        if (discard()) close();
      }}
    >
      <div className="companion-heading">
        <h2>{state?.folder.title || 'Shared'}</h2>
        <GyroButton title={draft ? draft.title : state?.folder.title ?? ''} area="shared"
          location={state ? place : null} place="Shared" disabled={!state} />
        <button
          disabled={busy}
          onClick={() => {
            if (discard()) close();
          }}
        >
          <ToolIcon name="close" label="Close" />
        </button>
      </div>
      <small>Shared with everyone on this Home</small>
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">Working…</p>}
      <fieldset disabled={busy}>
        {draft ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void request(draft);
            }}
          >
            <label>
              Title
              <input
                autoFocus
                required
                maxLength={80}
                value={draft.title}
                onChange={(e) => edit({ ...draft, title: e.target.value })}
              />
            </label>
            {draft.op !== 'folder' && (
              <label>
                Note
                <textarea
                  value={draft.text}
                  maxLength={16000}
                  onChange={(e) => edit({ ...draft, text: e.target.value })}
                />
              </label>
            )}
            <div className="actions">
              <button className="primary" disabled={!draft.title.trim() || !dirty}>
                {draft.op === 'folder' ? 'Create' : 'Save'}
              </button>
              <button type="button" onClick={discard}>
                {dirty ? 'Cancel' : 'Back'}
              </button>
            </div>
          </form>
        ) : (
          <>
            <div className="actions">
              {state?.folder.parent && (
                <button onClick={() => request({ op: 'list', id: state.folder.parent! })}>
                  <ToolIcon name="back" label="Up" />
                </button>
              )}
              {state && (
                <>
                  <button onClick={() => create('folder')}>
                    <ToolIcon name="folder" label="New folder" />
                  </button>
                  <button onClick={() => create('note')}>
                    <ToolIcon name="note" label="New note" />
                  </button>
                </>
              )}
              <button onClick={() => request({ op: 'list', id: state?.folder.id })}>Refresh</button>
            </div>
            {state?.rows.length === 0 && <p>Empty folder</p>}
            {state?.rows.map((row) => (
              <div className="shared-row" key={row.id}>
                {row.kind === 'file' ? (
                  <span>{row.title}</span>
                ) : (
                  <button
                    className="row"
                    aria-label={row.title}
                    onClick={() =>
                      request({ op: row.kind === 'folder' ? 'list' : 'open', id: row.id })
                    }
                  >
                    <ToolIcon name={row.kind === 'folder' ? 'library' : 'meta'} label={row.kind} />
                    {row.title}
                  </button>
                )}
                <small>{row.by}</small>
              </div>
            ))}
          </>
        )}
      </fieldset>
    </dialog>
  );
}
