import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { watchController } from '../../../apps/home-web/src/visitController';
import { PeerFiles } from '../../../apps/home-web/src/PeerFiles';
import { lightingAt, surfaceStyle } from '../../../apps/home-web/src/Plasma';
import '../../../apps/home-web/src/home.css';
import './visit.css';
import { session } from './session';
import { synthetic } from './synthetic';

// Follow rendered rows, including a wrapped invitation or a second row of tiles.
// Stop at the edges so holding an arrow cannot wrap onto a different action.
function moveFocus(key) {
  const buttons = [
    ...document.querySelectorAll(
      '.room button:enabled, .room input:enabled, .room a[download]',
    ),
  ];
  const active = document.activeElement;
  if (!buttons.includes(active)) {
    document
      .querySelector('#decline, #mute:enabled, #video:enabled, #return, #leave')
      ?.focus();
    return;
  }
  const horizontal = key === 'ArrowLeft' || key === 'ArrowRight';
  const direction = key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1;
  const center = (button) => {
    const { x, y, width, height } = button.getBoundingClientRect();
    return { x: x + width / 2, y: Math.round(y + height / 2) };
  };
  const origin = center(active);
  const targets = buttons
    .map((button) => {
      const point = center(button);
      return { button, dx: point.x - origin.x, dy: point.y - origin.y };
    })
    .filter(({ dx, dy }) =>
      horizontal ? dy === 0 && dx * direction > 0 : dy * direction > 0,
    )
    .sort(
      (a, b) =>
        Math.abs(a.dy) - Math.abs(b.dy) || Math.abs(a.dx) - Math.abs(b.dx),
    );
  targets[0]?.button.focus();
}

function Tile({ id, stream, remove, paused }) {
  const ref = useRef(null);
  const video = stream.getVideoTracks().length > 0;
  useLayoutEffect(() => {
    const player = ref.current;
    player.srcObject = stream;
    return () => {
      player.pause();
      player.srcObject = null;
    };
  }, [stream]);
  return (
    <div className="tile">
      <video aria-label={id} ref={ref} playsInline autoPlay muted />
      {!video && <span>Audio only</span>}
      {paused && <span>Video paused</span>}
      <div>
        {id}
        {remove && (
          <button aria-label={'Remove ' + id} onClick={remove}>
            Remove
          </button>
        )}
      </div>
    </div>
  );
}

function FileSharing({ call, view }) {
  const { files, filePeers, epoch } = view;
  if (view.host !== 'Direct')
    return <p>File sharing is only available on a Direct call.</p>;
  if (!files)
    return (
      <div className="buttons" key={epoch}>
        {filePeers.map((id) => (
          <button key={id} onClick={() => call.shareFiles(id, epoch)}>
            Share files with {id}
          </button>
        ))}
      </div>
    );
  const { id, phase, stop, accept } = files;
  return (
    <section
      key={files.key}
      id="sharing"
      aria-label={'File sharing with ' + id}
    >
      {phase === 'open' ? (
        <>
          <div className="buttons">
            <span>
              Sharing only with {id}. Download before closing or changing
              connections.
            </span>
            <button onClick={stop}>Close sharing</button>
          </div>
          <PeerFiles channel={files.channel} recipient={id} />
        </>
      ) : phase === 'incoming' ? (
        <div className="buttons">
          <span role="status">
            {id} wants to share files. Accept each file separately.
          </span>
          <button onClick={stop}>Decline sharing</button>
          <button onClick={accept}>Allow sharing with {id}</button>
        </div>
      ) : (
        <div className="buttons">
          <span role="status">Waiting for {id} to allow file sharing.</span>
          <button onClick={stop}>Cancel sharing</button>
        </div>
      )}
    </section>
  );
}

function Composer({ call, audience }) {
  const [text, setText] = useState('');
  return (
    <form
      className="buttons"
      onSubmit={(e) => {
        e.preventDefault();
        if (call.message(audience, text)) setText('');
      }}
    >
      <button type="button" onClick={() => setText('Hello!')}>
        Hello
      </button>
      <button type="button" onClick={() => setText('Can you hear me?')}>
        Sound check
      </button>
      <input
        autoComplete="off"
        aria-label="Message"
        placeholder="Message"
        maxLength={512}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <button disabled={!text.trim()}>Send</button>
    </form>
  );
}

function Chat({ call, chat, id }) {
  const log = useRef(null);
  useLayoutEffect(() => {
    log.current.scrollTop = log.current.scrollHeight;
  }, [chat.lines]);
  const others = chat.ids.filter((name) => name !== id);
  return (
    <section className="call-chat" aria-label="Call chat">
      <div className="buttons">
        <span>
          {others.length
            ? 'To ' + others.join(', ')
            : 'Waiting for another person to open chat.'}
        </span>
        <button autoFocus id="close-chat" onClick={call.closeChat}>
          Close chat
        </button>
      </div>
      <div role="log" aria-label="Call messages" ref={log}>
        {chat.lines.map(({ from, body }, index) => (
          <div key={index}>
            <strong>{from === id ? 'You' : from}</strong> <bdi>{body}</bdi>
          </div>
        ))}
      </div>
      {chat.failed && (
        <span role="alert">
          Message not sent. Check who is here and try again.
        </span>
      )}
      {others.length > 0 && (
        <Composer key={chat.audience} call={call} audience={chat.audience} />
      )}
    </section>
  );
}

// This context only reviews permission to ring. It never starts a session.
function OwnerReview() {
  const [group, show] = useState(null);
  const [status, report] = useState('Checking group');
  const [pending, setPending] = useState(false);
  const finished = useRef(false);
  const sky = lightingAt(new Date().getHours());
  function end(message) {
    finished.current = true;
    show(null);
    report(message);
  }
  useEffect(() => {
    async function begin() {
      const review = await window.ownerTrial('review');
      if (!review) return end('Review ended');
      show(review);
      report(review.saveOnly ? 'Compare codes with each owner' : 'Saved group');
      const accepted = await window.ownerTrial('wait');
      if (finished.current) return;
      if (review.saveOnly) end(accepted ? 'Group saved' : 'Setup cancelled');
      else end(accepted ? 'Codes matched on every TV' : 'Call cancelled');
    }
    void begin().catch(() => end('Review ended'));
  }, []);
  useLayoutEffect(() => {
    if (group) document.querySelector('#decline').focus();
    else document.querySelector('[role="status"]').focus();
  }, [group, pending]);
  function cancel() {
    if (group.saveOnly) void window.ownerTrial('cancel');
    end(group.saveOnly ? 'Setup cancelled' : 'Ringing allowed');
  }
  async function decide() {
    if (group.saveOnly) {
      setPending(true);
      report('Waiting for other owners');
      await window.ownerTrial('confirm', group.code);
    } else {
      end('Stopping ringing');
      const stopped = await window.ownerTrial('stopRinging');
      end(stopped ? 'Ringing permission removed' : 'Could not confirm removal');
    }
  }
  return (
    <main
      className="room"
      data-light={sky.nearest}
      style={surfaceStyle(sky, 'Clear')}
      onKeyDown={(e) => {
        if (!group) return;
        if (e.key === 'Escape') cancel();
        if (e.key.startsWith('Arrow')) moveFocus(e.key);
        if (e.repeat && ['Enter', ' '].includes(e.key)) e.preventDefault();
      }}
    >
      <h1>Private owner review</h1>
      <div role="status" tabIndex={-1}>
        {status}
      </div>
      {group && (
        <div className="invite">
          <h2>
            {group.id} with {group.others.join(', ')}
          </h2>
          {group.saveOnly ? (
            <>
              <p>
                Compare all nine digits in person or over a separate trusted
                call.
              </p>
              <output>{group.code}</output>
              <p>
                Allow {group.callerName} to ring this group on {group.id} during
                this trial? Saving won’t start a call.
              </p>
            </>
          ) : (
            <p>
              {group.callerName} can ring this group. Stop ringing to cancel
              this attempt and prevent future rings on {group.id}. Your contacts
              stay saved.
            </p>
          )}
          <div className="buttons">
            <button id="decline" onClick={cancel}>
              {group.saveOnly ? 'Cancel' : 'Keep'}
            </button>
            <button
              className="primary"
              disabled={pending}
              onClick={() => void decide()}
            >
              {group.saveOnly ? 'Save group' : 'Stop ringing'}
            </button>
          </div>
        </div>
      )}
    </main>
  );
}

function Visit() {
  const [view, set] = useState({ status: 'Connecting', peers: [] });
  const [review, setReview] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [forget, setForget] = useState(false);
  const [manage, setManage] = useState(false);
  const [microphone, setMicrophone] = useState(false);
  const [allowBackup, setAllowBackup] = useState(false);
  const [policy, select] = useState('Auto');
  const [hosts, chooseHosts] = useState('Both');
  const conn = useRef(null);
  const removing = useRef(false);
  useEffect(() => {
    const secret = location.hash.slice(1);
    history.replaceState(null, '', '/');
    let done = false;
    function cancel() {
      if (done) return;
      done = true;
      setReview(null);
      set({ status: 'Connection cancelled', peers: [], ended: true });
    }
    async function begin() {
      let invitation = secret,
        control;
      if (window.contactTrial) {
        let group = await window.contactTrial('review');
        if (group?.dial || group?.waiting) {
          if (done) return;
          setReview(group);
          set({
            status: group.dial ? 'Saved group' : 'Ready for a call',
            peers: [],
          });
          group = await window.contactTrial('incoming');
        }
        if (!group || done) return cancel();
        setReview(group);
        set({
          status: group.privateSetup
            ? 'Waiting for owner approval'
            : group.caller
              ? group.caller === group.id
                ? 'Ringing'
                : group.caller + ' is calling'
              : 'Compare codes',
          peers: [],
        });
        control = await window.contactTrial('wait');
        if (control?.saved && !done) {
          setReview(null);
          set({ status: 'Group saved', peers: [], ended: true });
          return;
        }
        invitation = control?.invitation;
        if (!invitation || done) return cancel();
        setReview(null);
        set({ status: 'Connecting', peers: [] });
      }
      conn.current = session(invitation, set, control);
    }
    void begin().catch(cancel);
    function end() {
      if (document.querySelector('#keep')) {
        setForget(false);
        return;
      }
      if (
        document.querySelector('#sharing') &&
        (!document.querySelector('#close-chat') ||
          document.activeElement.closest('#sharing'))
      ) {
        conn.current?.closeFiles();
        return;
      }
      if (document.querySelector('#close-chat')) {
        conn.current?.closeChat();
        return;
      }
      if (conn.current) conn.current.leave();
      else if (!done) {
        cancel();
        void window.contactTrial?.('cancel');
      }
    }
    function key(e) {
      if (
        e.defaultPrevented ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.isComposing
      )
        return;
      if (['Escape', 'BrowserBack', 'GoBack'].includes(e.key)) {
        e.preventDefault();
        if (!e.repeat) end();
        return;
      }
      if (e.target instanceof HTMLInputElement && e.target.type !== 'file') {
        const field = e.target;
        if (e.key === 'Enter' && e.repeat) e.preventDefault();
        // Keep normal text editing. A remote can move to Send at the
        // right edge and back to the suggested messages at the left.
        if (
          !['ArrowUp', 'ArrowDown'].includes(e.key) &&
          !(
            e.key === 'ArrowRight' &&
            field.selectionStart === field.value.length
          ) &&
          !(e.key === 'ArrowLeft' && field.selectionEnd === 0)
        )
          return;
      }
      if (['Enter', ' ', 'Select'].includes(e.key)) {
        // Native buttons handle keyboard activation. Some remotes send Select.
        if (e.repeat || e.key === 'Select') e.preventDefault();
        if (
          !e.repeat &&
          e.key === 'Select' &&
          e.target instanceof Element &&
          e.target.matches(
            'button:enabled, input[type=file]:enabled, a[download]',
          )
        )
          e.target.click();
        return;
      }
      if (['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
        e.preventDefault();
        moveFocus(e.key);
      }
    }
    function hide() {
      if (conn.current) conn.current.leave();
      else if (!done) {
        done = true;
        void window.contactTrial?.('cancel');
      }
    }
    const stopController = watchController(
      window,
      (_, direction) => moveFocus(direction),
      () => {
        const target = document.activeElement;
        if (
          target?.matches('.room button:enabled, .room a[download]') &&
          target.checkVisibility()
        )
          target.click();
      },
      end,
    );
    addEventListener('pagehide', hide);
    addEventListener('keydown', key);
    return () => {
      stopController();
      removeEventListener('pagehide', hide);
      removeEventListener('keydown', key);
      hide();
    };
  }, []);
  useLayoutEffect(() => {
    // Keep the same person focused across updates. If their tile disappears,
    // return to Manage people instead of selecting the next Remove button.
    const active = document.activeElement;
    if (
      active.matches(
        '.room button:enabled, .room input:enabled, .room a[download]',
      )
    ) {
      active.scrollIntoView({ block: 'nearest' });
    } else if (review || view.returning)
      document.querySelector('#decline')?.focus();
    else if (view.ended || (view.suspended && view.muted)) {
      // Unmute is disabled while reconnecting. Require a new arrow press
      // before focusing Leave so an interrupted press cannot hang up.
      document.querySelector('[role="status"]').focus();
    } else if (view.question?.transfer && !forget) {
      document.querySelector('#keep-control')?.focus();
    } else if (view.id) {
      const fallback = removing.current ? '#manage' : '#mute';
      document.querySelector(view.stream ? fallback : '#decline')?.focus();
    }
  });
  useLayoutEffect(() => {
    if (forget) document.querySelector('#keep')?.focus();
  }, [forget]);
  useEffect(() => {
    if (!view.canAsk) return;
    const timer = setTimeout(
      () => set((v) => ({ ...v, canAsk: false })),
      60000,
    );
    return () => clearTimeout(timer);
  }, [view.canAsk]);
  const call = conn.current;
  const sky = lightingAt(new Date().getHours());
  return (
    <main
      className="room"
      onFocus={(event) => {
        removing.current = !!event.target.closest('.tile');
      }}
      data-light={sky.nearest}
      style={surfaceStyle(sky, 'Clear')}
      data-epoch={view.epoch}
      data-host={view.host}
    >
      <div className="visitTop">
        <h1>Visit family</h1>
        <span>{view.id} · Synthetic media</span>
      </div>
      <div role="status" tabIndex={-1}>
        {view.status}
        {view.standbyReady && ' · Willow ready'}
        {view.host && view.transferred && ' · Control by Willow'}
        {view.host &&
          ' · ' +
            (view.host === 'Direct' ? 'Direct' : 'Hosted by ' + view.host)}
        {view.host && view.backup && ' · Backup ' + view.backup}
      </div>
      {view.canAsk && (
        <div className="buttons">
          <button
            id="return"
            onClick={() => {
              const next = call.ask();
              if (!next) return;
              conn.current = next;
              setManage(false);
              setMicrophone(false);
              setAllowBackup(false);
              select(null);
              set({
                status: 'Waiting for everyone',
                peers: [],
                returning: true,
              });
            }}
          >
            Ask to return
          </button>
        </div>
      )}
      {view.returning && (
        <div className="buttons">
          <button id="decline" onClick={() => call.leave()}>
            Cancel
          </button>
        </div>
      )}
      {review && (review.dial || review.waiting || review.privateSetup) && (
        <div className="invite" key="waiting">
          <h2>{review.dial ? review.others.join(', ') : review.id}</h2>
          <p>
            {review.dial
              ? 'Ring this group? Each person can decline.'
              : 'Microphone and camera off.'}
          </p>
          <div className="buttons">
            <button
              id="decline"
              onClick={() => void window.contactTrial('cancel')}
            >
              {review.dial ? 'Cancel' : 'Back'}
            </button>
            {review.dial && (
              <button
                className="primary"
                onClick={() => void window.contactTrial('ring')}
              >
                Ring group
              </button>
            )}
          </div>
        </div>
      )}
      {review?.code && (
        <div className="invite" key="review">
          <h2>
            Connect {review.id} with {review.others.join(', ')}?
          </h2>
          <p>
            Compare this code on every screen in person or over a separate
            trusted call.
          </p>
          <output>{review.code}</output>
          <p>
            Everyone chooses audio and video separately. No access to files or
            home controls.
          </p>
          <div className="buttons">
            <button
              id="decline"
              onClick={() => void window.contactTrial('cancel')}
            >
              {review.caller && review.caller !== review.id
                ? 'Decline'
                : 'Cancel'}
            </button>
            <button
              className="primary"
              disabled={confirming}
              onClick={() => {
                setConfirming(true);
                set({ status: 'Waiting for everyone', peers: [] });
                void window.contactTrial('confirm', review.code);
              }}
            >
              Codes match
            </button>
          </div>
        </div>
      )}
      {view.id && !view.ended && !view.stream && !forget && (
        <div className="invite">
          <h2>Join the family call?</h2>
          <p>
            This local trial uses silent test tracks and animated lights. Your
            camera and microphone stay off.
          </p>
          <button
            aria-pressed={microphone}
            onClick={() => setMicrophone(!microphone)}
          >
            Test mic {microphone ? 'on' : 'off'}
          </button>
          {policy && policy !== 'Direct' && (
            <>
              <p>Who may forward your call?</p>
              <div className="buttons">
                {['Both', 'Birch', 'Willow'].map((name) => (
                  <button
                    key={name}
                    aria-pressed={hosts === name}
                    onClick={() => chooseHosts(name)}
                  >
                    {name === 'Both' ? 'Either Home' : name + ' only'}
                  </button>
                ))}
              </div>
            </>
          )}
          <p>Allow connections</p>
          <div className="buttons">
            {['Auto', 'Direct', 'Hosted'].map((p) => (
              <button
                key={p}
                aria-pressed={p === policy}
                onClick={() => select(p)}
              >
                {p}
              </button>
            ))}
          </div>
          <p>
            {
              {
                null: 'Choose how to connect again.',
                Auto:
                  'Direct or through ' +
                  (hosts === 'Both' ? 'Birch or Willow' : hosts),
                Direct: 'Only between participants',
                Hosted:
                  'Only through ' +
                  (hosts === 'Both' ? 'Birch or Willow' : hosts),
              }[policy]
            }
          </p>
          {view.backupOffered && (
            <>
              <p>
                With everyone's permission, Willow can keep the guest list and
                connection choices in case Birch stops. A planned switch needs
                another vote.
              </p>
              <div className="buttons">
                <button
                  aria-pressed={allowBackup}
                  onClick={() => setAllowBackup(!allowBackup)}
                >
                  Allow Willow to take over
                </button>
              </div>
            </>
          )}
          <div className="buttons">
            <button id="decline" onClick={() => call.leave()}>
              Decline
            </button>
            <button
              disabled={!policy}
              onClick={() =>
                call.join(
                  (id) => synthetic(id, false),
                  policy,
                  allowBackup,
                  microphone,
                  hosts,
                )
              }
            >
              Audio only
            </button>
            <button
              className="primary"
              disabled={!policy}
              onClick={() =>
                call.join(
                  (id) => synthetic(id, true),
                  policy,
                  allowBackup,
                  microphone,
                  hosts,
                )
              }
            >
              Join with video
            </button>
          </div>
        </div>
      )}
      {view.stream && !forget && (
        <>
          {view.question?.transfer && (
            <div className="buttons" key={view.question.key}>
              <span>
                Switch control to Willow? Everyone must agree within 30 seconds.
                Chat and sharing will close. If the switch fails the call ends.
                No one can return after leaving.
              </span>
              <button
                id="keep-control"
                onClick={() => call.vote(view.question.key, false)}
              >
                Keep Birch
              </button>
              <button
                disabled={view.question.voted}
                onClick={() => call.vote(view.question.key, true)}
              >
                {view.question.voted
                  ? 'Waiting for everyone'
                  : 'Switch control'}
              </button>
            </div>
          )}
          {view.question && !view.question.transfer && (
            <div key={view.question.key} className="buttons">
              <span>{view.question.id} wants to return</span>
              <button onClick={() => call.vote(view.question.key, false)}>
                Decline {view.question.id}
              </button>
              <button onClick={() => call.vote(view.question.key, true)}>
                Allow {view.question.id}
              </button>
            </div>
          )}
          <div className="tiles">
            <Tile id="You" stream={view.stream} paused={view.videoPaused} />
            {view.peers.map(([id, stream]) => (
              <Tile
                key={id}
                id={id}
                stream={stream}
                remove={
                  view.owner && manage && !view.suspended
                    ? () => call.remove(id)
                    : null
                }
              />
            ))}
          </div>
          <div className="buttons">
            <button
              id="mute"
              disabled={view.suspended && view.muted}
              aria-pressed={view.muted}
              onClick={() => call.mute()}
            >
              {view.muted ? 'Unmute' : 'Mute'}
            </button>
            {view.stream.getVideoTracks().length > 0 && (
              <button
                id="video"
                disabled={view.suspended && view.videoPaused}
                aria-pressed={view.videoPaused}
                onClick={() => call.toggleVideo()}
              >
                {view.videoPaused ? 'Resume video' : 'Pause video'}
              </button>
            )}
            {view.owner && (
              <button
                id="manage"
                aria-pressed={manage}
                onClick={() => setManage(!manage)}
              >
                Manage people
              </button>
            )}
            <button id="leave" onClick={() => call.leave()}>
              Leave
            </button>
          </div>
          {window.contactTrial &&
            view.host &&
            !view.changing &&
            !view.suspended &&
            (view.chat ? (
              <Chat call={call} chat={view.chat} id={view.id} />
            ) : (
              <div className="buttons">
                <button onClick={call.openChat}>Open chat</button>
                <span>
                  The family gateway can read chat. Closing chat or changing
                  connections clears it.
                </span>
              </div>
            ))}
          {window.contactTrial &&
            view.host &&
            !view.changing &&
            !view.suspended && <FileSharing call={call} view={view} />}
          {view.owner && (
            <div className="buttons">
              <span>Move call</span>
              {['Auto', 'Direct', 'Birch', 'Willow'].map((host) => (
                <button
                  key={host}
                  disabled={view.changing || view.host === host}
                  onClick={() => call.move(host)}
                >
                  {host}
                </button>
              ))}
              {view.host &&
                view.standbyReady &&
                !view.changing &&
                !view.suspended &&
                !view.question && (
                  <button onClick={() => call.transfer(view.epoch)}>
                    Ask to switch control to Willow
                  </button>
                )}
            </div>
          )}
        </>
      )}
      {window.contactTrial &&
        view.id &&
        !view.ended &&
        (forget ? (
          <div className="invite">
            <h2>Forget this group?</h2>
            <p>
              This Home leaves immediately. Others can stay connected. Rejoining
              requires a new group code.
            </p>
            <div className="buttons">
              <button id="keep" onClick={() => setForget(false)}>
                Keep
              </button>
              <button
                onClick={() => {
                  call.leave();
                  void window.contactTrial('forget').then((cleared) =>
                    set({
                      status: cleared
                        ? 'Group forgotten'
                        : 'Visit ended. Could not confirm removal.',
                      peers: [],
                      ended: true,
                    }),
                  );
                }}
              >
                Forget and leave
              </button>
            </div>
          </div>
        ) : (
          <div className="buttons">
            <button
              onClick={() => {
                call.closeChat();
                call.closeFiles();
                setForget(true);
              }}
            >
              Forget group
            </button>
          </div>
        ))}
    </main>
  );
}

createRoot(document.getElementById('root')).render(
  window.ownerTrial ? <OwnerReview /> : <Visit />,
);
