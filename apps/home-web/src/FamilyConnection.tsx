import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { contactRequest, type Contact } from './VisitContacts';

export type RelayPass = {
  format: 'crux-family-relay-1';
  address: string;
  expires: number;
  user: string;
  credential: string;
};

function validAddress(value: string) {
  const local = /^turn:127\.0\.0\.1:([1-9]\d{0,4})\?transport=tcp$/.exec(value);
  if (local) return Number(local[1]) <= 65535;
  const tls = /^turns:([a-zA-Z0-9.-]{1,253}):([1-9]\d{0,4})$/.exec(value);
  if (!tls || Number(tls[2]) > 65535) return false;
  const labels = tls[1]!.split('.');
  return (
    labels.length > 1 &&
    /^[a-zA-Z]/.test(labels.at(-1)!) &&
    labels.every((part) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(part))
  );
}

// A pass is local provisioning. Never parse it out of a visit invitation.
export function connection(pass: RelayPass): RTCIceServer {
  if (
    !pass ||
    Object.keys(pass).length !== 5 ||
    pass.format !== 'crux-family-relay-1' ||
    typeof pass.address !== 'string' ||
    !validAddress(pass.address) ||
    typeof pass.user !== 'string' ||
    !/^[a-f0-9]{32}$/.test(pass.user) ||
    typeof pass.credential !== 'string' ||
    !/^[a-f0-9]{64}$/.test(pass.credential) ||
    !Number.isSafeInteger(pass.expires) ||
    pass.expires * 1000 <= Date.now() ||
    pass.expires * 1000 > Date.now() + 90 * 86400000 + 60000
  )
    throw Error();
  return {
    urls: [pass.address],
    username: pass.user,
    credential: pass.credential,
  };
}

export async function loadPass(
  token: string,
  selected: Contact | undefined,
  pass: RelayPass | undefined,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  if (pass && !selected?.relay) return connection(pass);
  const saved = selected?.relay;
  if (!selected || !saved || pass) throw Error();
  const config = await contactRequest<RelayPass>(
    token,
    { op: 'useRelay', id: selected.id, setup: saved.setup },
    AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  );
  signal.throwIfAborted();
  if (config.address !== saved.address || config.expires !== saved.expires)
    throw Error();
  return connection(config);
}

export function FamilyConnection({
  token,
  contact,
  update,
  temporary,
  choose,
  group,
}: {
  temporary?: RelayPass;
  choose: (pass?: RelayPass) => void;
} & (
  | {
      token: string;
      contact?: Contact;
      update: (value: Contact) => void;
      group?: never;
    }
  | {
      group: { address?: string; manual: ReactNode };
      token?: never;
      contact?: never;
      update?: never;
    }
)) {
  const [candidate, review] = useState<RelayPass>();
  const [busy, wait] = useState(false);
  const [error, report] = useState('');
  const [open, show] = useState(false);
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const saved = contact?.relay;
  const current = saved || temporary;
  async function load(file: File) {
    wait(true);
    review(undefined);
    report('');
    try {
      if (file.size > 2048) throw Error();
      const pass: RelayPass = JSON.parse(await file.text());
      connection(pass);
      if (group?.address && pass.address !== group.address) {
        report(
          'This pass uses a different relay. Choose a pass for the address you reviewed.',
        );
        return;
      }
      if (active.current) review(pass);
    } catch {
      report('This pass is invalid or expired. Ask your family for a new one.');
    } finally {
      wait(false);
    }
  }
  async function save() {
    if (!contact || busy || (!saved && !candidate)) return;
    wait(true);
    report('');
    try {
      if (saved) {
        await contactRequest(token, {
          op: 'removeRelay',
          id: contact.id,
          setup: saved.setup,
        });
        if (active.current) update({ ...contact, relay: undefined });
      } else {
        const relay = await contactRequest<NonNullable<Contact['relay']>>(
          token,
          { op: 'attachRelay', id: contact.id, pass: candidate },
        );
        if (active.current) update({ ...contact, relay });
      }
      review(undefined);
      show(false);
    } catch {
      report(
        'Could not change this connection. Reopen Saved contacts and check the pass.',
      );
    } finally {
      wait(false);
    }
  }
  return (
    <>
      {current ? (
        <>
          <p role="status">
            {current.expires * 1000 <= Date.now()
              ? 'Family pass expired. Ask for a new one.'
              : 'Family connection ready.'}{' '}
            {group ? (
              <>
                Only <bdi>{current.address}</bdi> will relay this connection.
              </>
            ) : (
              'Starting a visit contacts your family’s relay even if you connect directly.'
            )}
          </p>
          <details>
            <summary>Connection details</summary>
            <p>
              <bdi>{current.address}</bdi> · Expires{' '}
              {new Date(current.expires * 1000).toLocaleDateString()}
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => (saved ? void save() : choose(undefined))}
            >
              {saved ? 'Remove family connection' : 'Stop using pass'}
            </button>
          </details>
        </>
      ) : !open ? (
        <>
          <button type="button" onClick={() => show(true)}>
            Use a family pass
          </button>
          {group?.manual}
        </>
      ) : (
        <>
          <p>
            Choose your own private pass from someone you trust. Keep it out of
            shared folders.
          </p>
          <input
            type="file"
            accept=".family-relay,.json"
            aria-label="Family connection pass"
            disabled={busy}
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = '';
              if (file) void load(file);
            }}
          />
          {candidate && (
            <>
              <p role="status">
                Check <bdi>{candidate.address}</bdi> with your family. This
                relay can see network addresses and timing
                {group ? '.' : ', even if a direct connection wins.'} It cannot
                open your files or turn on your camera.{' '}
                {group && (
                  <>
                    Home won’t remember this pass. Expires{' '}
                    {new Date(candidate.expires * 1000).toLocaleString()}.
                  </>
                )}
                {contact &&
                  'Remembering this pass lets Home contact the relay whenever you start a visit with this person.'}
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  choose(candidate);
                  review(undefined);
                  show(false);
                }}
              >
                Use for this visit
              </button>
              {contact && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void save()}
                >
                  Remember for <bdi>{contact.name}</bdi>
                </button>
              )}
            </>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              review(undefined);
              show(false);
              report('');
            }}
          >
            Cancel pass setup
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
