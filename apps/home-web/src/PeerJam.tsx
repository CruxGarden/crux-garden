import { useEffect, type RefObject, useState } from 'react';
import type { Original } from './AtlasInvitation';
import { SaveProject, type Creation } from './SaveProject';
import { Jam, initial, voices, toggle, validLane } from './jam';

declare const __MOBILE_VISIT__: boolean;

// This connection goes only to the local owner. The visitor never sees
// the bridge ID, credentials or any files from the Builder project.
function connectBuilder(token: string, jam: Jam, status: (s: string) => void) {
  const bridgeId = crypto.randomUUID();
  const previous = jam.state.mine;
  let closed = false,
    timer: number;
  const pending = new AbortController();
  function send(action: string) {
    if (typeof __MOBILE_VISIT__ !== 'undefined' && __MOBILE_VISIT__) throw Error();
    return fetch('/api/jam', {
      method: 'POST',
      mode: 'same-origin',
      redirect: 'error',
      signal: action === 'leave' ? undefined : pending.signal,
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action,
        bridgeId,
        ...(action === 'leave'
          ? {}
          : { ...jam.state.peer, beatEpoch: jam.beatEpoch }),
      }),
    });
  }
  function leave() {
    if (closed) return;
    closed = true;
    pending.abort();
    window.clearTimeout(timer);
    if (jam.linked) jam.setLane(previous);
    jam.linked = false;
    void send('leave').catch(() => {});
  }
  async function exchange(action: string) {
    const timeout = window.setTimeout(() => pending.abort(), 4000);
    try {
      const response = await send(action);
      if (!response.ok) throw Error();
      const data = await response.json();
      if (closed) return;
      if (data.ended || (!data.active && jam.linked)) throw Error();
      if (data.active) {
        const lane = { body: data.peerBody, voice: data.peerVoice };
        if (!validLane(lane)) throw Error();
        jam.linked = true;
        jam.setLane(lane);
        status('linked');
      }
      timer = window.setTimeout(() => void exchange('poll'), 200);
    } catch {
      if (closed) return;
      leave();
      status('ended');
    } finally {
      window.clearTimeout(timeout);
    }
  }
  void exchange('join');
  return leave;
}

export function PeerJam({
  channel,
  token,
  choosing,
  projectBusy,
  session,
  original,
  ended,
  recover,
  onBusy,
  block,
}: {
  block: () => void;
  channel: RTCDataChannel;
  choosing: boolean;
  projectBusy: boolean;
  session: RefObject<Jam | null>;
  original?: Original;
  ended: () => void;
  recover: (draft: Creation) => void;
  onBusy: (busy: boolean) => void;
  token?: string;
}) {
  const [state, render] = useState(initial);
  const [wide, expand] = useState(true);
  const [bridge, link] = useState('');
  const [open, ready] = useState(channel.readyState === 'open');
  const [cursor, focus] = useState(0);
  useEffect(() => {
    let last: Creation | undefined;
    const jam = new Jam(channel, (next) => {
      if (next.phase === 'active' && !jam.linked)
        last = { kind: 'music', title: 'Our loop', ...next.mine };
      if (next.phase === 'idle') {
        if (last) recover(last);
        last = undefined;
        ended();
      }
      render(next);
    });
    session.current = jam;
    const update = () => ready(channel.readyState === 'open');
    channel.addEventListener('open', update);
    channel.addEventListener('close', update);
    update();
    return () => {
      channel.removeEventListener('open', update);
      channel.removeEventListener('close', update);
      session.current = null;
      jam.dispose();
    };
  }, [channel, session, ended, recover]);
  const { phase, mine, peer, column, notice } = state;
  const active = phase === 'active';
  const linking = bridge === 'waiting' || bridge === 'linked';
  useEffect(() => {
    if (!active) {
      link('');
      expand(true);
      return;
    }
    if (linking && token && session.current)
      return connectBuilder(token, session.current, link);
  }, [active, linking, token, channel]);
  useEffect(() => {
    onBusy(phase !== 'idle');
  }, [onBusy, phase]);
  useEffect(() => {
    if (!session.current) return;
    session.current.busy = projectBusy;
    if (projectBusy && phase !== 'idle') session.current.stop();
  }, [projectBusy, phase, channel]);
  if (!open || projectBusy || (phase === 'idle' && !choosing && !notice))
    return null;
  if (!active)
    return (
      <div className="builder-session">
        {phase === 'offered' && (
          <p role="status">
            Make music together? Both people can hear your pattern.
            {token && ' Your desktop project stays private unless you choose to share its notes.'}
          </p>
        )}
        {phase === 'asking' ? (
          <span role="status">Waiting for your friend…</span>
        ) : (
          <button onClick={() => session.current?.join()}>
            {phase === 'offered' ? 'Join music' : 'Music'}
          </button>
        )}
        {phase !== 'idle' && (
          <button onClick={() => session.current?.stop()}>
            {phase === 'offered' ? 'Decline' : 'Cancel invitation'}
          </button>
        )}
        {phase === 'offered' && (
          <button onClick={block}>Block Builder for this visit</button>
        )}
        {notice && <small role="status">{notice}</small>}
      </div>
    );
  return (
    <section
      aria-label="Crux Garden Builder"
      className="builder-session"
      data-wide={wide || undefined}
    >
      <div className="builder-session-line">
        <strong>Shared Builder</strong>
        <button onClick={() => expand(!wide)}>
          {wide ? 'Show chat' : 'Expand'}
        </button>
        <button onClick={() => session.current?.stop()}>End music</button>
      </div>
      <div className="builder-session-line">
        <span>You</span>
        {voices.map((voice) => (
          <button
            key={voice}
            disabled={linking}
            aria-pressed={voice === mine.voice}
            onClick={() => session.current?.setLane({ ...mine, voice })}
          >
            {voice[0]!.toUpperCase() + voice.slice(1)}
          </button>
        ))}
        <small>Friend · {peer.voice}</small>
      </div>
      <div className="builder-session-scroll">
        <div
          className="builder-session-keys"
          role="group"
          aria-label="Music grid"
        >
          {Array.from({ length: 128 }, (_, i) => {
            const r = i >> 4,
              c = i % 16;
            const theirs = peer.body[r * 17 + c] === '1';
            return (
              <button
                key={i}
                tabIndex={cursor === i ? 0 : -1}
                disabled={linking}
                aria-label={
                  'Row ' +
                  (r + 1) +
                  ', step ' +
                  (c + 1) +
                  (theirs ? ', friend playing' : '')
                }
                aria-pressed={mine.body[r * 17 + c] === '1'}
                data-peer={theirs || undefined}
                data-playing={column === c || undefined}
                onFocus={() => focus(i)}
                onKeyDown={(e) => {
                  const move = (
                    {
                      ArrowUp: -16,
                      ArrowDown: 16,
                      ArrowLeft: -1,
                      ArrowRight: 1,
                    } as Record<string, number>
                  )[e.key];
                  if (!move) return;
                  e.preventDefault();
                  (
                    e.currentTarget.parentElement!.children[
                      (i + move + 128) % 128
                    ] as HTMLButtonElement
                  ).focus();
                }}
                onClick={() => session.current?.setLane(toggle(mine, r, c))}
              />
            );
          })}
        </div>
      </div>
      <small>
        Tap a step to play it on the next pass. Dots show your friend’s notes.
      </small>
      {!linking && (
        <SaveProject
          token={token}
          kind="music"
          title={original?.title ?? 'Our loop'}
          original={original}
          body={mine.body}
          voice={mine.voice}
        />
      )}
      {token && !original && (
        <div className="builder-session-line">
          <button
            disabled={column < 0 && !linking}
            onClick={() => link(linking ? '' : 'waiting')}
          >
            {linking ? 'Disconnect project' : 'Use desktop project'}
          </button>
          <small role="status">
            {bridge === 'waiting'
              ? 'In Builder on this Home, open a music project and choose Build together.'
              : bridge === 'linked'
                ? 'Builder is playing both parts. Edit your pattern there.'
                : bridge === 'ended'
                  ? 'Builder disconnected. You can keep playing here.'
                  : 'Your shared loop ends when either of you leaves.'}
          </small>
        </div>
      )}
    </section>
  );
}
