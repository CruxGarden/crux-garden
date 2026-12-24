import { useLayoutEffect, useRef, useState } from 'react';
import { canSendPlayback, sendPlayback } from './visitPlayback';
import { VisitLink } from './VisitLink';
import { contactRequest } from './VisitContacts';

// Mounted for a single connected attempt on the owner's private screen.
// An old response can neither affect a later call nor enable capture.
export function HomeCallControls({
  token,
  mic,
  remote,
  setOnTV,
  video,
  apply,
}: {
  token: string;
  mic: MediaStreamTrack;
  remote: MediaStream;
  setOnTV: (playing: boolean) => void;
  video: () => boolean;
  apply: (action: 'mute' | 'audio' | 'end') => void;
}) {
  const [tv, setTV] = useState(false);
  const [phase, setPhase] = useState<'off' | 'starting' | 'linked' | 'lost'>(
    'off',
  );
  const [asked, setAsked] = useState(false);
  const [sending, setSending] = useState(false);
  const begin = useRef<(() => void) | null>(null);
  const release = useRef<(() => void) | null>(null);
  useLayoutEffect(() => () => release.current?.(), [token, mic]);

  // Switching to audio replaces the incoming stream. Never let the
  // original picture survive a downgrade or a subsequent call.
  useLayoutEffect(() => {
    if (begin.current || sending) {
      release.current?.();
      setPhase('off');
    }
  }, [remote]);

  function connect(linked?: string) {
    if (release.current || mic.readyState !== 'live') return;
    setTV(!!linked);
    const id = linked || crypto.randomUUID().replaceAll('-', '');
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    let stop: (() => void) | undefined;
    let watchdog: number | undefined;
    function lost() {
      if (signal.aborted) return;
      close();
      setPhase('lost');
    }
    // Playback is separate from the TV's permission to operate controls.
    // Only send the incoming call. No local tracks, files or screen capture.
    if (linked)
      begin.current = () => {
        if (signal.aborted || stop || document.hidden) return;
        begin.current = null;
        setSending(true);
        document.addEventListener(
          'visibilitychange',
          () => {
            if (document.hidden) lost();
          },
          { signal },
        );
        function expectAudio() {
          window.clearTimeout(watchdog);
          watchdog = window.setTimeout(lost, 2500);
        }
        expectAudio();
        const post = (action: string, data?: string) =>
          contactRequest<{ state: string }>(
            token,
            { op: 'tvPlayback', id, action, data },
            AbortSignal.any([signal, AbortSignal.timeout(1400)]),
          );
        const ready = post('start').then(({ state }) => {
          if (state !== 'ready') throw Error();
        });
        void ready.catch(lost);
        stop = sendPlayback(
          remote,
          async (frame) => {
            const created = performance.now();
            await ready;
            if (
              signal.aborted ||
              (performance.now() - created > 150 && !('clear' in frame))
            )
              return;
            const reply =
              'audio' in frame
                ? await post('audio', frame.audio)
                : 'video' in frame
                  ? await post('video', frame.video)
                  : await post('clear');
            if (reply.state === 'skipped') return;
            if (reply.state !== 'sent') throw Error();
            if (!signal.aborted && 'audio' in frame) {
              setOnTV(true);
              expectAudio();
            }
          },
          lost,
        );
      };
    const packet = (action: string) => ({
      op: linked ? 'tvControl' : 'callDisplay',
      action,
      id,
      muted: !mic.enabled,
      video: video(),
    });
    function close() {
      if (signal.aborted) return;
      controller.abort();
      begin.current = null;
      stop?.();
      window.clearTimeout(watchdog);
      setOnTV(false);
      setSending(false);
      setAsked(false);
      window.clearTimeout(timer);
      release.current = null;
      void contactRequest(
        token,
        packet('stop'),
        AbortSignal.timeout(3000),
      ).catch(() => {});
    }
    release.current = close;
    setPhase('starting');
    async function step(action: 'start' | 'sync') {
      if (signal.aborted) return;
      const sent = Date.now();
      try {
        const { state, watch } = await contactRequest<{
          state: string;
          watch?: boolean;
        }>(
          token,
          packet(action),
          AbortSignal.any([signal, AbortSignal.timeout(4000)]),
        );
        if (signal.aborted) return;
        if (Date.now() - sent > 4000 || mic.readyState !== 'live')
          throw Error();
        if (state === 'end') {
          close();
          apply('end');
          return;
        }
        if (state === 'mute' || state === 'audio') apply(state);
        else if (state !== 'linked') throw Error();
        if (linked && watch) setAsked(true);
        setPhase('linked');
        // Acknowledge only the observed track state, never a requested state.
        timer = window.setTimeout(
          () => void step('sync'),
          state === 'linked' ? 400 : 0,
        );
      } catch {
        if (signal.aborted) return;
        close();
        setPhase('lost');
      }
    }
    void step('start');
  }

  function disconnect() {
    release.current?.();
    setPhase('off');
  }

  return (
    <>
      {sending && (
        <button type="button" onClick={disconnect}>
          Stop TV playback
        </button>
      )}
      <details>
        <summary>
          {phase === 'linked' ? 'Home app controls on' : 'Home app controls'}
        </summary>
        <p>
          {phase === 'linked'
            ? tv
              ? sending
                ? 'Playing on the TV. Your microphone and camera stay here. Keep this page visible.'
                : 'TV controls are on. Use the remote to select “Play on this TV”, then approve here.'
              : 'Open Apps → Visit family in Home. Your call stays here.'
            : video()
              ? 'Let the Home app mute your microphone, switch both sides to audio or end this call. Only you can unmute.'
              : 'Let the Home app on this computer mute your microphone or end this call. Only you can unmute.'}
        </p>
        {phase === 'linked' &&
          tv &&
          asked &&
          !sending &&
          (canSendPlayback() ? (
            <>
              <p>
                Anyone near this TV will be able to{' '}
                {remote.getVideoTracks().length ? 'see and hear' : 'hear'} the
                other person.
              </p>
              <button type="button" onClick={() => begin.current?.()}>
                Play call on TV
              </button>
            </>
          ) : (
            <p>
              Playback on a separate TV requires a compatible Chromium browser.
            </p>
          ))}
        {phase === 'lost' && (
          <p role="status">
            Home controls disconnected. Your call continues here.
          </p>
        )}
        {phase === 'off' || phase === 'lost' ? (
          <>
            <VisitLink
              token={token}
              allow={connect}
              purpose="This TV can mute you, turn off video or end this call. Only you can unmute."
            >
              <button type="button" onClick={() => connect()}>
                Allow Home controls
              </button>
            </VisitLink>
          </>
        ) : (
          !sending && (
            <button type="button" onClick={disconnect}>
              Disconnect Home controls
            </button>
          )
        )}
      </details>
    </>
  );
}
