import { useLayoutEffect, useRef, useState } from 'react';
import { releaseTV, waitForTV, type WaitingTV } from './waitingTV';
import { VisitLink } from './VisitLink';
import { contactRequest } from './VisitContacts';

type Kind = 'audio' | 'video';
type Incoming = 'incomingAudio' | 'incomingVideo' | 'incomingBoth';
type Phase = 'idle' | 'starting' | 'linked' | Kind | 'confirming' | 'lost';

// The app may suggest a call on this saved visit. Only a fresh choice on
// the private screen may ring or answer. No media is acquired here.
type RequestProps = {
  token: string;
  waiting?: WaitingTV;
  approve: (
    kind: Kind,
    nextId: string | undefined,
    startWaiting: typeof waitForTV,
  ) => boolean;
  incoming?: Incoming;
  decline: () => void;
};

export function useCallRequest({
  token,
  approve,
  incoming,
  decline,
  group,
}: RequestProps & { group?: boolean }) {
  const [tv, setTV] = useState(false);
  const [keep, setKeep] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  const lease = useRef<{
    stop: () => void;
    confirm: (kind: Kind, keep: boolean) => void;
  } | null>(null);
  useLayoutEffect(() => {
    const leave = () => lease.current?.stop();
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      leave();
    };
  }, [token]);

  function start(linked?: string) {
    if (lease.current || (group && document.hidden)) {
      if (linked) releaseTV(token, linked);
      return;
    }
    setTV(!!linked);
    setKeep(false);
    const id = linked || crypto.randomUUID().replaceAll('-', '');
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    const startTime = performance.now();
    const deadline = Date.now() + 60000;
    const expired = () =>
      Date.now() >= deadline || performance.now() - startTime >= 60000;
    const packet = (action: string) => ({
      op: group ? 'tvGroupRequest' : linked ? 'tvRequest' : 'callRequest',
      id,
      action,
    });
    function stop(next: Phase = 'idle', retired = false) {
      if (signal.aborted) return;
      controller.abort();
      window.clearTimeout(timer);
      lease.current = null;
      setPhase(next);
      if (retired) return;
      void contactRequest(
        token,
        packet('stop'),
        AbortSignal.timeout(3000),
      ).catch(() => {});
    }
    if (group)
      document.addEventListener(
        'visibilitychange',
        () => {
          if (document.hidden) stop('lost');
        },
        { signal },
      );
    let choice: Kind | undefined;
    let confirming = false;
    async function step(
      action:
        | 'start'
        | Incoming
        | 'sync'
        | 'confirmAudio'
        | 'confirmVideo'
        | 'keepAudio'
        | 'keepVideo',
    ) {
      const keeping = action === 'keepAudio' || action === 'keepVideo';
      const approval =
        keeping || action === 'confirmAudio' || action === 'confirmVideo';
      if (signal.aborted) return;
      if (expired()) return stop('lost');
      const sent = performance.now();
      let unclaimed: string | undefined;
      try {
        // Let a sent keep request report its new ID even after cancellation
        // so the waiting link can be revoked without starting a call.
        const timeout = AbortSignal.timeout(4000);
        const { state, nextId } = await contactRequest<{
          state: string;
          nextId?: string;
        }>(
          token,
          packet(action),
          keeping ? timeout : AbortSignal.any([signal, timeout]),
        );
        if (keeping) {
          if (
            typeof nextId !== 'string' ||
            !/^[0-9a-f]{32}$/.test(nextId) ||
            nextId === id
          )
            throw Error();
          unclaimed = nextId;
        }
        // A poll can finish while the owner consumes the grant.
        if (signal.aborted || confirming !== approval) return;
        if (expired() || performance.now() - sent >= 4000) throw Error();
        if (approval) {
          if (!choice || state !== 'confirmed' || (keeping && document.hidden))
            throw Error();
          stop('idle', keeping);
          if (approve(choice, unclaimed, waitForTV)) unclaimed = undefined;
          return;
        }
        if (incoming && state === 'declined' && !choice) {
          stop();
          decline();
          return;
        }
        const kind =
          state === 'requestAudio'
            ? 'audio'
            : state === 'requestVideo'
              ? 'video'
              : undefined;
        if ((!kind && state !== 'linked') || (choice && choice !== kind))
          throw Error();
        choice = kind;
        setPhase(kind ?? 'linked');
        timer = window.setTimeout(() => void step('sync'), 400);
      } catch {
        if (confirming === approval) stop('lost');
      } finally {
        if (unclaimed) releaseTV(token, unclaimed);
      }
    }
    lease.current = {
      stop,
      confirm(kind, keep) {
        if (signal.aborted || confirming || kind !== choice) return;
        confirming = true;
        window.clearTimeout(timer);
        setPhase('confirming');
        if (linked && keep) {
          if (document.hidden) return stop('lost');
          document.addEventListener(
            'visibilitychange',
            () => {
              if (document.hidden) stop('lost');
            },
            { signal },
          );
          void step(kind === 'audio' ? 'keepAudio' : 'keepVideo');
        } else void step(kind === 'audio' ? 'confirmAudio' : 'confirmVideo');
      },
    };
    setPhase('starting');
    void step(incoming ?? 'start');
  }

  const kind = phase === 'audio' || phase === 'video' ? phase : undefined;
  return { tv, keep, setKeep, phase, lease, kind, start };
}

export function HomeCallRequest(props: RequestProps) {
  const { token, waiting, incoming } = props;
  const details = useRef<HTMLDetailsElement>(null);
  const { tv, keep, setKeep, phase, lease, kind, start } =
    useCallRequest(props);
  const request = (
    <details
      ref={details}
      hidden={!!waiting}
      onToggle={(event) => {
        if (!event.currentTarget.open) lease.current?.stop();
      }}
    >
      <summary>{incoming ? 'Review in Home' : 'Call from Home'}</summary>
      {phase === 'idle' || phase === 'lost' ? (
        <>
          {phase === 'lost' && (
            <p role="status">
              {incoming
                ? 'Home controls disconnected. You can still answer here.'
                : 'Request closed. No call was placed.'}
            </p>
          )}
          <p>
            {incoming
              ? 'Let the Home app on this computer decline this call or ask you to answer. Only you can start the microphone or camera.'
              : 'Choose audio or video in the Home app on this computer. You have one minute to approve the call here.'}
          </p>
          <VisitLink
            token={token}
            allow={start}
            purpose={
              incoming
                ? 'This TV can decline this invitation or ask you to answer. You still approve the microphone or camera here.'
                : 'This TV can ask for one audio or video call. You still approve it here.'
            }
          >
            <button type="button" onClick={() => start()}>
              {incoming ? 'Allow Home to review' : 'Allow one call request'}
            </button>
          </VisitLink>
        </>
      ) : (
        <>
          <p role="status">
            {kind
              ? incoming
                ? kind === 'audio'
                  ? 'Home asks you to answer with your microphone only.'
                  : 'Home asks you to answer with your microphone and camera.'
                : kind === 'audio'
                  ? 'Home requests an audio call. If they answer, you’ll use your microphone.'
                  : 'Home requests a video call. If they answer, you’ll use your microphone and camera.'
              : phase === 'starting'
                ? 'Connecting to Home…'
                : phase === 'confirming'
                  ? 'Checking the request…'
                  : tv
                    ? 'Use your TV remote to choose. Sound and video stay here.'
                    : incoming
                      ? 'Open Apps → Visit family in Home to review the call.'
                      : 'Open Apps → Visit family in Home to choose audio or video.'}
          </p>
          {tv && kind && (
            <label>
              <input
                type="checkbox"
                checked={keep}
                onChange={(event) => setKeep(event.target.checked)}
              />
              Keep this TV linked for this call
            </label>
          )}
          <button type="button" onClick={() => lease.current?.stop()}>
            {incoming ? 'Stop review' : 'Cancel request'}
          </button>
          {kind && (
            <button
              type="button"
              key={kind}
              onClick={() => lease.current?.confirm(kind, keep)}
            >
              {incoming
                ? kind === 'audio'
                  ? 'Approve audio answer'
                  : 'Approve video answer'
                : kind === 'audio'
                  ? 'Start audio call'
                  : 'Start video call'}
            </button>
          )}
        </>
      )}
    </details>
  );
  return (
    <>
      {waiting && !incoming && (
        <div>
          <p>
            Let the linked TV request one call. You still approve the call here.
          </p>
          <button
            type="button"
            onClick={() => {
              if (lease.current || !details.current) return;
              const id = waiting.take();
              if (!id) return;
              details.current.open = true;
              start(id);
            }}
          >
            Allow linked TV call request
          </button>
          <button type="button" onClick={waiting.stop}>
            Disconnect TV
          </button>
        </div>
      )}
      {request}
    </>
  );
}
