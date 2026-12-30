import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { validLane, type Lane, type Jam } from './jam';
import type { Creation } from './SaveProject';
import type { Project, SharedProject } from './sharedProject';

type Source = Project | ({ kind: 'music'; title: string } & Lane);
export type Original = { grant: string; title: string };
type Selection = { project: Source; grant: string };

declare const __MOBILE_VISIT__: boolean;

export function ownerRequest(token: string, input: object, keepalive = false) {
  // The isolated mobile visit bundle has no owner API or credentials.
  if (typeof __MOBILE_VISIT__ !== 'undefined' && __MOBILE_VISIT__) throw Error();
  return fetch('/api/builder-project', {
    method: 'POST',
    mode: 'same-origin',
    redirect: 'error',
    keepalive,
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(input),
  });
}

// Never spread a local selection, archive name or grant into a peer message.
// Both channels send an invitation first and wait for acceptance.
export function inviteDraft(
  draft: Creation,
  project: SharedProject | null,
  music: Jam | null,
) {
  if (draft.kind === 'music') {
    if (!music || music.state.phase !== 'idle' || music.busy || !draft.voice)
      return false;
    music.join({ body: draft.body, voice: draft.voice });
    return music.inviting;
  }
  return !!project?.invite({
    kind: draft.kind,
    title: draft.title,
    body: draft.body,
  });
}

// Only this tab can claim the local selection. Keep its grant out of the
// draft, visit messages, peer channel and persistent browser storage.
export function useAtlasInvitation(
  token: string | undefined,
  inviteId: string | undefined,
  recipient: string,
  project: RefObject<SharedProject | null>,
  music: RefObject<Jam | null>,
  available: boolean,
) {
  const [taken, take] = useState(false);
  const [message, notify] = useState('');
  const [selection, select] = useState<Selection>();
  const [sent, markSent] = useState(false);
  const waiting = useRef(false);
  const current = useRef<Selection | undefined>(undefined);
  const release = useCallback(
    (grant: string) => {
      if (token)
        void ownerRequest(token, { action: 'release', grant }, true).catch(
          () => {},
        );
    },
    [token],
  );
  const discard = useCallback(() => {
    waiting.current = false;
    if (current.current) release(current.current.grant);
    current.current = undefined;
    select(undefined);
    markSent(false);
    notify('');
  }, [release]);
  useEffect(() => {
    window.addEventListener('pagehide', discard);
    return () => {
      window.removeEventListener('pagehide', discard);
      discard();
    };
  }, [discard, inviteId]);
  async function claim() {
    if (!token || !inviteId || taken || waiting.current) return;
    waiting.current = true;
    take(true);
    notify('Opening your Crux…');
    try {
      const response = await ownerRequest(token, { action: 'claim', inviteId });
      if (!response.ok) throw Error();
      const result: Selection = await response.json();
      if (!result?.grant || typeof result.grant !== 'string') throw Error();
      if (!waiting.current) return release(result.grant);
      const draft = result.project;
      const channel = draft?.kind === 'music' ? music.current : project.current;
      if (
        !channel ||
        channel.state.phase !== 'idle' ||
        channel.busy ||
        !draft ||
        typeof draft.title !== 'string' ||
        typeof draft.body !== 'string' ||
        (draft.kind === 'music' && !validLane(draft))
      ) {
        release(result.grant);
        throw Error();
      }
      current.current = result;
      select(result);
      notify('');
    } catch {
      if (waiting.current)
        notify('Can’t open this Crux. Invite again from Atlas.');
    } finally {
      waiting.current = false;
    }
  }
  function invite() {
    if (!selection || current.current !== selection || sent) return;
    const draft = selection.project;
    if (!inviteDraft(draft, project.current, music.current)) {
      discard();
      notify('Unable to invite. Check this Crux in Atlas.');
      return;
    }
    markSent(true);
  }
  const preview =
    token &&
    inviteId &&
    available &&
    !sent &&
    (selection ? (
      <section className="builder-launch" aria-label="Review Atlas invitation">
        <small>From Atlas · Only this Crux</small>
        <h3>
          <bdi>{selection.project.title}</bdi>
        </h3>
        <ProjectSnapshot {...selection.project} />
        <p>
          Invite <bdi>{recipient}</bdi> to build with you? They can keep what
          you share. Your Library stays private.
        </p>
        <div className="builder-session-line">
          <button className="primary" onClick={invite}>
            Send invitation
          </button>
          <button onClick={discard}>Cancel</button>
        </div>
      </section>
    ) : !taken ? (
      <div className="builder-launch builder-session-line">
        <button className="primary" onClick={() => void claim()}>
          Review Crux from Atlas
        </button>
        <small>
          Nothing is shared until you invite <bdi>{recipient}</bdi> and they
          join.
        </small>
      </div>
    ) : message ? (
      <p role="status">{message}</p>
    ) : null);
  const projectEnded = useCallback(() => {
    if (current.current && current.current.project.kind !== 'music') discard();
  }, [discard]);
  const musicEnded = useCallback(() => {
    if (current.current?.project.kind === 'music') discard();
  }, [discard]);
  return {
    projectEnded,
    musicEnded,
    preview,
    reviewing: !!selection && !sent,
    target:
      sent && selection
        ? { title: selection.project.title, grant: selection.grant }
        : undefined,
    music: selection?.project.kind === 'music',
    discard,
  };
}

export function ProjectSnapshot({
  kind,
  body,
  voice,
}: {
  kind: string;
  body: string;
  voice?: string;
}) {
  if (kind === 'music' || kind === 'art')
    return (
      <div className="builder-figure">
        {kind === 'music' && <small>Your part · {voice}</small>}
        <div
          className="builder-snapshot together-drawing"
          role="img"
          aria-label={
            kind === 'music' ? 'Your part · ' + voice : 'Pixel art snapshot'
          }
        >
          {Array.from(body.replaceAll('\n', ''), (cell, i) => (
            <span key={i} data-color={cell} />
          ))}
        </div>
      </div>
    );
  return (
    <pre className="builder-source" dir="auto">
      {body}
    </pre>
  );
}
