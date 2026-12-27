import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type Contact, loadContacts, ReviewVisit } from './VisitContacts';
import type { RoomPlan } from './groupRoom';

export type Regroup = (
  names: string[],
  seat: number,
  peers: Contact[],
  signal: AbortSignal,
) => Promise<void>;

// A signed alias isn't a local contact. Each guest chooses a new host.
// Only that host needs a saved relationship with every remaining guest.
function RegroupForm({
  names,
  seat,
  contacts,
  review,
  planning,
}: {
  names: string[];
  seat: number;
  contacts: Contact[];
  review: Regroup;
  planning: boolean;
}) {
  const pending = useRef<AbortController | undefined>(undefined);
  useLayoutEffect(() => () => pending.current?.abort(), []);
  const [leader, lead] = useState('');
  const [choices, pick] = useState<Record<number, string>>({});
  const [state, status] = useState<'ready' | 'checking' | 'failed'>('ready');
  const busy = state === 'checking';
  const remaining = names.slice(1);
  const next = [leader, ...remaining.filter((name) => name !== leader)];
  const mine = next.indexOf(names[seat]!);
  const required = mine === 0 ? next.slice(1) : [leader];
  const chosen = required.map((_, i) =>
    contacts.find((c) => c.id === choices[i]),
  );
  const selected = chosen.filter((c): c is Contact => !!c);
  const complete =
    !!leader &&
    selected.length === required.length &&
    new Set(selected.map((c) => c.id)).size === required.length;
  return (
    <>
      {planning ? (
        <p>
          Agree in chat who can host if {names[0]} disconnects. They need
          everyone else saved as contacts. Only this window remembers your
          choice. Everyone will still need to approve a new group.
        </p>
      ) : (
        <p>
          Agree on a new organizer outside Home. They need everyone else saved
          as contacts. This starts a new direct group without {names[0]}.
          Unsaved messages will be cleared.
        </p>
      )}
      <label>
        New organizer
        <select
          value={leader}
          disabled={busy}
          onChange={(e) => {
            lead(e.target.value);
            pick({});
            status('ready');
          }}
        >
          <option value="">Choose an alias</option>
          {remaining.map((name) => (
            <option
              key={name}
              value={name}
              disabled={
                name === names[seat] && contacts.length < remaining.length - 1
              }
            >
              {name}
              {name === names[seat] ? ' (you)' : ''}
            </option>
          ))}
        </select>
      </label>
      {leader &&
        required.map((name, i) => (
          <label key={name}>
            Contact for {name}
            <select
              disabled={busy}
              value={choices[i] ?? ''}
              onChange={(e) => {
                pick({ ...choices, [i]: e.target.value });
                status('ready');
              }}
            >
              <option value="">Choose a saved contact</option>
              {contacts.map((person) => (
                <option
                  key={person.id}
                  value={person.id}
                  disabled={chosen.some(
                    (p, j) => j !== i && p?.id === person.id,
                  )}
                >
                  {person.name}
                </option>
              ))}
            </select>
          </label>
        ))}
      <p>Check each match with the person. Nobody gets an invitation yet.</p>
      <button
        type="button"
        disabled={!complete || busy}
        onClick={async () => {
          status('checking');
          const request = new AbortController();
          pending.current = request;
          try {
            await review(next, mine, selected, request.signal);
          } catch {
            if (!request.signal.aborted) status('failed');
          }
        }}
      >
        {planning ? 'Keep backup for this visit' : 'Review new group'}
      </button>
      {state === 'failed' && (
        <p role="alert">
          Couldn’t confirm these contacts. Cancel and check again.
        </p>
      )}
    </>
  );
}

// Only show local contact names on request. Check them again before leaving.
export function GuestRecovery({
  token,
  plan,
  regroup,
  planning = false,
  cancel,
  choose,
}: {
  token: string;
  plan: RoomPlan & { id: string };
  regroup?: Regroup;
  planning?: boolean;
  cancel: () => void;
  choose: (person: Contact) => void;
}) {
  const organizer = plan.id;
  const [contacts, list] = useState<Contact[]>();
  const [selected, select] = useState<Contact>();
  const [failed, fail] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    void loadContacts(
      token,
      AbortSignal.any([abort.signal, AbortSignal.timeout(5000)]),
    )
      .then((people) => {
        if (!abort.signal.aborted)
          list(people.filter((p) => p.id !== organizer));
      })
      .catch(() => {
        if (!abort.signal.aborted) fail(true);
      });
    return () => abort.abort();
  }, [token, organizer]);
  return (
    <section
      className="visit-picker"
      aria-label={
        planning ? 'Backup organizer' : regroup ? 'New group' : 'Private visit'
      }
    >
      <button
        type="button"
        key={selected?.id ?? 'pick'}
        autoFocus
        onClick={cancel}
      >
        {planning
          ? 'Cancel backup'
          : regroup
            ? 'Cancel new group'
            : 'Cancel private visit'}
      </button>
      {selected ? (
        <>
          <p>
            Start fresh with just this person. Direct only. Unsaved group
            messages will be cleared.
          </p>
          <ReviewVisit token={token} selected={selected} choose={choose} />
        </>
      ) : failed ? (
        <p role="alert">Couldn’t check saved contacts. Cancel and try again.</p>
      ) : !contacts ? (
        <p role="status">Checking contacts…</p>
      ) : contacts.length === 0 ? (
        <p role="status">No other saved contacts on this Home.</p>
      ) : regroup ? (
        <RegroupForm
          names={plan.names}
          seat={plan.seat}
          contacts={contacts}
          review={regroup}
          planning={planning}
        />
      ) : (
        <>
          <p>
            Choose someone you know from Saved contacts. Their group name may be
            different. Ask them to choose you too.
          </p>
          {contacts.map((person) => (
            <button
              key={person.id}
              type="button"
              onClick={() => select(person)}
            >
              <bdi>{person.name}</bdi>
            </button>
          ))}
        </>
      )}
    </section>
  );
}
