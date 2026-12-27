import { GroupTVLink } from './GroupTVVisit';
import { useContext, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { canSendPlayback } from './visitPlayback';
import { receiveMicrophone } from './visitMicrophone';
import { receiveCamera } from './visitCamera';
import { sendGroupPlayback } from './groupPlayback';
import type { CallView, GroupCalls } from './groupCalls';
import { VisitLink } from './VisitLink';
import { contactRequest } from './VisitContacts';
import { useCallRequest } from './HomeCallRequest';
import { releaseTV, type WaitingTV } from './waitingTV';

type Device = 'off' | 'requested' | 'switching' | 'live' | { code: string };

// The LAN remote cannot start capture on this Home. Never serialize a
// room, participant, track identifier or group call ID into a TV request.
export function GroupTVControls({
  calls,
  token,
  view,
  seat,
  size,
  setOnTV,
}: {
  calls: GroupCalls;
  token: string;
  view?: CallView;
  seat: number;
  size: number;
  setOnTV: (round?: symbol) => void;
}) {
  const waiting = useContext(GroupTVLink);
  const round = view?.round;
  const local = view?.phase === 'live' ? view.local : undefined;
  const remote = view?.remote;
  const cameraOff = view?.cameraOff;
  const [phase, change] = useState<'off' | 'starting' | 'linked' | 'closed'>(
    'off',
  );
  const [playback, setPlayback] = useState<
    'off' | 'requested' | 'starting' | 'playing'
  >('off');
  const [input, setInput] = useState<Device>('off');
  const [picture, setPicture] = useState<Device>('off');
  const link = useRef<{
    stop: () => void;
    play: () => void;
    allowMic: () => void;
    allowCamera: () => void;
    update: () => void;
  } | null>(null);
  const sources = useRef({
    remote: new Map<number, MediaStream>(),
    cameraOff: new Set<number>(),
  });
  useLayoutEffect(() => {
    if (!remote || !cameraOff) return;
    sources.current = { remote, cameraOff };
    link.current?.update();
  }, [remote, cameraOff]);
  const mic = local?.getAudioTracks()[0];
  const camera = local?.getVideoTracks()[0];
  useLayoutEffect(
    () => () => link.current?.stop(),
    [calls, token, round, local, mic, camera, seat, size],
  );

  useLayoutEffect(() => change('off'), [round]);

  const [pending, setPending] = useState<{ round: symbol; hold: WaitingTV }>();
  const request = useCallRequest({
    token,
    group: true,
    incoming:
      view?.phase === 'invite'
        ? view.video
          ? 'incomingBoth'
          : 'incomingAudio'
        : undefined,
    decline() {
      if (round && calls.canRequestTV(round)) calls.end();
    },
    approve(kind, nextId, wait) {
      if (!calls.canRequestTV(round)) return false;
      const joined = round
        ? calls.answer(kind === 'video')
        : calls.invite(kind === 'video');
      if (!joined) return false;
      if (nextId) {
        const hold = wait(
          token,
          nextId,
          () => calls.matches(joined),
          () => setPending((p) => (p?.hold === hold ? undefined : p)),
          'waitingGroup',
        );
        setPending({ round: joined, hold });
      }
      return true;
    },
  });
  const { lease, kind } = request;
  useLayoutEffect(
    () => () => lease.current?.stop(),
    [calls, token, round, view?.phase, lease],
  );
  useLayoutEffect(() => {
    if (pending && pending.round !== round) pending.hold.stop();
    return () => pending?.hold.stop();
  }, [pending, calls, token, round]);

  function connect(id: string) {
    if (view?.phase !== 'live' || !view.local) return releaseTV(token, id);
    const { round, local, remote } = view;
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
    let cameraRequested = false;
    let lens: ReturnType<typeof receiveCamera> | undefined;
    let cameraTimer: number | undefined;
    let cameraApprovedAt: number | undefined;
    const video = () =>
      !sources.current.cameraOff.has(seat) &&
      (lens?.track ?? camera)?.readyState === 'live';
    function releasePicture() {
      clearTimeout(cameraTimer);
      cameraRequested = false;
      lens?.stop();
      lens = undefined;
      setPicture('off');
    }
    let last = Date.now();
    let tick = performance.now();
    const fresh = () =>
      current() && Date.now() - last < 8000 && performance.now() - tick < 8000;
    const packet = (action: 'start' | 'sync' | 'stop') => ({
      op: 'tvGroup',
      id,
      action,
      video: video(),
      muted: !mic?.enabled,
    });
    function stop() {
      if (signal.aborted) return;
      controller.abort();
      clearTimeout(timer);
      clearTimeout(watchdog);
      clearTimeout(micTimer);
      voice?.stop();
      releasePicture();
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
    // Keep the new source black until every peer is switched. The TV
    // previews locally and sends nothing until someone there shares it.
    async function allowCamera() {
      if (!cameraRequested || !playing || lens || !video() || signal.aborted)
        return;
      if (!fresh()) return stop();
      cameraRequested = false;
      setPicture('switching');
      cameraTimer = window.setTimeout(stop, 8000);
      let source: ReturnType<typeof receiveCamera> | undefined;
      try {
        source = lens = receiveCamera();
        if (
          !(await calls.useTVCamera(round, local, source.track, signal)) ||
          !fresh() ||
          camera?.readyState !== 'ended'
        ) {
          if (lens === source) stop();
          return;
        }
        if (source !== lens || !video() || signal.aborted) return;
        source.clear();
        const grant = await contactRequest<{ state: string; code?: string }>(
          token,
          { op: 'tvGroupPlayback', id, action: 'allowCamera' },
          AbortSignal.any([signal, AbortSignal.timeout(1400)]),
        );
        if (source !== lens || !video() || signal.aborted) return;
        if (
          !fresh() ||
          grant.state !== 'compareCamera' ||
          typeof grant.code !== 'string' ||
          !/^[0-9]{8}$/.test(grant.code)
        )
          return stop();
        cameraApprovedAt = performance.now();
        clearTimeout(cameraTimer);
        cameraTimer = window.setTimeout(stop, 45000);
        setPicture({ code: grant.code });
      } catch {
        if (lens === source) stop();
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
        contactRequest<{
          state: string;
          voice?: string[];
          cameraFrame?: string;
        }>(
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
                if (created >= approvedAt) {
                  clearTimeout(micTimer);
                  micTimer = window.setTimeout(stop, 1500);
                  for (const packet of reply.voice) voice.feed(packet);
                  if (!signal.aborted) setInput('live');
                }
              }
              if (reply.cameraFrame !== undefined && video()) {
                const source = lens;
                if (!source || cameraApprovedAt === undefined) return stop();
                if (created < cameraApprovedAt) return;
                try {
                  await source.feed(reply.cameraFrame, created);
                } catch {
                  // The user can turn off video during JPEG decoding.
                  if (source === lens && video()) stop();
                  return;
                }
                if (source !== lens || !video() || signal.aborted) return;
                clearTimeout(cameraTimer);
                cameraTimer = window.setTimeout(stop, 1500);
                setPicture('live');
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
      allowCamera,
      update() {
        if (!current()) return stop();
        if (!video() && (lens || cameraRequested)) releasePicture();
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
        const { state, watch, requestMic, requestCamera } =
          await contactRequest<{
            state: string;
            watch?: boolean;
            requestMic?: boolean;
            requestCamera?: boolean;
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
          if (video()) calls.stopCamera();
          releasePicture();
        } else if (state !== 'linked') return stop();
        if (signal.aborted) return;
        if (!lens) {
          cameraRequested = playing && video() && requestCamera === true;
          setPicture(cameraRequested ? 'requested' : 'off');
        }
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

  if (waiting && !round && !seat)
    return (
      <>
        <p>
          Let the linked TV request one direct group call. You still approve it
          here.
        </p>
        <button
          type="button"
          onClick={() => {
            if (!calls.canRequestTV(undefined)) return waiting.stop();
            const id = waiting.take();
            if (id) request.start(id);
          }}
        >
          Allow linked TV group request
        </button>
        <button type="button" onClick={waiting.stop}>
          Disconnect TV
        </button>
      </>
    );
  if (pending && pending.round === round)
    return (
      <>
        <p role="status">
          TV is waiting for controls. You can allow it to mute your microphone
          or stop your camera once everyone connects. Playback stays here unless
          you approve it separately.
        </p>
        {local && (
          <button
            type="button"
            onClick={() => {
              const id = pending.hold.take();
              if (id) connect(id);
            }}
          >
            Allow linked TV controls
          </button>
        )}
        <button type="button" onClick={pending.hold.stop}>
          Disconnect TV
        </button>
      </>
    );
  if (request.phase !== 'idle' && request.phase !== 'lost')
    return (
      <>
        <p role="status">
          {kind
            ? 'The TV requested ' +
              kind +
              '. This direct call shares network addresses with the other Homes and uses this computer’s ' +
              (kind === 'video' ? 'microphone and camera.' : 'microphone only.')
            : request.phase === 'confirming'
              ? 'Checking the request…'
              : 'Choose on the TV and approve here within one minute.'}
        </p>
        {kind && (
          <label>
            <input
              type="checkbox"
              checked={request.keep}
              onChange={(e) => request.setKeep(e.target.checked)}
            />
            Keep this TV linked for this call
          </label>
        )}
        <button type="button" onClick={() => lease.current?.stop()}>
          Cancel request
        </button>
        {kind && (
          <button
            type="button"
            onClick={() => lease.current?.confirm(kind, request.keep)}
          >
            {round ? 'Join group with ' : 'Invite group with '}
            {kind}
          </button>
        )}
      </>
    );
  if (phase === 'linked' || phase === 'starting')
    return (
      <>
        <p role="status">
          {phase === 'linked'
            ? 'TV linked for this group call.'
            : 'Connecting to the TV…'}
        </p>
        {view?.service && (
          <p>
            If you share the TV microphone or camera, the family service
            operator can hear or see the room.
          </p>
        )}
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
        {picture === 'requested' && (
          <>
            <p>
              The TV wants to share its camera with everyone in this call. This
              computer’s camera will turn off for the rest of the call.
            </p>
            <button type="button" onClick={() => link.current?.allowCamera()}>
              Allow TV camera once
            </button>
          </>
        )}
        {picture !== 'off' && picture !== 'requested' && (
          <p role="status">
            {picture === 'live' ? (
              'TV camera live.'
            ) : picture === 'switching' ? (
              'Switching cameras…'
            ) : (
              <>
                Check these digits on the TV before sharing its camera.{' '}
                <strong>{picture.code}</strong>
              </>
            )}
          </p>
        )}
        <button type="button" onClick={() => link.current?.stop()}>
          {picture !== 'off' && picture !== 'requested'
            ? 'Stop TV sharing and disconnect'
            : input !== 'off' && input !== 'requested'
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
      {request.phase === 'lost' && (
        <p role="status">TV request closed. You can still call here.</p>
      )}
      <VisitLink
        token={token}
        incoming={!!round}
        requestCall={
          calls.canRequestTV(round)
            ? (id) => {
                if (!calls.canRequestTV(round)) return releaseTV(token, id);
                request.start(id);
              }
            : undefined
        }
        groupCall={round ?? 'preparing'}
        allow={local ? connect : undefined}
        purpose="This TV can mute your microphone or turn off your camera for this group call."
      />
    </>
  );
}
