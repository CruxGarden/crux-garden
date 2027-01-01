import { AdminPin, type HomeProfile } from './HomeProfile';
import { localError, localHome } from './LocalHome';
import { releaseTV, waitForTV, type WaitingTV } from './waitingTV';
import { VisitLink } from './VisitLink';
import { VisitScreen, openScreen, isOpen, type Display } from './CallScreen';
import { useState, useEffect, useLayoutEffect, useRef } from 'react';

export type Contact = {
  id: string;
  name: string;
  approved?: boolean;
  peerCard?: string;
  nativeDisplay?: boolean;
  meeting?: string;
  setup?: string;
  relay?: { setup: string; address: string; expires: number };
};
type Card = { id: string; card: string };
export type ContactState =
  | 'offered'
  | 'pending'
  | 'saved'
  | 'duplicate'
  | 'failed'
  | 'expired';

export { request as contactRequest };
async function request<T>(
  token: string,
  input: object,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch('/api/visit-contacts', {
    method: 'POST',
    signal,
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw Error(String(response.status));
  return response.json();
}

// The only contact data carried inside the visit is a per-relationship
// public key or a proof over this visit's two fresh certificate fingerprints.
export class ContactSession {
  private own?: Card;
  private other?: string;
  private closed = false;
  private saving = false;
  private timer?: number;
  constructor(
    private token: string,
    readonly selected: Contact | undefined,
    private change: (s: ContactState) => void,
    private arrival?: Arrival,
    private forReview = false,
  ) {}
  private invitation: string | null = null;
  private exchangeAbort = new AbortController();
  private attempt = '';
  get meeting() {
    return this.attempt || undefined;
  }
  private exchange(phase: 'ready' | 'offer' | 'answer', data: string) {
    if (this.closed || !this.selected?.meeting) throw Error();
    return request<{ side: 0 | 1; data: string }>(
      this.token,
      {
        op: this.forReview ? 'reviewExchange' : 'exchange',
        ...(this.forReview && { origin: this.selected.meeting }),
        id: this.selected.id,
        setup: this.selected.setup,
        phase,
        attempt: this.attempt,
        data,
      },
      this.exchangeAbort.signal,
    );
  }
  async meet() {
    if (this.arrival) {
      this.attempt = this.arrival.attempt;
      if (this.arrival.side === 1)
        return (await this.exchange('offer', '')).data;
      return undefined;
    }
    const local = crypto.randomUUID().replaceAll('-', '');
    const { side, data } = await this.exchange('ready', local);
    this.attempt = side === 0 ? local + data : data + local;
    if (side === 1) return (await this.exchange('offer', '')).data;
    return undefined;
  }
  async deliver(inviting: boolean, code: string) {
    await this.exchange(inviting ? 'offer' : 'answer', code);
    if (inviting) return (await this.exchange('answer', '')).data;
  }

  async seal(code: string) {
    const { proof } = await request<{ proof: string }>(this.token, {
      op: 'seal',
      id: this.selected!.id,
      code,
      invitation: this.invitation,
    });
    this.invitation ??= proof;
    return proof;
  }
  async open(code: string, proof: string) {
    await request(this.token, {
      op: 'open',
      id: this.selected!.id,
      code,
      invitation: this.invitation,
      proof,
    });
    this.invitation ??= proof;
  }
  async proof(local: string, remote: string) {
    const { proof } = await request<{ proof: string }>(this.token, {
      op: 'prove',
      id: this.selected!.id,
      local,
      remote,
    });
    return proof;
  }
  async verify(local: string, remote: string, proof: string) {
    await request(this.token, {
      op: 'check',
      id: this.selected!.id,
      local,
      remote,
      proof,
    });
  }
  async offer(name: string, send: (data: string) => void) {
    if (this.closed || this.saving || this.selected) return;
    this.saving = true;
    this.change('pending');
    try {
      const offer = await request<Card>(this.token, { op: 'offer', name });
      if (this.closed) {
        this.cancel(offer);
        return;
      }
      this.own = offer;
      send('k:' + offer.card);
      this.timer = window.setTimeout(() => {
        this.close();
        this.change('expired');
      }, 300000);
      await this.commit();
    } catch (error) {
      if (this.closed) return;
      if (!this.own && error instanceof Error && error.message === '409') {
        this.saving = false;
        this.change('duplicate');
        return;
      }
      this.close();
      this.change('failed');
    }
  }
  receive(card: string) {
    if (
      this.closed ||
      this.other ||
      this.selected ||
      !/^[a-zA-Z0-9_-]{43}$/.test(card)
    )
      return;
    this.other = card;
    if (!this.saving) this.change('offered');
    void this.commit();
  }
  private async commit() {
    if (this.closed || !this.own || !this.other) return;
    const { id } = this.own;
    this.own = undefined;
    window.clearTimeout(this.timer);
    try {
      await request(this.token, { op: 'save', id, card: this.other });
      if (!this.closed) this.change('saved');
    } catch {
      if (!this.closed) this.change('failed');
    }
  }
  private cancel(card: Card) {
    void request(this.token, { op: 'cancel', id: card.id }).catch(() => {});
  }
  close() {
    this.closed = true;
    this.exchangeAbort.abort();
    window.clearTimeout(this.timer);
    if (this.own) this.cancel(this.own);
    this.own = undefined;
  }
}

export type Arrival = { attempt: string; side: 0 | 1 };
export type VisitTV = (current: () => boolean, ended: () => void) => WaitingTV;
export type Review = { review: string; expires: number };
type Choice = 'ask' | 'wait' | 'accept' | 'decline';

// This is a private owner action. Wait for one particular contact, only
// during the approved wait. Do not construct a peer or gather routes yet.
export function VisitRequest({
  initialReview,
  listening,
  listen,
  token,
  contact,
  busy,
  display,
  setDisplay,
  connect,
  canStart,
}: {
  token: string;
  contact: Contact;
  initialReview?: Review;
  busy: (active: boolean) => void;
  listening?: boolean;
  listen?: (enabled: boolean) => void;
  display?: Display;
  setDisplay: (display?: Display) => void;
  connect: (arrival: Arrival, tv?: VisitTV) => void;
  canStart: () => boolean;
}) {
  const current = useRef<AbortController | null>(null);
  const [phase, change] = useState<Choice | 'prepare'>();
  const approval = useRef<
    | {
        display: Display;
        expires: number;
        until: number;
        timer: number;
      }
    | undefined
  >(undefined);
  const pending = useRef<Review | undefined>(initialReview);
  const [asked, askOwner] = useState(false);
  const [notify, alerts] = useState(false);
  const [waitId, identify] = useState<string>();
  const [link, setLink] = useState('');
  const [linked, setLinked] = useState(false);
  const [native, setNative] = useState<'available' | 'selected' | 'tv'>();
  const [ringing, setRinging] = useState(false);
  const [linkBusy, working] = useState(false);
  const [keep, setKeep] = useState(false);
  const optedTV = useRef<string | undefined>(undefined);
  const keepOption = (
    <label>
      <input
        type="checkbox"
        checked={keep}
        disabled={linkBusy}
        onChange={(event) => setKeep(event.target.checked)}
      />
      Keep TV linked for this visit
    </label>
  );
  const operation = useRef<AbortController | null>(null);
  function clearLink() {
    optedTV.current = undefined;
    setKeep(false);
    operation.current?.abort();
    operation.current = null;
    setLink('');
    setLinked(false);
    setNative(undefined);
    setRinging(false);
    working(false);
    askOwner(false);
  }
  async function linkTV(
    action: 'link' | 'stop' | 'home' | 'tv',
    outgoingId?: string,
    screen?: string,
  ) {
    const id = outgoingId ?? waitId;
    if (!id || linkBusy || operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    if (action === 'tv' && keep) optedTV.current = screen;
    const { signal } = controller;
    working(true);
    try {
      // The display and signed owner request can arrive in either order.
      // Retry only a new display's unknown wait, never the ring or a handoff.
      for (let attempt = 0; !signal.aborted; attempt++) {
        try {
          const result = await request<{
            link?: string;
            native?: boolean;
            state?: string;
          }>(
            token,
            action === 'tv'
              ? {
                  op: 'tvVisit',
                  waitId: id,
                  id: screen,
                  ...(keep && { keep: true }),
                }
              : { op: 'display', waitId: id, action },
            signal,
          );
          if (signal.aborted) return;
          if (action === 'stop') clearLink();
          else if (
            (action === 'home' || action === 'tv') &&
            result.state === 'linked'
          ) {
            setLink('');
            setNative(action === 'tv' ? 'tv' : 'selected');
            setLinked(true);
          } else if (action === 'link' && result.link) {
            setNative(result.native ? 'available' : undefined);
            setLink(location.origin + '/visit-display#' + result.link);
          } else throw Error();
          tell('');
          return;
        } catch (error) {
          if (
            signal.aborted ||
            action === 'stop' ||
            link ||
            pending.current ||
            !(error instanceof Error && error.message === '410') ||
            attempt >= 10
          )
            throw error;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }
    } catch {
      if (signal.aborted) return;
      if (outgoingId)
        return stop(
          action === 'home'
            ? 'Home app unavailable. No request sent.'
            : 'TV link unavailable. No request sent.',
        );
      tell(
        action === 'home'
          ? 'Could not use the Home app. Cancel this request to end TV access.'
          : 'Could not update the TV link. Cancel this request to end TV access.',
      );
    } finally {
      if (operation.current === controller) {
        operation.current = null;
        working(false);
      }
    }
  }
  async function alertOnce() {
    const listening = current.current;
    try {
      const permission =
        Notification.permission === 'default'
          ? await Notification.requestPermission()
          : Notification.permission;
      if (
        listening &&
        listening === current.current &&
        permission === 'granted'
      ) {
        alerts(true);
        tell('');
        return;
      }
    } catch {
      /* Some webviews cannot request notification access. */
    }
    if (listening && listening === current.current)
      tell('Alerts unavailable. Keep this window in view.');
  }
  const [review, show] = useState<Review | undefined>(initialReview);
  // Minimize only an explicitly requested, time-limited private wait. Do
  // not put a linked TV, a pending answer or an active call in the background.
  const hasDisplay = !!link || native === 'selected' || native === 'tv';
  const mayListen =
    phase === 'wait' && !review && !display && !hasDisplay && !linkBusy;
  useLayoutEffect(() => {
    if (listening && !mayListen) listen?.(false);
  }, [listening, listen, mayListen]);
  const [notice, tell] = useState('');
  const [seconds, tick] = useState(0);
  function clearApproval() {
    window.clearTimeout(approval.current?.timer);
    approval.current = undefined;
  }
  function stop(message: string) {
    clearApproval();
    pending.current = undefined;
    clearLink();
    identify(undefined);
    alerts(false);
    current.current?.abort();
    current.current = null;
    change(undefined);
    show(undefined);
    busy(false);
    tell(message);
  }
  useEffect(
    () => () => {
      clearApproval();
      current.current?.abort();
      operation.current?.abort();
      busy(false);
      // Release this exact review locally without sending another signal.
      const review = pending.current?.review;
      if (review)
        void request(token, {
          op: 'ring',
          id: contact.id,
          setup: contact.setup,
          action: 'dismiss',
          review,
        }).catch(() => {});
    },
    [token, contact.id, contact.setup, busy],
  );
  useEffect(() => {
    if (!review) return;
    let alert: Notification | undefined;
    function clearAlert() {
      alert?.close();
      alert = undefined;
    }
    if (
      notify &&
      Date.now() < review.expires &&
      (document.hidden || !document.hasFocus())
    ) {
      try {
        alert = new Notification('Visit', {
          body: 'A visit request is waiting.',
          silent: true,
        });
        alert.onclick = () => {
          window.focus();
          clearAlert();
        };
        window.addEventListener('focus', clearAlert);
      } catch {
        /* Review remains available in the private browser. */
      }
    }
    const check = () => {
      if (pending.current !== review) return;
      const remaining = Math.ceil((review.expires - Date.now()) / 1000);
      if (remaining <= 0) stop('Visit request expired.');
      else tick(remaining);
    };
    check();
    const timer = window.setInterval(check, 500);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', clearAlert);
      clearAlert();
    };
  }, [review, notify]);
  // The private owner chooses one person. Until a fresh press on this
  // display, do not ring, contact the meeting server or gather routes.
  function prepareTV() {
    if (current.current || pending.current || approval.current || !canStart())
      return;
    let view: Display;
    try {
      view = openScreen();
    } catch {
      tell('TV window blocked. No request sent.');
      return;
    }
    approval.current = {
      display: view,
      expires: Date.now() + 60000,
      until: performance.now() + 60000,
      timer: window.setTimeout(() => {
        if (approval.current?.display === view) stop('TV request expired.');
      }, 60000),
    };
    tell('');
    setDisplay(view);
    busy(true);
    change('prepare');
  }

  function ringFromTV() {
    const allowed = approval.current;
    if (!allowed || allowed.display !== display) return;
    clearApproval();
    if (
      !isOpen(allowed.display) ||
      Date.now() >= allowed.expires ||
      performance.now() >= allowed.until
    )
      return stop('TV request expired.');
    void choose('ask');
  }

  async function choose(
    action: Choice,
    separateTV?: 'link' | 'home' | 'tv',
    screen?: string,
  ) {
    if (
      current.current ||
      pending.current !== review ||
      (!review && !canStart())
    )
      return;
    pending.current = undefined;
    if (review && Date.now() >= review.expires)
      return stop('Visit request expired.');
    if (action === 'decline') closeTV();
    const id =
      action === 'wait' || separateTV
        ? crypto.randomUUID().replaceAll('-', '')
        : undefined;
    // Accept ends the incoming display. Remember only the TV the owner
    // opted into for this particular request, before clearing the form.
    const kept =
      action === 'accept'
        ? optedTV.current
        : separateTV === 'tv' && keep
          ? screen
          : undefined;
    identify(id);
    clearLink();
    const controller = new AbortController();
    current.current = controller;
    busy(true);
    change(action);
    show(undefined);
    tell('');
    try {
      const response = request<
        Review | (Arrival & { nextId?: string }) | { declined: true }
      >(
        token,
        {
          op: 'ring',
          id: contact.id,
          setup: contact.setup,
          action,
          review: review?.review,
          waitId: id,
        },
        controller.signal,
      );
      if (separateTV && id) void linkTV(separateTV, id, screen);
      const result = await response;
      const nextId =
        'nextId' in result &&
        typeof result.nextId === 'string' &&
        /^[0-9a-f]{32}$/.test(result.nextId) &&
        result.nextId !== kept
          ? result.nextId
          : undefined;
      if (controller.signal.aborted) {
        if (nextId) releaseTV(token, nextId);
        return;
      }
      // The TV can disappear without pagehide just before the signed reply.
      // Check now, before starting a peer, even if the monitor has not run.
      if (action === 'ask' && display && !isOpen(display))
        return stop('Request stopped.');
      if ('review' in result) {
        current.current = null;
        pending.current = result;
        tick(Math.max(0, Math.ceil((result.expires - Date.now()) / 1000)));
        show(result);
      } else if ('declined' in result) {
        stop('Visit declined.');
      } else {
        // Never pass a private TV ID into ContactSession or the peer.
        let wait: VisitTV | undefined;
        if (nextId) {
          if (kept && !document.hidden)
            wait = (current, ended) =>
              waitForTV(token, nextId, current, ended, 'waitingCall');
          else releaseTV(token, nextId);
        }
        stop('');
        connect({ attempt: result.attempt, side: result.side }, wait);
      }
    } catch {
      if (!controller.signal.aborted)
        stop('No visit started. Try again or exchange codes privately.');
    }
  }
  // Read only the current display state. Outgoing polls are informational.
  // Home enforces the choice, presence and one-minute window independently.
  useEffect(() => {
    if (!waitId || !hasDisplay || linkBusy) return;
    const controller = new AbortController();
    const { signal } = controller;
    // The signed decision can close the display before React runs this
    // effect's cleanup. A final poll (including a 410) then belongs to the
    // old request and must not replace the owner's result.
    const ring = current.current;
    const stillCurrent = () =>
      !signal.aborted &&
      !operation.current &&
      current.current === ring &&
      pending.current === review;
    let timer = 0;
    async function poll() {
      try {
        const { state } = await request<{ state: string }>(
          token,
          { op: 'display', waitId, action: 'check' },
          signal,
        );
        if (!stillCurrent()) return;
        if (state === 'closed') return clearLink();
        setLinked(state !== 'waiting');
        setRinging(state === 'ring');
        if (review && state === 'decline') return void choose('decline');
        if (review && state === 'ask') askOwner(true);
        timer = window.setTimeout(poll, 750);
      } catch {
        if (stillCurrent())
          tell('TV unavailable. Continue here or cancel the request.');
      }
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [token, waitId, hasDisplay, linkBusy, review]);
  const linkControls = hasDisplay && (
    <>
      {linked ? (
        <p role="status">
          {ringing
            ? 'Waiting for a reply.'
            : asked
              ? 'Someone on the TV wants to accept this visit.'
              : native === 'selected'
                ? 'Open Apps → Connect in Home.'
                : native === 'tv'
                  ? 'TV linked.'
                  : 'TV browser connected.'}
        </p>
      ) : (
        <label>
          One-time TV link
          <input
            readOnly
            value={link}
            onFocus={(e) => e.currentTarget.select()}
          />
        </label>
      )}
      {native === 'available' && !linked && !review && (
        <button
          type="button"
          disabled={linkBusy}
          onClick={() => void linkTV('home')}
        >
          Use Home app
        </button>
      )}
      {phase !== 'ask' && (
        <button
          type="button"
          disabled={linkBusy}
          onClick={() => void linkTV('stop')}
        >
          {native === 'selected'
            ? 'Stop using Home app'
            : native === 'tv'
              ? 'Disconnect TV'
              : 'Revoke TV link'}
        </button>
      )}
    </>
  );
  function closeTV() {
    askOwner(false);
    setDisplay(undefined);
  }
  if (review)
    return (
      <>
        {display && (
          <>
            <VisitScreen
              view={display}
              stage={asked ? 'review' : 'request'}
              ask={asked ? undefined : () => askOwner(true)}
              decline={() => void choose('decline')}
              close={closeTV}
            />
            {asked && (
              <p role="status">Someone on the TV wants to accept this visit.</p>
            )}
            <button type="button" onClick={closeTV}>
              Close TV window
            </button>
          </>
        )}
        {linkControls}
        {notice && <p role="status">{notice}</p>}
        <p role="alert">
          <bdi>{contact.name}</bdi> would like to visit. Accept to exchange
          connection codes through <bdi>{contact.meeting}</bdi>, then compare
          numbers. Microphone and camera stay off.
        </p>
        <p role="timer">{seconds} seconds left</p>
        {/* A new review must not reuse the previous Cancel button's focus. */}
        <button
          key={review.review}
          data-decline-visit
          autoFocus
          onClick={() => void choose('decline')}
        >
          Decline visit
        </button>
        <button onClick={() => void choose('accept')}>Accept visit</button>
      </>
    );
  if (phase === 'prepare' || (phase === 'ask' && display)) {
    const preparing = phase === 'prepare';
    const cancel = () => stop('Request stopped.');
    return (
      <>
        <p role="status">
          {preparing ? 'Ready to visit ' : 'Asking '}
          <bdi>{contact.name}</bdi>
          {preparing ? '.' : '…'}
        </p>
        <p>
          {preparing
            ? 'Move the window to your extended TV. Choose Ring now there within one minute. Nothing has been sent.'
            : 'Compare numbers and approve the microphone or camera here.'}
        </p>
        {display && (
          <VisitScreen
            view={display}
            stage={preparing ? 'prepared' : 'asking'}
            ring={preparing ? ringFromTV : undefined}
            close={cancel}
          />
        )}
        <button type="button" autoFocus onClick={cancel}>
          Cancel request
        </button>
      </>
    );
  }
  if (phase)
    return (
      <>
        <p role="status">
          {phase === 'wait'
            ? 'Waiting up to five minutes for '
            : phase === 'ask'
              ? waitId && !ringing
                ? 'Preparing TV request for '
                : 'Asking '
              : 'Replying to '}
          <bdi>{contact.name}</bdi>…
        </p>
        {phase === 'ask' && waitId && !ringing && hasDisplay && (
          <p>
            {!linked &&
              (native === 'available'
                ? 'Choose the Home app or open the link in a private browser on this computer. '
                : 'Open this link in a separate private browser on this computer. ')}
            Choose Ring now on the TV within one minute. Keep both windows open.
          </p>
        )}
        {linkControls ||
          (display ? (
            <>
              <VisitScreen
                view={display}
                stage={phase === 'wait' ? 'waiting' : 'connecting'}
                close={closeTV}
              />
              <button type="button" onClick={closeTV}>
                Close TV window
              </button>
            </>
          ) : (
            phase === 'wait' && (
              <details>
                <summary>Visit on a TV</summary>
                <p>
                  Move the new window to your extended display. Viewers can
                  decline this request or ask you to approve it here. After
                  verification, they can request one call within a minute.
                </p>
                <button
                  type="button"
                  disabled={linkBusy}
                  onClick={() => {
                    try {
                      setDisplay(openScreen());
                      tell('');
                    } catch {
                      tell('Allow pop-ups for this Home or continue here.');
                    }
                  }}
                >
                  Show request on TV
                </button>
                {contact.nativeDisplay && (
                  <VisitLink
                    token={token}
                    allow={(id) => void linkTV('tv', undefined, id)}
                    purpose="This TV can decline the request or ask you to accept it. You still decide here."
                  >
                    <button
                      type="button"
                      disabled={linkBusy}
                      onClick={() => void linkTV('home')}
                    >
                      Use Home app
                    </button>
                    {keepOption}
                  </VisitLink>
                )}
                <p>
                  For a separate browser on this computer, paste a one-time link
                  there. It can only decline or ask you about this request. The
                  link ends at your decision.
                </p>
                <button
                  type="button"
                  disabled={linkBusy}
                  onClick={() => void linkTV('link')}
                >
                  Create TV link
                </button>
              </details>
            )
          ))}
        {mayListen && listen && (
          <button type="button" onClick={() => listen(true)}>
            Keep listening in Home
          </button>
        )}
        {phase === 'wait' &&
          typeof Notification !== 'undefined' &&
          (notify ? (
            <button onClick={() => alerts(false)}>Turn off alert</button>
          ) : (
            <button onClick={() => void alertOnce()}>
              Alert me in the background
            </button>
          ))}
        {notice && <p role="status">{notice}</p>}
        <button
          key="cancel-request"
          autoFocus
          onClick={() => stop('Request stopped.')}
        >
          Cancel request
        </button>
      </>
    );
  return (
    <>
      <p>
        Or allow one request from <bdi>{contact.name}</bdi> for five minutes.
        Keep this window open. The other person chooses Ask to visit. Both
        actions contact <bdi>{contact.meeting}</bdi>, which can see network
        addresses and timing.
      </p>
      <button onClick={() => void choose('wait')}>Allow one request</button>
      <button onClick={() => void choose('ask')}>Ask to visit</button>
      <button onClick={prepareTV}>Ask to visit on TV</button>
      <details>
        <summary>Use another screen</summary>
        <p>
          On this computer, let the TV ring <bdi>{contact.name}</bdi> once
          within a minute. Only this window can verify the visit or share media.
        </p>
        {contact.nativeDisplay && (
          <VisitLink
            token={token}
            allow={(id) => void choose('ask', 'tv', id)}
            purpose="This TV can ring this person once. Verify the visit here."
          >
            <button onClick={() => void choose('ask', 'home')}>
              Use Home app
            </button>
            {keepOption}
          </VisitLink>
        )}
        <button onClick={() => void choose('ask', 'link')}>
          Create outgoing TV link
        </button>
      </details>
      {notice && <p role="status">{notice}</p>}
    </>
  );
}

type FamilyFile = { origin: string; token: string };

async function readFamilyFile(file: File): Promise<FamilyFile | 'relay'> {
  if (file.size > 4096) throw Error();
  const data = JSON.parse(await file.text());
  if (data?.format === 'crux-family-relay-1') return 'relay';
  const { origin, token } = data;
  if (
    Object.keys(data).length !== 2 ||
    typeof origin !== 'string' ||
    origin.length > 300 ||
    typeof token !== 'string' ||
    !/^[A-Za-z0-9_-]{43,128}$/.test(token)
  )
    throw Error();
  const url = new URL(origin);
  if (
    url.origin !== origin ||
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && url.hostname === '127.0.0.1'))
  )
    throw Error();
  return { origin, token };
}

export function MeetingSetup({
  token,
  contact,
  update,
  removing,
}: {
  token: string;
  contact: Contact;
  removing: (active: boolean) => void;
  update: (c: Contact) => void;
}) {
  const [open, show] = useState(false);
  const [busy, wait] = useState(false);
  const [candidate, preview] = useState<FamilyFile>();
  const [error, report] = useState('');
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const { id, name, meeting, setup } = contact;
  if (meeting && !setup) return null;
  function reset() {
    preview(undefined);
    report('');
    show(false);
  }
  async function choose(file: File) {
    wait(true);
    preview(undefined);
    report('');
    try {
      const config = await readFamilyFile(file);
      if (!mounted.current) return;
      if (config === 'relay') {
        report(
          'This looks like a family relay pass. Ask your family for the separate Meet now server file.',
        );
        return;
      }
      preview(config);
    } catch {
      report('Choose a valid family server file from someone you trust.');
    } finally {
      wait(false);
    }
  }
  async function save() {
    if (busy || (!setup && !candidate)) return;
    if (
      setup &&
      !window.confirm(
        'Remove Meet now for ' +
          name +
          ' on this Home? You can still exchange codes manually.',
      )
    )
      return;
    wait(true);
    if (setup) removing(true);
    try {
      const result = await request<Pick<Contact, 'meeting' | 'setup'>>(
        token,
        setup
          ? { op: 'removeMeeting', id, setup }
          : { op: 'attachMeeting', id, ...candidate },
      );
      if (mounted.current) {
        reset();
        update({ ...contact, meeting: result.meeting, setup: result.setup });
      }
    } catch {
      report(
        'Could not update Meet now. Reopen Saved contacts to check this Home.',
      );
    } finally {
      if (setup) removing(false);
      wait(false);
    }
  }
  return (
    <>
      {setup ? (
        <button disabled={busy} onClick={() => void save()}>
          Remove Meet now
        </button>
      ) : !open ? (
        <button onClick={() => show(true)}>Set up Meet now</button>
      ) : (
        <>
          <p>
            Both Homes need the same private meeting server file from your
            family’s server operator. Keep it outside Files. You can still visit
            with codes.
          </p>
          <input
            type="file"
            accept=".json,application/json"
            aria-label="Family server file"
            disabled={busy}
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = '';
              if (file) void choose(file);
            }}
          />
          {candidate && (
            <>
              <p role="status">
                Use <bdi>{candidate.origin}</bdi> for visits with{' '}
                <bdi>{name}</bdi>? Check the address with your family first. If
                you agree, this Home will save the access key for this person
                without contacting the server. The operator can see connection
                codes, network addresses and when you meet. Meet now, Ask to
                visit and Allow one request each contact this server.
              </p>
              <button disabled={busy} onClick={() => void save()}>
                Use this server
              </button>
            </>
          )}
          <button disabled={busy} onClick={reset}>
            Cancel setup
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}

export async function loadContacts(token: string, signal?: AbortSignal) {
  const data = await request<{
    items: Contact[];
    meeting?: string;
    nativeDisplay?: boolean;
  }>(token, { op: 'list' }, signal);
  return data.items.map((item) => ({
    ...item,
    nativeDisplay: data.nativeDisplay === true,
    meeting: data.meeting ?? item.meeting,
  }));
}

export function ReviewVisit({
  token,
  selected,
  choose,
}: {
  token: string;
  selected: Contact;
  choose: (person: Contact) => void;
}) {
  const [returnVisit, setReturnVisit] = useState<
    'ready' | 'checking' | 'changed' | 'failed'
  >('ready');
  const setupRequest = useRef<AbortController | undefined>(undefined);
  useLayoutEffect(
    () => () => setupRequest.current?.abort(),
    [token, selected.id],
  );
  // Review on this Home only. Never replay an invitation, a device grant
  // or a request to a meeting server, even for the same saved person.
  async function reviewAgain() {
    if (returnVisit === 'checking') return;
    setupRequest.current?.abort();
    const request = new AbortController();
    setupRequest.current = request;
    setReturnVisit('checking');
    try {
      const contacts = await loadContacts(
        token,
        AbortSignal.any([request.signal, AbortSignal.timeout(5000)]),
      );
      if (request.signal.aborted) return;
      const person = contacts.find((item) => item.id === selected.id);
      if (
        !person ||
        person.name !== selected.name ||
        person.setup !== selected.setup ||
        person.meeting !== selected.meeting ||
        person.relay?.setup !== selected.relay?.setup ||
        person.relay?.address !== selected.relay?.address
      ) {
        setReturnVisit('changed');
        return;
      }
      choose(person);
    } catch {
      if (!request.signal.aborted) setReturnVisit('failed');
    }
  }
  return returnVisit === 'changed' ? (
    <p role="status">
      This contact changed. Check Saved contacts before visiting again.
    </p>
  ) : (
    <>
      <p>
        Visit <bdi>{selected.name}</bdi> again? Save any messages and files you
        want to keep first. Reviewing won’t contact them or reconnect the TV.
      </p>
      {returnVisit === 'failed' && (
        <p role="status">Couldn’t check this contact. Try again.</p>
      )}
      <button disabled={returnVisit === 'checking'} onClick={reviewAgain}>
        {returnVisit === 'checking'
          ? 'Checking contact…'
          : 'Review a new visit'}
      </button>
    </>
  );
}

// Let a personal browser listen for one request while the owner works.
// Each person uses their own approved meeting. Never create a shared room.
export function VisitInbox({
  token,
  contacts,
  listen,
  arrived,
  cancel,
}: {
  token: string;
  contacts: Contact[];
  listen?: (enabled: boolean) => void;
  arrived: (person: Contact, review: Review) => void;
  cancel: () => void;
}) {
  const [chosen, choose] = useState<Contact[]>([]);
  const [waiting, wait] = useState(false);
  const [error, report] = useState(false);
  const active = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => active.current?.abort(), [token]);
  async function begin() {
    if (active.current || chosen.length < 2 || chosen.length > 4) return;
    const requestScope = new AbortController();
    active.current = requestScope;
    wait(true);
    report(false);
    try {
      const result = await request<Review & { id: string }>(
        token,
        {
          op: 'waitForContacts',
          contacts: chosen.map(({ id, setup, meeting }) => ({
            id,
            setup,
            meeting,
          })),
        },
        requestScope.signal,
      );
      if (requestScope.signal.aborted) return;
      const person = chosen.find((c) => c.id === result.id);
      if (!person || !result.review || !(result.expires > Date.now()))
        throw Error();
      arrived(person, result);
    } catch {
      if (requestScope.signal.aborted) return;
      active.current = null;
      listen?.(false);
      wait(false);
      report(true);
    }
  }
  return (
    <>
      <h3>Listen for a visit</h3>
      {waiting ? (
        <>
          <p role="status">Listening for one request for up to five minutes.</p>
          <ul>
            {chosen.map(({ id, name }) => (
              <li key={id}>
                <bdi>{name}</bdi>
              </li>
            ))}
          </ul>
          {listen && (
            <button onClick={() => listen(true)}>Keep listening in Home</button>
          )}
        </>
      ) : (
        <>
          <p>
            Choose two to four people. Their meeting services see your address
            and timing. The first request stops all waits. Only you can accept a
            visit.
          </p>
          {contacts.map((person) => (
            <label key={person.id}>
              <input
                type="checkbox"
                checked={chosen.includes(person)}
                disabled={chosen.length >= 4 && !chosen.includes(person)}
                onChange={(event) =>
                  choose(
                    event.target.checked
                      ? [...chosen, person]
                      : chosen.filter((c) => c !== person),
                  )
                }
              />
              <bdi>{person.name}</bdi> · <bdi>{person.meeting}</bdi>
            </label>
          ))}
          <p>
            Media goes directly between homes. No relay, microphone or camera is
            enabled by listening.
          </p>
          <button disabled={chosen.length < 2} onClick={() => void begin()}>
            Listen for five minutes
          </button>
          {error && (
            <p role="alert">
              Listening ended. Review your contacts before trying again.
            </p>
          )}
        </>
      )}
      <button
        onClick={() => {
          active.current?.abort();
          cancel();
        }}
      >
        {waiting ? 'Stop listening' : 'Back to contacts'}
      </button>
    </>
  );
}

// The two profiles exchange only the same public cards used by Save contact.
// Selecting a saved person later still requires a new, verified Visit.
function AddPerson({token, done}: {token:string; done: (saved:boolean)=>void}) {
  const [name, rename] = useState('');
  const [card, show] = useState('');
  const [other, enter] = useState('');
  const validCard = /^[a-zA-Z0-9_-]{43}$/.test(other.trim()) && other.trim() !== card;
  const [state, status] = useState<ContactState>();
  const [saving, wait] = useState(false);
  const session = useRef<ContactSession | null>(null);
  useEffect(() => () => session.current?.close(), []);
  function offer() {
    if (!name.trim() || state === 'pending') return;
    const active = new ContactSession(token, undefined, result => {
      status(result);
      if (result === 'saved') done(true);
      if (result !== 'pending') { show(''); enter(''); wait(false); }
    });
    session.current = active;
    void active.offer(name.trim(), packet => show(packet.slice(2)));
  }
  return <form onSubmit={e => {
    e.preventDefault();
    if (!card) return offer();
    if (!saving && validCard) {
      wait(true);
      session.current?.receive(other.trim());
    }
  }}>
    <p>Exchange cards privately with someone you trust. Both people must save within five minutes.</p>
    {card ? <>
      <p>For <bdi>{name}</bdi></p>
      <label>Your card<input readOnly value={card} onFocus={e=>e.currentTarget.select()}/></label>
      <label>Their card<input autoComplete="off" spellCheck={false} autoCapitalize="off" required
        value={other} onChange={e=>enter(e.currentTarget.value)}/></label>
      {other.trim() && !validCard && <small role="status">Paste the other person’s complete card.</small>}
      <button disabled={saving || !validCard}>Save person</button>
    </> : <>
      <label>Person’s name<input autoComplete="off" required maxLength={64} value={name}
        onChange={e=>rename(e.currentTarget.value)}/></label>
      <button disabled={!name.trim() || state==='pending'}>Create card</button>
    </>}
    {state==='duplicate' && <p role="alert">Choose another name.</p>}
    {(state==='expired'||state==='failed') && <p role="alert">Exchange new cards to try again.</p>}
    <button type="button" disabled={saving} onClick={()=>done(false)}>Cancel</button>
  </form>;
}

function ApprovePerson({token, profile, person, done}: {
  token:string; profile:HomeProfile; person:Contact; done:(changed:boolean)=>void;
}) {
  const [error, report] = useState('');
  const [busy, wait] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  async function approve(form:HTMLFormElement) {
    if (active.current || (!person.approved && !person.peerCard)) return;
    const controller = (active.current = new AbortController());
    wait(true);
    report('');
    const fields = new FormData(form);
    (form.elements.namedItem('pin') as HTMLInputElement).value = '';
    try {
      const result = await localHome<{ok:true}>(token, 'people', {
        op:'approveContact', authorizer:fields.get('admin'), pin:fields.get('pin'),
        contact:person.id, approved:!person.approved,
      }, controller.signal);
      if (!result.ok) throw new Error('Check the saved person.');
      if (!controller.signal.aborted) done(true);
    } catch (reason) {
      if (!controller.signal.aborted) report(localError(reason));
    } finally {
      active.current = null;
      if (!controller.signal.aborted) wait(false);
    }
  }
  return <form onSubmit={e=>{e.preventDefault();void approve(e.currentTarget);}}>
    <p>Ask an admin on this Home to {person.approved ? 'stop' : 'allow'} visits between <bdi>{profile.name}</bdi> and <bdi>{person.name}</bdi>.</p>
    {!person.approved && <>
      <p>Check this card with the person you trust before allowing visits. Names can be chosen by anyone.</p>
      <label>Their saved card<textarea readOnly rows={3} value={person.peerCard ?? ''} /></label>
    </>}
    <label>Admin<select name="admin" required>
      {profile.admins?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
    <AdminPin/>
    {error && <p role="alert">{error}</p>}
    <button disabled={busy || (!person.approved && !person.peerCard)}>{person.approved ? 'Stop visits' : 'Allow visits'}</button>
    <button type="button" disabled={busy} onClick={()=>done(false)}>Cancel</button>
  </form>;
}

export function VisitContacts({
  inbox, profile,
  token,
  select,
}: {
  token: string;
  select: (c?: Contact) => void;
  inbox?: (people: Contact[]) => void;
  profile?: HomeProfile;
}) {
  const [items, setItems] = useState<Contact[]>();
  const [adding, add] = useState(false);
  const [review, selectReview] = useState<Contact>();
  const restricted = profile?.external === false;
  const available = items?.filter((person) => person.meeting);
  const [busy, wait] = useState(false);
  const [error, report] = useState(false);
  async function load(forget?: Contact) {
    if (busy) return;
    if (
      forget &&
      !window.confirm(
        'Forget ' +
          forget.name +
          ' on this Home? This removes groups that include this person. Saved conversations stay here.',
      )
    )
      return;
    wait(true);
    report(false);
    try {
      if (forget) await request(token, { op: 'forget', id: forget.id });
      setItems(await loadContacts(token));
    } catch {
      report(true);
    } finally {
      wait(false);
    }
  }
  return (
    <>
      {adding ? <AddPerson token={token} done={saved => {
        add(false);
        if (saved) void load();
      }}/> : review && profile ? <ApprovePerson token={token} profile={profile} person={review} done={changed => {
        selectReview(undefined);
        if (changed) { setItems(undefined); void load(); }
      }}/> : !items ? (
        <button disabled={busy} onClick={() => void load()}>
          Saved contacts
        </button>
      ) : (
        <>
          {profile && <button disabled={busy} onClick={()=>add(true)}>Add person</button>}
          <p>
            {profile ? restricted ? 'An admin must approve each person.' : 'Choose a person or exchange cards.'
              : items.length
              ? 'Choose the person you want to visit. Ask them to choose you too.'
              : 'To add a contact, connect first and choose Save contact on both Homes.'}
          </p>
          {!restricted && inbox && available && available.length >= 2 && (
            <button disabled={busy} onClick={() => inbox(available)}>
              Listen for several people
            </button>
          )}
          {items.map((item) => (
            <div key={item.id}>
              <button disabled={busy || (restricted && !item.approved)} onClick={() => select(item)}>
                <bdi>{item.name}</bdi>
              </button>{' '}
              {restricted && <button disabled={busy} onClick={()=>selectReview(item)}
                aria-label={(item.approved ? 'Revoke ' : 'Approve ') + item.name}>
                {item.approved ? 'Revoke' : 'Approve'}
              </button>}
              <button
                aria-label={'Forget ' + item.name}
                disabled={busy}
                onClick={() => void load(item)}
              >
                Forget
              </button>
            </div>
          ))}
          <button disabled={busy} onClick={() => setItems(undefined)}>
            Hide contacts
          </button>
        </>
      )}
      {error && <p role="alert">Could not update contacts on this Home.</p>}
    </>
  );
}

export function SaveContact({
  state,
  save,
}: {
  state?: ContactState;
  save: (name: string) => void;
}) {
  const [name, rename] = useState('');
  if (state === 'saved')
    return <p role="status">Contact saved on this Home.</p>;
  if (state === 'pending')
    return (
      <p role="status">
        Waiting for the other Home to save you. Leave the visit to cancel.
      </p>
    );
  if (state === 'expired' || state === 'failed')
    return (
      <p role="alert">
        Contact not saved. Start a new visit to try again with a unique name.
      </p>
    );
  return (
    <>
      {state === 'offered' && (
        <p role="status">The other Home would like to save you as a contact.</p>
      )}
      {state === 'duplicate' && (
        <p role="alert">
          That contact name is already in use. Choose another name.
        </p>
      )}
      <details>
        <summary>Save contact</summary>
        <p>
          Both people choose Save within five minutes. Your name for this Home
          stays here. This lets you recognize each other on future visits. No
          access to files, calls or devices is granted.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) save(name.trim());
          }}
        >
          <input
            aria-label="Contact name"
            value={name}
            maxLength={64}
            onChange={(e) => rename(e.target.value)}
          />
          <button disabled={!name.trim()}>Save this contact</button>
        </form>
      </details>
    </>
  );
}
