import { createContext, useContext, useState } from 'react';
import { ProjectSnapshot } from './AtlasInvitation';
import type { Creation } from './SaveProject';

type Line = { mine: boolean; text: string; sequence?: number };
type Copy = { id: string; name: string; saved: number };
type Snapshot = { messages: Line[] } | { creation: Creation };

// Only bundled mobile pages use this bridge. No Home credentials, room
// addresses, peer tokens, file attachments or active content are archived.
type Saved = Copy & { snapshot: Snapshot };
type ArchiveOperation =
  | { op: 'list' | 'drafts' }
  | { op: 'open' | 'delete'; id: string }
  | { op: 'save'; id: string; name: string; snapshot: Snapshot };
export const ArchiveContext = createContext<
  ((request: object) => Promise<unknown>) | undefined
>(undefined);
function useArchive() {
  const exchange = useContext(ArchiveContext);
  return async <T,>(request: ArchiveOperation) => {
    try {
      if (!exchange) throw Error();
      return (await exchange({ action: 'visit-archive', ...request })) as T;
    } catch (error) {
      throw Error(
        (error as { status?: number })?.status === 507
          ? 'Saved visits is full. Delete an older copy first.'
          : 'Couldn’t access saved visits. Try again.',
      );
    }
  };
}

function SnapshotView({ value }: { value: Snapshot }) {
  if ('creation' in value) return <ProjectSnapshot {...value.creation} />;
  return (
    <div role="log" aria-label="Saved messages">
      {value.messages.map(({ mine, text }, index) => (
        <div key={index} className={mine ? 'mine' : 'theirs'}>
          <small>{mine ? 'You' : 'Visitor'}</small>
          <div dir="auto">{text}</div>
        </div>
      ))}
    </div>
  );
}

// Limit the actual encoded bridge request, including escapes, on both
// platforms. Never cut a message in the middle or change a pending review.
const bytes = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value)).length;
const limit = 48000;

export function MobileCopy(
  props:
    | { lines: Line[]; delivered: number }
    | { creation: Creation; locked?: boolean },
) {
  const [review, setReview] = useState<{ id: string; snapshot: Snapshot }>();
  const [name, rename] = useState('');
  const archive = useArchive();
  const [pending, busy] = useState(false);
  const [status, notify] = useState('');
  function begin() {
    notify('');
    let snapshot: Snapshot;
    if ('lines' in props) {
      const messages: Line[] = [];
      let remaining = limit - bytes({ messages });
      for (const { mine, text, sequence } of [...props.lines].reverse()) {
        // A plain-text peer can receive messages without issuing receipts.
        if (mine && (sequence === undefined || sequence > props.delivered))
          continue;
        remaining -= bytes({ mine, text }) + (messages.length ? 1 : 0);
        if (remaining < 0) break;
        messages.push({ mine, text });
      }
      if (!messages.length)
        return notify(
          props.lines.some((line) => line.mine && line.sequence === undefined)
            ? 'This visit has no delivery receipts. Only received messages can be saved.'
            : 'Wait for a delivered message first.',
        );
      snapshot = { messages: messages.reverse() };
      rename('Conversation');
    } else {
      snapshot = { creation: props.creation };
      if (bytes(snapshot) > limit)
        return notify('This draft is too large to save on the phone.');
      rename(props.creation.title.trim().slice(0, 80) || 'Our project');
    }
    setReview({ id: crypto.randomUUID(), snapshot });
  }
  async function save() {
    if (!review || pending || !name.trim()) return;
    busy(true);
    try {
      await archive({ op: 'save', ...review, name: name.trim() });
      setReview(undefined);
      notify('Saved on this device. Open Saved visits to read it.');
    } catch (error) {
      notify((error as Error).message);
    } finally {
      busy(false);
    }
  }
  return (
    <div className="builder-copy" data-review={!!review || undefined}>
      {!review ? (
        <button disabled={'locked' in props && props.locked} onClick={begin}>
          {'lines' in props ? 'Keep messages' : 'Keep draft'}
        </button>
      ) : (
        <>
          <p>
            Save only this copy on this device? Anyone using the app here can
            read it. It won’t sync.
          </p>
          {'messages' in review.snapshot && (
            <small>
              Showing the latest {review.snapshot.messages.length} delivered
              {review.snapshot.messages.length === 1 ? ' message' : ' messages'}.
              Attachments stay separate.
            </small>
          )}
          <SnapshotView value={review.snapshot} />
          <input
            aria-label="Saved copy name"
            disabled={pending}
            maxLength={80}
            value={name}
            onChange={(event) => rename(event.target.value)}
          />
          <button disabled={pending} onClick={() => setReview(undefined)}>
            Cancel
          </button>
          <button
            disabled={pending || !name.trim()}
            onClick={() => void save()}
          >
            Save on this device
          </button>
        </>
      )}
      {status && <p role="status">{status}</p>}
    </div>
  );
}

type DraftInvitation = {
  recipient: string;
  invite: (draft: Creation) => boolean;
};

export function MobileHistory({ share }: { share?: DraftInvitation }) {
  const [items, show] = useState<Copy[]>();
  const [opened, open] = useState<Saved>();
  const [confirm, ask] = useState(false);
  const archive = useArchive();
  const [pending, busy] = useState(false);
  const [error, fail] = useState('');
  async function run(op: 'list' | 'open' | 'delete', id?: string) {
    if (pending) return;
    busy(true);
    fail('');
    try {
      if (op === 'list') {
        const { items } = await archive<{ items: Copy[] }>({
          op: share ? 'drafts' : 'list',
        });
        show(items.sort((a, b) => b.saved - a.saved));
      } else if (op === 'open' && id) {
        const saved = await archive<Saved>({ op, id });
        if (saved.id !== id || (share && !('creation' in saved.snapshot)))
          throw Error('Couldn’t open this draft.');
        open(saved);
      } else if (op === 'delete' && id) {
        await archive({ op, id });
        show(items?.filter((item) => item.id !== id));
        open(undefined);
        ask(false);
      }
    } catch (error) {
      fail((error as Error).message);
    } finally {
      busy(false);
    }
  }
  function close() {
    show(undefined);
    open(undefined);
    ask(false);
    fail('');
  }
  const draft = opened && 'creation' in opened.snapshot
    ? opened.snapshot.creation
    : undefined;
  return (
    <section aria-label={share ? 'Choose a saved draft' : 'Visit history'}>
      <button
        disabled={pending}
        aria-expanded={!!items}
        onClick={() => {
          if (!items) return void run('list');
          close();
        }}
      >
        {share ? 'Saved drafts' : 'Saved visits'}
      </button>
      {opened ? (
        <>
          <h3 dir="auto">{opened.name}</h3>
          {share && draft && (
            <p>
              Invite <bdi>{share.recipient}</bdi> to edit this {draft.kind}?
              They can keep a copy after joining. Your saved draft stays unchanged.
              {draft.kind !== 'music' && draft.title && (
                <> Shared title · <bdi>{draft.title}</bdi></>
              )}
            </p>
          )}
          <SnapshotView value={opened.snapshot} />
          {share && draft ? (
            <>
              <button
                disabled={pending}
                onClick={() => {
                  if (share.invite(draft)) close();
                  else fail('Couldn’t start this draft. Check the visit and try again.');
                }}
              >
                Send invitation
              </button>
              <button onClick={close}>Cancel</button>
            </>
          ) : confirm ? (
            <>
              <p>Permanently delete this copy from this device?</p>
              <button disabled={pending} onClick={() => ask(false)}>
                Cancel
              </button>
              <button
                disabled={pending}
                onClick={() => void run('delete', opened.id)}
              >
                Delete permanently
              </button>
            </>
          ) : (
            <>
              <button onClick={() => open(undefined)}>
                Back to saved visits
              </button>
              <button onClick={() => ask(true)}>Delete copy</button>
            </>
          )}
        </>
      ) : (
        items &&
        (!items.length ? (
          <p>{share ? 'No saved drafts on this device.' : 'No saved visits on this device.'}</p>
        ) : (
          items.map((item) => (
            <button
              key={item.id}
              disabled={pending}
              onClick={() => void run('open', item.id)}
            >
              <bdi>{item.name}</bdi> · {new Date(item.saved).toLocaleString()}
            </button>
          ))
        ))
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
