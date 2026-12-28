import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';

type Destination = 'drive' | 'cloud';
type Snapshot = { id: string; createdAt: string };
type Size = { bytes: number; files: number };
type BackupState = {
  revision: string;
  email?: string;
  drive: boolean;
  restoreFolder?: string;
  folder?: string;
  ai: boolean;
  busy: boolean;
  operation?: string;
  progress?: Size;
  daily?: Destination;
  next?: number;
  result?: {
    error?: string;
    op: string;
    destination: Destination;
    folder?: string;
    finished: number;
    external?: boolean;
  } & Size;
  snapshots?: Snapshot[];
  unreadableSnapshots?: number;
  nextCursor?: string;
  usage?: {
    subscription?: {
      plan: string;
      kind:
        | 'attention'
        | 'pending'
        | 'ending'
        | 'trial'
        | 'active'
        | 'free'
        | 'unknown';
      at?: string;
    };
    cloud?: {
      plan: string;
      name: string;
      storageBytes: number;
      usedBytes: number;
      limitBytes: number;
      hardLimitBytes: number;
      publishedBytes: number;
      transferBytes: number;
      transferLimitBytes: number;
      publishedTransferBytes: number;
    };
    ai?: {
      available: boolean;
      eligible: boolean;
      plan: string;
      fits?: boolean;
      windows: {
        hours: number;
        limit: number;
        remaining: number;
        nextRelease?: string;
      }[];
    };
  };
};
function size(n: number) {
  const unit = Math.min(4, Math.floor(Math.log2(Math.max(1, n)) / 10));
  return (
    new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(
      n / 1024 ** unit,
    ) +
    ' ' +
    ['B', 'KiB', 'MiB', 'GiB', 'TiB'][unit]
  );
}
const label = (dest: Destination) =>
  dest === 'cloud' ? 'crux.garden' : 'Backup folder';
function Usage({ usage, ai }: Pick<BackupState, 'usage' | 'ai'>) {
  const account = usage?.ai;
  const cloud = usage?.cloud;
  const subscription = usage?.subscription;
  const plans = [cloud?.plan, account?.plan, subscription?.plan].filter(
    Boolean,
  );
  if (new Set(plans).size > 1)
    return (
      <p role="status">
        Your plan changed. Refresh usage to see the new allowances.
      </p>
    );
  const event = subscription?.at && new Date(subscription.at);
  const when = event
    ? event.toLocaleDateString(undefined, { dateStyle: 'medium' })
    : '';
  const message = {
    attention: when
      ? 'Payment needs attention. Grace period ends ' + when
      : 'Payment needs attention.',
    pending: 'Checkout is pending. Refresh after completing it.',
    ending: when ? 'Plan ends ' + when : 'Cancellation scheduled',
    trial: when ? 'Trial ends ' + when : 'Trial active',
    active: when ? 'Renews ' + when : 'Subscription active',
    free: 'Free plan',
    unknown: 'Subscription status unavailable.',
  };
  return (
    <>
      <section>
        <h3>{cloud ? cloud.name + ' storage' : 'Storage'}</h3>
        <p>{message[subscription?.kind ?? 'unknown']}</p>
        {cloud ? (
          <>
            <p>{size(cloud.storageBytes)} in Home backups</p>
            <p>{size(cloud.publishedBytes)} in published sites</p>
            <p>
              All storage · {size(cloud.usedBytes)} of {size(cloud.limitBytes)}
            </p>
            {cloud.limitBytes > 0 && (
              <progress
                aria-label="All storage"
                value={Math.min(cloud.usedBytes, cloud.limitBytes)}
                max={cloud.limitBytes}
              />
            )}
            {cloud.hardLimitBytes > 0 &&
            cloud.usedBytes >= cloud.hardLimitBytes ? (
              <p role="status">
                Storage is full. New uploads are paused. You can still restore a
                saved copy.
              </p>
            ) : cloud.usedBytes > cloud.limitBytes ? (
              <p role="status">
                Over the included storage by{' '}
                {size(cloud.usedBytes - cloud.limitBytes)}. Existing backups are
                still available.
              </p>
            ) : (
              <p>
                {size(cloud.limitBytes - cloud.usedBytes)} of included storage
                left
              </p>
            )}
          </>
        ) : (
          <p>Storage usage unavailable.</p>
        )}
      </section>
      <section>
        <h3>Crux Garden AI</h3>
        {!account ? (
          <p>AI usage unavailable.</p>
        ) : (
          <>
            <p>
              {!cloud &&
                account.plan &&
                account.plan.replaceAll('_', ' ') + ' · '}
              {!account.eligible
                ? 'Not included'
                : !account.available
                  ? 'Service unavailable'
                  : !ai
                    ? 'Disabled on this Home'
                    : account.fits === false ||
                        account.windows.some((w) => w.remaining === 0)
                      ? 'The current allowance may be too low for another reply.'
                      : 'Available in Gyro'}
            </p>
            {account.windows.map((w) => (
              <p key={w.hours}>
                {w.hours === 720 ? '30 days' : w.hours + ' hours'} ·{' '}
                {w.limit ? Math.floor((w.remaining * 100) / w.limit) : 0}% left
                <progress
                  aria-label={w.hours + ' hour allowance remaining'}
                  value={w.remaining}
                  max={w.limit || 1}
                />
                {w.nextRelease && (
                  <small>
                    More available{' '}
                    <time dateTime={w.nextRelease}>
                      {new Date(w.nextRelease).toLocaleString()}
                    </time>
                  </small>
                )}
              </p>
            ))}
          </>
        )}
      </section>
      {cloud && (
        <section>
          <h3>Transfer this billing period</h3>
          <p>
            {size(cloud.transferBytes)} of {size(cloud.transferLimitBytes)} used
          </p>
          <p>{size(cloud.publishedTransferBytes)} from published sites</p>
        </section>
      )}
    </>
  );
}

export function Account({ token, visit }: { token: string; visit: boolean }) {
  const [open, setOpen] = useState(visit);
  return (
    <>
      <button
        className="devices"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        Account
      </button>
      {open && <AccountPanel token={token} close={() => setOpen(false)} />}
    </>
  );
}
function AccountPanel({ token, close }: { token: string; close: () => void }) {
  const panel = useRef<HTMLDialogElement>(null);
  const pending = useRef(false);
  const [waiting, wait] = useState(false);
  const [state, update] = useState<BackupState>();
  const [tab, view] = useState<'Backups' | 'Sign in' | 'Usage'>('Backups');
  const [destination, choose] = useState<Destination>('drive');
  const [restore, recover] = useState(false);
  const [sent, to] = useState('');
  const [error, report] = useState('');
  const [refresh, redisplay] = useState(0);
  async function run(op: string, data: Record<string, unknown> = {}) {
    if (pending.current) return;
    pending.current = true;
    wait(true);
    report('');
    // Keep the layout stable during a refresh. A failed account check
    // must never leave the previous subscription on screen.
    function clearFailedUsage() {
      if (op === 'usage')
        update((previous) => previous && { ...previous, usage: undefined });
    }
    try {
      const response = await fetch('/api/account', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ revision: state?.revision, op, ...data }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.revision) {
        clearFailedUsage();
        report(
          response.status === 403
            ? 'Open Account on your personal Home desktop.'
            : body?.error || 'Reopen Account to check your Home connection.',
        );
        return;
      }
      const next = body as BackupState;
      update(next);
      if (op === 'code') to(String(data.email));
      if (op === 'login') {
        to('');
        view('Backups');
        choose('cloud');
        recover(false);
      }
      if (op === 'logout') {
        view('Backups');
        choose('drive');
        recover(false);
      }
      if (op === 'status' && !state && !next.drive && next.email)
        choose('cloud');
      if (op === 'usage') view('Usage');
      if (op === 'list') recover(true);
      if (op === 'backup' || op === 'restore') recover(false);
    } catch {
      clearFailedUsage();
      report('Could not reach Home. Reopen Account to try again.');
    } finally {
      wait(false);
      pending.current = false;
      redisplay((n) => n + 1);
    }
  }
  useEffect(() => {
    panel.current?.showModal();
    void run('status');
  }, []);
  useEffect(() => {
    if (!state?.busy || waiting) return;
    const timer = setTimeout(() => void run('status'), 900);
    return () => clearTimeout(timer);
  }, [state, waiting, refresh]);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fields = new FormData(form);
    if (tab === 'Sign in') {
      void run(
        sent ? 'login' : 'code',
        sent
          ? { email: sent, code: String(fields.get('code')).trim() }
          : { email: String(fields.get('email')).trim() },
      );
    } else {
      const passphrase = fields.get('passphrase');
      if (!restore && passphrase !== fields.get('repeat')) {
        report('The recovery phrases do not match.');
        return;
      }
      const daily = !restore && fields.has('daily');
      void run(restore ? 'restore' : 'backup', {
        destination,
        passphrase,
        confirm: true,
        daily,
        external: restore && fields.has('external'),
        id: fields.get('snapshot'),
      });
    }
    form.reset();
  }
  const result = state?.result;
  const unreadable =
    restore && destination === 'drive' ? (state?.unreadableSnapshots ?? 0) : 0;
  const available = destination === 'cloud' ? !!state?.email : state?.drive;
  function switchTo(dest: Destination) {
    choose(dest);
    recover(false);
    report('');
  }
  return (
    <dialog
      className="connections household account"
      ref={panel}
      aria-label="Account and backups"
      onClose={close}
    >
      <div className="actions">
        <h2>Account</h2>
        <button onClick={() => panel.current?.close()}>Close</button>
      </div>
      {state && (
        <>
          {state.email && <p>{state.email}</p>}
          {state.busy ? (
            <section>
              <p role="status">
                {state.operation === 'restore'
                  ? 'Restoring a copy…'
                  : 'Backing up…'}{' '}
                {state.progress && size(state.progress.bytes)}
              </p>
              <p>You can close this panel. Keep Home running.</p>
              <button disabled={waiting} onClick={() => void run('cancel')}>
                Stop transfer
              </button>
            </section>
          ) : (
            <fieldset disabled={waiting}>
              <div className="actions">
                <button
                  aria-pressed={tab === 'Backups'}
                  onClick={() => {
                    view('Backups');
                    recover(false);
                    report('');
                  }}
                >
                  Backups
                </button>
                {state.email ? (
                  <>
                    <button
                      aria-pressed={tab === 'Usage'}
                      onClick={() => void run('usage')}
                    >
                      Usage
                    </button>
                    <button onClick={() => void run('logout')}>Sign out</button>
                  </>
                ) : (
                  <button
                    aria-pressed={tab === 'Sign in'}
                    onClick={() => {
                      view('Sign in');
                      report('');
                    }}
                  >
                    Sign in
                  </button>
                )}
              </div>
              {tab === 'Sign in' ? (
                <form onSubmit={submit} key={sent}>
                  <p>
                    Sign in to crux.garden for cloud backups and Crux Garden AI.
                    Signing in lasts until you quit Home.
                  </p>
                  {sent ? (
                    <>
                      <label>
                        Code sent to {sent}
                        <input
                          name="code"
                          required
                          autoComplete="one-time-code"
                          maxLength={256}
                        />
                      </label>
                      <button className="primary">Verify code</button>
                      <button type="button" onClick={() => to('')}>
                        Change email or resend
                      </button>
                    </>
                  ) : (
                    <>
                      <label>
                        Email
                        <input
                          type="email"
                          name="email"
                          autoComplete="email"
                          maxLength={254}
                          required
                        />
                      </label>
                      <button className="primary">Send code</button>
                    </>
                  )}
                </form>
              ) : tab === 'Usage' ? (
                <>
                  <Usage usage={state.usage} ai={state.ai} />
                  <button onClick={() => void run('usage')}>
                    Refresh usage
                  </button>
                </>
              ) : (
                <>
                  {result &&
                    (result.error ? (
                      <p role="alert">{result.error}</p>
                    ) : (
                      <section role="status">
                        {result.op === 'restore' ? (
                          <>
                            Recovered a separate copy in{' '}
                            <strong>{result.folder}</strong>{' '}
                            {result.external
                              ? 'in ' + state.restoreFolder
                              : 'beside your Home folder'}
                            . Your active Garden is unchanged.
                          </>
                        ) : (
                          <>
                            Saved to {label(result.destination)} ·{' '}
                            {size(result.bytes)}
                          </>
                        )}
                        <p>{new Date(result.finished).toLocaleString()}</p>
                      </section>
                    ))}
                  {state.daily && state.next && (
                    <section>
                      Next backup to {label(state.daily)} ·{' '}
                      {new Date(state.next).toLocaleString()}
                      <button
                        onClick={() =>
                          void run('syncNow', {
                            destination: state.daily,
                            confirm: true,
                          })
                        }
                      >
                        Sync now
                      </button>
                      <button onClick={() => void run('stopDaily')}>
                        Stop daily backups
                      </button>
                    </section>
                  )}
                  <div className="actions">
                    <button
                      aria-pressed={destination === 'drive'}
                      onClick={() => switchTo('drive')}
                    >
                      Drive
                    </button>
                    <button
                      aria-pressed={destination === 'cloud'}
                      onClick={() => switchTo('cloud')}
                    >
                      Cloud
                    </button>
                  </div>
                  {!available ? (
                    destination === 'drive' ? (
                      <p>
                        On your desktop, open Files → More actions → Choose
                        backup folder. Pick a folder on an external drive. No
                        account needed.
                      </p>
                    ) : (
                      <p>Sign in to back up to crux.garden.</p>
                    )
                  ) : (
                    <>
                      <p>
                        {destination === 'drive'
                          ? 'Backup folder · ' + state.folder
                          : 'Encrypted backups use storage on ' +
                            state.email +
                            '.'}
                      </p>
                      <div className="actions">
                        <button
                          aria-pressed={!restore}
                          onClick={() => switchTo(destination)}
                        >
                          Back up
                        </button>
                        <button
                          aria-pressed={restore}
                          onClick={() => void run('list', { destination })}
                        >
                          Restore
                        </button>
                      </div>
                      {unreadable > 0 && (
                        <p role="alert">
                          Home couldn’t read {unreadable}{' '}
                          {unreadable === 1
                            ? 'backup record'
                            : 'backup records'}{' '}
                          on this drive.{' '}
                          {state.snapshots?.length
                            ? 'You can still try restoring a copy from the list below.'
                            : 'Keep the backup folder intact and check the drive before trying again.'}
                        </p>
                      )}
                      {restore && !state.snapshots?.length ? (
                        !unreadable && (
                          <p>No saved copies found. Check the destination.</p>
                        )
                      ) : (
                        <form onSubmit={submit} key={destination + restore}>
                          {restore ? (
                            <>
                              <label>
                                Saved copy
                                <select name="snapshot" required>
                                  {state.snapshots?.map((x) => (
                                    <option key={x.id} value={x.id}>
                                      {new Date(x.createdAt).toLocaleString()} ·{' '}
                                      {x.id.slice(0, 8)}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              {state.nextCursor && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void run('list', {
                                      destination,
                                      cursor: state.nextCursor,
                                    })
                                  }
                                >
                                  Older copies
                                </button>
                              )}
                              <p>
                                Your active Garden stays open. Recovered files
                                are readable on the destination, so use a
                                private drive.
                              </p>
                              {state.restoreFolder ? (
                                <label>
                                  <input
                                    type="checkbox"
                                    name="external"
                                    defaultChecked
                                  />
                                  Recover into a new folder on{' '}
                                  {state.restoreFolder}
                                </label>
                              ) : (
                                <small>
                                  Restores beside Home. To use another drive,
                                  open Files → More actions → Choose restore
                                  folder first.
                                </small>
                              )}
                            </>
                          ) : (
                            <p>
                              Home encrypts files, history and conversations
                              before copying. Keep the same secret phrase for
                              this destination. Losing it means losing access to
                              the backup.
                            </p>
                          )}
                          <label>
                            Recovery phrase
                            <input
                              type="password"
                              name="passphrase"
                              autoComplete="off"
                              required
                              minLength={12}
                              maxLength={1024}
                              placeholder="At least 12 characters"
                            />
                          </label>
                          {!restore && (
                            <>
                              <label>
                                Repeat phrase
                                <input
                                  type="password"
                                  name="repeat"
                                  autoComplete="off"
                                  required
                                  minLength={12}
                                  maxLength={1024}
                                />
                              </label>
                              <label>
                                <input type="checkbox" name="daily" />
                                Repeat daily while Home stays open. Keep the
                                phrase in memory until stopped.
                              </label>
                              {state.daily && (
                                <small>
                                  Starting a backup replaces the current
                                  schedule.
                                </small>
                              )}
                            </>
                          )}
                          <button className="primary">
                            {restore
                              ? 'Restore a copy'
                              : destination === 'cloud'
                                ? 'Back up to crux.garden'
                                : 'Back up to drive'}
                          </button>
                        </form>
                      )}
                    </>
                  )}
                </>
              )}
            </fieldset>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </dialog>
  );
}
