import { useLayoutEffect, useRef, useState } from 'react';
import type { GroupCalls } from './groupCalls';
import { VisitLink } from './VisitLink';
import { contactRequest } from './VisitContacts';
import { releaseTV } from './waitingTV';

// The LAN remote can only reduce capture on this Home. Never serialize a
// room, participant, track identifier or group call ID into a TV request.
export function GroupTVControls({
  calls,
  token,
  round,
  local,
}: {
  calls: GroupCalls;
  token: string;
  round: symbol;
  local: MediaStream;
}) {
  const [phase, change] = useState<'off' | 'starting' | 'linked' | 'closed'>(
    'off',
  );
  const release = useRef<(() => void) | null>(null);
  const [mic] = local.getAudioTracks();
  const [camera] = local.getVideoTracks();
  useLayoutEffect(
    () => () => release.current?.(),
    [calls, token, round, local, mic, camera],
  );

  function connect(id: string) {
    const current = () =>
      !document.hidden &&
      calls.ownsCapture(round, local) &&
      mic?.readyState === 'live' &&
      mic === local.getAudioTracks()[0] &&
      camera === local.getVideoTracks()[0];
    if (release.current || !current()) return releaseTV(token, id);

    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    const packet = (action: 'start' | 'sync' | 'stop') => ({
      op: 'tvGroup',
      id,
      action,
      video: camera?.readyState === 'live',
      muted: !mic?.enabled,
    });
    function stop() {
      if (signal.aborted) return;
      controller.abort();
      clearTimeout(timer);
      release.current = null;
      change('closed');
      void contactRequest(
        token,
        packet('stop'),
        AbortSignal.timeout(3000),
      ).catch(() => {});
    }
    release.current = stop;
    window.addEventListener('pagehide', stop, { signal });
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) stop();
      },
      { signal },
    );
    change('starting');

    let last = Date.now();
    let tick = performance.now();
    async function step(action: 'start' | 'sync') {
      if (signal.aborted) return;
      const sent = Date.now();
      const clock = performance.now();
      if (!current() || sent - last >= 8000 || clock - tick >= 8000)
        return stop();
      try {
        const { state } = await contactRequest<{ state: string }>(
          token,
          packet(action),
          AbortSignal.any([signal, AbortSignal.timeout(4000)]),
        );
        if (signal.aborted) return;
        if (
          !current() ||
          Date.now() - sent >= 4000 ||
          performance.now() - clock >= 4000
        )
          return stop();
        last = sent;
        tick = clock;
        if (state === 'mute') {
          if (mic?.enabled) calls.toggleMic();
        } else if (state === 'audio') {
          if (camera?.readyState === 'live') calls.stopCamera();
        } else if (state !== 'linked') return stop();
        if (signal.aborted) return;
        change('linked');
        // Report the tracks again after a command, including local changes.
        timer = window.setTimeout(
          () => void step('sync'),
          state === 'linked' ? 400 : 0,
        );
      } catch {
        stop();
      }
    }
    void step('start');
  }

  if (phase === 'linked' || phase === 'starting')
    return (
      <>
        <p role="status">
          {phase === 'linked'
            ? 'TV linked for this group call.'
            : 'Connecting to the TV…'}
        </p>
        <button type="button" onClick={() => release.current?.()}>
          Disconnect TV
        </button>
        <p>Disconnecting leaves the group call running.</p>
      </>
    );
  return (
    <>
      {phase === 'closed' && (
        <p role="status">TV disconnected. Your group call continues here.</p>
      )}
      <VisitLink
        token={token}
        groupCall={round}
        allow={connect}
        purpose="This TV can mute your microphone or turn off your camera for this group call."
      />
    </>
  );
}
