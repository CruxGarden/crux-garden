import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  closeScreen,
  FullScreen,
  isOpen,
  Picture,
  useScreenControls,
  type Display,
} from './CallScreen';
import type { GroupCalls, CallView } from './groupCalls';

type WindowLease = { display: Display; expires: number };

// One connected display for one call. Requests never carry an owner
// credential, alias, transcript, seat number or permission to start capture.
export function GroupScreen({
  lease,
  calls,
  view,
  seat,
  dismiss,
}: {
  lease: WindowLease;
  calls: GroupCalls;
  view?: CallView;
  seat: number;
  dismiss: () => void;
}) {
  const { display, expires } = lease;
  const { surface } = display;
  const [request, ask] = useState<{ round?: symbol; video: boolean }>();
  const status = useRef<HTMLParagraphElement>(null);
  const ticket = useRef(view?.round);
  const approved = useRef<symbol>(undefined);
  const done = useRef(false);

  function finish() {
    if (done.current) return;
    done.current = true;
    if (approved.current && calls.matches(approved.current)) calls.end();
    dismiss();
  }
  useScreenControls(display, finish);
  useLayoutEffect(() => () => closeScreen(display), [display]);
  useLayoutEffect(() => {
    if (ticket.current && ticket.current !== view?.round) return finish();
    if (view) ticket.current = view.round;
    if (approved.current) return;
    if (Date.now() >= expires) return finish();
    const timer = window.setTimeout(finish, expires - Date.now());
    return () => clearTimeout(timer);
  }, [expires, view?.round, view?.phase]);
  const live =
    !!view && view.round === approved.current && view.phase === 'live';
  const mic = view?.local?.getAudioTracks()[0];
  const camera =
    !!view?.local?.getVideoTracks().length && !view.cameraOff.has(seat);
  const pending =
    request && request.round === view?.round ? request : undefined;
  const incoming = view?.phase === 'invite';
  const choosing = !pending && (incoming || (!view && seat === 0));
  useLayoutEffect(() => {
    if (!surface.contains(surface.ownerDocument.activeElement))
      status.current?.focus();
  });
  function valid() {
    return (
      !done.current &&
      isOpen(display) &&
      Date.now() < expires &&
      calls.matches(view?.round) &&
      !approved.current
    );
  }
  function choose(video: boolean) {
    if (!valid()) return;
    ask({ round: view?.round, video });
  }
  function approve() {
    if (!pending || !valid() || document.hidden) return finish();
    const id = incoming
      ? calls.answer(pending.video)
      : calls.invite(pending.video);
    if (!id) return finish();
    approved.current = id;
    ticket.current = id;
    ask(undefined);
  }

  const pictures = live
    ? [...view.remote].flatMap(([seat, stream]) => {
        const [track] = stream.getVideoTracks();
        return track && track.readyState === 'live' && !view.cameraOff.has(seat)
          ? [{ seat, track }]
          : [];
      })
    : [];
  function message() {
    if (pending) return 'Waiting for approval on the computer';
    if (!view)
      return seat === 0 ? 'Choose a group call' : 'Waiting for a group call';
    if (incoming)
      return view.video ? 'Group video invitation' : 'Group audio invitation';
    if (view.phase === 'waiting') return 'Waiting for everyone to agree…';
    if (view.phase === 'permission') return 'Check permissions on the computer';
    const stage = live ? 'Group call' : 'Connecting the group…';
    return (
      stage +
      (mic?.enabled ? ' · Mic on' : ' · Muted') +
      (camera ? ' · Camera on' : ' · Camera off')
    );
  }

  return (
    <>
      {approved.current ? (
        <p>TV window open. Closing it ends the group call.</p>
      ) : (
        <>
          <button type="button" onClick={finish}>
            Close TV window
          </button>
          {pending ? (
            <>
              <p role="status">
                The TV requests your{' '}
                {pending.video ? 'microphone and camera' : 'microphone'}. Other
                participants’ video can appear on the TV. Closing it during a
                call ends the call for everyone.
              </p>
              <button type="button" onClick={approve}>
                {incoming ? 'Join' : 'Start'}{' '}
                {pending.video ? 'video' : 'audio'} on TV
              </button>
            </>
          ) : (
            <p>
              {!view && seat !== 0
                ? 'Waiting for the organizer.'
                : 'Choose on the TV, then approve here.'}{' '}
              Keep this window visible while connecting.
            </p>
          )}
        </>
      )}
      {createPortal(
        <>
          {pictures.length > 0 && (
            <div className="call-gallery" data-count={pictures.length}>
              {pictures.map(({ seat, track }) => (
                <figure key={seat}>
                  <Picture track={track} />
                </figure>
              ))}
            </div>
          )}
          <div>
            <p role="status" tabIndex={-1} ref={status}>
              {message()}
            </p>
            <FullScreen surface={surface} />
            {choosing && (
              <>
                <button onClick={() => choose(false)}>Request audio</button>
                {(!view || view.video) && (
                  <button onClick={() => choose(true)}>Request video</button>
                )}
              </>
            )}
            {incoming && (
              <button
                onClick={() => {
                  if (valid()) calls.end();
                  finish();
                }}
              >
                Decline call
              </button>
            )}
            {approved.current && mic?.enabled && view && (
              <button
                onClick={() => {
                  if (mic.enabled && calls.matches(view.round))
                    calls.toggleMic();
                }}
              >
                Mute
              </button>
            )}
            {live && camera && (
              <button
                onClick={() => {
                  if (calls.matches(view.round)) calls.stopCamera();
                }}
              >
                Turn camera off
              </button>
            )}
            <button onClick={finish}>
              {live
                ? 'End group call'
                : approved.current
                  ? 'Cancel group call'
                  : 'Close TV window'}
            </button>
          </div>
        </>,
        surface,
      )}
    </>
  );
}
