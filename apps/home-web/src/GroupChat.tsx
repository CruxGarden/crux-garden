import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { GroupFiles } from './GroupFiles';
import { VisitAgents } from './AskAgents';
import type { Contact } from './VisitContacts';
import { GuestRecovery, type Regroup } from './GuestRecovery';
import { GroupTVLink } from './GroupTVVisit';
import { GroupCallPanel } from './GroupCallPanel';
import { GroupHostReview } from './GroupHostReview';
import type { CallView } from './groupCalls';
import { useFamilyRelay, type ReviewedRoute } from './FamilyRelay';
import { codeLimit, messageLimit } from './gardenPeer';
import { SaveVisit, type Line } from './VisitHistory';
import { GroupRoom, type RoomPlan } from './groupRoom';

export function PrivateCode({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  const [notice, show] = useState('');
  return (
    <div>
      <label>
        {label}
        <textarea
          readOnly
          spellCheck={false}
          rows={2}
          onFocus={(e) => e.currentTarget.select()}
          value={value}
        />
      </label>
      <button
        type="button"
        aria-label={'Copy ' + label}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            show('Copied');
          } catch {
            show('Select the code to copy it manually.');
          }
        }}
      >
        Copy
      </button>
      <span role="status">{notice}</span>
    </div>
  );
}

function Paste({
  label,
  action,
  submit,
}: {
  label: string;
  action: string;
  submit: (text: string) => void | false;
}) {
  const [value, edit] = useState('');
  const [busy, wait] = useState(false);
  return busy ? (
    <p role="status">Connecting…</p>
  ) : (
    <>
      <label>
        {label}
        <textarea
          spellCheck={false}
          autoComplete="off"
          rows={2}
          maxLength={codeLimit}
          value={value}
          onChange={(e) => edit(e.target.value)}
        />
      </label>
      <button
        disabled={!value.trim()}
        onClick={() => {
          if (submit(value) !== false) wait(true);
        }}
      >
        {action}
      </button>
    </>
  );
}

export function GroupChat({
  token,
  nativeDisplay,
  plan,
  reviewed,
  onEnter,
  restart,
  privateVisit,
  regroup,
}: {
  token: string;
  nativeDisplay: boolean;
  plan: RoomPlan;
  reviewed?: ReviewedRoute;
  onEnter: (leave: () => void) => void;
  restart: (route: ReviewedRoute) => Promise<void>;
  privateVisit?: (person: Contact) => void;
  regroup?: Regroup;
}) {
  const waiting = useContext(GroupTVLink);
  const [started, begin] = useState(false);
  const [codes, setCodes] = useState<Record<number, string>>({});
  const [connected, join] = useState<number[]>([]);
  const [ready, start] = useState(false);
  const [call, showCall] = useState<CallView>();
  const [notice, report] = useState('');
  const [problem, fail] = useState('');
  const [recovery, offerRecovery] = useState<ReviewedRoute>();
  const [retry, setRetry] = useState<'idle' | 'checking' | 'backup' | 'failed'>(
    'idle',
  );
  const [instead, chooseInstead] = useState<'person' | 'group'>();
  const [planning, planBackup] = useState(false);
  const [backup, keepBackup] = useState<{
    names: string[];
    seat: number;
    peers: Contact[];
  }>();
  const [backupFailed, failBackup] = useState(false);
  const checkingBackup = useRef<AbortController | undefined>(undefined);
  useLayoutEffect(() => () => checkingBackup.current?.abort(), []);
  const [draft, edit] = useState('');
  const [lines, record] = useState<Line[]>([]);
  const room = useRef<GroupRoom | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const host = plan.seat === 0;
  const [automatic, choose] = useState(false);
  const server = plan.peers[0]?.meeting;
  const available = server && plan.peers.every((p) => p.meeting === server);
  const family = useFamilyRelay(true, reviewed);
  useLayoutEffect(() => {
    if (problem || call || (started && family.useRelay)) waiting?.stop();
  }, [problem, call, started, family.useRelay, waiting]);

  useEffect(() => {
    // Leave no recoverable text in a page restored from the browser cache.
    const clear = () => {
      edit('');
      record([]);
      checkingBackup.current?.abort();
      keepBackup(undefined);
      planBackup(false);
      chooseInstead(undefined);
      setRetry('idle');
    };
    window.addEventListener('pagehide', clear);
    return () => {
      window.removeEventListener('pagehide', clear);
      room.current?.close();
    };
  }, []);
  useLayoutEffect(() => {
    if (started) title.current?.focus();
  }, [started, ready, problem]);
  useLayoutEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [lines]);

  function connect(offer?: string) {
    if (room.current) return;
    const relay = family.read();
    if (relay === null) return false as const;
    // The pass and manual inputs disappear after connecting. Retain only
    // the chosen route for a possible new review after a live interruption.
    const route = family.reviewedRoute();
    begin(true);
    room.current = new GroupRoom(
      token,
      plan,
      {
        code: (seat, value) => setCodes((prev) => ({ ...prev, [seat]: value })),
        joined: (seat) => join((prev) => [...prev, seat]),
        call: (view, reason) => {
          if (view) planBackup(false);
          showCall(view);
          report(reason);
        },
        ready: () => {
          setCodes({});
          start(true);
        },
        line: ({ seat, text }) => {
          const line = {
            mine: seat === plan.seat,
            alias: plan.names[seat],
            body: text,
            at: Date.now(),
          };
          record((prev) => [...prev.slice(-99), line]);
        },
        ended: (reason, interrupted) => {
          planBackup(false);
          if (interrupted) offerRecovery(route);
          else keepBackup(undefined);
          // Keep received lines for the owner's last chance to save.
          edit('');
          setCodes({});
          showCall(undefined);
          fail(reason);
        },
      },
      relay,
      automatic,
    );
    onEnter(room.current.leaveChat);
    void room.current.open(offer);
  }
  return (
    <>
      <h3 tabIndex={-1} ref={title}>
        Group chat
      </h3>
      {problem ? (
        <p role="alert">{problem}</p>
      ) : (
        <>
          <p>
            {plan.names
              .map((n, i) => (i === plan.seat ? n + ' (you)' : n))
              .join(' · ')}
          </p>
          {!started ? (
            <>
              <p>
                Start with text.{' '}
                {host
                  ? 'Your Home will forward messages to everyone.'
                  : 'The organizer reads and forwards every message.'}{' '}
                Codes can reveal network addresses. Share them privately. Calls
                need separate permission. Anyone can save a copy on their Home.
                Leaving ends chat for everyone.
              </p>
              <p>
                Connect everyone by{' '}
                {new Date(plan.expires).toLocaleTimeString()}.
              </p>
              {available && (
                <div>
                  <label>
                    <input
                      type="checkbox"
                      checked={automatic}
                      onChange={(e) => choose(e.target.checked)}
                    />
                    Exchange chat codes automatically
                  </label>
                  <p>
                    Everyone must choose this and connect within 45 seconds.
                    Your family server at <bdi>{server}</bdi> can see network
                    addresses. Messages stay on the chat connection.
                  </p>
                </div>
              )}
              {family.fields}
              {family.warning}
              {host || automatic ? (
                <button onClick={() => connect()}>
                  {host
                    ? family.useRelay
                      ? 'Host via relay'
                      : 'Host direct chat'
                    : family.useRelay
                      ? 'Join via relay'
                      : 'Join direct chat'}
                </button>
              ) : (
                <Paste
                  label="Chat invitation"
                  action={
                    family.useRelay ? 'Join via relay' : 'Join direct chat'
                  }
                  submit={connect}
                />
              )}
            </>
          ) : !ready ? (
            automatic ? (
              <p role="status">
                Waiting for everyone to connect…{' '}
                {host &&
                  `${connected.length} of ${plan.peers.length} connected`}
              </p>
            ) : host ? (
              <>
                <p>
                  Send each chat code privately. Paste the matching reply below
                  it. Chat opens when everyone connects.
                </p>
                {plan.names.slice(1).map((name, i) => (
                  <div key={i}>
                    {connected.includes(i + 1) ? (
                      <p>{name} connected</p>
                    ) : codes[i + 1] ? (
                      <>
                        <PrivateCode
                          label={'Chat invitation for ' + name}
                          value={codes[i + 1]!}
                        />
                        <Paste
                          label={'Chat reply from ' + name}
                          action={'Connect ' + name}
                          submit={(value) =>
                            void room.current?.admit(i + 1, value)
                          }
                        />
                      </>
                    ) : (
                      <p>Preparing a code for {name}…</p>
                    )}
                  </div>
                ))}
              </>
            ) : connected.includes(0) ? (
              <p role="status">Waiting for everyone to connect…</p>
            ) : codes[0] ? (
              <>
                <p>Send your chat reply privately to the organizer.</p>
                <PrivateCode label="Your chat reply" value={codes[0]} />
              </>
            ) : (
              <p role="status">Checking the invitation…</p>
            )
          ) : (
            <>
              <p role="status">
                Everyone is connected.{' '}
                {family.useRelay ? 'Family relay.' : 'Direct.'} Only the last
                100 messages appear. Save a copy before you leave.
              </p>
              {!call && room.current?.calls && (
                <GroupHostReview
                  review={room.current.calls.hostReview}
                  invite={(id, video) => room.current?.calls?.invite(video, id)}
                  token={token}
                  names={plan.names}
                  seat={plan.seat}
                />
              )}
              {call?.other &&
                !call.switching &&
                !call.move &&
                !call.tvMic &&
                !call.tvCamera && (
                  <GroupHostReview
                    review={call.other}
                    invite={(id) =>
                      room.current?.calls?.suggestService(call.round, id)
                    }
                    token={token}
                    names={plan.names}
                    seat={plan.seat}
                  />
                )}
              {room.current?.calls && (
                <GroupCallPanel
                  calls={room.current.calls}
                  controlToken={nativeDisplay ? token : undefined}
                  view={call}
                  notice={notice}
                  seat={plan.seat}
                  names={plan.names}
                  relay={family.useRelay}
                />
              )}
              <div
                ref={log}
                role="log"
                aria-label="Group messages"
                tabIndex={0}
              >
                {lines.map(({ mine, alias, body }, i) => (
                  <div key={i} className={mine ? 'mine' : ''}>
                    <strong>{alias}</strong> <bdi>{body}</bdi>
                  </div>
                ))}
              </div>
              <VisitAgents token={token} lines={lines} draft={draft} edit={edit} />
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (draft.trim()) {
                    room.current?.send(draft);
                    edit('');
                  }
                }}
              >
                <label>
                  Message everyone
                  <textarea
                    autoComplete="off"
                    rows={2}
                    maxLength={messageLimit}
                    value={draft}
                    onChange={(e) => edit(e.target.value)}
                  />
                </label>
                <button type="submit" disabled={!draft.trim()}>
                  Send to group
                </button>
              </form>
              {room.current?.filePeers && (
                <GroupFiles
                  peers={room.current.filePeers}
                  guest={room.current.guestRoute}
                  names={plan.names}
                  token={token}
                />
              )}
            </>
          )}
        </>
      )}
      {problem && lines.length > 0 && (
        <p>
          Save a copy on this Home before you leave. Leaving clears unsaved
          messages. Some messages may not have reached everyone.
        </p>
      )}
      <SaveVisit token={token} lines={lines} />
      {ready &&
        !problem &&
        !call &&
        !family.useRelay &&
        regroup &&
        privateVisit &&
        'contacts' in plan &&
        plan.names.length >= 4 &&
        plan.contacts.some((p) => p.id !== plan.id) &&
        (planning ? (
          <GuestRecovery
            token={token}
            plan={plan}
            planning
            regroup={async (names, seat, peers) => {
              // Remember only what the next review compares. Do not retain
              // an optional relay grant or transfer it to the new room.
              const pinned = peers.map(({ id, name, meeting, setup }) => ({
                id,
                name,
                meeting,
                setup,
              }));
              keepBackup({ names, seat, peers: pinned });
              planBackup(false);
            }}
            cancel={() => planBackup(false)}
            choose={privateVisit}
          />
        ) : backup ? (
          <>
            <p>
              Backup organizer · <bdi>{backup.names[0]}</bdi>
            </p>
            <button type="button" onClick={() => keepBackup(undefined)}>
              Forget backup
            </button>
          </>
        ) : (
          <button type="button" onClick={() => planBackup(true)}>
            Plan a backup organizer
          </button>
        ))}
      {retry === 'backup' && (
        <button
          type="button"
          onClick={() => {
            checkingBackup.current?.abort();
            setRetry('idle');
          }}
        >
          Cancel backup review
        </button>
      )}
      {recovery?.kind === 'direct' &&
        retry !== 'backup' &&
        privateVisit &&
        'contacts' in plan &&
        plan.contacts.some((p) => p.id !== plan.id) &&
        retry !== 'checking' &&
        (instead ? (
          <GuestRecovery
            token={token}
            plan={plan}
            regroup={instead === 'group' ? regroup : undefined}
            cancel={() => chooseInstead(undefined)}
            choose={privateVisit}
          />
        ) : (
          <>
            {backup && regroup && (
              <>
                <p>
                  Review a new direct group without {plan.names[0]}. Save any
                  messages first. Everyone must approve again.
                </p>
                <button
                  type="button"
                  onClick={async () => {
                    const request = new AbortController();
                    checkingBackup.current = request;
                    setRetry('backup');
                    try {
                      await regroup(
                        backup.names,
                        backup.seat,
                        backup.peers,
                        request.signal,
                      );
                    } catch {
                      if (request.signal.aborted) return;
                      keepBackup(undefined);
                      failBackup(true);
                      setRetry('idle');
                    }
                  }}
                >
                  Review backup with {backup.names[0]}
                </button>
                <button type="button" onClick={() => keepBackup(undefined)}>
                  Forget backup
                </button>
              </>
            )}
            {backupFailed && (
              <p role="alert">
                Couldn’t confirm the backup. Check your contacts and choose
                again.
              </p>
            )}
            {regroup && plan.names.length >= 4 && (
              <button type="button" onClick={() => chooseInstead('group')}>
                Choose a new organizer
              </button>
            )}
            <button type="button" onClick={() => chooseInstead('person')}>
              Visit one person instead
            </button>
          </>
        ))}
      {recovery && !instead && retry !== 'backup' && (
        <>
          <p>
            {host
              ? 'Invite the same group again with a new comparison number.'
              : 'Ask the same organizer for a new invitation.'}{' '}
            Everyone must approve again.{' '}
            {lines.length > 0 && 'Unsaved messages will be cleared.'}
          </p>
          <button
            type="button"
            disabled={retry === 'checking'}
            onClick={async () => {
              setRetry('checking');
              try {
                await restart(recovery);
              } catch {
                setRetry('failed');
              }
            }}
          >
            {retry === 'checking'
              ? 'Checking contacts…'
              : 'Review this group again'}
          </button>
          {retry === 'failed' && (
            <p role="alert">
              Couldn’t verify the saved contacts. Check Home or reopen Groups.
            </p>
          )}
        </>
      )}
    </>
  );
}
