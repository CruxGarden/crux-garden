import { useLayoutEffect, useRef, useState } from 'react';
import { receiveCamera } from './visitCamera';
import { receiveMicrophone } from './visitMicrophone';
import { canSendPlayback, sendPlayback } from './visitPlayback';
import type { WaitingTV } from './waitingTV';
import { VisitLink } from './VisitLink';
import { contactRequest } from './VisitContacts';

// Mounted for a single connected attempt on the owner's private screen.
// An old response can neither affect a later call nor enable capture.
export function HomeCallControls({
  token,
  waiting,
  mic,
  remote,
  setOnTV,
  useInput,
  video,
  apply,
}: {
  token: string;
  waiting?: WaitingTV;
  mic: MediaStreamTrack;
  remote: MediaStream;
  setOnTV: (playing: boolean) => void;
  useInput: (
    track: MediaStreamTrack,
    stop: () => void,
  ) => { ready: Promise<void>; restore: () => void };
  video: () => boolean;
  apply: (action: 'mute' | 'audio' | 'end') => void;
}) {
  const details = useRef<HTMLDetailsElement>(null);
  const [tv, setTV] = useState(false);
  const [phase, setPhase] = useState<'off' | 'starting' | 'linked' | 'lost'>(
    'off',
  );
  const [asked, setAsked] = useState(false);
  const [sending, setSending] = useState(false);
  const [requestMic, setRequestMic] = useState(false);
  const [comparison, setComparison] = useState('');
  const [requestCamera, setRequestCamera] = useState(false);
  const [cameraComparison, setCameraComparison] = useState('');
  const allowCamera = useRef<(() => void) | null>(null);
  const allow = useRef<(() => void) | null>(null);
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
    let voice: ReturnType<typeof receiveMicrophone> | undefined;
    let restore: (() => void) | undefined;
    let playing = false;
    let camera: ReturnType<typeof receiveCamera> | undefined;
    let restoreCamera: (() => void) | undefined;
    let cameraApprovedAt: number | undefined;
    let cameraTimeout: number | undefined;
    let live = false;
    let timeout: number | undefined;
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
          contactRequest<{
            state: string;
            voice?: string[];
            cameraFrame?: string;
            code?: string;
          }>(
            token,
            { op: 'tvPlayback', id, action, data },
            AbortSignal.any([signal, AbortSignal.timeout(1400)]),
          );
        function disconnectInput() {
          close();
          setPhase('off');
        }
        // Each input needs its own click and comparison. Leave both
        // computer tracks disabled if they were handed over to the TV.
        allow.current = async () => {
          if (signal.aborted || voice || document.hidden) return;
          try {
            voice = receiveMicrophone(lost);
            setRequestMic(false);
            const input = useInput(voice.track, disconnectInput);
            restore = input.restore;
            await input.ready;
            if (signal.aborted) return;
            const grant = await post('allowMic');
            if (signal.aborted) return;
            if (
              grant.state !== 'compareMic' ||
              !grant.code ||
              !/^[0-9]{8}$/.test(grant.code)
            )
              throw Error();
            setComparison(grant.code);
            timeout = window.setTimeout(lost, 45000);
          } catch {
            lost();
          }
        };
        allowCamera.current = async () => {
          if (
            signal.aborted ||
            camera ||
            document.hidden ||
            !playing ||
            !video()
          )
            return;
          try {
            camera = receiveCamera();
            setRequestCamera(false);
            const input = useInput(camera.track, disconnectInput);
            restoreCamera = input.restore;
            await input.ready;
            if (signal.aborted) return;
            if (!video() || document.hidden) throw Error();
            camera.clear();
            const grant = await post('allowCamera');
            if (signal.aborted) return;
            if (
              !video() ||
              grant.state !== 'compareCamera' ||
              typeof grant.code !== 'string' ||
              !/^[0-9]{8}$/.test(grant.code)
            )
              throw Error();
            cameraApprovedAt = performance.now();
            setCameraComparison(grant.code);
            cameraTimeout = window.setTimeout(lost, 45000);
          } catch {
            lost();
          }
        };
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
              playing = true;
              setOnTV(true);
              expectAudio();
              if (reply.voice !== undefined) {
                if (
                  !voice ||
                  !Array.isArray(reply.voice) ||
                  !reply.voice.length ||
                  reply.voice.length > 3 ||
                  performance.now() - created > 250
                )
                  throw Error();
                if (!live) {
                  live = true;
                  setComparison('live');
                }
                window.clearTimeout(timeout);
                timeout = window.setTimeout(lost, 1500);
                voice.feed(reply.voice);
              }
              if (!signal.aborted && reply.cameraFrame !== undefined) {
                if (
                  !camera ||
                  cameraApprovedAt === undefined ||
                  !video() ||
                  performance.now() - created > 250
                )
                  throw Error();
                // A playback acknowledgement already in flight when we
                // approved cannot supply the first camera frame.
                if (created < cameraApprovedAt) return;
                await camera.feed(reply.cameraFrame, created);
                if (signal.aborted) return;
                setCameraComparison('live');
                window.clearTimeout(cameraTimeout);
                cameraTimeout = window.setTimeout(lost, 1500);
              }
            }
          },
          lost,
        );
      };
    const packet = (action: string) => ({
      op: linked ? 'tvControl' : 'callDisplay',
      action,
      id,
      muted: !mic.enabled && !live,
      video: video(),
    });
    function close() {
      if (signal.aborted) return;
      controller.abort();
      begin.current = null;
      stop?.();
      window.clearTimeout(timeout);
      window.clearTimeout(cameraTimeout);
      allowCamera.current = null;
      camera?.stop();
      restoreCamera?.();
      setCameraComparison('');
      setRequestCamera(false);
      allow.current = null;
      voice?.stop();
      restore?.();
      setComparison('');
      setRequestMic(false);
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
        const { state, watch, requestMic, requestCamera } =
          await contactRequest<{
            state: string;
            watch?: boolean;
            requestMic?: boolean;
            requestCamera?: boolean;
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
        if (state === 'mute' && voice) {
          close();
          setPhase('off');
          return;
        }
        if (state === 'mute' || state === 'audio') apply(state);
        else if (state !== 'linked') throw Error();
        if (signal.aborted) return;
        if (linked && watch) setAsked(true);
        if (linked && !camera)
          setRequestCamera(playing && video() && requestCamera === true);
        if (linked && !voice) setRequestMic(!!requestMic);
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
      {sending && requestMic && (
        <div>
          <p>
            The TV wants to use its microphone for this call. Use headphones on
            the TV to prevent echo. Your computer’s microphone will stay muted
            until you unmute it.
          </p>
          <button type="button" onClick={() => allow.current?.()}>
            Allow TV mic once
          </button>
        </div>
      )}
      {comparison && (
        <p role="status">
          {comparison === 'live' ? (
            'TV microphone live.'
          ) : (
            <>
              Check these digits on your TV before turning on its mic.{' '}
              <strong>{comparison}</strong>
            </>
          )}
        </p>
      )}
      {sending && requestCamera && video() && (
        <div>
          <p>
            The TV wants to share its camera on this call. Your computer camera
            will pause and stay paused when the TV disconnects.
          </p>
          <button type="button" onClick={() => allowCamera.current?.()}>
            Allow TV camera once
          </button>
        </div>
      )}
      {sending && (requestMic || requestCamera) && (
        <button type="button" onClick={disconnect}>
          Decline and disconnect TV
        </button>
      )}
      {cameraComparison && (
        <p role="status">
          {cameraComparison === 'live' ? (
            'TV camera live.'
          ) : (
            <>
              Check these digits on your TV before sharing its camera.{' '}
              <strong>{cameraComparison}</strong>
            </>
          )}
        </p>
      )}
      {sending && (
        <button type="button" onClick={disconnect}>
          Stop TV playback
        </button>
      )}
      {waiting && (
        <div>
          <p>
            Let the linked TV mute you, turn off video or end this call.
            Playback and TV devices need separate approval.
          </p>
          <button
            type="button"
            onClick={() => {
              if (release.current || mic.readyState !== 'live')
                return waiting.stop();
              const id = waiting.take();
              if (!id) return;
              if (details.current) details.current.open = true;
              connect(id);
            }}
          >
            Allow linked TV controls
          </button>
          <button type="button" onClick={waiting.stop}>
            Disconnect TV
          </button>
        </div>
      )}
      <details ref={details} hidden={!!waiting}>
        <summary>
          {phase === 'linked' ? 'Home app controls on' : 'Home app controls'}
        </summary>
        <p>
          {phase === 'linked'
            ? tv
              ? sending
                ? 'Playing on the TV. Keep this page visible.'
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
