import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { openScreen, type Display } from './CallScreen';
import { GroupTVControls } from './GroupTVControls';
import { GroupScreen } from './GroupScreen';
import { Playback } from './PeerCall';
import type { GroupCalls, CallView } from './groupCalls';

function Tile({
  stream,
  name,
  off,
  preview,
  silent,
}: {
  stream: MediaStream;
  name: string;
  off: boolean;
  preview: boolean;
  silent: boolean;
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
      {!preview || !off ? (
        <Playback stream={media} preview={preview} silent={silent} />
      ) : null}
    </div>
  );
}

export function GroupCallPanel({
  calls,
  controlToken,
  view,
  notice,
  seat,
  names,
  relay,
}: {
  calls: GroupCalls;
  controlToken?: string;
  view?: CallView;
  notice: string;
  seat: number;
  names: string[];
  relay: boolean;
}) {
  const [lease, setLease] = useState<{ display: Display; expires: number }>();
  useLayoutEffect(() => {
    // The extra window only requests direct calls. A family service
    // invitation needs an explicit route decision on the owner screen.
    if (view?.service && lease) setLease(undefined);
  }, [view?.service, lease]);
  const [onTV, setOnTV] = useState<symbol>();
  const [blocked, report] = useState(false);
  function open() {
    try {
      setLease({ display: openScreen(), expires: Date.now() + 60000 });
      report(false);
    } catch {
      report(true);
    }
  }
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
  const others = names.length - 1;
  // Use the family-room policy's planning rates, once per outgoing stream.
  const uploadMbps = (camera: boolean) =>
    ((others * (80 + (camera ? 2000 : 0))) / 1000 / 0.8).toFixed(1);
  const canShareCamera =
    view?.video &&
    !view.tvCamera &&
    !view.cameraOff.has(seat) &&
    view.local?.getVideoTracks()[0]?.readyState === 'live';
  const routeName = view?.move?.video ? 'direct video' : 'direct audio';
  const consent = view?.service ? (
    <p>
      Send one stream through <bdi>{names[view.service.host]}</bdi>’s family
      service at <bdi>{view.service.url}</bdi>? Its operator can access your
      sound, picture and network address. Devices start only after everyone
      agrees. Anyone can end the call.
    </p>
  ) : (
    <>
      <p>
        {relay
          ? 'Only your chosen family relay will carry the call.'
          : 'Direct calls share network addresses with everyone here.'}{' '}
        The organizer introduces everyone. Each Home sends a separate stream to
        each of the other {others} Homes.
      </p>
      <p>
        Plan for {uploadMbps(false)} Mbps upload with your microphone alone
        {(!view || view.video) &&
          ` or ${uploadMbps(true)} Mbps with your mic and camera`}{' '}
        (20% spare included).
      </p>
      <p>
        Devices start only after everyone agrees. Anyone can end the call for
        everyone. Chat stays open. Leaving group chat ends both.
      </p>
    </>
  );
  return (
    <section className="group-call" ref={section} aria-label="Group call">
      {lease && !view?.service && (
        <GroupScreen
          calls={calls}
          seat={seat}
          view={view}
          lease={lease}
          dismiss={() => setLease(undefined)}
        />
      )}
      {!view || view.phase === 'invite' ? (
        <>
          {view ? (
            <p role="status">
              {names[0]} invited everyone to{' '}
              {view.video ? 'a video' : 'an audio'} call.
            </p>
          ) : (
            notice && <p role="status">{notice}</p>
          )}
          {view || seat === 0
            ? consent
            : !lease && <p>The organizer can invite everyone to a call.</p>}
          {view && (
            <button ref={first} onClick={() => calls.end()}>
              Decline call
            </button>
          )}
          {(!lease || view?.service) &&
            (view ? (
              <>
                <button onClick={() => calls.answer(false, !!view.service)}>
                  {view.service
                    ? 'Join via service · Microphone'
                    : 'Join with microphone'}
                </button>
                {view.video && (
                  <button onClick={() => calls.answer(true, !!view.service)}>
                    {view.service
                      ? 'Join via service · Mic and camera'
                      : 'Join with mic and camera'}
                  </button>
                )}
              </>
            ) : (
              seat === 0 && (
                <>
                  <button onClick={() => calls.invite(false)}>
                    Invite everyone · Microphone
                  </button>
                  <button onClick={() => calls.invite(true)}>
                    Invite everyone · Mic and camera
                  </button>
                </>
              )
            ))}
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
                  ? view.local?.getVideoTracks().length
                    ? 'Checking connections. Your microphone and camera stay private until everyone connects.'
                    : 'Checking connections. Your microphone stays private until everyone connects.'
                  : 'Group call connected'}
          </p>
          {view.service && (
            <p>
              Family service · <bdi>{view.service.url}</bdi>
            </p>
          )}
          <button ref={first} onClick={() => calls.end()}>
            {view.phase === 'live' ? 'End group call' : 'Cancel group call'}
          </button>
          {view.phase === 'live' && view.local && !view.tvMic && (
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
          {view.switching && (
            <div key={view.switching.id}>
              {view.switching.step === 'ask' ? (
                <>
                  <p>
                    Move the call to <bdi>{names[view.switching.host]}</bdi>’s
                    service at <bdi>{view.switching.url}</bdi>? Its operator can
                    access your network address and any sound or video you
                    share. Mute stays the same. TV playback stops.
                    {canShareCamera &&
                      ' Moving only audio turns off your camera when the call switches.'}
                  </p>
                  <button
                    onClick={(e) => {
                      if (e.detail <= 1)
                        calls.answerService(view.switching!.id, true);
                    }}
                  >
                    Move my audio
                  </button>
                  {view.switching.video && canShareCamera && (
                    <button
                      onClick={(e) => {
                        if (e.detail <= 1)
                          calls.answerService(view.switching!.id, true, true);
                      }}
                    >
                      Move my audio and camera
                    </button>
                  )}
                </>
              ) : (
                <p role="status">
                  {view.switching.step === 'waiting'
                    ? 'Waiting for everyone to agree…'
                    : 'Checking the new audio connection…'}
                </p>
              )}
              {view.switching.step !== 'armed' && (
                <button
                  onClick={() => calls.answerService(view.switching!.id, false)}
                >
                  Keep this service
                </button>
              )}
            </div>
          )}
          {view.moveResult === 'second' && (
            <p role="status">
              {view.video
                ? 'Video call moved to the second service.'
                : 'Audio moved to the second service.'}
            </p>
          )}
          {view.phase === 'live' &&
            !view.switching &&
            view.service &&
            !relay &&
            (view.move ? (
              <div key={view.move.sequence}>
                <p role="status">
                  {view.move.stage === 'standby'
                    ? 'Backup audio ready.'
                    : view.move.stage === 'recovering'
                      ? 'Family service disconnected. Checking the backup…'
                      : view.move.stage === 'switching'
                        ? 'Switching to ' + routeName + '…'
                        : view.move.stage === 'checking'
                          ? 'Checking ' +
                            routeName +
                            '. Keep this page visible.'
                          : view.move.backup && view.move.stage === 'waiting'
                            ? 'Waiting for everyone to allow backup audio…'
                            : view.move.stage === 'waiting'
                              ? 'Waiting for everyone to agree to ' +
                                routeName +
                                '…'
                              : view.move.backup
                                ? 'Allow automatic direct audio if the family service fails during this call? Each Home will see your network address now. On a switch, cameras and TV playback stop. Mute stays the same.'
                                : 'Switch to ' +
                                  routeName +
                                  '? Each Home will see your network address. TV playback will stop. Your microphone keeps its mute setting.'}
                </p>
                {view.move.stage === 'ask' && (
                  <p>
                    Allow {uploadMbps(false)} Mbps upload for audio
                    {view.move.video &&
                      canShareCamera &&
                      ' or ' + uploadMbps(true) + ' Mbps with your camera'}
                    .{' '}
                    {!view.move.backup &&
                      canShareCamera &&
                      'If you choose audio only, your camera stays on the family service until the switch. '}
                    If the check fails, the current call continues.
                  </p>
                )}
                {view.move.stage === 'standby' && (
                  <p>
                    Audio will switch automatically if the family service fails.
                    Keep this page visible. Anyone can remove the backup.
                  </p>
                )}
                {view.move.stage !== 'switching' &&
                  view.move.stage !== 'recovering' && (
                    <button
                      onClick={() =>
                        calls.answerMove(
                          view.round,
                          view.move!.sequence,
                          'stay',
                        )
                      }
                    >
                      {view.move.stage === 'standby'
                        ? 'Remove backup'
                        : 'Stay on service'}
                    </button>
                  )}
                {view.move.stage === 'ask' && (
                  <button
                    onClick={(e) => {
                      if (e.detail <= 1)
                        calls.answerMove(
                          view.round,
                          view.move!.sequence,
                          'microphone',
                        );
                    }}
                  >
                    {view.move.video
                      ? 'Agree with microphone only'
                      : view.move.backup
                        ? 'Allow automatic audio'
                        : 'Agree to direct audio'}
                  </button>
                )}
                {view.move.stage === 'ask' &&
                  view.move.video &&
                  canShareCamera && (
                    <button
                      onClick={(e) => {
                        if (e.detail <= 1)
                          calls.answerMove(
                            view.round,
                            view.move!.sequence,
                            'camera',
                          );
                      }}
                    >
                      Agree with mic and camera
                    </button>
                  )}
              </div>
            ) : (
              <>
                {view.moveResult === 'stayed' && (
                  <p role="status">Staying on the family service.</p>
                )}
                {seat === 0 && (
                  <details>
                    <summary>Change call route</summary>
                    {view.tvMic || view.tvCamera ? (
                      <p>Return from the TV before changing the route.</p>
                    ) : (
                      <>
                        <p>
                          Everyone must agree. Each Home sees your network
                          address. TV playback stops on connection and your
                          microphone keeps its mute setting. Allow{' '}
                          {uploadMbps(false)} Mbps upload for audio
                          {canShareCamera &&
                            ' or ' +
                              uploadMbps(true) +
                              ' Mbps to keep sharing your camera. Audio only stops your camera once connected'}
                          .
                        </p>
                        <button onClick={() => calls.suggestDirect(view.round)}>
                          Suggest direct audio
                        </button>
                        {canShareCamera && (
                          <button
                            onClick={() =>
                              calls.suggestDirect(view.round, true)
                            }
                          >
                            Suggest direct video
                          </button>
                        )}
                        <p>
                          Prepare direct audio now and switch automatically only
                          if the family service fails during this call. Cameras
                          and TV playback will stop on a switch.
                        </p>
                        <button
                          onClick={() =>
                            calls.suggestDirect(view.round, false, true)
                          }
                        >
                          Prepare backup audio
                        </button>
                      </>
                    )}
                  </details>
                )}
              </>
            ))}
          {view.moveResult === 'recovered' && (
            <p role="status">Backup audio connected.</p>
          )}
          {view.moveResult === 'moved' && (
            <p role="status">
              {view.video
                ? 'Direct video connected.'
                : 'Direct audio connected.'}
            </p>
          )}
          {!lease && controlToken && view.phase === 'live' && view.local && (
            <GroupTVControls
              key={view.local.id}
              forwarded={!!view.service}
              token={controlToken}
              calls={calls}
              round={view.round}
              local={view.local}
              seat={seat}
              size={names.length}
              remote={view.remote}
              cameraOff={view.cameraOff}
              setOnTV={setOnTV}
            />
          )}
          <div className="group-tiles">
            {names.map((name, i) => {
              const stream = i === seat ? view.local : view.remote.get(i);
              if (
                !stream ||
                (i === seat &&
                  (view.tvCamera ||
                    !stream.getVideoTracks().length ||
                    view.cameraOff.has(i)))
              )
                return null;
              return (
                <Tile
                  key={i}
                  stream={stream}
                  name={name + (i === seat ? ' (you)' : '')}
                  off={view.cameraOff.has(i)}
                  preview={i === seat}
                  silent={onTV === view.round}
                />
              );
            })}
          </div>
        </>
      )}
      {!view?.service && !lease && (!view || view.phase === 'invite') && (
        <details>
          <summary>Second screen</summary>
          <p>
            Move the call window to an extended TV display. Audio plays on this
            computer. Approve one call here within a minute.
          </p>
          <button type="button" onClick={open}>
            Open group TV window
          </button>
          {blocked && (
            <p role="alert">Allow pop-ups for this Home or continue here.</p>
          )}
        </details>
      )}
    </section>
  );
}
