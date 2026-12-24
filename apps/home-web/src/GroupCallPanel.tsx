import { useLayoutEffect, useMemo, useRef } from 'react';
import { Playback } from './PeerCall';
import type { GroupCalls, CallView } from './groupCalls';

function Tile({
  stream,
  name,
  off,
  preview,
}: {
  stream: MediaStream;
  name: string;
  off: boolean;
  preview: boolean;
}) {
  // A stopped sender can leave its last decoded frame on screen.
  // Keep playing the incoming audio without displaying a frozen image.
  const media = useMemo(
    () => (off ? new MediaStream(stream.getAudioTracks()) : stream),
    [off, stream],
  );
  return (
    <div className="group-tile">
      <bdi>{name}</bdi>
      {!preview || !off ? <Playback stream={media} preview={preview} /> : null}
    </div>
  );
}

export function GroupCallPanel({
  calls,
  view,
  notice,
  seat,
  names,
  relay,
}: {
  calls: GroupCalls;
  view?: CallView;
  notice: string;
  seat: number;
  names: string[];
  relay: boolean;
}) {
  const first = useRef<HTMLButtonElement>(null);
  const section = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (
      active instanceof HTMLTextAreaElement ||
      active instanceof HTMLInputElement
    )
      return;
    if (
      view?.phase === 'invite' ||
      active === document.body ||
      (active && section.current?.contains(active))
    )
      first.current?.focus();
  }, [view?.phase]);
  const consent = (
    <p>
      {relay
        ? 'Only your chosen family relay will carry the call.'
        : 'Direct calls share network addresses with everyone here.'}{' '}
      Devices start only after everyone agrees. Ending the call keeps chat open.
    </p>
  );
  return (
    <section className="group-call" ref={section} aria-label="Group call">
      {!view ? (
        <>
          {notice && <p role="status">{notice}</p>}
          {seat === 0 ? (
            <>
              {consent}
              <button onClick={() => calls.invite(false)}>
                Invite everyone · Microphone
              </button>
              <button onClick={() => calls.invite(true)}>
                Invite everyone · Mic and camera
              </button>
            </>
          ) : (
            <p>The organizer can invite everyone to a call.</p>
          )}
        </>
      ) : view.phase === 'invite' ? (
        <>
          <p role="status">
            {names[0]} invited everyone to {view.video ? 'a video' : 'an audio'}{' '}
            call.
          </p>
          {consent}
          <button ref={first} onClick={() => calls.end()}>
            Decline call
          </button>
          <button onClick={() => calls.answer(false)}>
            Join with microphone
          </button>
          {view.video && (
            <button onClick={() => calls.answer(true)}>
              Join with mic and camera
            </button>
          )}
        </>
      ) : (
        <>
          <p role="status">
            {view.phase === 'waiting'
              ? view.accepted
                ? `${view.accepted} of ${names.length} agreed. Waiting for everyone…`
                : 'Waiting for everyone to agree…'
              : view.phase === 'permission'
                ? 'Check your device permissions…'
                : view.phase === 'connecting'
                  ? 'Connecting everyone…'
                  : 'Group call connected'}
          </p>
          <button ref={first} onClick={() => calls.end()}>
            {view.phase === 'live' ? 'End group call' : 'Cancel group call'}
          </button>
          {view.local && (
            <button onClick={() => calls.toggleMic()}>
              {view.local.getAudioTracks()[0]?.enabled
                ? 'Mute microphone'
                : 'Unmute microphone'}
            </button>
          )}
          {view.phase === 'live' &&
          view.local?.getVideoTracks().length &&
          !view.cameraOff.has(seat) ? (
            <button onClick={() => calls.stopCamera()}>Turn camera off</button>
          ) : null}
          <div className="group-tiles">
            {names.map((name, i) => {
              const stream = i === seat ? view.local : view.remote.get(i);
              if (
                !stream ||
                (i === seat &&
                  (!stream.getVideoTracks().length || view.cameraOff.has(i)))
              )
                return null;
              return (
                <Tile
                  key={i}
                  stream={stream}
                  name={name + (i === seat ? ' (you)' : '')}
                  off={view.cameraOff.has(i)}
                  preview={i === seat}
                />
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
