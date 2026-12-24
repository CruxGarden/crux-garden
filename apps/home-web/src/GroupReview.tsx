import { GroupChat, PrivateCode } from './GroupChat';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type Contact, contactRequest as request } from './VisitContacts';

type Person = Pick<Contact, 'id' | 'name'>;
type List = { id: string; members: Person[] };
type Review = { digits: string; expires: number };
type Issued = Review & { review: string; invitations: string[] };
type Checked = Review & { names: string[]; seat: number };
type Result = {
  seat: number;
  approved: number;
  state: 'waiting' | 'ready' | 'declined';
};

// Each code goes to a specific saved contact. Local labels are only for the
// owner choosing a recipient. Start every shareable alias blank.
export function GroupReview({
  token,
  group,
  contacts,
  back,
}: {
  token: string;
  group?: List;
  contacts: Contact[];
  back: () => void;
}) {
  const [aliases, edit] = useState(() =>
    Array<string>((group?.members.length ?? 0) + 1).fill(''),
  );
  const [organizer, choose] = useState<Contact>();
  const [text, change] = useState('');
  const [issued, issue] = useState<Issued>();
  const [checked, inspect] = useState<Checked>();
  const [sharing, share] = useState(false);
  const [confirmed, confirm] = useState(false);
  const [chat, enterChat] = useState(false);
  const [invitation, remember] = useState('');
  const [reply, answer] = useState('');
  const [approvals, record] = useState<number[]>([]);
  const [result, finish] = useState<Result['state']>('waiting');
  const [busy, wait] = useState(false);
  const [error, report] = useState('');
  const [expired, expire] = useState(false);
  const heading = useRef<HTMLButtonElement>(null);
  const active = useRef(true);
  const pending = useRef<string | undefined>(undefined);
  const current = issued ?? checked;
  const names = aliases.map((a) => a.trim());
  const valid =
    names.every((a) => /^[a-zA-Z0-9][a-zA-Z0-9 _-]{0,23}$/.test(a)) &&
    new Set(names.map((a) => a.toLowerCase().replace(/ +/g, ' '))).size ===
      names.length;

  // A long alias form can leave the comparison number above the scroll
  // position. Start every new review step on the safe return control.
  useLayoutEffect(() => {
    const button = heading.current;
    if (!button) return;
    button.focus({ preventScroll: true });
    button.closest('section')?.scrollTo(0, 0);
    button.closest('dialog')?.scrollTo(0, 0);
  }, [organizer, current, result, reply, expired]);

  function cancel() {
    const review = pending.current;
    pending.current = undefined;
    if (review)
      void request(token, { op: 'cancelReview', review }).catch(() => {
        /* The owner also expires it. */
      });
  }
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      cancel();
    };
  }, []);
  useEffect(() => {
    if (!current || result === 'declined' || chat) return;
    const check = () => {
      if (Date.now() >= current.expires) {
        expire(true);
        cancel();
      }
    };
    check();
    const timer = window.setInterval(check, 1000);
    return () => window.clearInterval(timer);
  }, [current, result, chat]);

  async function act(run: () => Promise<void>) {
    if (busy || expired) return;
    wait(true);
    report('');
    try {
      await run();
    } catch (e) {
      const status = e instanceof Error ? e.message : '';
      if (status === '410') {
        expire(true);
        cancel();
      } else
        report(
          status === '409'
            ? 'Home already recorded a response for this person.'
            : status === '404'
              ? 'The group or contact changed. Reopen Groups.'
              : status === '429'
                ? 'Too many pending reviews. Please wait five minutes.'
                : status === '400' || status === '403'
                  ? 'This code doesn’t match. Check the contact and the complete code.'
                  : 'Home couldn’t confirm this step. Start a fresh review.',
        );
    } finally {
      wait(false);
    }
  }
  async function start() {
    if (!group || !valid || !sharing) return;
    const offer = await request<Issued>(token, {
      op: 'beginReview',
      id: group.id,
      names,
    });
    pending.current = offer.review;
    if (!active.current) return cancel();
    issue(offer);
  }
  async function collect() {
    if (!issued || !text.trim()) return;
    const vote = await request<Result>(token, {
      op: 'collectReview',
      review: issued.review,
      reply: text.trim(),
    });
    change('');
    if (vote.state === 'declined') pending.current = undefined;
    finish(vote.state);
    if (vote.state === 'waiting')
      record((previous) => [...previous, vote.seat]);
  }
  async function respond(accept: boolean) {
    if (!organizer || !checked || (accept && !confirmed)) return;
    const data = await request<{ reply: string }>(token, {
      op: 'answerReview',
      id: organizer.id,
      code: text.trim(),
      accept,
    });
    change('');
    if (accept) remember(text.trim());
    confirm(accept);
    answer(data.reply);
  }
  const paste = (label: string, action: string, run: () => Promise<void>) => (
    <>
      <label>
        {label}
        <textarea
          autoComplete="off"
          spellCheck={false}
          rows={2}
          maxLength={1024}
          value={text}
          disabled={busy}
          onChange={(e) => {
            change(e.target.value);
            report('');
          }}
        />
      </label>
      <button disabled={busy || !text.trim()} onClick={() => void act(run)}>
        {action}
      </button>
    </>
  );
  return (
    <section className="visit-groups" aria-label="Group review">
      <button ref={heading} onClick={back}>
        {chat ? 'Leave group chat' : 'Back to Groups'}
      </button>
      {!current && (
        <p>
          Check the group together. This won’t start a call or give anyone
          access to your Home.
        </p>
      )}
      {expired ? (
        <p role="alert">Review ended. Ask for new invitations.</p>
      ) : result !== 'waiting' ? (
        <>
          {!chat && (
            <p role="status">
              {result === 'ready'
                ? 'Everyone approved this list.'
                : 'Group declined.'}
            </p>
          )}
          {issued && group && result === 'ready' && (
            <GroupChat
              token={token}
              plan={{
                seat: 0,
                review: issued.review,
                peers: group.members.map(
                  (m) => contacts.find((c) => c.id === m.id) ?? m,
                ),
                names,
                expires: issued.expires,
              }}
              onEnter={() => enterChat(true)}
            />
          )}
        </>
      ) : reply ? (
        <>
          {!chat && (
            <>
              <p>
                Send this {confirmed ? 'approval' : 'decline'} privately to the
                organizer before the invitation expires.
              </p>
              <PrivateCode label="Your group reply" value={reply} />
            </>
          )}
          {checked && confirmed && organizer && (
            <GroupChat
              token={token}
              plan={{
                seat: checked.seat,
                peers: [organizer],
                id: organizer.id,
                code: invitation,
                names: checked.names,
                expires: checked.expires,
              }}
              onEnter={() => enterChat(true)}
            />
          )}
        </>
      ) : current ? (
        <>
          <p>
            Check everyone’s aliases and all nine digits together on a separate,
            trusted channel.
          </p>
          <output aria-label="Group comparison" className="visit-number">
            {current.digits.match(/.{3}/g)?.join(' ')}
          </output>
          <p>Expires at {new Date(current.expires).toLocaleTimeString()}.</p>
          {issued && group ? (
            <>
              <p>Send each code privately. Stay here to check replies.</p>
              <p>You · {names[0]}</p>
              {group.members.map((m, i) => (
                <div key={m.id}>
                  {approvals.includes(i + 1) ? (
                    <p>
                      <bdi>{m.name}</bdi> · {names[i + 1]} · Approved
                    </p>
                  ) : (
                    <PrivateCode
                      label={'Invitation for ' + m.name + ' · ' + names[i + 1]}
                      value={issued.invitations[i]!}
                    />
                  )}
                </div>
              ))}
              <p role="status">
                {approvals.length} of {group.members.length} approved
              </p>
              {paste('Group reply', 'Check reply', collect)}
            </>
          ) : checked && organizer ? (
            <>
              <p>
                Organized by <bdi>{organizer.name}</bdi>. Decline if anything
                looks unfamiliar.
              </p>
              <ol>
                {checked.names.map((name, i) => (
                  <li key={i}>
                    {name}
                    {i === 0
                      ? ' (organizer)'
                      : i === checked.seat
                        ? ' (you)'
                        : ''}
                  </li>
                ))}
              </ol>
              <label>
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={confirmed}
                  onChange={(e) => confirm(e.target.checked)}
                />
                I checked everyone and all nine digits
              </label>
              <button
                disabled={busy}
                onClick={() => void act(() => respond(false))}
              >
                Decline group
              </button>
              <button
                className="primary"
                disabled={busy || !confirmed}
                onClick={() => void act(() => respond(true))}
              >
                Approve group
              </button>
            </>
          ) : null}
        </>
      ) : group ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void act(start);
          }}
        >
          <p>
            Everyone will see these aliases. Use a different name for each
            person. Start with a letter or number. Use English letters, numbers,
            spaces, hyphens or underscores.
          </p>
          {aliases.map((value, i) => (
            <label key={i}>
              {i === 0
                ? 'Your alias'
                : 'Alias for ' + group.members[i - 1]!.name}
              <input
                autoComplete="off"
                spellCheck={false}
                value={value}
                maxLength={24}
                disabled={busy}
                onChange={(e) => {
                  share(false);
                  edit(
                    aliases.map((old, j) => (i === j ? e.target.value : old)),
                  );
                }}
              />
            </label>
          ))}
          <label>
            <input
              type="checkbox"
              disabled={busy || !valid}
              checked={sharing}
              onChange={(e) => share(e.target.checked)}
            />
            I approve sharing these aliases
          </label>
          <p>
            Anyone with an invitation code can read the aliases. Send each code
            privately. They expire in five minutes.
          </p>
          <button type="submit" disabled={busy || !valid || !sharing}>
            Create invitations
          </button>
        </form>
      ) : organizer ? (
        <>
          <p>
            Invitation from <bdi>{organizer.name}</bdi>
          </p>
          {paste('Group invitation', 'Check invitation', async () =>
            inspect(
              await request<Checked>(token, {
                op: 'inspectReview',
                id: organizer.id,
                code: text.trim(),
              }),
            ),
          )}
        </>
      ) : (
        <>
          <p>Choose the organizer from your saved contacts.</p>
          {contacts.map((c) => (
            <button key={c.id} onClick={() => choose(c)}>
              {c.name}
            </button>
          ))}
        </>
      )}
      {!expired && error && <p role="alert">{error}</p>}
    </section>
  );
}
