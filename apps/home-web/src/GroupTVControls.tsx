import { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { canSendPlayback } from './visitPlayback';
import { sendGroupPlayback } from './groupPlayback';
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
  seat,
  size,
  remote,
  cameraOff,
  setOnTV,
}: {
  calls: GroupCalls;
  token: string;
  round: symbol;
  local: MediaStream;
  seat: number;
  size: number;
  remote: Map<number, MediaStream>;
  cameraOff: Set<number>;
  setOnTV: (round?: symbol) => void;
}) {
  const [phase, change] = useState<'off' | 'starting' | 'linked' | 'closed'>(
    'off',
  );
  const [playback, setPlayback] = useState<
    'off' | 'requested' | 'starting' | 'playing'
  >('off');
  const link = useRef<{
    stop: () => void;
    play: () => void;
    update: () => void;
  } | null>(null);
  const sources = useRef({ remote, cameraOff });
  useLayoutEffect(() => {
    sources.current = { remote, cameraOff };
    link.current?.update();
  }, [remote, cameraOff]);
  const [mic] = local.getAudioTracks();
  const [camera] = local.getVideoTracks();
  useLayoutEffect(
    () => () => link.current?.stop(),
    [calls, token, round, local, mic, camera, seat, size],
  );

  function connect(id: string) {
    // A new view may copy the map, but a link is valid only for the
    // same set of remote receivers. A stopped camera stays in its stream.
    const peers = Array.from(remote, ([index, stream]) => ({
      index,
      stream,
      tracks: stream.getTracks(),
    }));
    const current = () =>
      !document.hidden &&
      calls.ownsCapture(round, local) &&
      mic?.readyState === 'live' &&
      mic === local.getAudioTracks()[0] &&
      camera === local.getVideoTracks()[0] &&
      peers.length === size - 1 &&
      sources.current.remote.size === peers.length &&
      peers.every(
        ({ index, stream, tracks }) =>
          Number.isInteger(index) &&
          index >= 0 &&
          index < size &&
          index !== seat &&
          sources.current.remote.get(index) === stream &&
          stream !== local &&
          tracks.length === stream.getTracks().length &&
          tracks.every(
            (track) =>
              track !== mic &&
              track !== camera &&
              stream.getTrackById(track.id) === track,
          ),
      );
    if (link.current || !current()) return releaseTV(token, id);

    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    let watchdog: number | undefined;
    let sender: ReturnType<typeof sendGroupPlayback> | undefined;
    let requested = false;
    let last = Date.now();
    let tick = performance.now();
    const fresh = () =>
      current() && Date.now() - last < 8000 && performance.now() - tick < 8000;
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
      clearTimeout(watchdog);
      link.current = null;
      sender?.stop();
      setOnTV();
      setPlayback('off');
      change('closed');
      void contactRequest(
        token,
        packet('stop'),
        AbortSignal.timeout(3000),
      ).catch(() => {});
    }
    function expectAudio() {
      clearTimeout(watchdog);
      watchdog = window.setTimeout(stop, 2500);
    }
    function play() {
      if (signal.aborted || !requested || sender) return;
      if (!fresh() || !canSendPlayback()) return stop();
      requested = false;
      // Silence every receiver before the TV can play its first sample.
      // Keep the user gesture for the encoder's audio context.
      flushSync(() => {
        setOnTV(round);
        setPlayback('starting');
      });
      if (signal.aborted) return;
      expectAudio();
      const post = (
        action: 'start' | 'audio' | 'video' | 'clear',
        data?: string,
      ) =>
        contactRequest<{ state: string }>(
          token,
          { op: 'tvGroupPlayback', id, action, data },
          AbortSignal.any([signal, AbortSignal.timeout(1400)]),
        );
      const ready = post('start').then(({ state }) => {
        if (state !== 'ready') throw Error();
      });
      void ready.catch(stop);
      try {
        sender = sendGroupPlayback(
          new Map(sources.current.remote),
          sources.current.cameraOff,
          async (frame) => {
            const created = performance.now();
            const off = sources.current.cameraOff;
            await ready;
            if (signal.aborted) return;
            if (!fresh()) return stop();
            // Discard a stale picture queued before a camera went off.
            if ('video' in frame && off !== sources.current.cameraOff) return;
            if (!('clear' in frame) && performance.now() - created > 150)
              return;
            const reply =
              'audio' in frame
                ? await post('audio', frame.audio)
                : 'video' in frame
                  ? await post('video', frame.video)
                  : await post('clear');
            if (signal.aborted) return;
            if (reply.state !== 'sent' || !fresh()) return stop();
            if ('audio' in frame) {
              setPlayback('playing');
              expectAudio();
            }
          },
          stop,
        );
        if (signal.aborted) sender.stop();
      } catch {
        stop();
      }
    }
    link.current = {
      stop,
      play,
      update() {
        if (!current()) return stop();
        sender?.update(sources.current.cameraOff);
      },
    };
    window.addEventListener('pagehide', stop, { signal });
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) stop();
      },
      { signal },
    );
    change('starting');

    async function step(action: 'start' | 'sync') {
      if (signal.aborted) return;
      const sent = Date.now();
      const clock = performance.now();
      if (!fresh()) return stop();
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
        if (
          action === 'sync' &&
          watch === true &&
          !sender &&
          canSendPlayback()
        ) {
          requested = true;
          setPlayback('requested');
        }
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
        {playback === 'requested' && (
          <>
            <p>
              The TV wants to play the group call. Anyone nearby can hear the
              other participants and see their shared video. Call audio will
              move from this computer to the TV.
            </p>
            <button type="button" onClick={() => link.current?.play()}>
              Play group call on TV
            </button>
          </>
        )}
        {(playback === 'starting' || playback === 'playing') && (
          <>
            <p role="status">
              {playback === 'starting'
                ? 'Starting TV playback…'
                : 'Group call playing on TV.'}
            </p>
            <button type="button" onClick={() => link.current?.stop()}>
              Stop TV playback
            </button>
          </>
        )}
        <button type="button" onClick={() => link.current?.stop()}>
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
