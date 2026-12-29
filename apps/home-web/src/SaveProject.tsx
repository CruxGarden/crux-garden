import { useState } from 'react';
import type { Voice } from './jam';

type Creation = {
  token?: string;
  kind: 'file' | 'quiz' | 'website' | 'art' | 'music';
  title: string;
  body: string;
  voice?: Voice;
};

// Take a local copy of what was visible at the click, never an incoming
// instruction. A collaborator cannot choose a Library ID or update a project.
export function SaveProject({ token, kind, title, body, voice }: Creation) {
  const [copy, review] = useState<Creation | null>(null);
  const [name, rename] = useState('');
  const [pending, saving] = useState(false);
  const [message, notify] = useState('');
  if (!token) return null;
  async function save() {
    if (!copy || pending || !name.trim()) return;
    saving(true);
    try {
      const response = await fetch('/api/builder-project', {
        method: 'POST',
        mode: 'same-origin',
        redirect: 'error',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ...copy,
          action: 'save',
          title: name.trim(),
          confirm: true,
        }),
      });
      if (!response.ok) {
        notify(
          response.status === 409
            ? 'Finish importing first.'
            : 'Check the name and contents, then try again.',
        );
        return;
      }
      const result = await response.json();
      if (!result?.id || !result.parentId) throw Error();
      review(null);
      notify('Saved “' + name.trim() + '” to your Library.');
    } catch {
      review(null);
      notify('Save unconfirmed. Check Library before trying again.');
    } finally {
      saving(false);
    }
  }
  return (
    <div className="builder-session-line">
      {copy ? (
        <>
          <small>
            Copy from Connect ·{' '}
            {kind === 'music' ? 'Your part' : 'Shared project'}. Only save
            content you recognize.
          </small>
          {kind !== 'music' && kind !== 'art' && (
            <details className="builder-copy">
              <summary>Check the copy</summary>
              <pre dir="auto">{copy.body}</pre>
            </details>
          )}
          <input
            aria-label="Name in Library"
            value={name}
            disabled={pending}
            maxLength={120}
            onChange={(event) => rename(event.target.value)}
          />
          <button
            disabled={
              pending ||
              !name.trim() ||
              /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(name)
            }
            onClick={() => void save()}
          >
            Save copy
          </button>
          <button
            disabled={pending}
            onClick={() => {
              review(null);
              notify('');
            }}
          >
            Cancel
          </button>
          <small>
            This saves the moment you selected. Your chat and video stay out of
            the copy.
          </small>
        </>
      ) : (
        <button
          disabled={!body.trim()}
          onClick={() => {
            rename(title);
            review({ kind, body, title, voice });
            notify('');
          }}
        >
          {kind === 'music' ? 'Save my part' : 'Keep in Library'}
        </button>
      )}
      {message && <small role="status">{message}</small>}
    </div>
  );
}
