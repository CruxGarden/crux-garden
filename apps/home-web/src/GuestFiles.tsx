import { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { PeerFiles, type FileDestination } from './PeerFiles';
import type { GuestRoute } from './groupRoom';
import { ReviewLink } from './reviewLink';

// No invitations via group chat. Either guest can back out while the
// meeting server waits for the other to select them independently.
export function GuestFiles({
  route,
  other,
  alias,
  token,
  destination,
  back,
}: {
  route: GuestRoute;
  other: number;
  alias: string;
  token: string;
  destination?: FileDestination;
  back: () => void;
}) {
  const [id, select] = useState('');
  const contact = route.contacts.find((item) => item.id === id);
  const current = useRef<ReviewLink | undefined>(undefined);
  const [waiting, wait] = useState(false);
  const [channel, ready] = useState<RTCDataChannel>();
  const [ended, end] = useState(false);
  const [keepLocal, setKeepLocal] = useState(false);
  const [saving, setSaving] = useState(false);
  useLayoutEffect(() => {
    const close = () => {
      current.current?.close();
      current.current = undefined;
    };
    route.signal.addEventListener('abort', close);
    return () => {
      route.signal.removeEventListener('abort', close);
      close();
    };
  }, [route]);

  async function connect() {
    if (!contact?.meeting || current.current || route.signal.aborted) return;
    wait(true);
    const lost = () => {
      if (current.current !== link) return;
      link.close();
      end(true);
    };
    const link = new ReviewLink(token, contact, route.seat < other, lost);
    current.current = link;
    try {
      const files = await link.openFiles(
        route.code,
        route.seat,
        other,
        route.relay,
      );
      if (current.current === link && files.readyState === 'open')
        flushSync(() => ready(files));
      else lost();
    } catch {
      lost();
    }
  }
  return (
    <>
      <button
        disabled={ended && saving}
        onClick={() => {
          if (channel && !ended && (keepLocal || saving)) {
            current.current?.close();
            end(true);
          } else back();
        }}
      >
        {ended ? 'Close files' : channel ? 'Stop sharing' : 'Cancel sharing'}
      </button>
      {ended ? (
        <p role="status">
          {channel
            ? 'Sharing ended. Download any remaining file before closing.'
            : 'Couldn’t connect. Check both saved contacts, group names and connection settings.'}
        </p>
      ) : channel ? (
        <p role="status">
          Sharing only with <bdi>{contact?.name}</bdi> as <bdi>{alias}</bdi>.
          Download files before closing.
        </p>
      ) : waiting ? (
        <p role="status">
          Waiting for <bdi>{contact?.name}</bdi> to choose you…
        </p>
      ) : (
        <>
          <p>
            Who is <bdi>{alias}</bdi> in your saved contacts? Both of you must
            choose each other within 45 seconds. Each file needs approval.
          </p>
          {route.contacts.map((person) => (
            <button
              key={person.id}
              aria-pressed={id === person.id}
              onClick={() => select(person.id)}
            >
              <bdi>{person.name}</bdi>
            </button>
          ))}
          {contact && (
            <>
              <p>
                Meet <bdi>{contact.name}</bdi> using{' '}
                <bdi>{contact.meeting}</bdi>. The meeting server can see network
                addresses and timing.{' '}
                {route.relay
                  ? 'Files travel only through the group’s family relay.'
                  : 'This direct connection shares your network address with the other guest.'}
              </p>
              <button onClick={() => void connect()}>Connect for files</button>
            </>
          )}
        </>
      )}
      {channel && (
        <PeerFiles
          recipient={contact?.name}
          destination={destination}
          token={token}
          channel={channel}
          ended={ended}
          onSavingProgress={setSaving}
          onKeepLocal={setKeepLocal}
        />
      )}
    </>
  );
}
