import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { messageLimit, type GardenPeer, type VisitEvent } from './gardenPeer';
import { SessionBuilder } from './SessionBuilder';
import type { Creation } from './SaveProject';
import { MobileCopy } from './MobileArchive';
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

export function MobileVisit({
  peer,
  visitor = 'Visitor',
  ended = false,
}: {
  peer: GardenPeer;
  visitor?: string;
  ended?: boolean;
}) {
  const [available, enable] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const [draft, edit] = useState('');
  const [failed, fail] = useState(false);
  const [delivered, receipt] = useState(0);
  const [blocked, setBlocked] = useState(false);
  const [last, recover] = useState<Creation>();
  const log = useRef<HTMLDivElement>(null);

  function block() {
    setBlocked(true);
    peer.blockBuilder();
  }
  function append(line: Line) {
    setLines((previous) => [...previous.slice(-199), line]);
  }
  // Advertise only after the file and Builder listeners have mounted.
  useEffect(() => {
    if (ended) return;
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
    // This peer has already been verified. A message can beat the hello
    // on the separate file channel. Retain it in the bounded log before
    // GardenPeer acknowledges it, keeping the section hidden until ready.
    receivers.set(peer, (event) => {
      if (event.state === 'receipt') receipt(event.sequence);
      else append({ text: event.value, mine: false });
    });
    files.addEventListener('message', receive);
    announce(hello);
    return () => {
      files.removeEventListener('message', receive);
      receivers.delete(peer);
    };
  }, [peer, ended]);
  useLayoutEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [lines]);

  return (
    <section
      className="visit-share"
      hidden={!available}
      aria-label="Messages and files"
    >
      <div className="visit-messages">
        {ended && (
          <p>
            Visit with <bdi>{visitor}</bdi>. Keep a copy before closing.
            Only delivered messages can be saved.
          </p>
        )}
        <div ref={log} role="log" aria-label="Visit messages">
          {!ended && !lines.length && (
            <p>
              Messages stay here during this visit. The other person can keep a
              copy.
            </p>
          )}
          {lines.map(({ text, mine, sequence }, index) => (
            <div key={index} className={mine ? 'mine' : 'theirs'}>
              <small>
                {mine ? 'You' : <bdi>{visitor}</bdi>}
                {sequence !== undefined &&
                  (sequence <= delivered
                    ? ' · Delivered'
                    : ended
                      ? ' · Delivery unknown'
                      : ' · Sending…')}
              </small>
              <div dir="auto">{text}</div>
            </div>
          ))}
        </div>
        {ended && draft.trim() && (
          <label>
            Unsent draft
            <textarea
              aria-label="Unsent draft"
              readOnly
              rows={2}
              value={draft}
              onFocus={(event) => event.currentTarget.select()}
            />
            Copy this before closing. It stays out of saved conversations.
          </label>
        )}
        {!ended && (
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
        )}
        {!ended && failed && <p role="alert">Message not sent. Try again.</p>}
        {lines.length > 0 && <MobileCopy lines={lines} delivered={delivered} />}
        <PeerFiles recipient={visitor} channel={peer.files} ended={ended} />
      </div>
      {!ended && (peer.project || peer.jam) &&
        (blocked ? (
          <p role="status">
            Builder is off for this visit. Chat and calls are still available.
          </p>
        ) : (
          <details className="visit-safety">
            <summary>Visit safety</summary>
            <p>
              Keep private details out of shared drafts. Visitors can keep a
              copy. Turning off Builder leaves your messages and calls
              connected.
            </p>
            <button onClick={block}>Turn off Builder for this visit</button>
          </details>
        ))}
      {/* An invitation may arrive before the file channel's hello.
          Keep the listeners ready inside the hidden section. */}
      {!ended && !blocked && (
        <SessionBuilder
          music={peer.jam}
          project={peer.project}
          recipient={visitor}
          recover={recover}
          block={block}
        />
      )}
      {last && (
        <details className="visit-recovery">
          <summary>Last shared draft</summary>
          <MobileCopy creation={last} />
        </details>
      )}
    </section>
  );
}
