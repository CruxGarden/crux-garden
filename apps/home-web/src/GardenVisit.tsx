import { createPortal } from 'react-dom';
import type { HomeProfile } from './HomeProfile';
import { ToolIcon } from './ToolIcon';
import { ConnectionHealth } from './ConnectionHealth';
import { SaveVisit, VisitHistory, type Line } from './VisitHistory';
import {
  useCallback,
  useImperativeHandle,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  discoveryServer,
  GardenPeer,
  codeLimit,
  visitCode,
  requiresContact,
  isFirstVisit,
  messageLimit,
  type VisitEvent,
} from './gardenPeer';
import { PeerFiles, type FileDestination } from './PeerFiles';
import {
  ContactSession,
  VisitInbox,
  VisitRequest,
  type Review,
  type Arrival,
  type VisitTV,
  MeetingSetup,
  ReviewVisit,
  SaveContact,
  VisitContacts,
  type Contact,
  type ContactState,
} from './VisitContacts';
import { VisitScreen, closeScreen, type Display } from './CallScreen';
import { watchController } from './visitController';
import { GroupDestination } from './GroupFiles';
import { VisitGroups } from './VisitGroups';
import { VisitAgents } from './AskAgents';
import { useFamilyRelay } from './FamilyRelay';
import { FamilyConnection, loadPass, type RelayPass } from './FamilyConnection';
import type { WaitingTV } from './waitingTV';
import { SaveProject, VisitReview, type Creation } from './SaveProject';
import { SessionBuilder } from './SessionBuilder';
import { PeerCall } from './PeerCall';

// The isolated TV probe has no owner session or filesystem actions.
declare const __TV_PROBE__: boolean;

export type VisitLauncher = (action?: 'panel' | 'close', person?: Contact) => void;
export function GardenVisit({
  launcher, profile,
  host,
  dock,
  token,
  initial,
  inviteId,
  groups,
  destination,
}: {
  destination?: FileDestination;
  token: string;
  initial: boolean;
  profile?: HomeProfile;
  launcher?: React.Ref<VisitLauncher>;
  host?: HTMLElement | null;
  dock?: (visible: boolean) => void;
  inviteId?: string;
  groups?: boolean;
}) {
  const [open, show] = useState(initial);
  const [person, preselect] = useState<Contact>();
  const [resume, reset] = useState(groups);
  const [ticket, setTicket] = useState(inviteId);
  const [listening, listen] = useState(false);
  const [inPanel, setPanel] = useState(false);
  function openVisit() {
    listen(false);
    show(true);
  }
  function leave() {
    setPanel(false);
    preselect(undefined);
    listen(false);
    reset(false);
    setTicket(undefined);
    show(false);
  }
  useImperativeHandle(launcher, () => (action, contact) => {
    if (action === 'close') return leave();
    if (!open) preselect(contact);
    if (action === 'panel') setPanel(true);
    openVisit();
  });
  // Keep a single peer and the existing consent flow. A background listener
  // yields the drawer until the owner needs to respond to a request.
  const embedded = inPanel && !!host;
  useLayoutEffect(() => {
    dock?.(embedded && open && !listening);
  }, [dock, embedded, open, listening]);
  const visit = open && (
    <Visit
      token={token}
      destination={destination}
      profile={profile}
      person={person}
      groups={resume}
      inviteId={ticket}
      embedded={embedded}
      leave={leave}
      listening={listening}
      listen={listen}
    />
  );
  return (
    <>
      <button className="devices" onClick={openVisit}>
        <ToolIcon name="visit" label="Visit" />
        {listening && <span className="tool-state"> · Listening</span>}
      </button>
      {embedded ? createPortal(visit, host) : visit}
    </>
  );
}
function VisitCountdown({ until }: { until: number }) {
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => tick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((until - now) / 1000));
  return (
    <p role="timer">
      Time to confirm · {Math.floor(seconds / 60)}:
      {String(seconds % 60).padStart(2, '0')}
    </p>
  );
}

// Only the open Visit owns controller actions. Keyboard editing and Tab
// stay native in Home. The TV trial also maps remote arrows to this order.
export function moveVisitFocus(el: HTMLDialogElement, step: number) {
  const stops = Array.from(
    el.querySelectorAll<HTMLElement>(
      'button:enabled,summary,input:enabled,textarea:enabled',
    ),
  ).filter(
    (control) => control.checkVisibility() && !control.closest('[inert]'),
  );
  if (!stops.length) return;
  const at = stops.findIndex((control) => control === document.activeElement);
  stops[at < 0 ? 0 : (at + stops.length + step) % stops.length]?.focus();
}

export function Visit({
  profile, person,
  listening = false,
  embedded,
  browser,
  listen,
  groups,
  leave,
  inviteId,
  token,
  destination,
}: {
  destination?: FileDestination;
  groups?: boolean;
  profile?: HomeProfile;
  person?: Contact;
  embedded?: boolean;
  browser?: () => void;
  listening?: boolean;
  listen?: (enabled: boolean) => void;
  leave: () => void;
  inviteId?: string;
  token?: string;
}) {
  const restricted = profile?.external === false;
  const dialog = useRef<HTMLDialogElement>(null);
  const peer = useRef<GardenPeer | null>(null);
  const [event, set] = useState<
    VisitEvent | { state: 'choose' | 'history' | 'groups' }
  >({
    state: groups && !restricted ? 'groups' : 'choose',
  });
  const [display, setDisplay] = useState<Display>();
  useLayoutEffect(() => () => closeScreen(display), [display]);
  const [removing, setRemoving] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [inbox, setInbox] = useState<Contact[]>();
  const [incoming, setIncoming] = useState<Review>();
  useLayoutEffect(() => {
    if (!requesting) setIncoming(undefined);
  }, [requesting]);
  const [input, change] = useState('');
  // Invitation codes must never appear as a message or a recovered draft.
  const [draft, setDraft] = useState('');
  const [copied, copy] = useState('');
  const [lines, log] = useState<(Line & { sequence?: number })[]>([]);
  const [delivered, acknowledge] = useState(0);
  const [selected, select] = useState<Contact | undefined>(!restricted || person?.approved ? person : undefined);
  const [canReview, setCanReview] = useState(false);
  const [savingProgress, setSavingProgress] = useState(false);
  const [contactState, setContactState] = useState<ContactState>();
  const [pass, choosePass] = useState<RelayPass>();
  const setupRequest = useRef<AbortController | undefined>(undefined);
  const [waitingTV, setWaitingTV] = useState<WaitingTV>();
  useLayoutEffect(() => () => setupRequest.current?.abort(), [token]);
  const [directOnly, setDirectOnly] = useState(false);
  const [helper, setHelper] = useState('');
  function changeDirect(enabled: boolean) {
    setDirectOnly(enabled);
    setHelper('');
    enableRelay(false);
  }
  const family = useFamilyRelay(false);
  const { useRelay, enableRelay } = family;
  const [interruption, announce] = useState('');
  const [route, showRoute] = useState('');

  const [failed, fail] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  function append(mine: boolean, body: string, sequence?: number) {
    const at = Date.now();
    log((previous) => [...previous.slice(-199), { mine, body, at, sequence }]);
  }
  // Keep an explicit, bounded wait alive while the owner uses Home. A request
  // reopens the decision screen, never the microphone or camera.
  useLayoutEffect(() => {
    const el = dialog.current!;
    if (listening && requesting) el.close();
    else if (!el.open) {
      if (embedded) el.show();
      else el.showModal();
      el.querySelector<HTMLButtonElement>('[data-decline-visit]')?.focus();
    }
  }, [embedded, listening, requesting]);
  useEffect(() => {
    const el = dialog.current!;
    function exit() {
      setupRequest.current?.abort();
      peer.current?.close();
      leave();
    }
    const stopController = watchController(
      window,
      (step) => {
        if (el.open) moveVisitFocus(el, step);
      },
      () => {
        const target = document.activeElement;
        if (
          el.open &&
          target instanceof HTMLElement &&
          el.contains(target) &&
          target.matches(
            'button:enabled,summary,input[type=checkbox]:enabled',
          ) &&
          target.checkVisibility() &&
          !target.closest('[inert]')
        )
          target.click();
      },
      () => {
        if (el.open) exit();
      },
    );
    window.addEventListener('pagehide', exit);
    return () => {
      stopController();
      window.removeEventListener('pagehide', exit);
      peer.current?.close();
      setupRequest.current?.abort();
      el.close();
    };
  }, []);
  useEffect(() => {
    const el = bottom.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);
  function startOver() {
    setRecovery(undefined);
    block(undefined);
    setCanReview(false);
    setSavingProgress(false);
    setWaitingTV(undefined);
    changeDirect(false);
    setupRequest.current?.abort();
    choosePass(undefined);
    setDisplay(undefined);
    peer.current?.close();
    peer.current = null;
    select(undefined);
    setContactState(undefined);
    change('');
    copy('');
    announce('');
    setDraft('');
    log([]);
    acknowledge(0);
    set({ state: 'choose' });
  }
  function relaySelection() {
    if (directOnly && helper.trim()) {
      try {
        discoveryServer(helper.trim());
      } catch {
        set({
          state: 'error',
          value:
            'Use one STUN address with a host and port, or leave the address helper blank.',
        });
        return null;
      }
    }
    if (directOnly || selected?.relay || pass) return undefined;
    const relay = family.read();
    if (relay === null) {
      set({
        state: 'error',
        value: 'Enter a TURN address, user and password from your own relay.',
      });
      enableRelay(false);
    }
    return relay;
  }
  async function start(
    code?: string,
    meeting = false,
    arrival?: Arrival,
    keepTV?: VisitTV,
  ) {
    if (restricted && !selected?.approved) return;
    setupRequest.current?.abort();
    const request = new AbortController();
    setupRequest.current = request;
    // The private link belongs to this attempt, including any relay
    // setup and number checks. Only a connected peer can offer its use.
    if (arrival && keepTV) {
      const link = keepTV(
        () => setupRequest.current === request && !request.signal.aborted,
        () => {
          request.signal.removeEventListener('abort', link.stop);
          setWaitingTV((current) => (current === link ? undefined : current));
        },
      );
      request.signal.addEventListener('abort', link.stop, { once: true });
      setWaitingTV(link);
    }
    let relay = relaySelection();
    if (relay === null) return request.abort();
    enableRelay(false);
    announce('');
    showRoute('');
    change('');
    copy('');
    log([]);
    acknowledge(0);
    fail(false);
    set({ state: 'preparing' });
    choosePass(undefined);
    if (
      (typeof __TV_PROBE__ === 'undefined' || !__TV_PROBE__) &&
      token &&
      !directOnly &&
      (selected?.relay || pass)
    ) {
      try {
        relay = await loadPass(token, selected, pass, request.signal);
        if (request.signal.aborted) return;
      } catch {
        if (!request.signal.aborted)
          set({
            state: 'error',
            value:
              'Family connection unavailable. Check the saved pass or ask your family for a new one.',
          });
        return request.abort();
      }
    }
    try {
      const active = new GardenPeer(
        (next) => {
          if (peer.current !== active) return;
          if (next.state === 'error') request.abort();
          // A temporary pass or manually entered relay needs fresh setup.
          // Do not offer a shortcut that could silently drop that choice.
          if (
            (next.state === 'connected' ||
              (next.state === 'error' && next.review)) &&
            selected &&
            !pass &&
            !useRelay
          )
            setCanReview(true);
          if (next.state === 'message') append(false, next.value);
          else if (next.state === 'receipt') acknowledge(next.sequence);
          else set(next);
        },
        relay,
        announce,
        (typeof __TV_PROBE__ === 'undefined' || !__TV_PROBE__) && token
          ? new ContactSession(token, selected, setContactState, arrival)
          : undefined,
        directOnly,
        directOnly ? helper.trim() : '',
        false,
        typeof __TV_PROBE__ === 'undefined' || !__TV_PROBE__,
        true, // PeerCall listens after both confirmations.
      );
      peer.current = active;
      if (meeting) void active.meet();
      else void active.start(code);
    } catch {
      request.abort();
      set({
        state: 'error',
        value: 'Visits require WebRTC.',
      });
    }
  }
  const active = peer.current;
  // Disconnection can unmount Builder before its data channel closes. Keep
  // only the last visible draft in memory on this visit, never an owner grant.
  const [recovery, setRecovery] = useState<{ draft: Creation; id: number }>();
  const recover = useCallback(
    (draft: Creation) => {
      if (token && active && active === peer.current && draft.body.trim())
        setRecovery((last) => ({ draft, id: (last?.id ?? 0) + 1 }));
    },
    [active, token],
  );
  const endedOnOwner =
    event.state === 'error' &&
    (typeof __TV_PROBE__ === 'undefined' || !__TV_PROBE__) &&
    !!token;
  const first = event.state === 'choose';
  const code = visitCode(input);
  const hint =
    code.length > codeLimit
      ? 'Code too long. Paste only the invitation or reply.'
      : first && token && !selected && requiresContact(code)
        ? 'Choose the sender in Saved contacts above. Your invitation will stay here.'
        : first && selected && isFirstVisit(code)
          ? 'Ask for a new invitation sent from Saved contacts.'
          : '';
  const [blocked, block] = useState<GardenPeer>();
  function stopBuilder() {
    if (!active) return;
    active.blockBuilder();
    block(active);
    const safety =
      dialog.current?.querySelector<HTMLDetailsElement>('.visit-safety');
    if (safety) {
      safety.open = true;
      safety.querySelector('summary')?.focus();
    }
  }
  const recipient = selected?.name || 'Guest';
  const ready = event.state === 'connected' && active;
  useLayoutEffect(() => {
    if (display && ((first && !requesting) || event.state === 'error'))
      setDisplay(undefined);
  }, [display, first, requesting, event.state]);
  useEffect(() => {
    if (!ready || !active) return;
    let current = true;
    const report = () =>
      void active.route().then(
        (name) => {
          if (current) showRoute(name);
        },
        () => {},
      );
    report();
    const timer = setInterval(report, 8000);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [ready, active]);
  const outgoing =
    (event.state === 'invite' || event.state === 'reply') && event.value;
  return (
    <dialog
      className="connections visit"
      aria-label="Visit"
      ref={dialog}
      onCancel={leave}
      onKeyDown={(e) => {
        if (embedded && e.key === 'Escape' && !e.nativeEvent.isComposing) {
          e.preventDefault();
          leave();
          return;
        }
        // The standalone TV trial already handles arrows across the whole visit.
        if (
          (typeof __TV_PROBE__ !== 'undefined' && __TV_PROBE__) ||
          e.altKey ||
          e.ctrlKey ||
          e.metaKey ||
          e.nativeEvent.isComposing ||
          !(e.target instanceof HTMLButtonElement) ||
          !e.target.closest('.peer-call[data-focused]')
        )
          return;
        if (e.key === 'Enter' && e.repeat) e.preventDefault();
        if (
          ['ArrowUp', 'ArrowLeft', 'ArrowRight', 'ArrowDown'].includes(e.key)
        ) {
          e.preventDefault();
          e.stopPropagation();
          moveVisitFocus(
            e.currentTarget,
            e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 1,
          );
        }
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <div className="visit-heading">
        <h2>
          {interruption ||
            (ready
              ? route
                ? 'Connected · ' + route
                : 'Connected'
              : 'Visit')}
        </h2>
        {ready && (
          <small className="visit-identity">
            {selected ? (profile ? 'Connected person · ' : 'Saved device · ') : 'This visit · '}
            <bdi>{recipient}</bdi>
          </small>
        )}
        <button onClick={leave}>{ready ? 'Leave visit' : 'Close'}</button>
      </div>
      {browser && first && !requesting && <button onClick={browser}>Open in browser</button>}
      {first && (
        <>
          <div hidden={requesting}>
            {inviteId && !restricted && (
              <p className="builder-launch">
                <strong>Build together</strong> Connect with one person. You’ll
                review the project before inviting them.
              </p>
            )}
            <p>
              {(typeof __TV_PROBE__ === 'undefined' || !__TV_PROBE__) && token
                ? restricted
                  ? selected ? 'Exchange invitations with this approved person.' : 'Choose an approved person in Saved contacts.'
                  : 'Chat, call or share a file. Choose Groups to visit several people together. Each person can save messages on their own Home.'
                : 'TV test · Camera and microphone are simulated. Use test messages only.'}
            </p>
            {(!restricted || selected?.approved) && <p>
              Exchange codes privately with someone you trust. They can include
              network addresses. Your files stay private.
            </p>}
            {(typeof __TV_PROBE__ === 'undefined' || !__TV_PROBE__) &&
              token &&
              (selected ? (
                <>
                  <p>
                    Visiting <bdi>{selected.name}</bdi>. Ask them to choose you
                    in Saved contacts.
                  </p>
                  <button
                    onClick={() => {
                      choosePass(undefined);
                      select(undefined);
                    }}
                  >
                    Clear selection
                  </button>
                  {!restricted && <MeetingSetup
                    key={selected.id}
                    token={token}
                    contact={selected}
                    update={select}
                    removing={setRemoving}
                  />}
                </>
              ) : (
                <>
                  <VisitContacts
                    profile={profile}
                    token={token}
                    inbox={
                      !code && !pass && !useRelay && !helper.trim()
                        ? (people) => {
                            setRequesting(true);
                            setInbox(people);
                          }
                        : undefined
                    }
                    select={(person) => {
                      if (person?.relay) {
                        choosePass(undefined);
                        enableRelay(false);
                      }
                      select(person);
                    }}
                  />
                  {!restricted && !directOnly && !useRelay && !pass && !code && (
                    <button onClick={() => set({ state: 'groups' })}>
                      Groups
                    </button>
                  )}
                </>
              ))}
            {(typeof __TV_PROBE__ === 'undefined' || !__TV_PROBE__) &&
              token &&
              !restricted && !directOnly &&
              !useRelay && (
                <FamilyConnection
                  key={selected?.id ?? 'new'}
                  token={token}
                  contact={selected}
                  update={select}
                  temporary={pass}
                  choose={choosePass}
                />
              )}
            {!restricted && !directOnly && !selected?.relay && !pass && family.fields}
            {(typeof __TV_PROBE__ === 'undefined' || !__TV_PROBE__) &&
              token &&
              !restricted && !requesting && (
                <>
                  <ConnectionHealth
                    key={JSON.stringify([
                      selected?.id,
                      selected?.relay?.setup,
                      pass?.user,
                    ])}
                    relay={
                      !directOnly && (selected?.relay || pass)
                        ? (signal) => loadPass(token, selected, pass, signal)
                        : undefined
                    }
                    address={
                      !directOnly
                        ? (selected?.relay?.address ?? pass?.address)
                        : undefined
                    }
                    directOnly={directOnly}
                    changeDirect={changeDirect}
                    helper={helper}
                    setHelper={setHelper}
                  />
                  {directOnly && (
                    <p role="status">
                      Direct only for this visit. Both Homes must skip their
                      relays.{' '}
                      {helper.trim() && (
                        <>
                          Address helper for this visit ·{' '}
                          <bdi>{helper.trim()}</bdi>{' '}
                        </>
                      )}
                      <button onClick={() => changeDirect(false)}>
                        Use normal settings
                      </button>
                    </p>
                  )}
                </>
              )}
            {(typeof __TV_PROBE__ === 'undefined' || !__TV_PROBE__) &&
              token &&
              selected?.meeting &&
              !removing &&
              !!code && (
                <>
                  <p role="status">
                    Meet now uses <bdi>{selected.meeting}</bdi>. The invitation
                    below hides the meeting options. Clearing it won’t contact
                    the server.
                  </p>
                  <button type="button" onClick={() => change('')}>
                    Clear invitation to show Meet now
                  </button>
                </>
              )}
            {selected?.meeting && !removing && !code && (
              <>
                <p>
                  Choose Meet now on both Homes within 45 seconds.{' '}
                  <bdi>{selected.meeting}</bdi> can see connection codes and
                  network addresses. Use only a server your family trusts.
                </p>
                <button
                  className="primary"
                  onClick={() => start(undefined, true)}
                >
                  Meet now
                </button>
              </>
            )}
          </div>
          {(typeof __TV_PROBE__ === 'undefined' || !__TV_PROBE__) &&
            selected?.meeting &&
            !removing &&
            token &&
            !code && (
              <VisitRequest
                initialReview={incoming}
                key={selected.id}
                token={token}
                contact={selected}
                busy={setRequesting}
                listen={listen}
                listening={listening}
                display={display}
                setDisplay={setDisplay}
                canStart={() => relaySelection() !== null}
                connect={(arrival, tv) => start(undefined, true, arrival, tv)}
              />
            )}
          {(typeof __TV_PROBE__ === 'undefined' || !__TV_PROBE__) &&
            token &&
            inbox && (
              <VisitInbox
                token={token}
                contacts={inbox}
                listen={listen}
                arrived={(person, review) => {
                  listen?.(false);
                  setInbox(undefined);
                  setIncoming(review);
                  changeDirect(true);
                  select(person);
                }}
                cancel={() => {
                  listen?.(false);
                  setInbox(undefined);
                  setRequesting(false);
                }}
              />
            )}
          {!requesting && (!restricted || selected?.approved) && (
            <button className="primary" onClick={() => start()}>
              Create invitation
            </button>
          )}
        </>
      )}
      {(typeof __TV_PROBE__ === 'undefined' || !__TV_PROBE__) &&
        token &&
        event.state === 'history' && (
          <VisitHistory embedded={embedded} token={token} back={() => set({ state: 'choose' })} />
        )}
      {(typeof __TV_PROBE__ === 'undefined' || !__TV_PROBE__) &&
        token &&
        !restricted && event.state === 'groups' && (
          <GroupDestination.Provider value={destination}>
            <VisitGroups
              token={token}
              privateVisit={(person) => {
                startOver();
                changeDirect(true);
                select(person);
                dialog.current?.scrollTo(0, 0);
              }}
              back={(person) => {
                select(person);
                set({ state: 'choose' });
              }}
            />
          </GroupDestination.Provider>
        )}
      {outgoing && (
        <>
          <p>
            {event.state === 'invite'
              ? 'Send this invitation privately. Ask the other person to join and send you their reply.'
              : 'Send this reply back privately. Keep this window open.'}
          </p>
          <label>
            {event.state === 'invite' ? 'Your invitation' : 'Your reply'}
            <textarea
              readOnly
              rows={2}
              spellCheck={false}
              value={outgoing}
              onFocus={(e) => e.currentTarget.select()}
            />
          </label>
          {(typeof __TV_PROBE__ === 'undefined' || !__TV_PROBE__) && token && (
            <button
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(outgoing);
                  copy('Copied');
                } catch {
                  copy('Select the code and copy it manually.');
                }
              }}
            >
              Copy code
            </button>
          )}
          <span role="status">{copied}</span>
          {active?.discoveryResult && (
            <p role="status">{active.discoveryResult}</p>
          )}
          {(event.state === 'invite' || event.state === 'reply') &&
            event.relayUnavailable && (
              <>
                <p role="status">
                  Your relay didn’t provide a route. You can still try this code
                  or check your relay settings and start over.
                </p>
                <button onClick={startOver}>Start over</button>
              </>
            )}
        </>
      )}
      {!requesting && (!restricted || selected?.approved) && (first || event.state === 'invite') && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!code || hint) return;
            if (first) start(code);
            else {
              void active?.finish(code);
              change('');
            }
          }}
        >
          <label>
            {first ? 'Received an invitation?' : 'Their reply'}
            <textarea
              rows={2}
              spellCheck={false}
              autoComplete="off"
              maxLength={codeLimit * 2}
              aria-describedby={hint ? 'visit-code-hint' : undefined}
              placeholder={first ? 'Paste invitation' : 'Paste reply'}
              value={input}
              onChange={(e) => change(e.target.value)}
            />
          </label>
          {hint && (
            <p id="visit-code-hint" role="status">
              {hint}
            </p>
          )}
          <button disabled={!code || !!hint}>
            {first ? 'Join visit' : 'Connect'}
          </button>
        </form>
      )}
      {(typeof __TV_PROBE__ === 'undefined' || !__TV_PROBE__) &&
        token &&
        first &&
        !requesting && (
          <button onClick={() => set({ state: 'history' })}>
            Saved conversations
          </button>
        )}
      {(typeof __TV_PROBE__ === 'undefined' || !__TV_PROBE__) &&
        token &&
        display &&
        !first &&
        !ready &&
        event.state !== 'error' && (
          <>
            <VisitScreen
              view={display}
              stage={
                event.state === 'compare'
                  ? 'compare'
                  : event.state === 'waiting'
                    ? 'confirming'
                    : 'connecting'
              }
              close={() => setDisplay(undefined)}
            />
            <button type="button" onClick={() => setDisplay(undefined)}>
              Close TV window
            </button>
          </>
        )}
      {event.state === 'meeting' && (
        <>
          <p role="status">
            Exchanging connection codes with <bdi>{selected?.name}</bdi>…
          </p>
          <button onClick={startOver}>Cancel meeting</button>
        </>
      )}
      {(event.state === 'preparing' || event.state === 'connecting') && (
        <p role="status">
          {event.state === 'preparing'
            ? 'Checking connection options…'
            : 'Connecting…'}
        </p>
      )}
      {(event.state === 'compare' || event.state === 'waiting') && (
        <>
          <p>
            Compare these digits with the other person by phone or in person. If
            they differ, close this window.
          </p>
          {selected && (
            <p>
              {profile ? 'Person verified' : 'Saved device verified'} · <bdi>{selected.name}</bdi>
            </p>
          )}
          <strong className="visit-number">{event.value}</strong>
          {event.state === 'compare' ? (
            <button className="primary" onClick={() => active?.confirm()}>
              Numbers match
            </button>
          ) : (
            <p role="status">Waiting for the other person…</p>
          )}
        </>
      )}
      {token &&
        selected &&
        active &&
        (event.state === 'connecting' ||
          event.state === 'compare' ||
          event.state === 'waiting') && (
          <button type="button" onClick={() => active.cancelConnection()}>
            Cancel visit
          </button>
        )}
      {active &&
        (outgoing ||
          event.state === 'connecting' ||
          event.state === 'compare' ||
          event.state === 'waiting') && (
          <VisitCountdown until={active.deadlineAt} />
        )}
      {event.state === 'error' && (
        <>
          <p role="alert">{event.value}</p>
          {(active?.lastSent ?? 0) > delivered && (
            <p>
              Some messages are unconfirmed. Check before
              resending.
            </p>
          )}
          {(typeof __TV_PROBE__ === 'undefined' || !__TV_PROBE__) &&
            token &&
            selected &&
            canReview &&
            !savingProgress && (
              <ReviewVisit
                token={token}
                selected={selected}
                choose={(person) => {
                  startOver();
                  select(person);
                  // Keep the stricter route choice but discard the one-visit helper.
                  if (directOnly) changeDirect(true);
                  dialog.current?.scrollTo(0, 0);
                }}
              />
            )}
          {savingProgress ? (
            <p role="status">
              Wait for the file to finish saving before starting another visit.
            </p>
          ) : (
            <button onClick={startOver}>Start over</button>
          )}
        </>
      )}
      {ready && !interruption && route && (
        <details>
          <summary>Connection health</summary>
          <p>
            {route === 'Direct'
              ? 'These two Homes are connected directly. No relay is needed for this visit.'
              : 'This visit uses a relay. To find out if you can skip it, choose Direct only on both Homes for a new visit.'}
          </p>
          <p>
            This result applies to this connection. It can change on another
            network.
          </p>
        </details>
      )}
      {ready && (
        <details className="visit-safety">
          <summary>Visit safety</summary>
          <p>
            A device match cannot tell you who is speaking. If someone asks for
            money or private information, leave and call a number you already
            know. Never share passwords or sign-in codes.
          </p>
          {blocked === active ? (
            <p role="status">
              Builder is off for this visit. Chat and calls are still available.
            </p>
          ) : (
            (active.project || active.jam) && (
              <button onClick={stopBuilder}>
                Turn off Builder for this visit
              </button>
            )
          )}
          <p>
            If you need to report an incident, contact the service operator
            through a trusted channel. Keep private details out of public posts.
          </p>
        </details>
      )}
      {ready && (
        <PeerCall
          interruption={interruption}
          saved={!!selected && !!token}
          waitingTV={waitingTV}
          controlToken={!restricted && selected?.nativeDisplay ? token : undefined}
          display={display}
          tv={typeof __TV_PROBE__ !== 'undefined' && __TV_PROBE__}
          supportsVoiceOnly={active.supportsVoiceOnly}
          supportsCallReady={active.supportsCallReady}
          channel={active.calls}
          audio={active.audio}
          video={active.video}
        />
      )}
      {(typeof __TV_PROBE__ === 'undefined' || !__TV_PROBE__) &&
        !restricted && (ready || endedOnOwner) && (
          <VisitReview token={token}>
            {ready && !interruption && blocked !== active && (
              <SessionBuilder
                recover={recover}
                music={active.jam}
                project={active.project}
                token={token}
                block={stopBuilder}
                recipient={recipient}
                inviteId={inviteId}
              />
            )}
            {recovery && (
              <details key={recovery.id} className="builder-recovery">
                <summary>Keep the last Builder draft</summary>
                <p>
                  Check the copy before leaving. The last changes may have reached
                  only one person.
                </p>
                <SaveProject token={token} {...recovery.draft} />
              </details>
            )}
          </VisitReview>
        )}
      {(ready || (endedOnOwner && lines.length > 0)) && (
        <div role="log" aria-label="Visit messages" ref={bottom}>
          {!lines.length && (
            <p>
              Only the last 200 messages appear here. The other person can keep
              a copy. Home does not record calls.
            </p>
          )}
          {lines.map(({ mine, body, sequence }, i) => (
            <div key={i} className={mine ? 'mine' : 'theirs'}>
              <small>
                {mine ? 'You' : 'Visitor'}
                {sequence !== undefined &&
                  (sequence <= delivered
                    ? ' · Delivered'
                    : endedOnOwner
                      ? ' · Delivery unknown'
                      : ' · Sending…')}
              </small>
              <div dir="auto">{body}</div>
            </div>
          ))}
        </div>
      )}
      {(typeof __TV_PROBE__ === 'undefined' || !__TV_PROBE__) &&
        token &&
        ready &&
        !restricted && active.canSaveContact && (
          <SaveContact
            state={contactState}
            save={(name) => active.saveContact(name)}
          />
        )}
      {(typeof __TV_PROBE__ === 'undefined' || !__TV_PROBE__) &&
        !restricted && token && ready && !interruption && (
          <VisitAgents token={token} lines={lines} draft={draft} edit={setDraft} />
        )}
      {endedOnOwner && draft.trim() && (
        <label>
          Unsent draft
          <textarea
            aria-label="Unsent draft"
            readOnly
            rows={2}
            value={draft}
            onFocus={(e) => e.currentTarget.select()}
          />
          Copy this before closing or reviewing a new visit. It stays out of
          saved conversations.
        </label>
      )}
      {ready && (
        <>
          <form
            className="visit-compose"
            onSubmit={(e) => {
              e.preventDefault();
              if (!active.send(draft)) {
                fail(true);
                return;
              }
              append(true, draft, active.lastSent);
              setDraft('');
              fail(false);
            }}
          >
            <textarea
              aria-label="Visit message"
              rows={2}
              maxLength={messageLimit}
              placeholder="Message"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === 'Enter' &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  if (draft.trim()) e.currentTarget.form?.requestSubmit();
                }
              }}
            />
            <button
              className="primary"
              disabled={!draft.trim() || !!interruption}
            >
              Send
            </button>
          </form>
          {failed && <p role="alert">Message not sent. Try again.</p>}
        </>
      )}
      {(typeof __TV_PROBE__ === 'undefined' || !__TV_PROBE__) &&
        token &&
        !restricted && active &&
        (ready || endedOnOwner) && (
          <PeerFiles
            recipient={recipient}
            channel={active.files}
            token={token}
            destination={destination}
            ended={endedOnOwner}
            onSavingProgress={setSavingProgress}
          />
        )}
      {(typeof __TV_PROBE__ === 'undefined' || !__TV_PROBE__) &&
        token &&
        (event.state === 'connected' || event.state === 'error') && (
          <SaveVisit token={token} lines={lines} />
        )}
    </dialog>
  );
}
