import { useLayoutEffect, useRef, useState } from 'react';
import { contactRequest } from './VisitContacts';

// Mounted for a single connected attempt on the owner's private screen.
// An old response can neither affect a later call nor enable capture.
export function HomeCallControls({
  token,
  mic,
  video,
  apply,
}: {
  token: string;
  mic: MediaStreamTrack;
  video: () => boolean;
  apply: (action: 'mute' | 'audio' | 'end') => void;
}) {
  const [phase, setPhase] = useState<'off' | 'starting' | 'linked' | 'lost'>(
    'off',
  );
  const release = useRef<(() => void) | null>(null);
  useLayoutEffect(() => () => release.current?.(), [token, mic]);

  function connect() {
    if (release.current || mic.readyState !== 'live') return;
    const id = crypto.randomUUID().replaceAll('-', '');
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    const packet = (action: string) => ({
      op: 'callDisplay',
      action,
      id,
      muted: !mic.enabled,
      video: video(),
    });
    function close() {
      if (signal.aborted) return;
      controller.abort();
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
        const { state } = await contactRequest<{ state: string }>(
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

  return (
    <details>
      <summary>
        {phase === 'linked' ? 'Home app controls on' : 'Home app controls'}
      </summary>
      <p>
        {phase === 'linked'
          ? 'Open Apps → Visit family in Home. Your call stays here.'
          : video()
            ? 'Let the Home app mute your microphone, switch both sides to audio or end this call. Only you can unmute.'
            : 'Let the Home app on this computer mute your microphone or end this call. Only you can unmute.'}
      </p>
      {phase === 'lost' && (
        <p role="status">
          Home controls disconnected. Your call continues here.
        </p>
      )}
      {phase === 'off' || phase === 'lost' ? (
        <button type="button" onClick={connect}>
          Allow Home controls
        </button>
      ) : (
        <button
          type="button"
          onClick={() => {
            release.current?.();
            setPhase('off');
          }}
        >
          Disconnect Home controls
        </button>
      )}
    </details>
  );
}
