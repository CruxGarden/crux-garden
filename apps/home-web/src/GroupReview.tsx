import { ReviewLink } from './reviewLink';
import { useFamilyRelay, type ReviewedRoute } from './FamilyRelay';
import { GroupChat, PrivateCode } from './GroupChat';
import { GroupTVLink } from './GroupTVVisit';
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  type Contact,
  loadContacts,
  contactRequest as request,
} from './VisitContacts';

type Person = Pick<Contact, 'id' | 'name'>;
type List = { id: string | null; members: Person[] };
type Review = { digits: string; expires: number };
type Issued = Review & { review: string; invitations: string[] };
type Checked = Review & { names: string[]; seat: number };
type Result = {
  seat: number;
  approved: number;
  state: 'waiting' | 'ready' | 'declined';
};

type Props = {
  token: string;
  group?: List;
  contacts: Contact[];
  privateVisit: (person: Contact) => void;
  back: () => void;
};

type Repeat = {
  group?: List;
  generation: number;
  route: ReviewedRoute;
  names: string[];
  seat: number;
  previousDigits: string;
  organizer?: Contact;
  contacts: Contact[];
};

// Remount the entire review. Never bring a review capability, accepted
// invitation, file offer, device choice or TV delegation into another visit.
export function GroupReview(props: Props) {
  const [repeat, startOver] = useState<Repeat>();
  return (
    <ReviewStep
      key={repeat?.generation ?? 0}
      {...props}
      group={repeat ? repeat.group : props.group}
      contacts={repeat?.contacts ?? props.contacts}
      repeat={repeat}
      startOver={startOver}
    />
  );
}

function ReviewStep({
  token,
  group,
  contacts,
  privateVisit,
  back,
  repeat,
  startOver,
}: Props & { repeat?: Repeat; startOver: (next: Repeat) => void }) {
  // loadContacts copies this Home's capability onto the local address book.
  const nativeDisplay = contacts.some((contact) => contact.nativeDisplay);
  const [aliases, edit] = useState(
    () =>
      repeat?.names ?? Array<string>((group?.members.length ?? 0) + 1).fill(''),
  );
  const [organizer, choose] = useState<Contact | undefined>(repeat?.organizer);
  const [text, change] = useState('');
  const [issued, issue] = useState<Issued>();
  const [checked, inspect] = useState<Checked>();
  const [sharing, share] = useState(false);
  const [confirmed, confirm] = useState(false);
  const [chat, enterChat] = useState(false);
  const leaveChat = useRef<(() => void) | undefined>(undefined);
  function joined(leave: () => void) {
    leaveChat.current = leave;
    enterChat(true);
  }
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
  const family = useFamilyRelay(true, repeat?.route);
  const [route, setRoute] = useState<ReviewedRoute>();
  const peers = group
    ? group.members.map((m) => contacts.find((c) => c.id === m.id))
    : [organizer];
  const server = peers[0]?.meeting;
  const [automatic, useServer] = useState(false);
  const [connecting, connect] = useState(false);
  const [sent, markSent] = useState(false);
  const [failed, lost] = useState(false);
  const waiting = useContext(GroupTVLink);
  useLayoutEffect(() => {
    if (expired || failed || result === 'declined') waiting?.stop();
  }, [waiting, expired, failed, result]);
  const links = useRef<ReviewLink[]>([]);
  const approved = useRef('');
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

  async function recheck(
    beforeList: (Contact | undefined)[],
    signal?: AbortSignal,
  ) {
    const timeout = AbortSignal.timeout(5000);
    const saved = await loadContacts(
      token,
      signal ? AbortSignal.any([timeout, signal]) : timeout,
    );
    const fresh = beforeList.map((before) => {
      const after = saved.find((c) => c.id === before?.id);
      if (
        !before ||
        !after ||
        before.name !== after.name ||
        before.meeting !== after.meeting ||
        before.setup !== after.setup
      )
        throw Error();
      return after;
    });
    return { saved, fresh };
  }

  async function regroup(
    nextNames: string[],
    seat: number,
    selected: Contact[],
    signal: AbortSignal,
  ) {
    if (!checked || !chat || !active.current || !organizer) throw Error();
    const { saved, fresh } = await recheck(selected, signal);
    if (!active.current || signal.aborted) return;
    if (fresh.some((c) => c.id === organizer.id)) throw Error();
    waiting?.stop();
    startOver({
      generation: (repeat?.generation ?? 0) + 1,
      route: { kind: 'direct' },
      contacts: saved,
      previousDigits: checked.digits,
      names: nextNames,
      seat,
      group: seat === 0 ? { id: null, members: fresh } : undefined,
      organizer: seat === 0 ? undefined : fresh[0],
    });
  }

  async function restart(selected: ReviewedRoute) {
    if (!current || !chat || !active.current) return;
    const { saved, fresh } = await recheck(peers);
    if (group?.id) {
      const { items } = await request<{ items: List[] }>(token, {
        op: 'listGroups',
      });
      const latest = items.find((g) => g.id === group.id);
      if (
        !latest ||
        latest.members.length !== fresh.length ||
        latest.members.some(
          (m, i) => m.id !== fresh[i]?.id || m.name !== fresh[i]?.name,
        )
      )
        throw Error();
    }
    if (!active.current) return;
    waiting?.stop();
    startOver({
      generation: (repeat?.generation ?? 0) + 1,
      route: selected,
      group,
      contacts: saved,
      previousDigits: current.digits,
      names: checked?.names ?? names,
      seat: checked?.seat ?? 0,
      organizer: group ? undefined : fresh[0],
    });
  }

  function verifyInvitation(next: Checked) {
    // Only the organizer can check every local contact. Guests still
    // compare the new number and all aliases on a separate channel.
    if (
      repeat &&
      (next.digits === repeat.previousDigits ||
        next.seat !== repeat.seat ||
        next.names.length !== repeat.names.length ||
        next.names.some((name, i) => name !== repeat.names[i]))
    )
      throw Error('changed');
    inspect(next);
  }

  function closeLinks() {
    for (const link of links.current) link.close();
    links.current = [];
  }
  function aborted() {
    if (!active.current || !links.current.length) return;
    cancel();
    lost(true);
  }
  function cancel() {
    closeLinks();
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
    if (!current || result === 'declined' || chat || failed) return;
    const check = () => {
      if (Date.now() >= current.expires) {
        expire(true);
        cancel();
      }
    };
    check();
    const timer = window.setInterval(check, 1000);
    return () => window.clearInterval(timer);
  }, [current, result, chat, failed]);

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
          status === 'changed'
            ? 'This invitation does not match the previous group. Reopen Groups to review a different list.'
            : status === '409'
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
  // No aliases go into the meeting request. Each invitation and reply
  // travels on a temporary authenticated connection to its intended owner.
  async function invite(
    offer: Issued,
    peer: Contact,
    index: number,
    link: ReviewLink,
    relay?: RTCIceServer,
  ) {
    await link.open(relay);
    link.expireAt(offer.expires);
    const { code } = await request<{ code: string }>(token, {
      op: 'deliverReview',
      review: offer.review,
      id: peer.id,
    });
    link.send(code);
    const reply = await link.read();
    const vote = await request<Result>(token, {
      op: 'collectLinkedReview',
      id: peer.id,
      review: offer.review,
      reply,
    });
    if (!links.current.includes(link)) return;
    if (vote.seat !== index + 1) throw Error();
    if (vote.state === 'waiting') {
      record((previous) => [...previous, vote.seat]);
      return;
    }
    if (vote.state === 'declined') pending.current = undefined;
    for (const other of links.current) {
      if (vote.state === 'ready') other.finish('ready');
      else {
        try {
          other.finish('declined');
        } catch {
          other.close();
        }
      }
    }
    links.current = [];
    finish(vote.state);
  }

  async function listen() {
    if (!organizer || !automatic || connecting || links.current.length) return;
    const relay = family.read();
    if (relay === null) return;
    report('');
    setRoute(family.reviewedRoute());
    connect(true);
    const link = new ReviewLink(token, organizer, false, aborted);
    links.current = [link];
    try {
      await link.open(relay);
      const code = await link.read();
      const review = await request<Checked>(token, {
        op: 'inspectReview',
        id: organizer.id,
        code,
      });
      link.expireAt(review.expires);
      change(code);
      verifyInvitation(review);
      const outcome = await link.read();
      if (outcome === 'declined') finish('declined');
      else if (outcome === 'ready' && approved.current)
        answer(approved.current);
      else throw Error();
      closeLinks();
    } catch {
      aborted();
    }
  }

  async function start() {
    if (!group || !valid || !sharing) return;
    const recipients = peers.filter(
      (peer): peer is Contact => !!peer?.meeting && peer.meeting === server,
    );
    if (automatic && recipients.length !== peers.length)
      return report('A contact changed. Reopen Groups.');
    const relay = automatic ? family.read() : undefined;
    if (relay === null) return;
    const selectedRoute = automatic ? family.reviewedRoute() : repeat?.route;
    const offer = await request<Issued>(token, {
      ...(group.id === null
        ? { op: 'beginOneTimeReview', members: group.members.map((m) => m.id) }
        : { op: 'beginReview', id: group.id }),
      names,
    });
    pending.current = offer.review;
    if (!active.current) return cancel();
    if (repeat && offer.digits === repeat.previousDigits) {
      cancel();
      return report(
        'The comparison number repeated. Try again for a fresh number.',
      );
    }
    // Store the route that actually opened. A failed attempt may be
    // followed by a manual retry while the form is still available.
    setRoute(selectedRoute);
    issue(offer);
    if (automatic) {
      links.current = recipients.map(
        (peer) => new ReviewLink(token, peer, true, aborted),
      );
      links.current.forEach(
        (link, i) =>
          void invite(offer, recipients[i]!, i, link, relay).catch(aborted),
      );
    }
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
    if (automatic) {
      try {
        if (accept) approved.current = data.reply;
        links.current[0]!.send(data.reply);
        markSent(true);
      } catch {
        aborted();
      }
    } else answer(data.reply);
  }
  const options = server && peers.every((p) => p?.meeting === server) && (
    <>
      <label>
        <input
          type="checkbox"
          checked={automatic}
          disabled={busy}
          onChange={(e) => {
            family.enableRelay(false);
            useServer(e.target.checked);
            report('');
            change('');
          }}
        />
        Review without copying codes
      </label>
      {automatic && (
        <>
          <p>
            Connect within 45 seconds. Your family server at <bdi>{server}</bdi>{' '}
            can see network addresses. Direct connections also show your address
            to the other Home. Only saved contacts receive aliases. Chat and
            calls need separate approval.
          </p>
          {family.fields}
          {family.warning}
        </>
      )}
    </>
  );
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
      <button
        ref={heading}
        onClick={() => {
          leaveChat.current?.();
          back();
        }}
      >
        {chat ? 'Leave group chat' : 'Back to Groups'}
      </button>
      {waiting && !chat && (
        <>
          <p role="status">
            TV linked for two minutes while you review the group. In direct chat
            you can allow one call request.
          </p>
          <button type="button" onClick={waiting.stop}>
            Disconnect TV
          </button>
        </>
      )}
      {repeat && !current && !failed && (
        <p>
          Compare the new number with everyone. The previous visit used{' '}
          {repeat.route.kind === 'relay'
            ? 'your family relay'
            : 'a direct connection'}
          . To change the people or connection, go back to Groups.
          {organizer && (
            <> Check the aliases in this order. {repeat.names.join(' · ')}.</>
          )}
        </p>
      )}
      {!current && !failed && (
        <p>
          Check the group together. This won’t start a call or give anyone
          access to your Home.
        </p>
      )}
      {failed ? (
        <p role="alert">
          Private review stopped. Check the server, contacts and route. Go back
          to Groups to try again.
        </p>
      ) : expired ? (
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
              nativeDisplay={nativeDisplay}
              reviewed={route ?? repeat?.route}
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
              onEnter={joined}
              restart={restart}
            />
          )}
        </>
      ) : reply ? (
        <>
          {!chat && !automatic && (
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
              nativeDisplay={nativeDisplay}
              reviewed={route ?? repeat?.route}
              token={token}
              plan={{
                seat: checked.seat,
                peers: [organizer],
                contacts,
                id: organizer.id,
                code: invitation,
                names: checked.names,
                expires: checked.expires,
              }}
              privateVisit={privateVisit}
              regroup={regroup}
              onEnter={joined}
              restart={restart}
            />
          )}
        </>
      ) : sent ? (
        <p role="status">Waiting for everyone to finish the review…</p>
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
              <p>
                {automatic
                  ? 'Waiting for each saved contact to review the group.'
                  : 'Send each code privately. Stay here to check replies.'}
              </p>
              <p>You · {names[0]}</p>
              {group.members.map((m, i) => (
                <div key={m.id}>
                  {approvals.includes(i + 1) ? (
                    <p>
                      <bdi>{m.name}</bdi> · {names[i + 1]} · Approved
                    </p>
                  ) : automatic ? (
                    <p>
                      {m.name} · {names[i + 1]} · Waiting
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
              {!automatic && paste('Group reply', 'Check reply', collect)}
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
                readOnly={!!repeat}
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
          {options}
          {!automatic && (
            <p>
              Anyone with an invitation code can read the aliases. Send each
              code privately. They expire in five minutes.
            </p>
          )}
          <button type="submit" disabled={busy || !valid || !sharing}>
            {automatic ? 'Start private review' : 'Create invitations'}
          </button>
        </form>
      ) : connecting ? (
        <p role="status">Waiting for the organizer…</p>
      ) : organizer ? (
        <>
          <p>
            Invitation from <bdi>{organizer.name}</bdi>
          </p>
          {options}
          {automatic ? (
            <button disabled={busy} onClick={() => void listen()}>
              Receive private invitation
            </button>
          ) : (
            paste('Group invitation', 'Check invitation', async () =>
              verifyInvitation(
                await request<Checked>(token, {
                  op: 'inspectReview',
                  id: organizer.id,
                  code: text.trim(),
                }),
              ),
            )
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
      {!expired && !failed && error && <p role="alert">{error}</p>}
    </section>
  );
}
