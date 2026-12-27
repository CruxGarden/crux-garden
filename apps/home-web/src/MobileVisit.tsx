import { useLayoutEffect, useRef, useState } from 'react';
import { messageLimit, type GardenPeer, type VisitEvent } from './gardenPeer';
import { PeerFiles } from './PeerFiles';

type TextEvent = Extract<VisitEvent, { state: 'message' | 'receipt' }>;
type Line = { text: string; mine: boolean; sequence?: number };
const receivers = /* @__PURE__ */ new WeakMap<
  GardenPeer,
  (event: TextEvent) => void
>();

export function deliverMobile(peer: GardenPeer, event: TextEvent) {
  receivers.get(peer)?.(event);
}

// A TV understands calls and saving the connection, but may close the visit
// on unexpected text. Negotiate on the file channel after verification. These
// frames cannot be mistaken for a pin, an offer or a transfer acknowledgement.
const hello = 'mobile-share-v1:hello';
const ready = 'mobile-share-v1:ready';

export function MobileVisit({ peer }: { peer: GardenPeer }) {
  const [available, enable] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const [draft, edit] = useState('');
  const [failed, fail] = useState(false);
  const [delivered, receipt] = useState(0);
  const log = useRef<HTMLDivElement>(null);

  function append(line: Line) {
    setLines((previous) => [...previous.slice(-199), line]);
  }
  useLayoutEffect(() => {
    const { files } = peer;
    let answered = false;
    let confirmed = false;
    function announce(frame: string) {
      try {
        files.send(frame);
      } catch {
        // The call owns channel closure. Don't retry or contact another peer.
      }
    }
    function receive({ data }: MessageEvent) {
      if (data !== hello && data !== ready) return;
      if (data === hello && !answered) {
        answered = true;
        announce(ready);
      }
      if (!confirmed) {
        confirmed = true;
        enable(true);
      }
    }
    receivers.set(peer, (event) => {
      if (!confirmed) return;
      if (event.state === 'receipt') receipt(event.sequence);
      else append({ text: event.value, mine: false });
    });
    files.addEventListener('message', receive);
    announce(hello);
    return () => {
      files.removeEventListener('message', receive);
      receivers.delete(peer);
    };
  }, [peer]);
  useLayoutEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [lines]);

  return (
    <section hidden={!available} aria-label="Messages and files">
      <div ref={log} role="log" aria-label="Visit messages">
        {!lines.length && (
          <p>
            Messages stay here during this visit. The other person can keep a
            copy.
          </p>
        )}
        {lines.map(({ text, mine, sequence }, index) => (
          <div key={index} className={mine ? 'mine' : 'theirs'}>
            <small>
              {mine ? 'You' : 'Visitor'}
              {sequence !== undefined &&
                (sequence <= delivered ? ' · Delivered' : ' · Sending…')}
            </small>
            <div dir="auto">{text}</div>
          </div>
        ))}
      </div>
      <form
        className="visit-compose"
        onSubmit={(event) => {
          event.preventDefault();
          if (!available || !peer.send(draft)) {
            fail(true);
            return;
          }
          append({ text: draft, mine: true, sequence: peer.lastSent });
          edit('');
          fail(false);
        }}
      >
        <textarea
          aria-label="Visit message"
          rows={2}
          maxLength={messageLimit}
          placeholder="Message"
          value={draft}
          onChange={(event) => edit(event.target.value)}
        />
        <button type="submit" disabled={!draft.trim()}>
          Send
        </button>
      </form>
      {failed && <p role="alert">Message not sent. Try again.</p>}
      <PeerFiles channel={peer.files} />
    </section>
  );
}
