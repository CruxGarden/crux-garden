import { useLayoutEffect, useRef, useState } from 'react';
import { MobileCopy } from './MobileArchive';
import type { Voice } from './jam';
import {
  ownerRequest,
  ProjectSnapshot,
  type Original,
} from './AtlasInvitation';

declare const __MOBILE_VISIT__: boolean;

export type Creation = {
  kind: 'file' | 'quiz' | 'website' | 'art' | 'music' | 'app';
  title: string;
  body: string;
  voice?: Voice;
};

type Props = Creation & {
  token?: string;
  original?: Original;
  locked?: boolean;
};

// A review freezes exactly what the local author chose. Later edits from the
// peer cannot change the text being approved or select the destination.
export function SaveProject({
  token,
  kind,
  title,
  body,
  voice,
  original,
  locked,
}: Props) {
  const [copy, review] = useState<Creation | null>(null);
  const [target, setTarget] = useState<Original>();
  const [name, rename] = useState('');
  const [pending, saving] = useState(false);
  const [message, notify] = useState('');
  const area = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (copy) {
      area.current?.focus({ preventScroll: true });
      area.current?.scrollIntoView({ block: 'center' });
    }
  }, [copy, target]);
  if (typeof __MOBILE_VISIT__ !== 'undefined' && __MOBILE_VISIT__)
    return (
      <MobileCopy creation={{ kind, title, body, voice }} locked={locked} />
    );
  if (!token) return null;
  function begin(destination?: Original) {
    setTarget(destination);
    rename(title);
    review({ kind, body, title, voice });
    notify('');
  }
  async function save() {
    if (
      !token ||
      !copy ||
      pending ||
      (target ? target.grant !== original?.grant : !name.trim())
    )
      return;
    saving(true);
    try {
      const response = await ownerRequest(
        token,
        target
          ? {
              action: 'update',
              grant: target.grant,
              body: copy.body,
              voice: copy.voice,
              confirm: true,
            }
          : {
              ...copy,
              action: 'save',
              title: name.trim(),
              confirm: true,
            },
      );
      if (!response.ok) {
        if (response.status >= 500) throw Error();
        if (response.status === 409 && target) {
          setTarget(undefined);
          notify(
            'The original changed or access expired. You can save the reviewed version as a separate copy.',
          );
        } else
          notify(
            response.status === 409
              ? 'Finish importing first.'
              : 'Check the name and contents, then try again.',
          );
        return;
      }
      const result = await response.json();
      if (target ? result?.saved !== true : !result?.id || !result.parentId)
        throw Error();
      review(null);
      notify(
        target
          ? 'Saved changes to “' + target.title + '”.'
          : 'Saved “' + name.trim() + '” to your Library.',
      );
    } catch {
      // A missing receipt cannot tell us whether the write committed. Keep
      // the reviewed snapshot while the live draft continues to change.
      notify('Save unconfirmed. Check Library before trying again.');
    } finally {
      saving(false);
    }
  }
  return (
    <div
      className="builder-session-line builder-save"
      role="group"
      aria-label={
        target ? 'Review changes to the original' : 'Save a copy in Library'
      }
      data-review={!!copy || undefined}
      ref={area}
      tabIndex={-1}
    >
      {copy ? (
        <>
          {target ? (
            <>
              <strong>
                Save changes to <bdi>{target.title}</bdi>?
              </strong>
              <ProjectSnapshot {...copy} />
              <small>
                Only the {copy.kind === 'music' ? 'part you played' : 'content'}{' '}
                shown here will replace the original. Later edits stay in the
                shared draft.
              </small>
              <button
                disabled={pending || target.grant !== original?.grant}
                onClick={() => void save()}
              >
                Save changes
              </button>
            </>
          ) : (
            <>
              <small>
                Copy from Connect ·{' '}
                {copy.kind === 'music' ? 'Your part' : 'Shared project'}. Only
                save content you recognize.
              </small>
              <details className="builder-copy">
                <summary>Check the copy</summary>
                <ProjectSnapshot {...copy} />
              </details>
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
            </>
          )}
          <button
            disabled={pending}
            onClick={() => {
              review(null);
              notify('');
            }}
          >
            Cancel
          </button>
          {!target && (
            <small>
              This saves the moment you selected. Your chat and video stay out
              of the copy.
            </small>
          )}
        </>
      ) : (
        <>
          {original && (
            <button
              disabled={locked || !body.trim()}
              onClick={() => begin(original)}
            >
              Review changes
            </button>
          )}
          <button disabled={locked || !body.trim()} onClick={() => begin()}>
            {original
              ? 'Save a copy'
              : kind === 'music'
                ? 'Save my part'
                : 'Keep in Library'}
          </button>
        </>
      )}
      {message && <small role="status">{message}</small>}
    </div>
  );
}
