import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { lightingAt, surfaceStyle } from '../../../apps/home-web/src/Plasma';
import '../../../apps/home-web/src/home.css';
import './visit.css';
import { session } from './session';
import { synthetic } from './synthetic';

function Tile({ id, stream, remove }) {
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

function Visit() {
  const [view, set] = useState({ status: 'Connecting', peers: [] });
  const [manage, setManage] = useState(false);
  const [policy, select] = useState('Auto');
  const conn = useRef(null);
  useEffect(() => {
    const secret = location.hash.slice(1);
    history.replaceState(null, '', '/');
    const app = session(secret, set);
    conn.current = app;
    function end() {
      app.leave();
    }
    function key(e) {
      if (e.key === 'Escape' || e.key === 'BrowserBack') {
        e.preventDefault();
        end();
        return;
      }
      if (e.key === 'Enter' && e.repeat) {
        e.preventDefault();
        return;
      }
      if (!['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp'].includes(e.key))
        return;
      e.preventDefault();
      const all = [...document.querySelectorAll('button:enabled')];
      const dir = ['ArrowUp', 'ArrowLeft'].includes(e.key) ? -1 : 1;
      all[
        (all.indexOf(document.activeElement) + all.length + dir) % all.length
      ]?.focus();
    }
    addEventListener('pagehide', end);
    addEventListener('keydown', key);
    return () => {
      removeEventListener('pagehide', end);
      removeEventListener('keydown', key);
      end();
    };
  }, []);
  useLayoutEffect(() => {
    if (view.id)
      document.querySelector(view.stream ? '#mute' : '#decline')?.focus();
  }, [view.id, view.stream]);
  const call = conn.current;
  const sky = lightingAt(new Date().getHours());
  return (
    <main
      className="room"
      data-light={sky.nearest}
      style={surfaceStyle(sky, 'Clear')}
      data-epoch={view.epoch}
      data-host={view.host}
    >
      <div className="visitTop">
        <h1>Visit family</h1>
        <span>{view.id} · Synthetic media</span>
      </div>
      <div role="status">
        {view.status}
        {view.host &&
          ' · ' +
            (view.host === 'Direct' ? 'Direct' : 'Hosted by ' + view.host)}
        {view.host && view.backup && ' · Backup ' + view.backup}
      </div>
      {view.id && !view.ended && !view.stream && (
        <div className="invite">
          <h2>Join the family call?</h2>
          <p>
            This local trial uses silent test tracks and animated lights. Your
            camera and microphone stay off.
          </p>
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
                Auto: 'Direct or through Birch or Willow',
                Direct: 'Only between participants',
                Hosted: 'Only through Birch or Willow',
              }[policy]
            }
          </p>
          <div className="buttons">
            <button id="decline" onClick={() => call.leave()}>
              Decline
            </button>
            <button
              onClick={() => call.join((id) => synthetic(id, false), policy)}
            >
              Audio only
            </button>
            <button
              className="primary"
              onClick={() => call.join((id) => synthetic(id, true), policy)}
            >
              Join with video
            </button>
          </div>
        </div>
      )}
      {view.stream && (
        <>
          <div className="tiles">
            <Tile id="You" stream={view.stream} />
            {view.peers.map(([id, stream]) => (
              <Tile
                key={id}
                id={id}
                stream={stream}
                remove={view.owner && manage ? () => call.remove(id) : null}
              />
            ))}
          </div>
          <div className="buttons">
            <button
              id="mute"
              aria-pressed={view.muted}
              onClick={() => call.mute()}
            >
              {view.muted ? 'Unmute' : 'Mute'}
            </button>
            {view.owner && (
              <button aria-pressed={manage} onClick={() => setManage(!manage)}>
                Manage people
              </button>
            )}
            <button onClick={() => call.leave()}>Leave</button>
          </div>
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
            </div>
          )}
        </>
      )}
    </main>
  );
}

createRoot(document.getElementById('root')).render(<Visit />);
