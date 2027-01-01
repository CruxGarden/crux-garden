// A shared TV is neither an owner browser nor a paired personal device.
// Only local TV aliases and opaque selectors reach the TV menu. Mobile-only
// chat and file controls are excluded from the shared TV bundle.
import { ArchiveContext, MobileHistory } from './MobileArchive';
import { MobileVisit, deliverMobile } from './MobileVisit';
declare const __MOBILE_VISIT__: boolean;
const mobile = typeof __MOBILE_VISIT__ !== 'undefined' && __MOBILE_VISIT__;
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { GardenPeer, type VisitEvent } from './gardenPeer';
import { RoutePicker, takeRelay, type Family, type Route } from './TvRoute';
import { TvGroup } from './TvGroup';
import { PeerCall, Playback } from './PeerCall';
import { Plasma, lightingAt, surfaceStyle } from './Plasma';
import './home.css';
import './tv-call.css';

type Direct = { invitation: string } | { saved: 'wait' | 'call'; id?: string };
type SavedTV = {
  id: string;
  label: string;
  ringing: boolean;
  suggestion?: 'wait' | 'call';
};
function validAlias(v: unknown): v is Pick<SavedTV, 'id' | 'label'> {
  if (!v || typeof v !== 'object') return false;
  const { id, label } = v as SavedTV;
  return (
    typeof id === 'string' &&
    !!id &&
    typeof label === 'string' &&
    !!label.trim()
  );
}
type Place = { address: string; port: number };
type FamilyProfile = Family & { paired: boolean; canRing?: true };
type FamilyOptions = Family & {
  paired?: true;
  canRing?: true;
  contact?: 'host' | 'guest';
  incoming?: Pick<SavedTV, 'id' | 'label'>;
  groupSeat?: number;
  groupOnly?: true;
  temporary?: true;
  answerDirect?: true;
  answerRelay?: string;
  answerDiscovery?: string;
};

// Accept only the public address in a native family pass. Never accept
// credentials in options. The call window asks for the pass only on use.
function mobileRelay(address: unknown) {
  if (typeof address !== 'string') return false;
  const loopback = /^turn:127\.0\.0\.1:([1-9]\d{0,4})\?transport=tcp$/.exec(
    address,
  );
  if (loopback) return Number(loopback[1]) <= 65535;
  const tls = /^turns:([a-zA-Z0-9.-]{1,253}):([1-9]\d{0,4})$/.exec(address);
  if (!tls?.[1] || Number(tls[2]) > 65535) return false;
  const labels = tls[1].split('.');
  return (
    labels.length > 1 &&
    /^[a-z]/i.test(labels.at(-1)!) &&
    labels.every((label) =>
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label),
    )
  );
}

// Native code approves one audience. Only a separately accepted incoming
// invitation can start a join, bound to its single approved route.
function mobileMeeting(options: FamilyOptions) {
  const { family, discovery, relay, groupSeat, canRing } = options;
  if (typeof family !== 'string' || !family || family.length > 259)
    return false;
  const url = new URL('https://' + family);
  if (
    url.host !== family ||
    url.port === '0' ||
    !/^[a-z0-9.-]+$/.test(url.hostname)
  )
    return false;
  if (discovery !== undefined) {
    if (typeof discovery !== 'string') return false;
    const port = Number(discovery.split(':').pop());
    if (
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65535 ||
      discovery !== 'stun:' + url.hostname + ':' + port
    )
      return false;
  }
  if (relay !== undefined && !mobileRelay(relay)) return false;
  const fields = Object.keys(options).filter(
    (k) => k !== 'family' && k !== 'discovery' && k !== 'relay',
  );
  if (groupSeat === undefined) {
    if (options.paired !== true) return false;
    if (fields.length === 1) return true;
    if (fields.length !== 2) return false;
    if (canRing === true) return true;
    const answer = approvedAnswer(options);
    return !!answer && answer.discovery === discovery && answer.relay === relay;
  }
  return (
    fields.length === 3 &&
    [0, 1, 2].includes(groupSeat) &&
    options.groupOnly === true &&
    options.temporary === true
  );
}

// The installed helper authorizes exactly one incoming route. A stale
// endpoint or conflicting instruction must leave the TV at the menu.
function approvedAnswer(options: FamilyOptions): Family | undefined {
  const {
    family,
    discovery,
    relay,
    answerDirect,
    answerDiscovery,
    answerRelay,
  } = options;
  if (
    [answerDirect, answerDiscovery, answerRelay].filter((v) => v !== undefined)
      .length !== 1
  )
    return;
  if (answerDirect === true) return { family };
  if (
    typeof discovery === 'string' &&
    discovery &&
    answerDiscovery === discovery
  )
    return { family, discovery };
  if (typeof relay === 'string' && relay && answerRelay === relay)
    return { family, relay };
}

type Meeting = {
  server: Family;
  host: boolean;
  ring?: boolean;
  contact?: true;
  paired: boolean;
};
type Screen =
  | {
      state:
        | 'loading'
        | 'start'
        | 'group'
        | 'enter'
        | 'direct'
        | 'directEnter'
        | 'directWait'
        | 'chooseDirect'
        | 'renameDirect'
        | 'allowDirect'
        | 'forgetDirect'
        | 'family'
        | 'setup'
        | 'recovering'
        | 'ringing'
        | 'invited'
        | 'connecting'
        | 'relaying'
        | 'interrupted'
        | 'connected';
    }
  | { state: 'incomingDirect'; from: Pick<SavedTV, 'id' | 'label'> }
  | { state: 'hosting'; place: Place }
  | { state: 'directHost'; invitation: string }
  | { state: 'compare' | 'waiting'; message: string; verified: boolean }
  | { state: 'failed'; message: string };

function privateAddress(address: string) {
  const bytes = address.split('.');
  return (
    bytes.length === 4 &&
    bytes.every((b) => /^(0|[1-9]\d?\d?)$/.test(b) && +b <= 255) &&
    (bytes[0] === '10' ||
      (bytes[0] === '192' && bytes[1] === '168') ||
      (bytes[0] === '172' && +bytes[1]! >= 16 && +bytes[1]! <= 31))
  );
}

function valid({ address, port }: Place) {
  return (
    privateAddress(address) &&
    Number.isInteger(port) &&
    port >= 49152 &&
    port <= 65535
  );
}

class ExchangeFailure extends Error {
  constructor(readonly status: number) {
    super();
  }
}

function hostingProblem(error: unknown) {
  switch (error instanceof ExchangeFailure ? error.status : 0) {
    case 422:
      return 'No direct address on this TV. Ask the other person to host instead.';
    case 400:
      return 'No matching route for video and audio. Try hosting on the other TV.';
    case 503:
      return 'Secure setup failed. Return Home and open TV calls again.';
    case 409:
      return 'Can’t listen for calls on this TV. Ask the other person to host instead.';
    default:
      return 'Couldn’t start the invitation. Return Home and open TV calls again.';
  }
}

async function exchange(body: object, signal?: AbortSignal) {
  const response = await fetch('/exchange', {
    method: 'POST',
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) throw new ExchangeFailure(response.status);
  return response.json();
}

const failure =
  'Couldn’t connect. Check both TVs are on the same local network and start a new visit.';

// Each attempt belongs to this one helper process. Closing the helper
// tears down both the LAN listener and the WebRTC session.
function connect(
  target: Place | Meeting | Direct | undefined,
  show: (view: Screen) => void,
  status: (value: string) => void,
  manualDirect: boolean,
) {
  const direct =
    target && ('invitation' in target || 'saved' in target)
      ? target
      : undefined;
  const saved = direct && 'saved' in direct ? direct.saved : undefined;
  const directId = direct && 'saved' in direct ? direct.id : undefined;
  const joiningDirect =
    direct &&
    ('invitation' in direct ? direct.invitation !== '' : saved === 'call');
  const meeting = target && 'server' in target ? target : undefined;
  const controller = new AbortController();
  const { signal } = controller;
  let poll: number | undefined;
  let connected = false;
  let rang = false;
  let invited = false;
  let noLocalRoute = false;
  let compared = false;
  let peer: GardenPeer;
  // WebRTC can open before the joining TV receives the native helper's
  // last response. Hold the review screen until that receipt is checked.
  let receipt: Promise<void> | undefined;
  let unexpectedPair = false;
  let fallback: number | undefined;
  let contactDeadline: number | undefined;
  let directVerified = false;
  let tryingRelay = false;
  let interrupted = false;
  function connectionStatus(value: string) {
    if (signal.aborted) return;
    if (!meeting?.contact) return status(value);
    if (!connected) return;
    if (value) {
      interrupted = true;
      // End local capture synchronously. Even a very short outage must
      // invalidate pending device approvals and leave both devices off.
      document.title = 'Call paused';
      flushSync(() => show({ state: 'interrupted' }));
    } else if (interrupted) {
      // GardenPeer also clears its status just before reporting failure.
      // Only show the controls if this same call survived that event.
      queueMicrotask(() => {
        if (signal.aborted || document.hidden) return;
        interrupted = false;
        document.title = 'Call connected';
        show({ state: 'connected' });
      });
    }
  }
  function ready(result: { allowRelay?: unknown }) {
    if (!meeting?.contact || signal.aborted || compared) return;
    if (!tryingRelay) directVerified = true;
    // Bound the wait on both TVs even if the other side vanishes after
    // the signed answer but before either data channel opens.
    contactDeadline = window.setTimeout(fail, 16000);
    if (result.allowRelay === true && !meeting.server.relay)
      fallback = window.setTimeout(() => void tryRelay().catch(fail), 9000);
  }
  // Only after the native helper verified both consent messages and the
  // direct SDP exchange. A second, relay-only connection keeps TURN's
  // private allocator addresses away from direct ICE.
  async function tryRelay() {
    if (
      !meeting?.contact ||
      fallback === undefined ||
      compared ||
      signal.aborted
    )
      return;
    window.clearTimeout(fallback);
    window.clearTimeout(contactDeadline);
    fallback = undefined;
    tryingRelay = true;
    show({ state: 'relaying' });
    peer.close();
    receipt = undefined;
    const next = await exchange({ action: 'contact-relay' }, signal);
    if (signal.aborted) return;
    if (!next.relay || typeof next.relay !== 'string') throw Error();
    meeting.server = { family: '', relay: next.relay };
    await start();
  }
  function verifyResponse(result: { verifiedPair?: unknown }) {
    if (
      meeting?.paired
        ? result.verifiedPair !== true
        : result.verifiedPair !== undefined
    ) {
      unexpectedPair = true;
      throw Error();
    }
  }
  let recoverable = manualDirect && !!direct;
  let released: Promise<boolean> | undefined;
  function stop() {
    if (signal.aborted) return released;
    controller.abort();
    window.clearTimeout(poll);
    window.clearTimeout(fallback);
    window.clearTimeout(contactDeadline);
    peer?.close();
    // Wait for the native listener, pending contact and route to be cleared
    // before offering another attempt in this window.
    released = exchange({ action: 'stop' }, AbortSignal.timeout(4000)).then(
      () => true,
      () => false,
    );
    return released;
  }
  function fail(problem?: unknown) {
    if (signal.aborted) return;
    stop();
    // Consent or secure setup failures require reopening the call window.
    if (
      problem instanceof ExchangeFailure &&
      [401, 403, 503].includes(problem.status)
    )
      recoverable = false;
    if (direct && !saved && !joiningDirect && !invited && !connected) {
      const reason = mobile
        ? 'Couldn’t host a direct visit. Check your network or ask the other person to host.'
        : noLocalRoute
          ? 'No media route on this TV. Check Wi-Fi or Ethernet and try again.'
          : hostingProblem(problem);
      return show({
        state: 'failed',
        message: reason + ' No connection service or relay was used.',
      });
    }
    if (meeting?.contact) {
      document.title = 'Call paused';
      return show({
        state: 'failed',
        message: connected
          ? interrupted
            ? 'The connection was lost. Return Home to start a new call.'
            : 'The other TV left or the connection was lost.'
          : tryingRelay
            ? 'Couldn’t connect directly or through the relay. Check both TVs are online, then return Home to call again.'
            : directVerified
              ? meeting.host
                ? 'Couldn’t connect directly. No relay was used. Return Home and choose Try a relay, or Call if already allowed. Both TVs must agree.'
                : 'Couldn’t connect directly. No relay was used. Return Home and wait for a new call. If offered, choose Allow relay once to try it for that call.'
              : noLocalRoute
                ? 'Couldn’t connect. Check Wi-Fi or Ethernet on this TV, then return Home and call again. No relay was used.'
                : 'Couldn’t connect to the saved TV. Check both TVs are online, then return Home to call again.',
      });
    }
    show({
      state: 'failed',
      message: unexpectedPair
        ? mobile
          ? 'Couldn’t verify the other device. Check that each device has its own setup file from the same pair.'
          : 'Couldn’t verify the other TV. Check that each TV has its own setup file from the same pair.'
        : connected
          ? mobile
            ? 'The other person left or the connection was lost.'
            : 'The other TV left or the connection was lost.'
          : mobile && meeting
            ? meeting.ring && !rang
              ? 'No answer. Ask the other person to listen using the same connection.'
              : meeting.server.relay
                ? 'Couldn’t connect through the relay. Check that both passes are current and use the same relay.'
                : 'Couldn’t connect. Start within 45 seconds of each other. If direct calls are blocked, reopen the visit with a family relay pass on each device.'
            : meeting?.ring && !rang
              ? meeting.server.relay
                ? 'No answer. Ask the other home to choose Wait via relay with the same family relay.'
                : meeting.server.discovery
                  ? 'No answer. Ask the other home to choose Wait with lookup using the same address helper.'
                  : 'No answer. Ask the other home to select Wait for a call in Visit family.'
              : meeting?.server.relay
                ? 'Couldn’t connect through the family relay. Check both passes and choose the same route on both TVs.'
                : rang
                  ? 'The other TV didn’t join. If a direct connection fails, you can both choose another route.'
                  : meeting
                    ? 'Couldn’t meet. Check the server and start within 45 seconds of each other. Some networks block direct calls.'
                    : saved
                      ? 'Couldn’t reach or verify your saved TV. Check that the other TV is waiting or has ringing on. No connection service or relay was used.'
                      : direct
                        ? mobile
                          ? 'Couldn’t connect directly. Try hosting on the other device. No connection service or relay was used.'
                          : 'The TVs couldn’t connect directly. Try hosting on the other TV. No connection service or relay was used.'
                        : failure,
    });
  }
  async function answer() {
    const { code } = await exchange({ action: 'poll' }, signal);
    if (signal.aborted || compared) return;
    if (code === undefined)
      poll = window.setTimeout(() => void answer().catch(fail), 600);
    else if (typeof code === 'string') await peer.finish(code);
    else fail();
  }
  async function update(event: VisitEvent) {
    if (signal.aborted) return;
    switch (event.state) {
      case 'invite': {
        if (meeting) {
          const result = await exchange(
            meeting.contact
              ? { action: 'contact-start', code: event.value }
              : { action: 'family-host', ...meeting.server, code: event.value },
            signal,
          );
          if (signal.aborted) return;
          verifyResponse(result);
          if (typeof result.code !== 'string') return fail();
          await peer.finish(result.code);
          ready(result);
          return;
        }
        if (saved === 'wait') {
          await exchange(
            { action: 'direct-wait', id: directId, code: event.value },
            signal,
          );
          if (signal.aborted) return;
          show({ state: 'directWait' });
          return answer();
        }
        if (direct) {
          const { invitation } = await exchange(
            { action: 'direct-host', code: event.value },
            signal,
          );
          if (signal.aborted) return;
          if (!validInvitation(invitation)) return fail();
          invited = true;
          show({ state: 'directHost', invitation });
          return answer();
        }
        const target: Place = await exchange(
          { action: 'host', code: event.value },
          signal,
        );
        if (signal.aborted) return;
        if (!valid(target)) return fail();
        show({ state: 'hosting', place: target });
        return answer();
      }
      case 'reply':
        receipt = exchange(
          { action: meeting ? 'family-reply' : 'reply', code: event.value },
          signal,
        ).then((result) => {
          verifyResponse(result);
          ready(result);
        });
        return receipt;
      case 'compare':
      case 'waiting':
        // A new direct visit also needs the native reply before comparison.
        // Only then is the contact ready for both TVs to save.
        if ((meeting && !meeting.host) || joiningDirect) {
          if (!receipt) return fail();
          await receipt;
          if (signal.aborted) return;
        }
        compared = true;
        window.clearTimeout(fallback);
        window.clearTimeout(contactDeadline);
        if (meeting?.contact || saved) {
          if (event.state === 'compare' && !document.hidden) peer.confirm();
          return;
        }
        show({
          state: event.state,
          message: event.value!,
          verified: meeting?.paired === true,
        });
        return;
      case 'connected':
        connected = true;
        show({ state: 'connected' });
        return;
      case 'error':
        // Without a local candidate the TVs cannot exchange route consent.
        noLocalRoute = event.noCandidates === true;
        if (event.review && fallback !== undefined && !compared)
          return tryRelay();
        return fail();
      case 'message':
      case 'receipt':
        if (typeof __MOBILE_VISIT__ !== 'undefined' && __MOBILE_VISIT__)
          return deliverMobile(peer, event);
        if (event.state === 'message') fail();
    }
  }
  async function start() {
    if (meeting?.ring) {
      // Send a single invitation before starting WebRTC. No ICE discovery,
      // relay or media access is needed to get the other TV's attention.
      if (!meeting.host || (meeting.server.discovery && meeting.server.relay))
        throw Error();
      await exchange({ action: 'ring', ...meeting.server }, signal);
      if (signal.aborted) return;
      rang = true;
      show({ state: 'invited' });
    }
    const relay = takeRelay(meeting?.server.relay);
    peer = new GardenPeer(
      (e) => void update(e).catch(fail),
      relay,
      connectionStatus,
      undefined,
      !relay,
      meeting?.server.discovery,
      !!relay,
      mobile,
      !meeting?.contact, // ContactCall uses a separate control protocol.
    );
    if (!target || meeting?.host || (direct && !joiningDirect))
      return peer.start();
    const result = await exchange(
      meeting?.contact
        ? { action: 'contact-start' }
        : meeting
          ? { action: 'family-join', ...meeting.server }
          : direct && 'invitation' in direct
            ? { action: 'direct-join', invitation: direct.invitation }
            : saved === 'call'
              ? { action: 'direct-call', id: directId }
              : { action: 'join', ...target },
      signal,
    );
    if (signal.aborted) return;
    verifyResponse(result);
    if (typeof result.code !== 'string') return fail();
    await peer.start(result.code);
  }
  void start().catch(fail);
  return {
    direct: !!direct && !saved,
    contact: !!meeting?.contact,
    get wasConnected() {
      return connected;
    },
    get canRecover() {
      // An incoming answer belongs to one caller. Never convert it, a
      // comparison or a live call into an invitation to someone else.
      return recoverable && !compared && !connected && !unexpectedPair;
    },
    // The initial peer is direct-only. The replacement is relay-only.
    // Permission to fall back alone never identifies the active route.
    get viaRelay() {
      return tryingRelay;
    },
    get peer() {
      return peer;
    },
    stop,
  };
}

const pad = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'Delete'];

// A convenience address on a typical home subnet, never an identity or
// password. The separate comparison uses the negotiated WebRTC fingerprints.
const ports = 16384;
function shortCode({ address, port }: Place) {
  const id = Number(address.split('.').at(-1)) * ports + port - 49152;
  return String(id).padStart(7, '0');
}
function group(code: string) {
  return [code.slice(0, 3), code.slice(3)].join(' ').trim();
}

function directDigits(value: string) {
  return value.match(/.{1,6}/g)?.join(' ') ?? '';
}

function validInvitation(value: unknown): value is string {
  if (typeof value !== 'string' || !/^(4[0-9]{17}|6[0-9]{47})$/.test(value))
    return false;
  let check = 0;
  for (const digit of value.slice(0, -2))
    check = (check * 10 + Number(digit)) % 97;
  return check === Number(value.slice(-2));
}

function Keypad({
  join,
  direct = false,
}: {
  join: (place: Place | Direct) => void;
  direct?: boolean;
}) {
  const [text, set] = useState('');
  const [badPrefix, warnPrefix] = useState(false);
  const [badPaste, warnPaste] = useState(false);
  // Pick the mistake first. Keep the original code intact until a replacement
  // is chosen, then run the same whole-code check before enabling Connect.
  const [fix, edit] = useState<{ index: number; choosing: boolean }>();
  const cursor = useRef<HTMLButtonElement>(null);
  const firstDigit = useRef<HTMLButtonElement>(null);
  const [address, save] = useState('');
  const [step, next] = useState<'code' | 'address' | 'port'>('code');
  const [local, setLocal] = useState('');
  const length = direct ? (text.startsWith('6') ? 48 : 18) : 7;
  useLayoutEffect(() => {
    if (direct) return;
    const controller = new AbortController();
    void exchange({ action: 'local' }, controller.signal)
      .then(({ address }) => {
        if (privateAddress(address)) setLocal(address);
      })
      .catch(() => {
        if (!controller.signal.aborted) next('address');
      });
    return () => controller.abort();
  }, [direct]);
  const number = Number(text);
  const target =
    step === 'code'
      ? {
          address:
            local.slice(0, local.lastIndexOf('.') + 1) +
            Math.floor(number / ports),
          port: 49152 + (number % ports),
        }
      : { address, port: number };
  const enabled = direct
    ? validInvitation(text)
    : step === 'address'
      ? privateAddress(text)
      : valid(target) && (step !== 'code' || text.length === 7);
  const connectButton = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!direct) return;
    if (fix) {
      (fix.choosing ? cursor : firstDigit).current?.focus();
      return;
    }
    if (!text) {
      firstDigit.current?.focus();
      return;
    }
    if (text.length !== length) return;
    // A long code should take just one more OK. Never dial on the final digit.
    (enabled ? connectButton : deleteButton).current?.focus();
  }, [direct, text, length, enabled, fix]);
  function reset(to: typeof step, value = '') {
    set(value);
    next(to);
    document.querySelector<HTMLButtonElement>('.tv-pad button')?.focus();
  }
  function press(value: string) {
    warnPaste(false);
    if (fix) {
      if (fix.choosing || !/^[0-9]$/.test(value)) return;
      set(text.slice(0, fix.index) + value + text.slice(fix.index + 1));
      edit(undefined);
      return;
    }
    // A mistyped prefix must never turn into a dead end 48 digits later.
    if (direct && !text && /^[0-9]$/.test(value) && !/^[46]$/.test(value)) {
      warnPrefix(true);
      firstDigit.current?.focus();
      return;
    }
    warnPrefix(false);
    if (value === 'Delete') return set(text.slice(0, -1));
    if (value === 'Clear') return set('');
    if (value === '.') {
      if (step === 'address' && /\d$/.test(text) && text.split('.').length < 4)
        set(text + '.');
    } else if (
      step === 'address'
        ? text.split('.').at(-1)!.length < 3
        : text.length < (step === 'port' ? 5 : length)
    )
      set(text + value);
  }
  const code = step === 'code';
  const formatted = direct ? directDigits(text) : code ? group(text) : text;
  const position = fix ? fix.index + Math.floor(fix.index / 6) : 0;
  return (
    <div
      className="tv-dial"
      onKeyDown={(event) => {
        if (fix && (event.key === 'Escape' || event.key === 'BrowserBack')) {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat)
            edit(fix.choosing ? undefined : { ...fix, choosing: true });
          return;
        }
        if (event.repeat || event.target instanceof HTMLInputElement) return;
        if (/^[0-9.]$/.test(event.key)) press(event.key);
        if (event.key === 'Backspace') {
          event.preventDefault();
          if (event.target === connectButton.current)
            deleteButton.current?.focus();
          press('Delete');
        }
      }}
    >
      <div>
        <h2>
          {fix
            ? fix.choosing
              ? 'Choose a digit'
              : `Replace digit ${fix.index + 1}`
            : direct
              ? 'Enter direct code'
              : code
                ? 'Enter the join code'
                : step === 'port'
                  ? 'Enter the port'
                  : 'Enter the address'}
        </h2>
        {mobile && !fix && (direct || code) && (
          <input
            aria-label="Type or paste code"
            placeholder="Type or paste code"
            inputMode="numeric"
            autoComplete="off"
            spellCheck={false}
            value={text}
            onChange={(event) => {
              const digits = event.target.value.replace(/[\s-]/g, '');
              // Never truncate an oversized code into a different valid one.
              const maximum = direct ? (digits.startsWith('6') ? 48 : 18) : 7;
              const invalid = !/^\d*$/.test(digits) || digits.length > maximum;
              warnPaste(invalid);
              warnPrefix(!invalid && direct && !!digits && !/^[46]/.test(digits));
              set(invalid ? '' : digits);
            }}
          />
        )}
        <p>
          {fix
            ? fix.choosing
              ? 'Choose the digit to change. To start with a different first digit, clear the code.'
              : 'Choose the correct number. The rest of your code will stay the same.'
            : direct
              ? 'Only enter a code from someone you trust. It contains their network address.'
              : code
                ? 'On the other TV, choose Host a visit. Enter its seven digits here.'
                : step === 'port'
                  ? 'Connecting to ' + address
                  : 'Open Network details on the hosting TV. Include the dots.'}
        </p>
        {!fix?.choosing && (
          <output
            aria-label={
              code ? 'Join code' : step === 'port' ? 'Port' : 'Address'
            }
          >
            {fix ? (
              <>
                {formatted.slice(0, position)}
                <strong className="tv-selected-digit">
                  {formatted[position]}
                </strong>
                {formatted.slice(position + 1)}
              </>
            ) : (
              formatted || '—'
            )}
          </output>
        )}
        {badPaste && <p role="alert">Enter the digits from one code.</p>}
        {badPrefix && <p role="alert">Check the code. Start with 4 or 6.</p>}
        {!fix &&
          code &&
          text.length === length &&
          (direct || local) &&
          !enabled && <p role="alert">Check the code.</p>}
      </div>
      {fix?.choosing ? (
        <div className="tv-digits">
          {Array.from(text, (digit, index) => (
            <button
              key={index}
              aria-label={`Digit ${index + 1}`}
              ref={fix.index === index ? cursor : undefined}
              disabled={index === 0}
              onClick={() => edit({ index, choosing: false })}
            >
              {digit}
            </button>
          ))}
          <button onClick={() => edit(undefined)}>Cancel</button>
        </div>
      ) : (
        <div className="tv-pad">
          {pad.map((digit, i) => {
            const value = step !== 'address' && digit === '.' ? 'Clear' : digit;
            return (
              <button
                key={i}
                ref={
                  value === 'Delete'
                    ? deleteButton
                    : value === '4'
                      ? firstDigit
                      : undefined
                }
                disabled={!!fix && !/^[0-9]$/.test(value)}
                autoFocus={!direct && !i}
                onClick={() => press(value)}
              >
                {value}
              </button>
            );
          })}
          {fix ? (
            <button onClick={() => edit({ ...fix, choosing: true })}>
              Cancel
            </button>
          ) : (
            <button
              className="primary"
              ref={connectButton}
              disabled={!enabled}
              onClick={() => {
                if (!enabled) return;
                if (direct) return join({ invitation: text });
                if (step !== 'address') return join(target);
                save(text);
                reset('port');
              }}
            >
              {step === 'address' ? 'Next' : 'Connect'}
            </button>
          )}
          {direct ? (
            !fix &&
            text.length === length && (
              <button onClick={() => edit({ index: 1, choosing: true })}>
                Fix a digit
              </button>
            )
          ) : code ? (
            <button onClick={() => reset('address')}>
              Use address instead
            </button>
          ) : step === 'port' ? (
            <button onClick={() => reset('address', address)}>
              Edit address
            </button>
          ) : (
            local && (
              <button onClick={() => reset('code')}>Use join code</button>
            )
          )}
        </div>
      )}
    </div>
  );
}

// Native controller events arrive as keys. Keep the numeric grid spatial,
// then follow visible buttons in reading order for the remaining actions.
function move(dialog: HTMLDialogElement, key: string) {
  const buttons = Array.from(dialog.querySelectorAll('button')).filter((b) =>
    b.checkVisibility(),
  );
  let index = buttons.indexOf(document.activeElement as HTMLButtonElement);
  const back = key === 'ArrowLeft' || key === 'ArrowUp';
  const vertical = key === 'ArrowUp' || key === 'ArrowDown';
  for (let i = 0; i < buttons.length; i++) {
    const digits = buttons[index]?.closest('.tv-digits');
    if (vertical && digits) {
      const count = digits.children.length - 1;
      const target = index + (back ? -6 : 6);
      if (index === count) index = back ? count - 1 : buttons.length - 1;
      else if (target < 0) index = buttons.length - 1;
      else index = Math.min(count, Math.max(1, target));
    } else if (vertical && buttons[index]?.closest('.tv-letters')) {
      const next = index + (back ? -9 : 9);
      if (buttons[next]?.closest('.tv-letters')) return buttons[next]!.focus();
      return buttons[back ? buttons.length - 1 : 36]?.focus();
    } else {
      const grid = !!buttons[index]?.closest('.tv-pad');
      if (index < 0) index = 0;
      else if (
        vertical &&
        grid &&
        index < 12 &&
        (back ? index >= 3 : index < 9)
      )
        index += back ? -3 : 3;
      else if (key === 'ArrowDown' && grid && index >= 9 && index < 12)
        index = 12;
      else if (key === 'ArrowUp' && grid && index < 3)
        index = buttons.length - 1;
      else index = (index + (back ? -1 : 1) + buttons.length) % buttons.length;
    }
    if (!buttons[index]!.disabled) return buttons[index]!.focus();
  }
}

const now = new Date();
const sky = lightingAt(now.getHours() + now.getMinutes() / 60);
const root = createRoot(document.getElementById('visit')!);
function exit() {
  root.unmount();
  document.title = 'Visit ended';
}

// A remote hang-up or refusal can arrive between the two native prompts.
// Reopen the permission gate only for a freshly answered call.
function captureReview(pending: boolean) {
  document.title = pending ? 'TV call' : 'Call paused';
}

// Hand control back to the native launcher. A new helper must revalidate
// this exact group before offering any route or starting another ring.
function reviewGroupAgain() {
  root.unmount();
  document.title = 'Review group again';
}

// The remote already accepted in Home. Each screen joins with its own mic
// and camera off. Remote status can only change which tracks we play.
function ContactCall({
  peer,
  viaRelay,
}: {
  peer: GardenPeer;
  viaRelay: boolean;
}) {
  const local = useRef<{ audio?: MediaStreamTrack; video?: MediaStreamTrack }>(
    {},
  );
  const [sharing, setSharing] = useState('00');
  const [remote, setRemote] = useState('00');
  const [issues, setIssues] = useState({ audio: '', video: '' });
  const busy = useRef(false);
  const closed = useRef(false);
  const stream = useMemo(
    () =>
      new MediaStream([
        ...(remote[0] === '1' ? [peer.audio.receiver.track] : []),
        ...(remote[1] === '1' ? [peer.video.receiver.track] : []),
      ]),
    [remote, peer],
  );
  function publish() {
    if (closed.current) return;
    const { audio, video } = local.current;
    const state = (audio ? '1' : '0') + (video ? '1' : '0');
    setSharing(state);
    if (peer.calls.readyState === 'open') peer.calls.send(state);
  }
  useLayoutEffect(() => {
    peer.calls.onmessage = ({ data }) => {
      if (data === '?') publish();
      else if (typeof data === 'string' && /^[01]{2}$/.test(data))
        setRemote(data);
    };
    if (peer.calls.readyState === 'open') {
      // A brief outage may have stopped our devices while the other
      // screen was still connected. Refresh each side's playback state.
      publish();
      peer.calls.send('?');
    }
    return () => {
      closed.current = true;
      peer.calls.onmessage = null;
      local.current.audio?.stop();
      local.current.video?.stop();
    };
  }, [peer]);
  async function toggle(kind: 'audio' | 'video') {
    if (closed.current || busy.current || document.hidden) return;
    busy.current = true;
    const device = kind === 'audio' ? 'Microphone' : 'Camera';
    const retry = kind === 'audio' ? 'Unmute' : 'Start video';
    const report = (message: string) =>
      setIssues((previous) => ({ ...previous, [kind]: message }));
    report('');
    const sender = peer[kind].sender;
    let capture: MediaStream | undefined;
    try {
      if (local.current[kind]) {
        local.current[kind]?.stop();
        delete local.current[kind];
        publish();
        await sender.replaceTrack(null);
        return;
      }
      capture = await navigator.mediaDevices.getUserMedia({ [kind]: true });
      const track = capture.getTracks()[0];
      if (
        !track ||
        track.kind !== kind ||
        capture.getTracks().length !== 1 ||
        closed.current ||
        document.hidden
      )
        throw Error();
      track.enabled = false;
      await sender.replaceTrack(track);
      if (closed.current || document.hidden || track.readyState !== 'live')
        throw Error();
      track.onended = () => {
        if (closed.current || local.current[kind] !== track) return;
        delete local.current[kind];
        publish();
        // A replacement device needs a new remote action and native approval.
        report(`${device} disconnected. Reconnect it and choose ${retry}.`);
      };
      local.current[kind] = track;
      track.enabled = true;
      publish();
    } catch (error) {
      capture?.getTracks().forEach((t) => t.stop());
      if (!closed.current) {
        const unavailable =
          error instanceof DOMException &&
          (error.name === 'NotFoundError' || error.name === 'NotReadableError');
        report(
          unavailable
            ? `${device} unavailable. Check the device and choose ${retry}.`
            : `${device} off. Choose ${retry} to try again.`,
        );
      }
    } finally {
      busy.current = false;
    }
  }
  return (
    <div className="tv-group">
      <h2>Call connected · {viaRelay ? 'Via relay' : 'Direct'}</h2>
      {remote !== '00' && (
        <figure>
          <Playback stream={stream} />
        </figure>
      )}
      <p role="status">
        {[issues.audio, issues.video].filter(Boolean).join(' ') ||
          (remote === '00'
            ? 'Their microphone and camera are off.'
            : remote[0] === '0'
              ? 'Their microphone is off.'
              : 'Their microphone is on.')}
      </p>
      <p>
        {sharing[0] === '1' ? 'Microphone on' : 'Muted'} ·{' '}
        {sharing[1] === '1' ? 'Camera on' : 'Camera off'}
      </p>
      <div className="visit-choices">
        <button onClick={() => void toggle('audio')}>
          {sharing[0] === '1' ? 'Mute' : 'Unmute'}
        </button>
        <button onClick={() => void toggle('video')}>
          {sharing[1] === '1' ? 'Stop video' : 'Start video'}
        </button>
      </div>
    </div>
  );
}

// Only the two users who just checked the numbers may opt into saving.
// The native helper compares this public pin with the actual TLS connection.
// It never accepts an address or a private credential from either page.
function SaveDirect({ peer }: { peer: GardenPeer }) {
  const [state, setState] = useState('loading');
  const card = useRef('');
  const other = useRef('');
  const consent = useRef(false);
  const submitted = useRef(false);
  function save() {
    if (!other.current || !consent.current || submitted.current) return;
    submitted.current = true;
    void exchange({ action: 'direct-save', card: other.current }).then(
      () => setState('done'),
      () => setState('failed'),
    );
  }
  useLayoutEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    function receive({ data }: MessageEvent) {
      if (
        other.current ||
        typeof data !== 'string' ||
        !/^tv-pin-v1:[0-9a-f]{64}$/.test(data)
      )
        return;
      other.current = data.slice(10);
      save();
    }
    peer.files.addEventListener('message', receive);
    void exchange({ action: 'direct-card' }, signal).then(
      (result) => {
        if (!signal.aborted && /^[0-9a-f]{64}$/.test(result.card)) {
          card.current = result.card;
          setState('ready');
        }
      },
      () => {},
    );
    return () => {
      controller.abort();
      peer.files.removeEventListener('message', receive);
    };
  }, [peer]);
  if (state === 'loading') return null;
  if (state === 'ready')
    return (
      <div>
        <p>Save each other’s TV address for direct calls.</p>
        <button
          onClick={() => {
            try {
              peer.files.send('tv-pin-v1:' + card.current);
              consent.current = true;
              setState('waiting');
              save();
            } catch {
              setState('failed');
            }
          }}
        >
          Save this TV
        </button>
      </div>
    );
  return (
    <p role="status">
      {state === 'done'
        ? 'TV saved on this device. Open Direct visit to name it or allow ringing.'
        : state === 'waiting'
          ? 'Waiting for the other person to choose Save this TV.'
          : 'Couldn’t save this TV. You can still call now.'}
    </p>
  );
}

const directInstructions = {
  wait: 'Choose Wait to receive a visit here. Turn on ringing to receive visits while browsing Home.',
  call: 'Connect to ring this TV. If ringing is off, ask them to choose Wait for saved TV first.',
  unspecified:
    'Choose Wait on one TV, then connect from the other. If either address changes, forget the saved TV on both screens and pair again.',
  new: 'Host for five minutes or enter the other TV’s code. The code shares the host’s network address. Share it privately.',
};

function NameTV({
  save,
  cancel,
  otherNames,
}: {
  otherNames: string[];
  save: (label: string) => void;
  cancel: () => void;
}) {
  const [name, change] = useState('');
  const duplicate = otherNames.some(
    (label) => label.toLowerCase() === name.trim().toLowerCase(),
  );
  return (
    <>
      <h2>Name this TV</h2>
      {duplicate ? (
        <p role="alert">Name already in use. Choose another name.</p>
      ) : (
        <p>Choose a name you’ll recognize on this device.</p>
      )}
      {mobile ? (
        <input
          aria-label="TV name"
          maxLength={24}
          value={name}
          onChange={(e) => change(e.target.value)}
        />
      ) : (
        <>
          <output aria-label="TV name">{name || '…'}</output>
          <div className="tv-letters">
            {Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789').map(
              (letter) => (
                <button
                  data-default={letter === 'A' || undefined}
                  key={letter}
                  onClick={() =>
                    change((n) =>
                      n.length < 24
                        ? n +
                          (n && !n.endsWith(' ')
                            ? letter.toLowerCase()
                            : letter)
                        : n,
                    )
                  }
                >
                  {letter}
                </button>
              ),
            )}
          </div>
          <button
            onClick={() =>
              change((n) =>
                n.length && n.length < 24 && !n.endsWith(' ') ? n + ' ' : n,
              )
            }
          >
            Space
          </button>
          <button onClick={() => change((n) => n.slice(0, -1))}>Delete</button>
        </>
      )}
      <button onClick={cancel}>Cancel</button>
      <button
        disabled={
          duplicate || !/^[a-z0-9][a-z0-9 '-]{0,23}$/i.test(name.trim())
        }
        onClick={() => save(name.trim())}
      >
        Save name
      </button>
    </>
  );
}
function TVCall() {
  const [contacts, setContacts] = useState<SavedTV[]>([]);
  // Same ceiling as the native direct-contact stores. One-off visits still work.
  const full = contacts.length >= 16;
  const [selected, select] = useState<SavedTV>();
  const [single, setSingle] = useState<keyof typeof directInstructions>('new');
  const directChoice = selected
    ? (selected.suggestion ?? 'unspecified')
    : single;
  const directSaved = directChoice !== 'new';
  const updating = useRef(false);
  async function directMenu(
    change?:
      | { action: 'direct-forget' }
      | { action: 'direct-ringing'; enabled: boolean }
      | { action: 'direct-rename'; label: string },
  ) {
    if (updating.current) return;
    updating.current = true;
    try {
      if (change) await exchange({ ...change, id: selected?.id });
      const result = await exchange({ action: 'direct-status' });
      const list: SavedTV[] = result.contacts ?? [];
      if (
        !Array.isArray(list) ||
        list.some((c) => !validAlias(c) || typeof c.ringing !== 'boolean') ||
        new Set(list.map((c) => c.id)).size !== list.length
      )
        throw Error();
      const keep =
        change && change.action !== 'direct-forget'
          ? list.find((c) => c.id === selected?.id)
          : undefined;
      setContacts(list);
      select(keep ?? (list.length === 1 ? list[0] : undefined));
      setSingle(
        !result.saved || list.length
          ? 'new'
          : result.suggestion === 'wait' || result.suggestion === 'call'
            ? result.suggestion
            : 'unspecified',
      );
      show({ state: !keep && list.length > 1 ? 'chooseDirect' : 'direct' });
    } catch {
      show({
        state: 'failed',
        message:
          change?.action === 'direct-rename'
            ? 'Couldn’t save the name. Try a different name.'
            : 'Couldn’t check this TV’s saved connection.',
      });
    } finally {
      updating.current = false;
    }
  }
  const [view, show] = useState<Screen>({ state: 'loading' });
  const [details, toggle] = useState(false);
  const [options, configure] = useState<FamilyProfile>();
  const [groupProfile, setGroup] = useState<
    Family & {
      seat: number;
      temporary?: boolean;
      incoming?: Route;
      reviewAgain?: () => void;
    }
  >();
  const [route, choose] = useState<Route>('direct');
  const [notice, report] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const session = useRef<ReturnType<typeof connect> | null>(null);
  const peer = session.current?.peer;
  const [visitor, setVisitor] = useState('Visitor');
  const mobileHeader = mobile && view.state === 'connected' && peer && !session.current?.contact;
  // Read only the addresses the owner provisioned for this TV. The bearer
  // secret never reaches Chromium. There is no request to either service yet.
  useLayoutEffect(() => {
    const controller = new AbortController();
    // A failed profile read must not offer a different audience. A TV
    // without any family setup still receives a successful empty response.
    const unavailable = () =>
      show({
        state: 'failed',
        message: mobile
          ? 'Couldn’t verify the call setup. Choose Close visit and check your setup file.'
          : 'Couldn’t verify the call setup. Return Home and try again.',
      });
    const timeout = window.setTimeout(() => {
      controller.abort();
      unavailable();
    }, 4000);
    void exchange({ action: 'options' }, controller.signal)
      .then((options: FamilyOptions) => {
        if (controller.signal.aborted) return;
        const { family, discovery, relay, groupOnly } = options;
        if (options.incoming !== undefined) {
          if (
            document.hidden ||
            !validAlias(options.incoming) ||
            Object.keys(options).length !== 1
          )
            throw Error();
          show({ state: 'incomingDirect', from: options.incoming });
          return;
        }
        if (mobile) {
          if (!Object.keys(options).length) return show({ state: 'start' });
          if (document.hidden || !mobileMeeting(options)) return unavailable();
          if (options.groupSeat !== undefined) {
            setGroup({
              family,
              discovery,
              relay,
              seat: options.groupSeat,
              temporary: true,
            });
            return show({ state: 'group' });
          }
          const server = approvedAnswer(options);
          if (server) return start({ host: false, server, paired: true });
          configure({
            family,
            discovery,
            relay,
            paired: true,
            canRing: options.canRing,
          });
          return show({ state: 'family' });
        }
        if (options.contact !== undefined) {
          if (
            document.hidden ||
            options.paired !== true ||
            (options.contact !== 'guest' && options.contact !== 'host') ||
            typeof discovery !== 'string' ||
            !discovery ||
            Object.keys(options).length !== 3
          )
            return unavailable();
          return start({
            host: options.contact === 'host',
            paired: true,
            contact: true,
            server: { family: '', discovery },
          });
        }
        if (
          options.temporary !== undefined &&
          (options.temporary !== true ||
            groupOnly !== true ||
            (relay !== undefined && discovery !== undefined))
        )
          return unavailable();
        // A deliberate group launch skips private shortcuts. It never
        // answers a waiting invitation or starts a connection on its own.
        if (
          groupOnly !== undefined &&
          (groupOnly !== true ||
            !family ||
            typeof family !== 'string' ||
            options.groupSeat === undefined ||
            Object.keys(options).some((k) => k.startsWith('answer')))
        ) {
          return unavailable();
        }
        if (typeof family === 'string' && family) {
          if (options.groupSeat !== undefined) {
            const seat = options.groupSeat;
            const fields = Object.keys(options);
            if (
              ![0, 1, 2].includes(seat) ||
              fields.some(
                (k) =>
                  ![
                    'family',
                    'groupSeat',
                    'groupOnly',
                    'temporary',
                    'discovery',
                    'relay',
                    'answerDirect',
                    'answerDiscovery',
                    'answerRelay',
                  ].includes(k),
              ) ||
              (discovery !== undefined &&
                (!discovery || typeof discovery !== 'string')) ||
              (relay !== undefined && (!relay || typeof relay !== 'string'))
            )
              return unavailable();
            if (fields.some((k) => k.startsWith('answer'))) {
              const approved = approvedAnswer(options);
              if (seat === 0 || !approved || document.hidden) throw Error();
              // Show the people and fixed route again before starting WebRTC.
              setGroup({
                ...approved,
                seat,
                incoming: approved.relay
                  ? 'relay'
                  : approved.discovery
                    ? 'lookup'
                    : 'direct',
              });
              return show({ state: 'group' });
            }
            setGroup({
              family,
              discovery,
              relay,
              seat,
              temporary: options.temporary,
              reviewAgain:
                groupOnly && !options.temporary && seat === 0
                  ? reviewGroupAgain
                  : undefined,
            });
            return show({ state: groupOnly ? 'group' : 'start' });
          }
          if (options.paired !== undefined && options.paired !== true)
            throw Error();
          const paired = options.paired === true;
          configure({ family, discovery, relay, paired });
          const server = approvedAnswer(options);
          if (server && !document.hidden)
            return start({ host: false, server, paired });
        }
        show({ state: 'start' });
      })
      .catch(() => {
        if (!controller.signal.aborted) unavailable();
      })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, []);
  function meet(host: boolean, ring = false) {
    if (
      options &&
      !document.hidden &&
      (!mobile || !ring || options.canRing === true) &&
      (route !== 'relay' || options.relay) &&
      (route !== 'lookup' || options.discovery)
    )
      start({
        host,
        ring,
        paired: options.paired,
        server: {
          family: options.family,
          discovery: route === 'lookup' ? options.discovery : undefined,
          relay: route === 'relay' ? options.relay : undefined,
        },
      });
  }
  const restoreAction = useRef<Screen['state'] | undefined>(undefined);
  function cancelEdit() {
    restoreAction.current = view.state;
    show({ state: 'direct' });
  }
  function start(target?: Place | Meeting | Direct) {
    if (session.current) return;
    if (mobile) {
      // Only a saved contact bound to this particular attempt can label it.
      const contact = view.state === 'incomingDirect' ? view.from : selected;
      setVisitor(
        target && 'saved' in target && contact && target.id === contact.id
          ? contact.label
          : 'Visitor',
      );
    }
    show({
      state:
        target && 'ring' in target && target.ring ? 'ringing' : 'connecting',
    });
    session.current = connect(
      target,
      show,
      report,
      view.state === 'direct' || view.state === 'directEnter',
    );
  }
  // The host may still be waiting when the other screen reports a
  // blocked route. Either person can stop and choose a fresh role.
  const waitingDirect = view.state === 'directWait' || view.state === 'directHost';
  async function recover(next: 'direct' | 'assistance') {
    const previous = session.current;
    if (!previous?.canRecover || document.hidden) return;
    show({ state: 'recovering' });
    const ready = await previous.stop();
    if (session.current !== previous || document.hidden) return;
    session.current = null;
    if (!ready) {
      show({
        state: 'failed',
        message: mobile
          ? 'Close this visit before trying again.'
          : 'Return Home and reopen TV calls before trying again.',
      });
      return;
    }
    // Fresh role, fresh code and fresh route choice. Never transfer a saved
    // direct TV's identity or a previous relay decision to another service.
    choose('direct');
    report('');
    if (next === 'direct') await directMenu();
    else show({ state: options ? 'family' : 'setup' });
  }
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    function key(event: KeyboardEvent) {
      if (event.altKey || event.metaKey || event.ctrlKey) return;
      if (event.key === 'Escape' || event.key === 'BrowserBack') {
        event.preventDefault();
        if (!event.repeat) exit();
      } else if (
        event.target instanceof HTMLTextAreaElement ||
        event.target instanceof HTMLInputElement
      )
        return;
      else if (event.key.startsWith('Arrow')) {
        event.preventDefault();
        move(el, event.key);
      } else if (event.repeat && (event.key === 'Enter' || event.key === ' '))
        event.preventDefault();
    }
    function hide() {
      if (
        document.hidden &&
        !(
          mobile &&
          (window as Window & { visitChoosingDocument?: boolean })
            .visitChoosingDocument
        )
      )
        exit();
    }
    document.addEventListener('keydown', key);
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', exit);
    return () => {
      document.removeEventListener('keydown', key);
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', exit);
      session.current?.stop();
      session.current = null;
      el.close();
    };
  }, []);
  useLayoutEffect(() => {
    const action = restoreAction.current;
    restoreAction.current = undefined;
    const selector = action ? `[data-action="${action}"]` : '[data-default]';
    dialog.current?.querySelector<HTMLButtonElement>(selector)?.focus();
    if (view.state === 'incomingDirect') {
      const expires = window.setTimeout(exit, 40000);
      return () => window.clearTimeout(expires);
    }
  }, [view.state]);
  return (
    <main
      className="tv-visit"
      data-light={sky.nearest}
      data-weather="Clear"
      style={surfaceStyle(sky, 'Clear')}
    >
      {/* Read the local call profile before initializing the GPU. */}
      {view.state !== 'loading' && <Plasma light={sky.scene} weather="Clear" />}
      <dialog
        className="connections visit tv-direct"
        ref={dialog}
        aria-label={mobile ? 'Visit family' : 'Call from TV'}
        onCancel={exit}
        onKeyDown={(event) => {
          // On the TV, Back cancels a local choice and restores its focus.
          // Live sessions, incoming prompts and the keypad still exit on Back.
          if (
            mobile ||
            event.altKey ||
            event.metaKey ||
            event.ctrlKey ||
            (event.key !== 'Escape' && event.key !== 'BrowserBack')
          )
            return;
          const state = view.state;
          if (
            state === 'allowDirect' ||
            state === 'forgetDirect' ||
            state === 'renameDirect'
          ) {
            if (!event.repeat && !updating.current) cancelEdit();
          } else if (
            state === 'chooseDirect' ||
            (state === 'direct' && contacts.length > 1)
          ) {
            if (!event.repeat && !updating.current)
              show({ state: state === 'direct' ? 'chooseDirect' : 'start' });
          } else return;
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        {view.state === 'loading' && (
          <p role="status">{mobile ? 'Opening visit…' : 'Opening TV calls…'}</p>
        )}
        {view.state === 'recovering' && (
          <p role="status">Preparing a fresh visit…</p>
        )}
        {view.state === 'ringing' && (
          <>
            <h2>{mobile ? 'Ringing…' : 'Ringing the other TV…'}</h2>
            <p role="status">
              {mobile
                ? 'Waiting for delivery.'
                : 'Waiting for the other TV to receive your invitation.'}
            </p>
          </>
        )}
        {view.state === 'invited' && (
          <>
            <h2>Invitation delivered</h2>
            <p role="status">
              Waiting for the other person to join. Your camera and microphone
              are off.
            </p>
          </>
        )}
        {view.state === 'start' && (
          <>
            <h2>{mobile ? 'Visit family' : 'Call from TV'}</h2>
            <p>
              {mobile
                ? 'Direct contacts stay on this device. To receive rings, keep Home open on screen.'
                : 'For another home, try Direct visit first. On the same network, host a visit on one TV and join from the other.'}
            </p>
            <p>
              {groupProfile
                ? 'Choose Family call for your three TVs.'
                : options?.paired
                  ? 'Choose Another home for your paired TV.'
                  : 'Both people check the numbers before calling.'}{' '}
              Your microphone and camera stay off until you allow them.
            </p>
            <div className="visit-choices">
              <button
                data-default
                className="primary"
                onClick={() => void directMenu()}
              >
                Direct visit
              </button>
              <button onClick={() => start()}>Host a visit</button>
              <button onClick={() => show({ state: 'enter' })}>
                Join a visit
              </button>
              {!mobile && (
                <button
                  onClick={() =>
                    show({
                      state: groupProfile
                        ? 'group'
                        : options
                          ? 'family'
                          : 'setup',
                    })
                  }
                >
                  {groupProfile
                    ? 'Family call'
                    : options
                      ? 'Another home'
                      : 'Assisted setup'}
                </button>
              )}
            </div>
            {typeof __MOBILE_VISIT__ !== 'undefined' && __MOBILE_VISIT__ && (
              <ArchiveContext.Provider value={exchange}>
                <MobileHistory />
              </ArchiveContext.Provider>
            )}
          </>
        )}
        {view.state === 'group' && groupProfile && (
          <TvGroup {...groupProfile} post={exchange} />
        )}
        {view.state === 'setup' && (
          <>
            <h2>Assisted setup</h2>
            <p>
              If Direct visit is blocked, both homes can opt in to an
              introduction service. In Home, choose <b>Connect TVs</b> or{' '}
              <b>Pair a TV</b>. If already paired there, choose the saved TV.
            </p>
            <p>
              Create an invitation on one TV. Share its eight digits privately
              with the other home. Compare the numbers on both screens before
              saving.
            </p>
            <p>Relaying a call requires separate approval.</p>
            <button
              onClick={() => {
                if (mobile || document.hidden) return;
                root.unmount();
                document.title = 'Review assisted setup';
              }}
            >
              Review in Home
            </button>{' '}
            <button onClick={() => show({ state: 'start' })}>
              Back to calls
            </button>{' '}
          </>
        )}
        {view.state === 'family' && options && (
          <>
            <h2>
              {mobile
                ? 'Assisted visit'
                : options.paired
                  ? 'Visit paired TV'
                  : 'Meet another home'}
            </h2>
            <p>
              <bdi>{options.family}</bdi> exchanges invitations and sees network
              addresses.
            </p>
            {(!mobile || options.discovery || options.relay) && (
              <RoutePicker options={options} route={route} choose={choose} />
            )}
            <p>
              {route === 'relay' ? (
                <>
                  Encrypted calls go through <bdi>{options.relay}</bdi>.{' '}
                  {mobile
                    ? 'The relay sees your network address. Each person needs their own pass for the same relay.'
                    : 'Ring if they chose Wait via relay. Otherwise both TVs choose Family relay here.'}
                </>
              ) : route === 'lookup' ? (
                <>
                  Ask <bdi>{options.discovery}</bdi> for your address to try a
                  direct call.{' '}
                  {mobile
                    ? 'Both people must choose address lookup.'
                    : 'Ring if they chose Wait with lookup.'}
                </>
              ) : mobile ? (
                'This approval is for one visit. One person invites and the other waits. Your microphone and camera stay off until you choose to share them.'
              ) : (
                'If they chose Wait for a call, ring them at Home. If you’re both here, one invites and the other waits.'
              )}
            </p>
            {mobile && options.canRing && (
              <p>
                Ring someone who is listening on this connection, or invite them
                while they wait here.
              </p>
            )}
            <div className="visit-choices">
              {(!mobile || options.canRing) && (
                <button onClick={() => meet(true, true)}>
                  {mobile ? 'Ring' : 'Ring at Home'}
                </button>
              )}
              <button onClick={() => meet(true)}>
                {mobile ? 'Invite' : 'Invite the other TV'}
              </button>
              <button onClick={() => meet(false)}>Wait for invitation</button>
            </div>
          </>
        )}
        {view.state === 'enter' && <Keypad join={start} />}
        {view.state === 'incomingDirect' && (
          <>
            <h2>
              Visit from <bdi>{view.from.label}</bdi>
            </h2>
            <p>
              Your camera and microphone stay off until you choose to share
              them.
            </p>
            <button data-default onClick={exit}>
              Decline
            </button>
            <button onClick={() => start({ saved: 'wait', id: view.from.id })}>
              Open visit
            </button>
          </>
        )}
        {view.state === 'chooseDirect' && (
          <>
            <h2>Saved TVs</h2>
            <div className="visit-choices">
              {contacts.map((tv, i) => (
                <button
                  key={tv.id}
                  data-default={
                    (selected ? selected.id === tv.id : i === 0) || undefined
                  }
                  onClick={() => {
                    select(tv);
                    show({ state: 'direct' });
                  }}
                >
                  <bdi>{tv.label}</bdi> · {tv.ringing ? 'Ringing on' : 'Silent'}
                </button>
              ))}
              <button
                onClick={() => {
                  select(undefined);
                  show({ state: 'direct' });
                }}
              >
                {full ? 'Visit once' : 'Add another TV'}
              </button>
              <button onClick={() => show({ state: 'start' })}>
                Back to calls
              </button>
            </div>
          </>
        )}
        {view.state === 'allowDirect' && selected && (
          <>
            <h2>
              Let <bdi>{selected.label}</bdi> ring?
            </h2>
            <p>
              While Home is open, this device will listen for this contact
              directly. You choose whether to open each visit. Your camera and
              microphone stay off.
            </p>
            <button data-default onClick={cancelEdit}>
              Cancel
            </button>
            <button
              onClick={() =>
                void directMenu({ action: 'direct-ringing', enabled: true })
              }
            >
              Allow ringing
            </button>
          </>
        )}
        {view.state === 'renameDirect' && selected && (
          <NameTV
            otherNames={contacts
              .filter((tv) => tv.id !== selected.id)
              .map((tv) => tv.label)}
            save={(label) =>
              void directMenu({ action: 'direct-rename', label })
            }
            cancel={cancelEdit}
          />
        )}
        {view.state === 'direct' && (
          <>
            <h2>
              {selected ? (
                <bdi>{selected.label}</bdi>
              ) : (
                'Visit another home directly'
              )}
            </h2>
            <p>{directInstructions[directChoice]}</p>
            {full && !selected && (
              <p>
                You have 16 saved TVs. You can visit now. To save a new TV,
                forget one first.
              </p>
            )}
            <p>No service or relay. Both networks must allow the connection.</p>
            <div className="visit-choices">
              {directSaved && (
                <>
                  <button
                    data-default={directChoice !== 'call' || undefined}
                    onClick={() => start({ saved: 'wait', id: selected?.id })}
                  >
                    Wait for saved TV
                  </button>
                  <button
                    data-default={directChoice === 'call' || undefined}
                    onClick={() => start({ saved: 'call', id: selected?.id })}
                  >
                    Connect to saved TV
                  </button>
                  {selected && (
                    <>
                      {selected.ringing ? (
                        <button
                          onClick={() =>
                            void directMenu({
                              action: 'direct-ringing',
                              enabled: false,
                            })
                          }
                        >
                          Silence ringing
                        </button>
                      ) : (
                        <button
                          data-action="allowDirect"
                          onClick={() => show({ state: 'allowDirect' })}
                        >
                          Allow ringing
                        </button>
                      )}
                      <button
                        data-action="renameDirect"
                        onClick={() => show({ state: 'renameDirect' })}
                      >
                        Rename TV
                      </button>
                    </>
                  )}
                  <button
                    data-action="forgetDirect"
                    onClick={() => show({ state: 'forgetDirect' })}
                  >
                    Forget saved TV
                  </button>
                </>
              )}
              <button
                data-default={!directSaved || undefined}
                onClick={() => start({ invitation: '' })}
              >
                Host directly
              </button>
              <button onClick={() => show({ state: 'directEnter' })}>
                Enter direct code
              </button>
              {contacts.length > 1 && (
                <button onClick={() => show({ state: 'chooseDirect' })}>
                  Saved TVs
                </button>
              )}
              <button onClick={() => show({ state: 'start' })}>
                Back to calls
              </button>
            </div>
          </>
        )}
        {view.state === 'forgetDirect' && (
          <>
            <h2>
              Forget {selected ? <bdi>{selected.label}</bdi> : 'this TV'}?
            </h2>
            <p>Both TVs will need a new code and number check to reconnect.</p>
            <button data-default onClick={cancelEdit}>
              Cancel
            </button>
            <button
              onClick={() => void directMenu({ action: 'direct-forget' })}
            >
              Forget TV
            </button>
          </>
        )}
        {view.state === 'directWait' && (
          <>
            <h2>Waiting for your saved TV</h2>
            <p>Choose Connect to saved TV there within five minutes.</p>
          </>
        )}
        {view.state === 'directEnter' && <Keypad direct join={start} />}
        {view.state === 'directHost' && (
          <>
            <h2>Direct visit</h2>
            <p>
              On the other TV choose Enter direct code. Share these digits
              privately within five minutes.
            </p>
            <output className="visit-number" aria-label="Direct code">
              {directDigits(view.invitation)}
            </output>
            <p>Compare the next numbers together before calling.</p>
          </>
        )}
        {view.state === 'hosting' && (
          <>
            <h2>Waiting for the other TV</h2>
            <p>
              Choose <b>Join a visit</b> there and enter this join code within
              five minutes.
            </p>
            <output className="visit-number" aria-label="Join code">
              {group(shortCode(view.place))}
            </output>
            <button aria-expanded={details} onClick={() => toggle(!details)}>
              Network details
            </button>
            {details && (
              <dl>
                <div>
                  <dt>Address</dt>
                  <dd>{view.place.address}</dd>
                </div>
                <div>
                  <dt>Port</dt>
                  <dd>{view.place.port}</dd>
                </div>
              </dl>
            )}
          </>
        )}
        {view.state === 'connecting' && (
          <p role="status">
            {session.current?.contact
              ? 'Trying a direct connection…'
              : mobile
                ? 'Connecting both devices…'
                : 'Connecting the two TVs…'}
          </p>
        )}
        {view.state === 'relaying' && (
          <p role="status">
            Direct connection unavailable. Trying the approved relay…
          </p>
        )}
        {(view.state === 'compare' || view.state === 'waiting') && (
          <>
            <h2>
              {view.verified
                ? mobile
                  ? 'Paired device verified'
                  : 'Paired TV verified'
                : 'Compare both screens'}
            </h2>
            <p>
              {view.verified
                ? mobile
                  ? 'Anyone using the paired device can answer. Continue only if you expect this visit.'
                  : 'Anyone at the paired TV can answer. Continue only if you expect this visit. Comparing numbers is optional.'
                : 'Check all eight digits directly with the other person, in person or by phone. If any differ, leave the visit.'}
            </p>
            <strong className="visit-number">{view.message}</strong>
            {view.state === 'compare' ? (
              <button onClick={() => peer?.confirm()}>
                {view.verified ? 'Continue visit' : 'Numbers match'}
              </button>
            ) : (
              <p role="status">Waiting for confirmation…</p>
            )}
          </>
        )}
        {view.state === 'interrupted' && (
          <p role="status">
            Connection interrupted. Your microphone and camera are off. Trying
            to reconnect…
          </p>
        )}
        {view.state === 'connected' && peer && session.current?.contact && (
          <ContactCall peer={peer} viaRelay={session.current.viaRelay} />
        )}
        {view.state === 'connected' && peer && !session.current?.contact && (
          <>
            {mobile ? (
              <div className="visit-heading">
                <h2 className="visit-identity"><bdi>{visitor}</bdi></h2>
                <button data-default onClick={exit}>Leave visit</button>
              </div>
            ) : <h2>TV connected</h2>}
            <p className="tv-tip">
              {notice ||
                'Start a call or wait for the other person to call you.'}
            </p>
            <PeerCall
              tv
              onCaptureReview={captureReview}
              supportsVoiceOnly={peer.supportsVoiceOnly}
              supportsCallReady={peer.supportsCallReady}
              audio={peer.audio}
              video={peer.video}
              channel={peer.calls}
              interruption={notice}
            />
            {session.current?.direct && !full && <SaveDirect peer={peer} />}
          </>
        )}
        {view.state === 'failed' && (
          <>
            <h2>{session.current?.contact ? 'Call ended' : 'Visit ended'}</h2>
            <p role="alert">{view.message}</p>
          </>
        )}
        {/* Keep the same local review open after transport teardown. Only
            a verified pair can reach it. Closing the visit drops its state. */}
        {typeof __MOBILE_VISIT__ !== 'undefined' && __MOBILE_VISIT__ &&
          peer && session.current?.wasConnected && !session.current.contact &&
          (view.state === 'connected' || view.state === 'failed') && (
            <ArchiveContext.Provider value={exchange}>
              <MobileVisit peer={peer} visitor={visitor} ended={view.state === 'failed'} />
            </ArchiveContext.Provider>
          )}
        {(waitingDirect || view.state === 'failed') && session.current?.canRecover && (
          <div className="visit-choices">
            <button onClick={() => void recover('direct')}>
              {waitingDirect ? 'Stop and retry' : 'Try direct again'}
            </button>
            {!mobile && !groupProfile && (
              <button onClick={() => void recover('assistance')}>
                {waitingDirect
                  ? 'Stop and review options'
                  : options
                    ? 'Review other routes'
                    : 'Assisted setup'}
              </button>
            )}
          </div>
        )}
        <button
          hidden={!!mobileHeader}
          key={view.state}
          data-default={
            view.state !== 'start' &&
            view.state !== 'enter' &&
            view.state !== 'direct' &&
            view.state !== 'forgetDirect' &&
            view.state !== 'directEnter' &&
            view.state !== 'loading'
              ? true
              : undefined
          }
          onClick={exit}
        >
          {(view.state === 'connected' || view.state === 'interrupted') &&
          session.current?.contact
            ? 'End call'
            : view.state === 'connected' ||
                view.state === 'compare' ||
                view.state === 'waiting'
              ? 'Leave visit'
              : mobile
                ? 'Close visit'
                : 'Return Home'}
        </button>
      </dialog>
    </main>
  );
}
root.render(<TVCall />);
