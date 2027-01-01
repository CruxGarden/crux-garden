import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppEditing } from './navigation';
import { appPages } from '../../home-desktop/garden-view/BuilderFormat.js';
import { AppPlayer } from './AppPlayer';
import { GyroButton } from './GyroButton';

type Props = {
  token: string;
  revision: string;
  app?: { id: string; title: string; pinned: boolean; repair?: boolean };
  changed: (action: string, id: string) => void;
};

const example =
  '# Stargazing\n= Stars\n[ ] Spotted the moon\n> Field guide\n# Field guide\nCount the stars you can see.\n> Stargazing';

export function AtlasAppEditor({ token, revision, app, changed }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const active = useRef<AbortController | undefined>(undefined);
  const [draft, edit] = useState<{
    title: string;
    body: string;
    revision: string;
  }>();
  const [error, report] = useState('');
  const [busy, wait] = useState(false);
  const [notice, notify] = useState('');
  const parsed = draft && appPages(draft.body);
  useEffect(() => () => active.current?.abort(), []);
  const setEditing = useContext(AppEditing);
  const open = !!draft;
  useLayoutEffect(() => {
    if (!open) return;
    setEditing(true);
    dialog.current?.showModal();
    return () => setEditing(false);
  }, [open, setEditing]);

  function close() {
    dialog.current?.close();
    edit(undefined);
    report('');
  }

  async function perform(
    action: 'read' | 'save' | 'create' | 'addToApps' | 'removeFromApps',
  ) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    wait(true);
    notify('');
    report('');
    try {
      const response = await fetch('/api/atlas-app', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(20000),
        ]),
        body: JSON.stringify({
          action,
          revision: draft?.revision ?? revision,
          id: app?.id,
          ...(action === 'create' && { title: draft?.title.trim() }),
          ...(draft && { body: draft.body }),
        }),
      });
      if (response.status === 409) {
        report(
          'Library changed. Copy any draft here and reopen the app before saving.',
        );
        return;
      }
      if (response.status === 422) {
        report('Check the app name and contents before saving.');
        return;
      }
      if (!response.ok) throw Error();
      const saved = await response.json();
      if (controller.signal.aborted) return;
      if (action === 'read') {
        edit({ title: saved.title, body: saved.body, revision });
        return;
      }
      close();
      changed(action, saved.id);
      if (action !== 'create')
        notify(
          action === 'save'
            ? 'Saved in Library.'
            : saved.pinned
              ? 'Added to Apps.'
              : 'Removed from Apps. Your app is still in Library.',
        );
    } catch {
      if (!controller.signal.aborted)
        report(
          'Couldn’t confirm the result. Check Library before trying again.',
        );
    } finally {
      active.current = undefined;
      wait(false);
    }
  }
  return (
    <div role="group" aria-label="Builder">
      <button
        disabled={busy}
        onClick={() => {
          if (app) void perform('read');
          else {
            report('');
            edit({ title: '', body: example, revision });
          }
        }}
      >
        {app ? 'Edit app' : 'New app'}
      </button>
      {app?.repair && <p role="status">Edit the design to run this app again.</p>}
      {app && (app.pinned || !app.repair) && (
        <button
          disabled={busy}
          onClick={() => perform(app.pinned ? 'removeFromApps' : 'addToApps')}
        >
          {app.pinned ? 'Remove from Apps' : 'Add to Apps'}
        </button>
      )}
      {notice && <p role="status">{notice}</p>}
      {!draft && error && <p role="alert">{error}</p>}
      {draft && (
        <dialog
          className="connections atlas-editor"
          ref={dialog}
          aria-label="Build an app"
          onCancel={(event) => {
            event.preventDefault();
            if (!busy) close();
          }}
        >
          <div className="companion-heading">
            <h2>{app ? app.title : 'New app'}</h2>
            <GyroButton title={draft.title} id={app?.id} area="atlas-app" place="Builder" />
          </div>
          {!app && (
            <label>
              App name
              <input
                readOnly={busy}
                value={draft.title}
                maxLength={120}
                onChange={(e) => edit({ ...draft, title: e.target.value })}
              />
            </label>
          )}
          <label>
            App design
            <textarea
              readOnly={busy}
              value={draft.body}
              maxLength={12000}
              onChange={(e) => edit({ ...draft, body: e.target.value })}
            />
          </label>
          <p>
            Use # for a page, = for a counter, [ ] for a task and &gt; for a
            link to a page.
          </p>
          <button
            className="primary"
            disabled={busy || !draft.title.trim() || !parsed?.pages}
            onClick={() => perform(app ? 'save' : 'create')}
          >
            Save in Library
          </button>
          <button disabled={busy} onClick={close}>
            Cancel
          </button>
          {error && <p role="alert">{error}</p>}
          {parsed?.problem && <p role="status">{parsed.problem}</p>}
          {parsed?.pages && <AppPlayer key={draft.body} pages={parsed.pages} />}
        </dialog>
      )}
    </div>
  );
}
