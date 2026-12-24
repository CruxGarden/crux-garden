import { useState, useEffect, useRef } from 'react';

export type Contact = {
  id: string;
  name: string;
  meeting?: string;
  setup?: string;
};
type Card = { id: string; card: string };
export type ContactState =
  | 'offered'
  | 'pending'
  | 'saved'
  | 'duplicate'
  | 'failed'
  | 'expired';

async function request<T>(
  token: string,
  input: object,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch('/api/visit-contacts', {
    method: 'POST',
    signal,
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw Error(String(response.status));
  return response.json();
}

// The only contact data carried inside the visit is a per-relationship
// public key or a proof over this visit's two fresh certificate fingerprints.
export class ContactSession {
  private own?: Card;
  private other?: string;
  private closed = false;
  private saving = false;
  private timer?: number;
  constructor(
    private token: string,
    readonly selected: Contact | undefined,
    private change: (s: ContactState) => void,
  ) {}
  private invitation: string | null = null;
  private exchangeAbort = new AbortController();
  private attempt = '';
  get meeting() {
    return this.attempt || undefined;
  }
  private exchange(phase: 'ready' | 'offer' | 'answer', data: string) {
    if (this.closed || !this.selected?.meeting) throw Error();
    return request<{ side: 0 | 1; data: string }>(
      this.token,
      {
        op: 'exchange',
        id: this.selected.id,
        setup: this.selected.setup,
        phase,
        attempt: this.attempt,
        data,
      },
      this.exchangeAbort.signal,
    );
  }
  async meet() {
    const local = crypto.randomUUID().replaceAll('-', '');
    const { side, data } = await this.exchange('ready', local);
    this.attempt = side === 0 ? local + data : data + local;
    if (side === 1) return (await this.exchange('offer', '')).data;
    return undefined;
  }
  async deliver(inviting: boolean, code: string) {
    await this.exchange(inviting ? 'offer' : 'answer', code);
    if (inviting) return (await this.exchange('answer', '')).data;
  }

  async seal(code: string) {
    const { proof } = await request<{ proof: string }>(this.token, {
      op: 'seal',
      id: this.selected!.id,
      code,
      invitation: this.invitation,
    });
    this.invitation ??= proof;
    return proof;
  }
  async open(code: string, proof: string) {
    await request(this.token, {
      op: 'open',
      id: this.selected!.id,
      code,
      invitation: this.invitation,
      proof,
    });
    this.invitation ??= proof;
  }
  async proof(local: string, remote: string) {
    const { proof } = await request<{ proof: string }>(this.token, {
      op: 'prove',
      id: this.selected!.id,
      local,
      remote,
    });
    return proof;
  }
  async verify(local: string, remote: string, proof: string) {
    await request(this.token, {
      op: 'check',
      id: this.selected!.id,
      local,
      remote,
      proof,
    });
  }
  async offer(name: string, send: (data: string) => void) {
    if (this.closed || this.saving || this.selected) return;
    this.saving = true;
    this.change('pending');
    try {
      const offer = await request<Card>(this.token, { op: 'offer', name });
      if (this.closed) {
        this.cancel(offer);
        return;
      }
      this.own = offer;
      send('k:' + offer.card);
      this.timer = window.setTimeout(() => {
        this.close();
        this.change('expired');
      }, 300000);
      await this.commit();
    } catch (error) {
      if (this.closed) return;
      if (!this.own && error instanceof Error && error.message === '409') {
        this.saving = false;
        this.change('duplicate');
        return;
      }
      this.close();
      this.change('failed');
    }
  }
  receive(card: string) {
    if (
      this.closed ||
      this.other ||
      this.selected ||
      !/^[a-zA-Z0-9_-]{43}$/.test(card)
    )
      return;
    this.other = card;
    if (!this.saving) this.change('offered');
    void this.commit();
  }
  private async commit() {
    if (this.closed || !this.own || !this.other) return;
    const { id } = this.own;
    this.own = undefined;
    window.clearTimeout(this.timer);
    try {
      await request(this.token, { op: 'save', id, card: this.other });
      if (!this.closed) this.change('saved');
    } catch {
      if (!this.closed) this.change('failed');
    }
  }
  private cancel(card: Card) {
    void request(this.token, { op: 'cancel', id: card.id }).catch(() => {});
  }
  close() {
    this.closed = true;
    this.exchangeAbort.abort();
    window.clearTimeout(this.timer);
    if (this.own) this.cancel(this.own);
    this.own = undefined;
  }
}

type FamilyFile = { origin: string; token: string };

async function readFamilyFile(file: File): Promise<FamilyFile> {
  if (file.size > 4096) throw Error();
  const data = JSON.parse(await file.text());
  const { origin, token } = data;
  if (
    Object.keys(data).length !== 2 ||
    typeof origin !== 'string' ||
    origin.length > 300 ||
    typeof token !== 'string' ||
    !/^[A-Za-z0-9_-]{43,128}$/.test(token)
  )
    throw Error();
  const url = new URL(origin);
  if (
    url.origin !== origin ||
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && url.hostname === '127.0.0.1'))
  )
    throw Error();
  return { origin, token };
}

export function MeetingSetup({
  token,
  contact,
  update,
}: {
  token: string;
  contact: Contact;
  update: (c: Contact) => void;
}) {
  const [open, show] = useState(false);
  const [busy, wait] = useState(false);
  const [candidate, preview] = useState<FamilyFile>();
  const [error, report] = useState('');
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const { id, name, meeting, setup } = contact;
  if (meeting && !setup) return null;
  function reset() {
    preview(undefined);
    report('');
    show(false);
  }
  async function choose(file: File) {
    wait(true);
    preview(undefined);
    report('');
    try {
      const config = await readFamilyFile(file);
      if (mounted.current) preview(config);
    } catch {
      report('Choose a valid family server file from someone you trust.');
    } finally {
      wait(false);
    }
  }
  async function save() {
    if (busy || (!setup && !candidate)) return;
    if (
      setup &&
      !window.confirm(
        'Remove Meet now for ' +
          name +
          ' on this Home? You can still exchange codes manually.',
      )
    )
      return;
    wait(true);
    try {
      const result = await request<Pick<Contact, 'meeting' | 'setup'>>(
        token,
        setup
          ? { op: 'removeMeeting', id, setup }
          : { op: 'attachMeeting', id, ...candidate },
      );
      if (mounted.current) {
        reset();
        update({ id, name, meeting: result.meeting, setup: result.setup });
      }
    } catch {
      report(
        'Could not update Meet now. Reopen Saved contacts to check this Home.',
      );
    } finally {
      wait(false);
    }
  }
  return (
    <>
      {setup ? (
        <button disabled={busy} onClick={() => void save()}>
          Remove Meet now
        </button>
      ) : !open ? (
        <button onClick={() => show(true)}>Set up Meet now</button>
      ) : (
        <>
          <p>
            Choose the private file from your family’s server operator. Keep it
            outside Files. You can still visit with codes.
          </p>
          <input
            type="file"
            accept=".json,application/json"
            aria-label="Family server file"
            disabled={busy}
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = '';
              if (file) void choose(file);
            }}
          />
          {candidate && (
            <>
              <p role="status">
                Use <bdi>{candidate.origin}</bdi> for visits with{' '}
                <bdi>{name}</bdi>? Check the address with your family first. The
                operator can see connection codes, network addresses and when
                you meet. Home only contacts the server when you choose Meet
                now.
              </p>
              <button disabled={busy} onClick={() => void save()}>
                Use this server
              </button>
            </>
          )}
          <button disabled={busy} onClick={reset}>
            Cancel setup
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}

export function VisitContacts({
  token,
  select,
}: {
  token: string;
  select: (c?: Contact) => void;
}) {
  const [items, setItems] = useState<Contact[]>();
  const [busy, wait] = useState(false);
  const [error, report] = useState(false);
  async function load(forget?: Contact) {
    if (busy) return;
    if (
      forget &&
      !window.confirm(
        'Forget ' +
          forget.name +
          ' on this Home? Saved conversations stay here.',
      )
    )
      return;
    wait(true);
    report(false);
    try {
      if (forget) await request(token, { op: 'forget', id: forget.id });
      const data = await request<{ items: Contact[]; meeting?: string }>(
        token,
        { op: 'list' },
      );
      setItems(
        data.items.map((item) => ({
          ...item,
          meeting: data.meeting ?? item.meeting,
        })),
      );
    } catch {
      report(true);
    } finally {
      wait(false);
    }
  }
  return (
    <>
      {!items ? (
        <button disabled={busy} onClick={() => void load()}>
          Saved contacts
        </button>
      ) : (
        <>
          <p>
            {items.length
              ? 'Choose the person you want to visit. Ask them to choose you too.'
              : 'To add a contact, connect first and choose Save contact on both Homes.'}
          </p>
          {items.map((item) => (
            <div key={item.id}>
              <button disabled={busy} onClick={() => select(item)}>
                {item.name}
              </button>{' '}
              <button
                aria-label={'Forget ' + item.name}
                disabled={busy}
                onClick={() => void load(item)}
              >
                Forget
              </button>
            </div>
          ))}
          <button disabled={busy} onClick={() => setItems(undefined)}>
            Hide contacts
          </button>
        </>
      )}
      {error && <p role="alert">Could not update contacts on this Home.</p>}
    </>
  );
}

export function SaveContact({
  state,
  save,
}: {
  state?: ContactState;
  save: (name: string) => void;
}) {
  const [name, rename] = useState('');
  if (state === 'saved')
    return <p role="status">Contact saved on this Home.</p>;
  if (state === 'pending')
    return (
      <p role="status">
        Waiting for the other Home to save you. Leave the visit to cancel.
      </p>
    );
  if (state === 'expired' || state === 'failed')
    return (
      <p role="alert">
        Contact not saved. Start a new visit to try again with a unique name.
      </p>
    );
  return (
    <>
      {state === 'offered' && (
        <p role="status">The other Home would like to save you as a contact.</p>
      )}
      {state === 'duplicate' && (
        <p role="alert">
          That contact name is already in use. Choose another name.
        </p>
      )}
      <details>
        <summary>Save contact</summary>
        <p>
          Both people choose Save within five minutes. Your name for this Home
          stays here. This lets you recognize each other on future visits. No
          access to files, calls or devices is granted.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) save(name.trim());
          }}
        >
          <input
            aria-label="Contact name"
            value={name}
            maxLength={64}
            onChange={(e) => rename(e.target.value)}
          />
          <button disabled={!name.trim()}>Save this contact</button>
        </form>
      </details>
    </>
  );
}
