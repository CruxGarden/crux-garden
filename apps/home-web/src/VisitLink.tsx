import { useLayoutEffect, useRef, useState } from 'react';
import { contactRequest } from './VisitContacts';

type Setup = 'hosts' | 'start' | 'resume' | 'forget';
type Network = { hosts: string[]; recent?: 'saved' | 'forgotten' };

// A personal owner grants one controller on the local network. During
// setup the server accepts no commands. Even a recognized TV needs a fresh
// approval for the mounted call or invitation. Home owns the return shortcut.
export function VisitLink({
  token,
  allow,
  purpose,
  groupCall,
  requestCall,
  incoming,
  children,
}: {
  token: string;
  allow: ((id: string) => void) | undefined;
  purpose: string;
  groupCall?: symbol | 'preparing';
  requestCall?: (id: string) => void;
  incoming?: boolean;
  children?: React.ReactNode;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [retryHost, setRetryHost] = useState('');
  const closing = useRef<Promise<unknown> | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [remember, setRemember] = useState(false);
  const [phase, setPhase] = useState<
    | 'off'
    | Network
    | 'opening'
    | 'forgetting'
    | 'waiting'
    | 'resuming'
    | 'compare'
    | 'returning'
    | 'checking'
    | 'lost'
    | 'expired'
    | 'forgetFailed'
    | 'returnFailed'
  >('off');
  const network = typeof phase === 'object' ? phase : undefined;
  const active = useRef<{
    cancel: () => void;
    approve: (
      value?: string,
      save?: boolean,
      request?: typeof requestCall,
    ) => void;
  } | null>(null);
  // An unapproved code can follow chat into one call. Discard it on
  // decline, hangup or route change, even if approval is still in flight.
  const previous = useRef(groupCall);
  useLayoutEffect(() => {
    if (
      typeof previous.current === 'symbol' &&
      previous.current !== groupCall
    ) {
      active.current?.cancel();
      setRetryHost('');
      setPhase('off');
    }
    previous.current = groupCall;
  }, [groupCall]);
  const currentGrant = useRef(allow);
  useLayoutEffect(() => {
    currentGrant.current = allow;
  }, [allow]);
  useLayoutEffect(() => {
    const leave = () => {
      active.current?.cancel();
      setRetryHost('');
      setPhase('off');
    };
    function hide(event: Event) {
      if (
        event.target instanceof HTMLDetailsElement &&
        !event.target.open &&
        event.target.contains(container.current)
      )
        leave();
    }
    const visibility = () => {
      if (document.hidden) leave();
    };
    document.addEventListener('visibilitychange', visibility);
    document.addEventListener('toggle', hide, true);
    window.addEventListener('pagehide', leave);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      document.removeEventListener('toggle', hide, true);
      window.removeEventListener('pagehide', leave);
      leave();
    };
  }, [token]);

  function begin(setup: Setup, host?: string) {
    if (active.current || document.hidden) return;
    setRetryHost('');
    let openedHost = '';
    const id = crypto.randomUUID().replaceAll('-', '');
    const controller = new AbortController();
    const { signal } = controller;
    const returning = setup === 'resume';
    const started = Date.now();
    const clock = performance.now();
    let last = started;
    let tick = clock;
    let timer: number;
    let countdown: number;
    let limit = 120000;
    const remaining = () =>
      limit - Math.max(Date.now() - started, performance.now() - clock);
    function updateTime() {
      if (signal.aborted) return;
      const ms = remaining();
      if (ms <= 0) return stop('lost');
      const secondsLeft = Math.ceil(ms / 1000);
      setSeconds(secondsLeft);
      countdown = window.setTimeout(updateTime, ms - (secondsLeft - 1) * 1000);
    }
    let grant: typeof allow;
    let checking = false;
    let recognized = false;
    let canRemember = false;
    const packet = (action: string) => ({ op: 'tvLink', id, action });
    // Recheck the setup window and heartbeat even after a sleeping tab wakes.
    const expired = () =>
      document.hidden ||
      !!container.current?.closest('details:not([open])') ||
      remaining() <= 0 ||
      Date.now() - last >= 8000 ||
      performance.now() - tick >= 8000;

    function stop(reason: 'off' | 'lost' = 'off', approved = false) {
      if (signal.aborted) return;
      controller.abort();
      clearTimeout(timer);
      clearTimeout(countdown);
      setSeconds(0);
      active.current = null;
      setCode('');
      setAddress('');
      // Retain only the interface from a successful manual start in this panel.
      // Home checks it again against the current network on every fresh start.
      setRetryHost(reason === 'lost' ? openedHost : '');
      setRemember(false);
      if (reason === 'lost' && setup === 'forget') setPhase('forgetFailed');
      else if (reason === 'lost' && (host || returning) && remaining() <= 0)
        setPhase('expired');
      else if (reason === 'lost' && returning) setPhase('returnFailed');
      else setPhase(reason);
      if ((host || returning) && !approved)
        closing.current = contactRequest(
          token,
          packet('stop'),
          AbortSignal.timeout(3000),
        ).catch(() => {});
    }
    async function step(
      action: Setup | 'sync' | 'approve',
      value?: string,
      save = false,
    ) {
      if (signal.aborted) return;
      if (expired()) return stop('lost');
      const sent = Date.now();
      const when = performance.now();
      try {
        const reply = await contactRequest<{
          hosts?: string[];
          saved?: boolean;
          address?: string;
          remainingMs?: number;
          state?: string;
          remember?: boolean;
        }>(
          token,
          action === 'hosts' || action === 'forget'
            ? { op: 'tvLink', action }
            : {
                ...packet(action),
                ...(action === 'start' && { host }),
                ...(action === 'approve' &&
                  !returning && {
                    code: value,
                    ...(save && { remember: true }),
                  }),
              },
          AbortSignal.any([signal, AbortSignal.timeout(5000)]),
        );
        if (signal.aborted || checking !== (action === 'approve')) return;
        if (
          expired() ||
          Date.now() - sent >= 5000 ||
          performance.now() - when >= 5000
        )
          throw Error();
        last = sent;
        tick = when;
        if (action === 'hosts') {
          if (
            !Array.isArray(reply.hosts) ||
            reply.hosts.some((host) => typeof host !== 'string' || !host) ||
            (!reply.hosts.length && reply.saved !== true)
          )
            throw Error();
          stop();
          setPhase({
            hosts: reply.hosts,
            recent: reply.saved === true ? 'saved' : undefined,
          });
          return;
        }
        if (action === 'forget') {
          if (!network || reply.state !== 'forgotten') throw Error();
          stop();
          setPhase({ hosts: network.hosts, recent: 'forgotten' });
          return;
        }
        if (action === 'approve') {
          if (!grant || reply.state !== 'approved') throw Error();
          stop('off', true);
          grant(id);
          return;
        }
        if (action === 'start' || action === 'resume') {
          // Count from the request, conservatively including the round trip.
          // Polls and receiving the eight digits never restart the timer.
          const budget = reply.remainingMs;
          if (
            typeof budget !== 'number' ||
            !Number.isSafeInteger(budget) ||
            budget < 0
          )
            throw Error();
          limit = Math.min(limit, budget);
          updateTime();
          if (signal.aborted) return;
        }
        if (action === 'start') {
          if (typeof reply.address !== 'string' || !reply.address)
            throw Error();
          openedHost = host ?? '';
          setAddress(reply.address);
          setPhase('waiting');
        } else if (action === 'resume') {
          if (reply.state !== 'waiting') throw Error();
          setPhase('resuming');
        } else if (reply.state === (returning ? 'returning' : 'compare')) {
          recognized = true;
          canRemember = !returning && reply.remember === true;
          setRemember(canRemember);
          setPhase(returning ? 'returning' : 'compare');
        } else if (recognized || reply.state !== 'waiting') throw Error();
        timer = window.setTimeout(() => void step('sync'), 600);
      } catch {
        if (checking === (action === 'approve')) stop('lost');
      }
    }
    active.current = {
      cancel: () => stop(),
      approve: (value, save, request) => {
        if (checking || !recognized || (save && !canRemember)) return;
        if (returning ? value !== undefined : !/^\d{8}$/.test(value ?? ''))
          return;
        // Bind the current live call at the click, never at address entry
        // or when a delayed response happens to arrive.
        grant = request ?? (groupCall ? currentGrant.current : allow);
        if (!grant) return;
        checking = true;
        clearTimeout(timer);
        setPhase('checking');
        void step('approve', value, save);
      },
    };
    setPhase(setup === 'forget' ? 'forgetting' : 'opening');
    // A retry can be faster than the previous listener's shutdown.
    if (closing.current) void closing.current.then(() => step(setup));
    else void step(setup);
  }
  if (
    phase === 'off' ||
    phase === 'lost' ||
    phase === 'expired' ||
    phase === 'forgetFailed' ||
    phase === 'returnFailed'
  )
    return (
      <>
        {phase === 'expired' && (
          <p role="status">
            TV setup timed out. Start again here. If the address matches, enter
            just the new number after the colon on your TV. Check the new eight
            digits.
          </p>
        )}
        {phase === 'lost' && (
          <p role="status">
            Couldn’t link this TV. Check both devices are on the same private
            network and try again.
          </p>
        )}
        {phase === 'forgetFailed' && (
          <p role="status">
            Couldn’t confirm whether this computer forgot the TV. Reopen TV
            setup to check.
          </p>
        )}
        {phase === 'returnFailed' && (
          <p role="status">
            Couldn’t reconnect to the TV. Link it again using the address and
            eight digits.
          </p>
        )}
        {retryHost && (
          <div ref={container}>
            <button type="button" onClick={() => begin('start', retryHost)}>
              Restart TV setup on {retryHost}
            </button>
          </div>
        )}
        {children}
        <button type="button" onClick={() => begin('hosts')}>
          {allow ? 'Use a Crux Garden TV' : 'Set up TV before call'}
        </button>
      </>
    );
  return (
    <div ref={container}>
      <p>
        {purpose}{' '}
        {groupCall
          ? 'Sound and video stay on this computer unless you approve group playback separately.'
          : 'Sound and video stay here unless you approve playback separately.'}
      </p>
      {!allow && (
        <p role="status">
          Allow controls once the group call connects. Keep this page visible.
        </p>
      )}
      {network && (
        <>
          {network.recent === 'saved' && (
            <>
              <p>
                You can try once within 30 minutes of pairing. The shortcut
                expires after the attempt, even if the connection fails.
              </p>
              <button type="button" onClick={() => begin('resume')}>
                Use recent TV
              </button>
              <button type="button" onClick={() => begin('forget')}>
                Forget TV
              </button>
              <p>Forgetting removes the shortcut only on this computer.</p>
            </>
          )}
          {network.recent === 'forgotten' && (
            <p role="status">TV forgotten on this computer.</p>
          )}
          {network.hosts.length > 0 && (
            <p>
              Choose this computer’s address on your home network. Home will
              listen for one TV for two minutes.
            </p>
          )}
          {network.hosts.map((host) => (
            <button
              type="button"
              key={host}
              onClick={() => begin('start', host)}
            >
              {host}
            </button>
          ))}
        </>
      )}
      {phase === 'opening' && <p role="status">Preparing connection…</p>}
      {phase === 'forgetting' && <p role="status">Forgetting TV…</p>}
      {seconds > 0 && phase !== 'checking' && (
        <p role="timer" aria-label="TV setup time left" aria-live="off">
          TV setup · {Math.floor(seconds / 60)}:
          {String(seconds % 60).padStart(2, '0')} left
        </p>
      )}
      {phase === 'waiting' && (
        <p role="status">
          On your TV, open Apps → Visit family and enter{' '}
          <strong>{address}</strong>. If the TV offers the same first numbers,
          select them and type the rest. Check the full address before
          connecting.
        </p>
      )}
      {phase === 'resuming' && (
        <p role="status">
          On your TV, open Apps → Visit family and choose Use recent computer.
        </p>
      )}
      {phase === 'returning' && (
        <>
          <p role="status">
            Home recognized the recent TV.
            {allow && ' Allow it for this request?'}
          </p>
          {allow && (
            <button type="button" onClick={() => active.current?.approve()}>
              Allow this TV once
            </button>
          )}
        </>
      )}
      {phase === 'compare' && (
        <>
          <label>
            Eight digits on your TV
            <input
              type="text"
              inputMode="numeric"
              autoComplete="off"
              maxLength={8}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            />
          </label>
          {allow && (
            <button
              type="button"
              disabled={code.length !== 8}
              onClick={() => active.current?.approve(code)}
            >
              Allow this TV once
            </button>
          )}
          {allow && remember && (
            <>
              <p>
                Remembering allows this TV now and saves one return for 30
                minutes. Keep Home running on this computer and the TV. You
                still approve each call, microphone and camera separately.
              </p>
              <button
                type="button"
                disabled={code.length !== 8}
                onClick={() => active.current?.approve(code, true)}
              >
                Remember TV for one return
              </button>
            </>
          )}
        </>
      )}
      {requestCall && (phase === 'compare' || phase === 'returning') && (
        <>
          <p>
            {incoming
              ? 'The TV can decline this invitation for your Home or ask you to join.'
              : 'The TV can ask for one direct group call.'}{' '}
            You approve the call here before anyone can use your microphone or
            camera.
          </p>
          <button
            type="button"
            disabled={phase === 'compare' && code.length !== 8}
            onClick={() =>
              active.current?.approve(
                phase === 'compare' ? code : undefined,
                false,
                requestCall,
              )
            }
          >
            {incoming
              ? 'Let TV review this group call'
              : 'Let TV request a group call'}
          </button>
        </>
      )}
      {phase === 'checking' && <p role="status">Checking the TV…</p>}
      <button
        type="button"
        onClick={() => {
          active.current?.cancel();
          setPhase('off');
        }}
      >
        Cancel TV setup
      </button>
    </div>
  );
}
