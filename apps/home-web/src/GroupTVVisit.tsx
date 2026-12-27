import { createContext, useLayoutEffect, useRef, useState } from 'react';
import { type Contact, contactRequest, loadContacts } from './VisitContacts';
import { VisitLink } from './VisitLink';
import { releaseTV, type WaitingTV } from './waitingTV';

export const GroupTVLink = createContext<WaitingTV | undefined>(undefined);
type Group = {
  id: string;
  name: string;
  members: Pick<Contact, 'id' | 'name'>[];
};

// The TV can bring one chosen group back to the owner's review screen.
// Neither the choice nor any identifiers leave this computer.
export function GroupTVVisit({
  token,
  group,
  review,
  back,
}: {
  token: string;
  group: Group;
  review: (people: Contact[], nextId?: string) => void;
  back: () => void;
}) {
  const [phase, setPhase] = useState<
    'idle' | 'waiting' | 'asked' | 'checking' | 'lost'
  >('idle');
  const [keep, setKeep] = useState(false);
  const session = useRef<{
    stop: () => void;
    approve: (keep: boolean) => void;
  } | null>(null);
  useLayoutEffect(() => () => session.current?.stop(), [token, group]);
  function link(id: string) {
    if (session.current || document.hidden) return releaseTV(token, id);
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    const deadline = Date.now() + 60000;
    const start = performance.now();
    let confirming = false;
    let asked = false;
    const fresh = () =>
      !signal.aborted &&
      !document.hidden &&
      Date.now() < deadline &&
      performance.now() - start < 60000;
    const packet = (action: string) => ({ op: 'tvGroupVisit', id, action });
    function stop() {
      if (signal.aborted) return;
      clearTimeout(timer);
      controller.abort();
      releaseTV(token, id);
      session.current = null;
      setPhase('lost');
    }
    async function poll(action: 'start' | 'sync') {
      if (!fresh()) return stop();
      try {
        const { state } = await contactRequest<{ state: string }>(
          token,
          packet(action),
          AbortSignal.any([signal, AbortSignal.timeout(3500)]),
        );
        if (confirming || signal.aborted) return;
        if (!fresh() || (state !== 'asked' && (asked || state !== 'ready')))
          return stop();
        asked = state === 'asked';
        setPhase(asked ? 'asked' : 'waiting');
        timer = window.setTimeout(() => void poll('sync'), 450);
      } catch {
        if (!confirming) stop();
      }
    }
    async function approve(retain: boolean) {
      if (confirming || !asked) return;
      if (!fresh()) return stop();
      confirming = true;
      clearTimeout(timer);
      setPhase('checking');
      let nextId: string | undefined;
      try {
        const timeout = AbortSignal.timeout(4000);
        const [people, { items }] = await Promise.all([
          loadContacts(token, timeout),
          contactRequest<{ items: Group[] }>(
            token,
            { op: 'listGroups' },
            timeout,
          ),
        ]);
        const current = items.find((g) => g.id === group.id);
        if (
          !fresh() ||
          timeout.aborted ||
          current?.name !== group.name ||
          current.members.length !== group.members.length ||
          group.members.some(
            (m, i) =>
              current.members[i]?.id !== m.id ||
              current.members[i]?.name !== m.name ||
              !people.some(
                (p) => p.nativeDisplay && p.id === m.id && p.name === m.name,
              ),
          )
        )
          return stop();
        // A late keep response still needs to release the replacement ID.
        const reply = await contactRequest<{ state: string; nextId?: string }>(
          token,
          packet(retain ? 'keep' : 'sync'),
          timeout,
        );
        if (retain) {
          if (
            !reply.nextId ||
            !/^[0-9a-f]{32}$/.test(reply.nextId) ||
            reply.nextId === id
          )
            return stop();
          nextId = reply.nextId;
        }
        if (
          !fresh() ||
          timeout.aborted ||
          reply.state !== (retain ? 'waitingGroupCall' : 'asked')
        )
          return stop();
        stop();
        review(people, nextId);
        nextId = undefined;
      } catch {
        stop();
      } finally {
        if (nextId) releaseTV(token, nextId);
      }
    }
    session.current = { stop, approve };
    setKeep(false);
    setPhase('waiting');
    window.addEventListener('pagehide', stop, { signal });
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) stop();
      },
      { signal },
    );
    void poll('start');
  }
  return (
    <section className="visit-groups" aria-label="Visit from TV">
      <button autoFocus onClick={back}>
        Back to Groups
      </button>
      <p>
        Visit <bdi>{group.name}</bdi> from the TV
      </p>
      <p>
        Only this computer shows the group. You choose whether to send
        invitations after reviewing it.
      </p>
      {phase === 'idle' && (
        <VisitLink
          token={token}
          allow={link}
          purpose="Let this TV ask to visit this group once."
        />
      )}
      {phase === 'waiting' && (
        <p role="status">
          Choose Ask to visit on the TV within a minute. Keep this page visible.
        </p>
      )}
      {phase === 'asked' && (
        <>
          <p role="status">Someone on the TV wants to visit this group.</p>
          <label>
            <input
              type="checkbox"
              checked={keep}
              onChange={(e) => setKeep(e.target.checked)}
            />
            Keep this TV linked through group review
          </label>
          <p>
            For two minutes, you can allow one call request in direct group
            chat.
          </p>
          <button onClick={() => session.current?.approve(keep)}>
            Review requested group
          </button>
        </>
      )}
      {phase === 'checking' && <p role="status">Checking the group…</p>}
      {phase === 'lost' && (
        <p role="status">Request closed. Return to Groups to try again.</p>
      )}
    </section>
  );
}
