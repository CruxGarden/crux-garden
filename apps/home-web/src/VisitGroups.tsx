import { useLayoutEffect, useEffect, useState } from 'react';
import {
  type Contact,
  loadContacts,
  contactRequest as request,
} from './VisitContacts';

import { CallServiceSettings } from './CallServiceSettings';
import { GroupReview } from './GroupReview';

import { GroupTVVisit, GroupTVLink } from './GroupTVVisit';
import { waitForTV, type WaitingTV } from './waitingTV';

type Group = {
  id: string;
  name: string;
  members: Pick<Contact, 'id' | 'name'>[];
};

export function VisitGroups({
  token,
  privateVisit,
  back,
}: {
  token: string;
  privateVisit: (person: Contact) => void;
  back: (person?: Contact) => void;
}) {
  const [nativeTV, enableTV] = useState(false);
  const [selectedTV, selectTV] = useState<Group>();
  const [waiting, retain] = useState<WaitingTV>();
  useLayoutEffect(() => () => waiting?.stop(), [waiting, token]);
  const [service, configure] = useState<'first' | 'second'>();
  const [checking, check] = useState<Group | 'invitation'>();
  const [groups, setGroups] = useState<Group[]>();
  const [people, setPeople] = useState<Contact[]>([]);
  const [draft, edit] = useState<string[]>();
  const [name, rename] = useState('');
  const [removing, review] = useState<Group>();
  const [busy, wait] = useState(false);
  const [error, report] = useState('');
  async function refresh() {
    const { items, nativeDisplay } = await request<{
      items: Group[];
      nativeDisplay?: boolean;
    }>(token, {
      op: 'listGroups',
    });
    setGroups(items);
    enableTV(nativeDisplay === true);
  }
  useEffect(() => {
    void refresh().catch(() =>
      report('Couldn’t load groups. Reopen Groups to try again.'),
    );
  }, []);
  async function act(action: () => Promise<void>) {
    if (busy) return;
    wait(true);
    report('');
    try {
      await action();
    } catch (e) {
      report(
        e instanceof Error && e.message === '409'
          ? 'Choose a different name. This one is already in use.'
          : e instanceof Error && e.message === '404'
            ? 'Your contacts changed. Reopen Groups to see who is available.'
            : 'Couldn’t confirm the change. Reopen Groups to check before trying again.',
      );
    } finally {
      wait(false);
    }
  }
  async function save() {
    if (!draft || draft.length < 2 || !name.trim()) return;
    const group = await request<Group>(token, {
      op: 'createGroup',
      name: name.trim(),
      members: draft,
    });
    setGroups((current) =>
      [...(current ?? []), group].sort((a, b) => a.name.localeCompare(b.name)),
    );
    edit(undefined);
  }
  async function visit(group: Group, id: string) {
    // A group is a shortcut only. Refresh both membership and meeting
    // settings before handing one saved relationship to the regular visit.
    const { items } = await request<{ items: Group[] }>(token, {
      op: 'listGroups',
    });
    setGroups(items);
    const person = (await loadContacts(token)).find((c) => c.id === id);
    if (
      !person ||
      !items.some(
        (g) => g.id === group.id && g.members.some((m) => m.id === id),
      )
    )
      throw Error('404');
    back(person);
  }
  if (selectedTV)
    return (
      <GroupTVVisit
        token={token}
        group={selectedTV}
        back={() => {
          selectTV(undefined);
          void act(refresh);
        }}
        review={(people, nextId) => {
          if (nextId) {
            const hold = waitForTV(
              token,
              nextId,
              () => true,
              () => retain((old) => (old === hold ? undefined : old)),
              'waitingGroupCall',
            );
            retain(hold);
          }
          setPeople(people);
          check(selectedTV);
          selectTV(undefined);
        }}
      />
    );
  if (service)
    return (
      <CallServiceSettings
        token={token}
        alternate={service === 'second'}
        back={() => configure(undefined)}
      />
    );
  if (checking)
    return (
      <GroupTVLink.Provider value={waiting}>
        <GroupReview
          token={token}
          group={checking === 'invitation' ? undefined : checking}
          contacts={people}
          privateVisit={(person) => {
            waiting?.stop();
            privateVisit(person);
          }}
          back={() => {
            waiting?.stop();
            check(undefined);
            setGroups(undefined);
            void act(refresh);
          }}
        />
      </GroupTVLink.Provider>
    );
  return (
    <section className="visit-groups" aria-label="Groups">
      <button onClick={() => back()} disabled={busy} autoFocus>
        Back to Visit
      </button>
      {draft ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void act(save);
          }}
        >
          <label>
            Group name
            <input
              autoFocus
              autoComplete="off"
              maxLength={64}
              value={name}
              disabled={busy}
              onChange={(e) => rename(e.target.value)}
            />
          </label>
          <fieldset disabled={busy}>
            <legend>Choose 2 to 7 contacts</legend>
            {people.length < 2 && (
              <p>Save a contact on each visit until you have at least two.</p>
            )}
            {people.map((person) => (
              <label key={person.id}>
                <input
                  type="checkbox"
                  checked={draft.includes(person.id)}
                  disabled={draft.length >= 7 && !draft.includes(person.id)}
                  onChange={(e) =>
                    edit(
                      e.target.checked
                        ? [...draft, person.id]
                        : draft.filter((id) => id !== person.id),
                    )
                  }
                />
                <bdi>{person.name}</bdi>
              </label>
            ))}
          </fieldset>
          <p>Only this Home saves the group. Nobody gets an invitation.</p>
          <div className="visit-choices">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                edit(undefined);
                report('');
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="primary"
              disabled={busy || !name.trim() || draft.length < 2}
            >
              Save group
            </button>
          </div>
        </form>
      ) : removing ? (
        <>
          <p>
            Remove <bdi>{removing.name}</bdi> from this Home? You’ll keep your
            contacts and saved conversations.
          </p>
          <button
            autoFocus
            disabled={busy}
            onClick={() => {
              review(undefined);
              report('');
            }}
          >
            Keep group
          </button>
          <button
            disabled={busy}
            onClick={() =>
              void act(async () => {
                await request(token, { op: 'removeGroup', id: removing.id });
                setGroups((current) =>
                  current?.filter((g) => g.id !== removing.id),
                );
                review(undefined);
              })
            }
          >
            Remove group
          </button>
        </>
      ) : groups ? (
        <>
          <button
            disabled={busy}
            onClick={() =>
              void act(async () => {
                setPeople(await loadContacts(token));
                rename('');
                edit([]);
              })
            }
          >
            New group
          </button>
          <button
            disabled={busy}
            onClick={() =>
              void act(async () => {
                const saved = await loadContacts(token);
                if (!saved.length)
                  return report(
                    'Save the organizer as a contact before reviewing an invitation.',
                  );
                setPeople(saved);
                check('invitation');
              })
            }
          >
            I have an invitation
          </button>
          <button disabled={busy} onClick={() => configure('first')}>
            Family call service
          </button>
          <details>
            <summary>More call options</summary>
            <button disabled={busy} onClick={() => configure('second')}>
              Second family service
            </button>
          </details>
          {groups.length === 0 ? (
            <p>No groups yet.</p>
          ) : (
            <p>
              Choose Review group to chat together, or visit one person
              privately.
            </p>
          )}
          {groups.map((g) => (
            <div
              role="group"
              aria-label={g.name}
              className="visit-picker"
              key={g.id}
            >
              <div className="visit-choices">
                <strong>
                  <bdi>{g.name}</bdi>
                </strong>
              </div>
              {g.members.map((m) => (
                <button
                  key={m.id}
                  disabled={busy}
                  onClick={() => void act(() => visit(g, m.id))}
                >
                  Visit <bdi>{m.name}</bdi>
                </button>
              ))}
              <button
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    setPeople(await loadContacts(token));
                    check(g);
                  })
                }
              >
                Review group
              </button>
              {nativeTV && (
                <button disabled={busy} onClick={() => selectTV(g)}>
                  Visit from TV
                </button>
              )}
              <button
                disabled={busy}
                aria-label={'Remove ' + g.name}
                onClick={() => {
                  report('');
                  review(g);
                }}
              >
                Remove
              </button>
            </div>
          ))}
        </>
      ) : (
        !error && <p role="status">Loading groups…</p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
