import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { ringBell } from './TimerBell';
import { HomeCallControls } from './HomeCallControls';
import type { waitForTV, WaitingTV } from './waitingTV';
import { HomeCallRequest } from './HomeCallRequest';
import { CallScreen, openScreen, isOpen, type Display } from './CallScreen';
declare const __TV_PROBE__: boolean;

type Link = {
  saved?: boolean;
  waitingTV?: WaitingTV;
  controlToken?: string;
  display?: Display;
  tv?: boolean;
  onCaptureReview?: (pending: boolean) => void;
  interruption?: string;
  supportsVoiceOnly?: boolean;
  supportsCallReady?: boolean;
  channel: RTCDataChannel;
  audio: RTCRtpTransceiver;
  video: RTCRtpTransceiver;
};

type Call = {
  id: string;
  attempt: number;
  kind: 'audio' | 'video';
  phase: 'incoming' | 'outgoing' | 'connecting' | 'connected';
  local?: MediaStream;
  localReady?: boolean;
  remoteReady?: boolean;
  cameraLost?: boolean;
  waiting?: WaitingTV;
};

function stop(stream?: MediaStream) {
  stream?.getTracks().forEach((track) => track.stop());
}

export function Playback({
  stream,
  preview = false,
  silent = false,
}: {
  stream: MediaStream;
  preview?: boolean;
  silent?: boolean;
}) {
  const [blocked, setBlocked] = useState(false);
  const player = useRef<HTMLVideoElement>(null);
  const Media = stream.getVideoTracks().length ? 'video' : 'audio';
  function play() {
    void player.current?.play().then(
      () => setBlocked(false),
      () => setBlocked(true),
    );
  }
  useEffect(() => {
    const element = player.current!;
    element.srcObject = stream;
    play();
    return () => {
      element.pause();
      element.srcObject = null;
    };
  }, [stream]);
  return (
    <>
      <Media
        ref={player}
        aria-label={preview ? 'Your camera' : 'Remote participant'}
        muted={preview || silent}
        playsInline
      />
      {blocked && (
        <button type="button" onClick={play}>
          Play {preview ? 'preview' : 'call'}
        </button>
      )}
    </>
  );
}

export function PeerCall({
  channel,
  audio,
  video,
  tv,
  onCaptureReview,
  interruption,
  saved,
  waitingTV,
  controlToken,
  display,
  supportsVoiceOnly,
  supportsCallReady,
}: Link) {
  const [readyChannel, markReady] = useState<RTCDataChannel>();
  const canDial = readyChannel === channel;
  const [prepared, setPrepared] = useState<
    (Display & { deadline: number }) | undefined
  >(() =>
    display && saved && isOpen(display)
      ? { ...display, deadline: Date.now() + 60000 }
      : undefined,
  );
  const current = useRef<Call | null>(null);
  const [call, setCall] = useState<Call | null>(null);
  const [notice, setNotice] = useState('');
  const tvInput = useRef<(() => void) | null>(null);
  const tvCamera = useRef<(() => void) | null>(null);
  const [cameraPreview, setCameraPreview] = useState<MediaStream>();
  const [onTV, setOnTV] = useState(false);
  const [remote, setRemote] = useState<MediaStream>();
  const attempts = useRef(0);
  const renderedAttempt = attempts.current;
  const [focusedAttempt, focusAttempt] = useState<number>();
  const focused =
    call?.phase === 'connected' && (tv || focusedAttempt === call.attempt);
  const micButton = useRef<HTMLButtonElement>(null);
  const timeout = useRef<number | undefined>(undefined);

  // Entering the call view hides the rest of the visit. Put the remote on
  // Mute once, without stealing focus on track changes or incoming messages.
  useLayoutEffect(() => {
    if (focused) micButton.current?.focus();
  }, [focused]);

  // Only ring inside an already confirmed, foreground TV visit. A burst
  // of dial/cancel requests must not keep sounding the bell.
  const nextBell = useRef(0);
  const incoming = tv && call?.phase === 'incoming' ? call.attempt : undefined;
  useEffect(() => {
    if (!incoming || document.hidden || performance.now() < nextBell.current)
      return;
    let audio: AudioContext;
    try {
      audio = new AudioContext();
    } catch {
      return; // Answer and Decline still work without an audio output.
    }
    nextBell.current = performance.now() + 15000;
    let ended = false;
    function chime() {
      if (
        !ended &&
        !document.hidden &&
        current.current?.phase === 'incoming' &&
        current.current.attempt === incoming
      )
        ringBell(audio);
    }
    void audio.resume().then(chime, () => {});
    const repeat = window.setTimeout(chime, 5000);
    return () => {
      ended = true;
      window.clearTimeout(repeat);
      void audio.close().catch(() => {});
    };
  }, [incoming]);

  // Keep one synchronous identity across channel events, permission prompts and
  // React renders. A cancelled prompt may resolve during a later call.
  function show(next: Call | null) {
    current.current = next;
    setCall(next);
  }

  function send(action: string, id: string) {
    if (channel.readyState !== 'open') return false;
    try {
      channel.send(action + ' ' + id);
      return true;
    } catch {
      return false;
    }
  }

  function finish(message: string, action = 'end') {
    const active = current.current;
    // Page hide or a lost channel also revokes an idle TV window.
    setPrepared(undefined);
    if (!active) return;
    show(null);
    if (active.phase === 'connecting' && !active.local) onCaptureReview?.(false);
    active.waiting?.stop();
    tvCamera.current?.();
    tvInput.current?.();
    window.clearTimeout(timeout.current);
    stop(active.local);
    for (const { sender, receiver } of [audio, video]) {
      receiver.track.enabled = false;
      void sender.replaceTrack(null).catch(() => {});
    }
    setRemote(undefined);
    setNotice(message);
    if (action) send(action, active.id);
  }

  function ring(kind: Call['kind'], incomingId?: string) {
    if (current.current || (!incomingId && !canDial)) return;
    waitingTV?.stop();
    const id = incomingId ?? crypto.randomUUID();
    if (!incomingId && !send(kind, id)) {
      setNotice('Couldn’t connect.');
      return;
    }
    show({
      kind,
      id,
      attempt: ++attempts.current,
      phase: incomingId ? 'incoming' : 'outgoing',
    });
    timeout.current = window.setTimeout(() => finish('Call timed out.'), 60000);
  }

  // Follow this attempt across the outgoing and connecting call objects.
  // A later call may have the same peer-supplied ID.
  useLayoutEffect(() => () => current.current?.waiting?.stop(), [controlToken]);
  function retainTV(nextId: string, startWaiting: typeof waitForTV) {
    const active = current.current;
    if (
      !controlToken ||
      !active ||
      active.waiting ||
      (active.phase !== 'outgoing' && active.phase !== 'connecting')
    )
      return false;
    const { attempt } = active;
    const waiting = startWaiting(
      controlToken,
      nextId,
      () =>
        current.current?.attempt === attempt && channel.readyState === 'open',
      () => {
        const latest = current.current;
        if (latest?.waiting !== waiting) return;
        delete latest.waiting;
        setCall({ ...latest });
      },
    );
    active.waiting = waiting;
    setCall({ ...active });
    return true;
  }

  function connect(active: Call) {
    if (
      current.current !== active ||
      !active.local ||
      !active.localReady ||
      !active.remoteReady
    )
      return;
    window.clearTimeout(timeout.current);
    const tracks = [audio.receiver.track];
    if (active.kind === 'video') tracks.push(video.receiver.track);
    for (const track of tracks) track.enabled = true;
    for (const track of active.local.getTracks()) track.enabled = true;
    active.phase = 'connected';
    setRemote(new MediaStream(tracks));
    setCall({ ...active });
  }

  function switchToAudio(localRequest: boolean) {
    const active = current.current;
    if (
      !supportsVoiceOnly ||
      active?.phase !== 'connected' ||
      active.kind !== 'video' ||
      !active.local
    )
      return;
    active.kind = 'audio';
    // This is permanent for this call. Release the camera before sending
    // the request. A TV input retires and leaves the computer muted.
    // Keep remote navigation in the call when a focused video action goes
    // away. Never pull focus out of the chat or another control.
    if (document.activeElement?.hasAttribute('data-video-control'))
      micButton.current?.focus();
    for (const track of active.local.getVideoTracks()) {
      track.onended = null;
      track.stop();
      active.local.removeTrack(track);
    }
    video.receiver.track.enabled = false;
    void video.sender.replaceTrack(null).catch(() => {});
    if (localRequest && !send('downgrade', active.id)) {
      finish('Couldn’t switch to audio. Call ended.');
      return;
    }
    // Complete the downgrade before retiring the TV that requested it.
    tvCamera.current?.();
    tvInput.current?.();
    setRemote(new MediaStream([audio.receiver.track]));
    setCall({ ...active });
  }

  async function answer(invitation: Call, audioOnly = false) {
    if (current.current !== invitation) return;
    if (audioOnly && (!supportsVoiceOnly || invitation.kind !== 'video'))
      return;
    if (
      invitation.phase === 'incoming' &&
      !send(audioOnly ? 'voice' : 'accept', invitation.id)
    ) {
      finish('Couldn’t answer the call.');
      return;
    }
    const active: Call = {
      ...invitation,
      kind: audioOnly ? 'audio' : invitation.kind,
      phase: 'connecting',
    };
    current.current = active;
    setCall({ ...active });
    try {
      onCaptureReview?.(true);
      const local = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: active.kind === 'video',
      });
      if (current.current !== active) return stop(local);
      // Both sides must finish attaching their tracks before either sends
      // microphone or camera content. Until then WebRTC emits silence and black.
      active.local = local;
      for (const track of local.getTracks()) {
        track.enabled = false;
        track.onended = () => {
          if (current.current !== active) return;
          // Only an established call can keep its existing microphone.
          // A failure during setup still needs a fresh answer.
          if (
            track.kind === 'video' &&
            supportsVoiceOnly &&
            active.phase === 'connected' &&
            local.getAudioTracks()[0]?.readyState === 'live'
          ) {
            active.cameraLost = true;
            switchToAudio(true);
          } else finish('A device disconnected.');
        };
      }
      await Promise.all(
        local
          .getTracks()
          .map((track) =>
            (track.kind === 'video' ? video : audio).sender.replaceTrack(track),
          ),
      );
      if (current.current !== active) return;
      active.localReady = true;
      if (!send('ready', active.id)) throw Error();
      connect(active);
    } catch {
      if (current.current === active)
        finish(
          active.kind === 'video'
            ? 'Check your microphone and camera access.'
            : 'Check your microphone access.',
        );
    }
  }

  useLayoutEffect(() => {
    audio.receiver.track.enabled = video.receiver.track.enabled = false;
    let closed = false;
    let listening = !supportsCallReady;
    function receive({ data }: MessageEvent) {
      if (closed || channel.readyState !== 'open' || typeof data !== 'string' || data.length > 48) return;
      // Visit confirmation travels on another channel. The first hello
      // may precede the other listener. Acknowledge its later hello here,
      // on the same ordered channel as the ring. Never queue a call.
      if (supportsCallReady && (data === 'listener hello' || data === 'listener ready')) {
        if (data === 'listener hello' && !send('listener', 'ready')) return;
        listening = true;
        markReady(channel);
        return;
      }
      if (!listening) return;
      const match =
        /^(audio|video|accept|voice|downgrade|decline|ready|end) ([a-f0-9-]{36})$/.exec(
          data,
        );
      if (!match) return;
      const [, action, id] = match;
      if (!id) return;
      const active = current.current;
      if (action === 'audio' || action === 'video') {
        if (active) send('decline', id);
        else ring(action, id);
      } else if (active?.id === id) {
        if (
          (action === 'accept' || action === 'voice') &&
          active.phase === 'outgoing'
        )
          void answer(active, action === 'voice');
        if (action === 'downgrade') switchToAudio(false);
        if (action === 'ready' && active.phase === 'connecting') {
          active.remoteReady = true;
          connect(active);
        }
        if (action === 'end' || action === 'decline')
          finish(action === 'decline' ? 'Call declined.' : 'Call ended.', '');
      }
    }
    const disconnect = () => {
      closed = true;
      markReady(undefined);
      waitingTV?.stop();
      finish('Call ended.');
    };
    channel.addEventListener('message', receive);
    channel.addEventListener('close', disconnect);
    channel.addEventListener('error', disconnect);
    window.addEventListener('pagehide', disconnect);
    if (channel.readyState === 'open') {
      if (listening) markReady(channel);
      else if (!send('listener', 'hello')) setNotice('Couldn’t connect.');
    }
    return () => {
      channel.removeEventListener('message', receive);
      channel.removeEventListener('close', disconnect);
      channel.removeEventListener('error', disconnect);
      window.removeEventListener('pagehide', disconnect);
      disconnect();
    };
  }, [channel, audio, video, supportsVoiceOnly, supportsCallReady, onCaptureReview]);

  function closeDisplay() {
    const active = current.current;
    if (!active) {
      setPrepared(undefined);
      setNotice('TV window closed.');
    } else
      finish('Call ended.', active.phase === 'incoming' ? 'decline' : 'end');
  }

  // The display has a shorter lifetime than a call arriving late in
  // that window. Give the invitation back to the owner on its own clock.
  function detachDisplay(message: string) {
    if (current.current && current.current.phase !== 'incoming') return;
    setPrepared(undefined);
    setNotice(message);
  }

  useEffect(() => {
    if (!prepared) return;
    const timer = window.setTimeout(
      () => detachDisplay('TV request expired.'),
      Math.max(0, prepared.deadline - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [prepared]);

  function toggle(track: MediaStreamTrack) {
    track.enabled = !track.enabled;
    if (call) setCall({ ...call });
  }

  const name = call?.kind === 'video' ? 'Video call' : 'Audio call';
  function status() {
    if (!call) return notice;
    switch (call.phase) {
      case 'incoming':
        return 'Incoming ' + name.toLowerCase();
      case 'outgoing':
        return 'Calling…';
      case 'connecting':
        return 'Connecting…';
      case 'connected':
        if (call.cameraLost)
          return 'Camera disconnected. Audio call continues.';
        return name + ' connected';
    }
  }
  const mic = call?.local?.getAudioTracks()[0];
  const camera = call?.local?.getVideoTracks()[0];
  const stopTVCamera = tvCamera.current;
  return (
    <section
      className="peer-call"
      aria-label="Call"
      data-focused={focused || undefined}
    >
      <div className="call-state" role="status">
        <p>{focused && interruption ? interruption : status()}</p>
        {onTV && <span>Playing on TV</span>}
        {focused && mic && (
          <span>
            {tvInput.current
              ? 'Computer muted'
              : mic.enabled
                ? 'Mic on'
                : 'Muted'}
            {camera &&
              (stopTVCamera
                ? ' · Computer camera paused'
                : camera.enabled
                  ? ' · Camera on'
                  : ' · Camera paused')}
          </span>
        )}
      </div>
      {prepared && call?.phase !== 'connected' ? null : !call ? (
        <>
          <button type="button" disabled={!canDial} onClick={() => ring('audio')}>
            Audio call
          </button>
          <button type="button" disabled={!canDial} onClick={() => ring('video')}>
            Video call
          </button>
        </>
      ) : call.phase === 'incoming' ? (
        // Reset held presses even if the peer reuses the previous call ID.
        <Fragment key={call.attempt}>
          <button type="button" onClick={() => void answer(call)}>
            {call.kind === 'video' ? 'Answer with video' : 'Accept'}
          </button>
          {supportsVoiceOnly && call.kind === 'video' && (
            <button type="button" onClick={() => void answer(call, true)}>
              Audio only
            </button>
          )}
          <button
            type="button"
            autoFocus={tv}
            onClick={() => finish('Call declined.', 'decline')}
          >
            Decline
          </button>
        </Fragment>
      ) : (
        <>
          <div className="call-picture">
            {remote && <Playback stream={remote} silent={onTV} />}
            {camera && call.local && (
              <Playback stream={cameraPreview ?? call.local} preview />
            )}
          </div>
          <div className="call-actions">
            {call.waiting && call.phase !== 'connected' && (
              <button
                type="button"
                key="waiting-tv"
                onClick={call.waiting.stop}
              >
                Disconnect TV
              </button>
            )}
            {mic && (
              <button
                key={tvInput.current ? 'tv-input' : 'computer-input'}
                ref={micButton}
                type="button"
                onClick={() => {
                  if (tvInput.current) tvInput.current();
                  else if (current.current?.attempt === call.attempt)
                    toggle(mic);
                }}
              >
                {tvInput.current
                  ? 'Stop TV mic'
                  : mic.enabled
                    ? 'Mute'
                    : 'Unmute'}
              </button>
            )}
            {camera && (
              <button
                key={stopTVCamera ? 'tv-camera' : 'computer-camera'}
                data-video-control
                type="button"
                onClick={() => {
                  if (tvCamera.current !== stopTVCamera) return;
                  if (stopTVCamera) stopTVCamera();
                  else if (
                    current.current?.attempt === call.attempt &&
                    current.current.kind === 'video'
                  )
                    toggle(camera);
                }}
              >
                {stopTVCamera
                  ? 'Stop TV camera'
                  : camera.enabled
                    ? 'Pause video'
                    : 'Resume video'}
              </button>
            )}
            {camera && supportsVoiceOnly && (
              <button
                key="switch"
                data-video-control
                type="button"
                onClick={() => switchToAudio(true)}
              >
                Switch to audio
              </button>
            )}
            {!tv && call.phase === 'connected' && (
              <button
                type="button"
                onClick={() => focusAttempt(focused ? undefined : call.attempt)}
              >
                {focused ? 'Show visit' : 'Focus call'}
              </button>
            )}
            <button type="button" onClick={() => finish('Call ended.')}>
              {call.phase === 'outgoing' ? 'Cancel call' : 'End call'}
            </button>
          </div>
        </>
      )}
      {!tv && (typeof __TV_PROBE__ === 'undefined' || !__TV_PROBE__) && (
        <>
          {controlToken && mic && remote && call?.phase === 'connected' && (
            <HomeCallControls
              key={call.attempt}
              token={controlToken}
              waiting={call.waiting}
              mic={mic}
              remote={remote}
              setOnTV={setOnTV}
              useInput={(track, disconnect) => {
                const active = current.current;
                const picture = track.kind === 'video';
                const original = picture ? camera : mic;
                const input = picture ? tvCamera : tvInput;
                const sender = picture ? video.sender : audio.sender;
                if (
                  !active ||
                  active.attempt !== call.attempt ||
                  active.phase !== 'connected' ||
                  active.local?.getAudioTracks()[0] !== mic ||
                  (picture &&
                    (active.kind !== 'video' ||
                      active.local.getVideoTracks()[0] !== camera)) ||
                  !original ||
                  original.readyState !== 'live' ||
                  input.current ||
                  sender.track !== original
                )
                  throw Error();
                original.enabled = false;
                input.current = disconnect;
                if (picture) setCameraPreview(new MediaStream([track]));
                setCall({ ...active });
                // Disable the computer first. The grant must wait for the
                // sender to switch, and never outlive this call or input.
                const ready = sender.replaceTrack(track).then(() => {
                  if (
                    input.current !== disconnect ||
                    current.current !== active ||
                    sender.track !== track ||
                    (picture && active.kind !== 'video')
                  )
                    throw Error();
                });
                return {
                  ready,
                  restore() {
                    if (input.current !== disconnect) return;
                    input.current = null;
                    if (picture) setCameraPreview(undefined);
                    if (
                      current.current !== active ||
                      (picture && active.kind !== 'video')
                    )
                      return;
                    original.enabled = false;
                    setCall({ ...active });
                    void sender.replaceTrack(original).catch(() => {
                      if (
                        current.current === active &&
                        (!picture || active.kind === 'video')
                      )
                        finish(
                          picture
                            ? 'Couldn’t restore the camera. Call ended.'
                            : 'Couldn’t restore the microphone. Call ended.',
                        );
                    });
                  },
                };
              }}
              video={() =>
                !!supportsVoiceOnly &&
                current.current?.attempt === call.attempt &&
                current.current.kind === 'video'
              }
              apply={(action) => {
                const active = current.current;
                if (
                  active?.phase !== 'connected' ||
                  active.attempt !== call.attempt ||
                  active.local?.getAudioTracks()[0] !== mic
                )
                  return;
                if (action === 'end') finish('Call ended.');
                else if (action === 'audio') switchToAudio(true);
                else if (mic.enabled) {
                  mic.enabled = false;
                  setCall({ ...active });
                }
              }}
            />
          )}
          {controlToken &&
            canDial &&
            saved &&
            (!call || call.phase === 'incoming') &&
            !prepared && (
              <HomeCallRequest
                key={
                  call ? 'incoming-' + call.attempt : 'idle-' + attempts.current
                }
                token={controlToken}
                waiting={call ? undefined : waitingTV}
                incoming={
                  !call
                    ? undefined
                    : call.kind === 'audio'
                      ? 'incomingAudio'
                      : supportsVoiceOnly
                        ? 'incomingBoth'
                        : 'incomingVideo'
                }
                decline={() => {
                  if (
                    call &&
                    current.current === call &&
                    call.phase === 'incoming'
                  )
                    finish('Call declined.', 'decline');
                }}
                approve={(kind, nextId, startWaiting) => {
                  if (
                    current.current !== call ||
                    channel.readyState !== 'open' ||
                    attempts.current !== renderedAttempt
                  )
                    return false;
                  if (!call) ring(kind);
                  else if (
                    call.phase === 'incoming' &&
                    (kind === call.kind ||
                      (kind === 'audio' && supportsVoiceOnly))
                  )
                    void answer(
                      call,
                      kind === 'audio' && call.kind === 'video',
                    );
                  else return false;
                  return !nextId || retainTV(nextId, startWaiting);
                }}
              />
            )}
          {saved && canDial && !waitingTV && !call && !prepared && (
            <details>
              <summary>Call on a TV</summary>
              <p>
                Extend your desktop and move the window to your TV. You have one
                minute to request a call there and approve it here before using
                this computer’s microphone or camera.
              </p>
              <button
                type="button"
                onClick={() => {
                  if (current.current) return;
                  try {
                    const display = openScreen();
                    setPrepared({ ...display, deadline: Date.now() + 60000 });
                    setNotice('');
                  } catch {
                    setNotice('Allow pop-ups for this Home or continue here.');
                  }
                }}
              >
                Prepare TV call
              </button>
            </details>
          )}
          {prepared && call?.phase === 'incoming' && (
            <button
              type="button"
              onClick={() => detachDisplay('TV window closed.')}
            >
              Continue on computer
            </button>
          )}
          {((prepared && canDial) || (remote && mic && call?.phase === 'connected')) && (
            <CallScreen
              initial={prepared}
              waiting={
                call?.phase === 'connected'
                  ? undefined
                  : {
                      phase: call?.phase ?? 'idle',
                      kind: call?.kind,
                      attempt: call?.attempt ?? 0,
                      voiceOnly: !!supportsVoiceOnly,
                      approve: (kind) => {
                        if (!prepared || current.current !== call) return;
                        if (
                          Date.now() >= prepared.deadline ||
                          !isOpen(prepared)
                        ) {
                          detachDisplay('TV request expired.');
                          return;
                        }
                        if (!call) ring(kind);
                        else if (call.phase === 'incoming')
                          void answer(
                            call,
                            kind === 'audio' && call.kind === 'video',
                          );
                      },
                    }
              }
              picture={remote?.getVideoTracks()[0]}
              muted={!mic?.enabled}
              cameraOn={!!camera?.enabled}
              mute={() => {
                if (mic?.enabled) toggle(mic);
              }}
              audioOnly={
                supportsVoiceOnly ? () => switchToAudio(true) : undefined
              }
              end={closeDisplay}
            />
          )}
        </>
      )}
    </section>
  );
}
