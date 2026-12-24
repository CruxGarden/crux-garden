import { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { canSendPlayback } from './visitPlayback';
import { receiveMicrophone } from './visitMicrophone';
import { sendGroupPlayback } from './groupPlayback';
import type { GroupCalls } from './groupCalls';
import { VisitLink } from './VisitLink';
import { contactRequest } from './VisitContacts';
import { releaseTV } from './waitingTV';

// The LAN remote cannot start capture on this Home. Never serialize a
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
  const [input, setInput] = useState<
    'off' | 'requested' | 'switching' | 'live' | { code: string }
  >('off');
  const link = useRef<{
    stop: () => void;
    play: () => void;
    allowMic: () => void;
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
    let playing = false;
    let micRequested = false;
    let voice: ReturnType<typeof receiveMicrophone> | undefined;
    let micTimer: number | undefined;
    let switched = false;
    let approvedAt: number | undefined;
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
      clearTimeout(micTimer);
      voice?.stop();
      setInput('off');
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
    // Create the return track in the approval click. It can carry only
    // silence until every sender switches and the TV confirms the digits.
    async function allowMic() {
      if (!micRequested || !playing || voice || signal.aborted) return;
      if (!fresh()) return stop();
      setInput('switching');
      micTimer = window.setTimeout(stop, 8000);
      try {
        voice = receiveMicrophone(stop);
        voice.track.addEventListener('ended', stop, { signal });
        if (
          !(await calls.useTVMic(round, local, voice.track, signal)) ||
          !fresh() ||
          mic?.enabled !== false
        )
          return stop();
        switched = true;
      } catch {
        stop();
      }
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
        contactRequest<{ state: string; voice?: string[] }>(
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
              playing = true;
              setPlayback('playing');
              expectAudio();
              if (reply.voice !== undefined) {
                if (
                  !voice ||
                  approvedAt === undefined ||
                  mic?.enabled !== false ||
                  !Array.isArray(reply.voice) ||
                  !reply.voice.length ||
                  reply.voice.length > 3 ||
                  performance.now() - created > 250
                )
                  return stop();
                if (created < approvedAt) return;
                clearTimeout(micTimer);
                micTimer = window.setTimeout(stop, 1500);
                for (const packet of reply.voice) voice.feed(packet);
                if (!signal.aborted) setInput('live');
              }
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
      allowMic,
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
        const sentState = packet(action);
        const { state, watch, requestMic } = await contactRequest<{
          state: string;
          watch?: boolean;
          requestMic?: boolean;
        }>(
          token,
          sentState,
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
          if (voice) return stop();
          if (mic?.enabled) calls.toggleMic();
        } else if (state === 'audio') {
          if (camera?.readyState === 'live') calls.stopCamera();
        } else if (state !== 'linked') return stop();
        if (signal.aborted) return;
        // Serialize the grant with polling. A sync sent before the click
        // must never count as acknowledgement of the computer mute.
        if (!voice) {
          micRequested = playing && requestMic === true;
          setInput(micRequested ? 'requested' : 'off');
        } else if (mic?.enabled !== false) return stop();
        else if (
          switched &&
          approvedAt === undefined &&
          sentState.muted &&
          requestMic &&
          state === 'linked'
        ) {
          const grant = await contactRequest<{ state: string; code?: string }>(
            token,
            { op: 'tvGroupPlayback', id, action: 'allowMic' },
            AbortSignal.any([signal, AbortSignal.timeout(1400)]),
          );
          if (signal.aborted) return;
          if (
            !fresh() ||
            mic?.enabled !== false ||
            grant.state !== 'compareMic' ||
            typeof grant.code !== 'string' ||
            !/^[0-9]{8}$/.test(grant.code)
          )
            return stop();
          approvedAt = performance.now();
          clearTimeout(micTimer);
          micTimer = window.setTimeout(stop, 45000);
          setInput({ code: grant.code });
        }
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
          </>
        )}
        {input === 'requested' && (
          <>
            <p>
              The TV wants to use its microphone for everyone in this call. Use
              headphones on the TV to prevent echo. This computer’s microphone
              will stay muted until you unmute it.
            </p>
            <button type="button" onClick={() => link.current?.allowMic()}>
              Allow TV mic once
            </button>
          </>
        )}
        {input !== 'off' && input !== 'requested' && (
          <>
            <p role="status">
              {input === 'live' ? (
                'TV microphone live.'
              ) : input === 'switching' ? (
                'Switching microphones…'
              ) : (
                <>
                  Check these digits on the TV before turning on its mic.{' '}
                  <strong>{input.code}</strong>
                </>
              )}
            </p>
          </>
        )}
        <button type="button" onClick={() => link.current?.stop()}>
          {input !== 'off' && input !== 'requested'
            ? 'Stop TV mic and disconnect'
            : playback === 'starting' || playback === 'playing'
              ? 'Stop TV playback'
              : 'Disconnect TV'}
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
