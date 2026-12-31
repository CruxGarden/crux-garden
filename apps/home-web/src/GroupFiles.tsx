import { GuestFiles } from './GuestFiles';
import type { GuestRoute } from './groupRoom';
import { deferUntilOpen } from './channelOpen';
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { PeerFiles, type FileDestination } from './PeerFiles';

// Only the personal browser knows whether its current folder can receive a copy.
export const GroupDestination = createContext<FileDestination | undefined>(
  undefined,
);

const label = 'crux-private-files-1';
type Share = {
  serial: number;
  seat: number;
  channel: RTCDataChannel;
  phase: 'ask' | 'waiting' | 'confirming' | 'open' | 'ended';
  until: number;
  elapsed: number;
  timer: number;
};

// A separate ordered channel on an admitted link. Only its two endpoints
// can see the invitation. Never use the organizer to forward file data.
export function GroupFiles({
  peers,
  guest,
  names,
  token,
}: {
  peers: ReadonlyMap<number, RTCPeerConnection>;
  guest?: GuestRoute;
  names: string[];
  token: string;
}) {
  const destination = useContext(GroupDestination);
  const serial = useRef(0);
  const active = useRef<Share | undefined>(undefined);
  const [share, show] = useState<Share>();
  const [choosing, choose] = useState(false);
  const [other, select] = useState<number>();
  const [notice, report] = useState('');
  const [keepLocal, setKeepLocal] = useState(false);
  const [saving, setSaving] = useState(false);

  function release(s: Share) {
    clearTimeout(s.timer);
    s.channel.onopen =
      s.channel.onclose =
      s.channel.onerror =
      s.channel.onmessage =
        null;
    s.channel.close();
    if (active.current === s) active.current = undefined;
  }
  function finish(s: Share, message = '') {
    if (active.current !== s) return;
    release(s);
    show(undefined);
    report(message);
  }
  function disconnect(s: Share) {
    if (active.current !== s || s.phase !== 'open') return;
    release(s);
    s.phase = 'ended';
    active.current = s;
    show({ ...s });
  }
  function live(s: Share) {
    if (active.current !== s) return false;
    if (Date.now() >= s.until || performance.now() >= s.elapsed) {
      finish(s, 'Sharing request expired.');
      return false;
    }
    return true;
  }
  function send(s: Share, message: string) {
    try {
      s.channel.send(message);
    } catch {
      finish(s, 'Couldn’t start sharing.');
    }
  }
  function start(seat: number, channel: RTCDataChannel, incoming: boolean) {
    if (
      channel.label !== label ||
      !channel.ordered ||
      channel.maxRetransmits !== null ||
      channel.maxPacketLifeTime !== null
    ) {
      channel.close();
      return;
    }
    const prior = active.current;
    if (prior) {
      // Crossed requests on the same link keep the organizer's channel.
      // A guest must still approve it, even if they also asked to share.
      if (
        !incoming ||
        seat !== 0 ||
        prior.seat !== seat ||
        prior.phase !== 'waiting'
      ) {
        channel.close();
        return;
      }
      release(prior);
    }
    const s: Share = {
      serial: ++serial.current,
      seat,
      channel,
      phase: incoming ? 'ask' : 'waiting',
      until: Date.now() + 60000,
      elapsed: performance.now() + 60000,
      timer: 0,
    };
    active.current = s;
    s.timer = window.setTimeout(
      () => finish(s, 'Sharing request expired.'),
      60000,
    );
    channel.onclose = channel.onerror = () => {
      if (active.current !== s) return;
      if (s.phase !== 'open') return finish(s, 'Sharing request closed.');
      disconnect(s);
    };
    channel.onmessage = ({ data }) => {
      if (!live(s)) return;
      if (
        !(
          (s.phase === 'waiting' && data === 'approved') ||
          (s.phase === 'confirming' && data === 'ready')
        )
      )
        return finish(s, 'Sharing request closed.');
      clearTimeout(s.timer);
      channel.onmessage = null;
      s.phase = 'open';
      // Install the file listener before the next SCTP message can arrive.
      flushSync(() => show({ ...s }));
      if (!incoming) send(s, 'ready');
    };
    if (!incoming)
      deferUntilOpen(channel, () => finish(s, 'Sharing request closed.'), 1, 8);
    choose(false);
    report('');
    show({ ...s });
  }
  useLayoutEffect(() => {
    for (const [seat, pc] of peers)
      pc.ondatachannel = ({ channel }) => {
        if (other !== undefined) channel.close();
        else start(seat, channel, true);
      };
    return () => {
      for (const pc of peers.values()) pc.ondatachannel = null;
      if (active.current) release(active.current);
    };
  }, [peers, other]);
  function ask(seat: number) {
    if (active.current) return;
    try {
      start(seat, peers.get(seat)!.createDataChannel(label), false);
    } catch {
      report('Couldn’t request sharing.');
    }
  }
  function approve(request: Share) {
    const s = active.current;
    if (!s || s.serial !== request.serial || s.phase !== 'ask' || !live(s))
      return;
    s.phase = 'confirming';
    show({ ...s });
    send(s, 'approved');
  }

  const ended = share?.phase === 'ended';
  return (
    <section className="visit-picker" aria-label="Private files">
      {notice && <p role="status">{notice}</p>}
      {guest && other !== undefined ? (
        <GuestFiles
          route={guest}
          other={other}
          alias={names[other]!}
          token={token}
          destination={destination}
          back={() => select(undefined)}
        />
      ) : !share ? (
        choosing ? (
          <>
            <p>
              Only you and the selected person will see the files.
              {guest &&
                ' To share with another guest, both of you need each other saved with Meet now.'}
            </p>
            <button onClick={() => choose(false)}>Cancel</button>
            {[...peers.keys()].map((seat) => (
              <button key={seat} onClick={() => ask(seat)}>
                Share with {names[seat]}
              </button>
            ))}
            {guest &&
              guest.contacts.length > 0 &&
              names.map(
                (name, seat) =>
                  seat > 0 &&
                  seat !== guest.seat && (
                    <button
                      key={seat}
                      onClick={() => {
                        if (active.current) return;
                        choose(false);
                        report('');
                        select(seat);
                      }}
                    >
                      Share with {name}
                    </button>
                  ),
              )}
          </>
        ) : (
          <button onClick={() => choose(true)}>Share privately</button>
        )
      ) : (
        <div key={share.serial}>
          <p role="status">
            {share.phase === 'ask'
              ? `${names[share.seat]} wants to share files privately. Each file needs approval.`
              : share.phase === 'open'
                ? `Sharing only with ${names[share.seat]}. Download files before closing.`
                : ended
                  ? 'Sharing ended. Download any remaining file before closing.'
                  : `Waiting for ${names[share.seat]}…`}
          </p>
          <button
            disabled={ended && saving}
            onClick={() => {
              const s = active.current;
              if (s?.serial !== share.serial || s.phase !== share.phase) return;
              if (s.phase === 'open' && (keepLocal || saving)) disconnect(s);
              else finish(s);
            }}
          >
            {share.phase === 'ask'
              ? 'Decline sharing'
              : ended
                ? 'Close files'
                : share.phase === 'open'
                  ? 'Stop sharing'
                  : 'Cancel sharing'}
          </button>
          {share.phase === 'ask' && (
            <button onClick={() => approve(share)}>Allow sharing</button>
          )}
          {(share.phase === 'open' || ended) && (
            <PeerFiles
              recipient={names[share.seat]}
              destination={destination}
              token={token}
              channel={share.channel}
              ended={ended}
              onSavingProgress={setSaving}
              onKeepLocal={setKeepLocal}
            />
          )}
        </div>
      )}
    </section>
  );
}
