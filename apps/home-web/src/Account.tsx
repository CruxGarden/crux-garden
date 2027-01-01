import { headerLocation } from './homeLocations';
import { GyroButton } from './GyroButton';
import { ToolIcon } from './ToolIcon';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';

type Destination = 'drive' | 'cloud';
type Snapshot = { id: string; createdAt: string };
type Size = { bytes: number; files: number };
type BackupState = {
  plans?: Plans;
  invoices?: {id:string; created:string; amount:number; currency:string; status:string}[];
  revision: string;
  email?: string;
  planAccess?: boolean;
  usingPlan?: boolean;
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
        <h3>Included AI</h3>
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

type Choice = {
  planId: 'gardener' | 'gardener_plus';
  interval: 'month' | 'year';
  amount: number;
  currency: string;
  storageBytes: number;
  fiveHour: number;
  thirtyDay: number;
  effort: 'low' | 'medium' | 'high';
};
type Plans = {
  plan: 'free' | Choice['planId'];
  choices: Choice[];
  backupsAvailable?: boolean;
  aiAvailable?: boolean;
  trialDays?: number;
  tax?: 'inclusive' | 'exclusive';
  manage: boolean;
  change?: boolean;
  cancel?: boolean;
  pending: boolean;
  attention: boolean;
};
const names = {
  free: 'Free',
  gardener: 'Gardener',
  gardener_plus: 'Gardener Plus',
};
function PlansPanel({
  plans,
  run,
}: {
  plans?: Plans;
  run: (op: string, data?: Record<string, unknown>) => Promise<void>;
}) {
  const [cancel, confirmCancel] = useState(false);
  return (
    <>
      {plans && (
        <section>
          <h3>Current plan · {names[plans.plan]}</h3>
          {plans.backupsAvailable === false && (
            <p role="status">Cloud backups are unavailable on this server.</p>
          )}
          {plans.aiAvailable === false && (
            <p role="status">Included AI is unavailable right now.</p>
          )}
          {plans.attention && (
            <p role="status">
              Payment needs attention. Resolve the existing payment before
              starting another subscription.
            </p>
          )}
          {plans.manage && (
            <>
              <p>Review and confirm changes in Stripe.</p>
              <div className="actions">
                <button onClick={() => void run('portal', { confirm:true })}>Manage billing</button>
                {plans.change && <button onClick={() => void run('portal', { confirm:true, flow:'update' })}>Upgrade or change plan</button>}
                <button onClick={() => void run('portal', { confirm:true, flow:'payment' })}>Payment methods</button>
                {plans.change && plans.cancel && <button onClick={() => void run('portal', { confirm:true, flow:'cancel' })}>Cancel subscription</button>}
              </div>
            </>
          )}
          {plans.pending && (
            <>
              <p>
                Checkout is pending. Resume it or cancel the unfinished checkout
                to choose another plan.
              </p>
              <div className="actions">
                <button
                  onClick={() => void run('resumeCheckout', { confirm: true })}
                >
                  Resume checkout
                </button>
                {cancel ? (
                  <>
                    <button
                      onClick={() =>
                        void run('cancelCheckout', { confirm: true })
                      }
                    >
                      Confirm cancellation of checkout
                    </button>
                    <button onClick={() => confirmCancel(false)}>
                      Keep checkout
                    </button>
                  </>
                ) : (
                  <button onClick={() => confirmCancel(true)}>
                    Cancel checkout
                  </button>
                )}
              </div>
            </>
          )}
          {!plans.manage && !plans.pending && !plans.choices.length && (
            <p>Plan changes are unavailable right now.</p>
          )}
        </section>
      )}
      {plans && plans.choices.length > 0 && (
        <>
          <p>
            Storage is shared across backups and published sites. AI allowances
            renew gradually and never turn AI on automatically.
          </p>
          {plans.trialDays ? (
            <p>
              Eligible for a {plans.trialDays}-day trial. Your plan renews at
              the selected price unless you cancel.
            </p>
          ) : null}
          {(['gardener', 'gardener_plus'] as const).map((planId) => {
            const choices = plans.choices.filter((c) => c.planId === planId);
            if (!choices[0]) return null;
            const { storageBytes, fiveHour, thirtyDay, effort } = choices[0];
            const money = (n: number) =>
              new Intl.NumberFormat(undefined, {
                style: 'currency',
                currency: 'USD',
              }).format(n / 1e6);
            return (
              <section key={planId} aria-label={names[planId]}>
                <h3>{names[planId]}</h3>
                <p>
                  {size(storageBytes)} storage ·{' '}
                  {effort === 'high' ? 'Deeper' : 'Standard'} thinking
                </p>
                <p>
                  Included AI · {money(fiveHour)} per 5 hours and{' '}
                  {money(thirtyDay)} per 30 days
                </p>
                <div className="actions">
                  {choices.map(({ interval, amount, currency }) => (
                    <button
                      key={interval}
                      onClick={() =>
                        void run('checkout', {
                          confirm: true,
                          planId,
                          interval,
                          amount,
                          currency,
                          storageBytes,
                          fiveHour,
                          thirtyDay,
                          effort,
                          backupsAvailable: plans.backupsAvailable,
                          aiAvailable: plans.aiAvailable,
                          trialDays: plans.trialDays,
                          tax: plans.tax,
                        })
                      }
                    >
                      {new Intl.NumberFormat(undefined, {
                        style: 'currency',
                        currency,
                        currencyDisplay: 'code',
                      }).format(amount / 100)}{' '}
                      per {interval}
                    </button>
                  ))}
                </div>
              </section>
            );
          })}
          <p>
            {plans.tax === 'inclusive'
              ? 'Prices include tax.'
              : plans.tax === 'exclusive'
                ? 'Tax may be added.'
                : ''}{' '}
            Review the total and recurring charges in Stripe before subscribing.
          </p>
        </>
      )}
      <p>
        Billing opens in a separate tab. Check for changes if your plan hasn’t updated.
      </p>
      <button
        onClick={() => {
          confirmCancel(false);
          void run('syncPlan');
        }}
      >
        Check for changes
      </button>
    </>
  );
}

export function Account({ token, visit, cloud }: { token: string; visit: boolean; cloud:boolean }) {
  const [open, setOpen] = useState(visit);
  return (
    <>
      <button
        className="devices"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <ToolIcon name="account" label={cloud ? 'Account' : 'Backups'} />
      </button>
      {open && <AccountPanel key={String(cloud)} cloud={cloud} token={token} close={() => setOpen(false)} />}
    </>
  );
}
function AccountPanel({ token, cloud, close }: { token: string; cloud:boolean; close: () => void }) {
  const billing = useRef(false);
  const panel = useRef<HTMLDialogElement>(null);
  const pending = useRef(false);
  const [waiting, wait] = useState(false);
  const [state, update] = useState<BackupState>();
  const [place, locate] = useState<string | null>();
  const [tab, view] = useState<'Backups' | 'Sign in' | 'Usage' | 'Plans' | 'Invoices'>(
    'Backups',
  );
  const [destination, choose] = useState<Destination>('drive');
  const [restore, recover] = useState(false);
  const [sent, to] = useState('');
  const [error, report] = useState('');
  const [refresh, redisplay] = useState(0);
  async function run(op: string, data: Record<string, unknown> = {}) {
    if (pending.current) return;
    // Open only in response to a click. A blocked popup never starts checkout.
    const redirect = ['checkout', 'resumeCheckout', 'portal'].includes(op);
    const popup = redirect ? window.open('about:blank', '_blank') : null;
    if (redirect && !popup) {
      report('Allow a new tab for billing and try again.');
      return;
    }
    if (popup) popup.opener = null;
    let opened = false;
    pending.current = true;
    wait(true);
    report('');
    // Keep the layout stable during a refresh. A failed account check
    // must never leave the previous subscription on screen.
    function clearFailedUsage() {
      if (tab === 'Plans')
        update((previous) => previous && { ...previous, plans: undefined });
      if (tab === 'Invoices') update(previous => previous && {...previous, invoices: undefined});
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
        if (response.status === 401 || response.status === 403) locate(null);
        clearFailedUsage();
        report(
          response.status === 403
            ? 'Open Account on your personal Home desktop.'
            : body?.error || 'Reopen Account to check your Home connection.',
        );
        return;
      }
      locate(headerLocation(response));
      if (popup) {
        const origin =
          op === 'portal'
            ? 'https://billing.stripe.com'
            : 'https://checkout.stripe.com';
        const destination = new URL(body.billingUrl);
        if (
          destination.origin !== origin ||
          destination.username ||
          destination.password ||
          !panel.current?.open ||
          popup.closed
        )
          throw new Error();
        popup.location.replace(destination.href);
        opened = true;
        billing.current = true;
      }
      // The short-lived Stripe URL never enters application state or history here.
      delete body.billingUrl;
      const next = body as BackupState;
      if (next.plans || opened) view('Plans');
      update(next);
      if (op === 'code') to(String(data.email));
      if (op === 'login') {
        to('');
        view('Backups');
        choose(cloud ? 'cloud' : 'drive');
        recover(false);
      }
      if (op === 'logout') {
        billing.current = false;
        view('Backups');
        choose('drive');
        recover(false);
      }
      if (cloud && op === 'status' && !state && !next.drive && next.email)
        choose('cloud');
      if (op === 'usage') view('Usage');
      if (op === 'invoices') view('Invoices');
      if (op === 'list') recover(true);
      if (op === 'backup' || op === 'restore') recover(false);
    } catch {
      clearFailedUsage();
      report('Could not reach Home. Reopen Account to try again.');
    } finally {
      wait(false);
      if (popup && !opened) popup.close();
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
  useEffect(() => {
    // Only refresh the already open Plans tab after a user-initiated trip
    // to billing. A manual sync remains available for a delayed webhook.
    function returned() {
      if (!billing.current || document.hidden || pending.current || !panel.current?.open) return;
      billing.current = false;
      if (cloud && tab === 'Plans' && state?.email) void run('plans');
    }
    window.addEventListener('focus',returned);
    document.addEventListener('visibilitychange',returned);
    return () => {
      window.removeEventListener('focus',returned);
      document.removeEventListener('visibilitychange',returned);
    };
  },[tab,state,cloud]);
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
      aria-label={cloud ? 'Account and backups' : 'Backups'}
      onClose={close}
    >
      <div className="actions">
        <h2>{cloud ? 'Account' : 'Backups'}</h2>
        {state && <GyroButton title={cloud ? 'Account' : 'Backups'} area="account" location={place} />}
        <button onClick={() => panel.current?.close()}>Close</button>
      </div>
      {state && (
        <>
          {cloud && state.email && <p>{state.email}</p>}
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
                {!cloud ? state.planAccess && (
                  state.usingPlan ?
                    <button onClick={() => void run('logout')}>Disconnect Home plan</button> :
                    <button aria-pressed={tab === 'Sign in'} onClick={() => {
                      view('Sign in');
                      report('');
                    }}>Use Home plan</button>
                ) : state.email ? (
                  <>
                    <button
                      aria-pressed={tab === 'Usage'}
                      onClick={() => void run('usage')}
                    >
                      Usage
                    </button>
                    <button
                      aria-pressed={tab === 'Plans'}
                      onClick={() => void run('plans')}
                    >
                      Plans
                    </button>
                    <button aria-pressed={tab === 'Invoices'} onClick={() => void run('invoices')}>Invoices</button>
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
                  {cloud ? <p>Sign in or create an account. One account covers this Home.</p> :
                    <p>Ask the account holder to sign in for Included AI. Access ends when you switch profiles or quit.</p>}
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
                          autoComplete={cloud ? 'email' : 'off'}
                          maxLength={254}
                          required
                        />
                      </label>
                      <button className="primary">Send code</button>
                    </>
                  )}
                </form>
              ) : tab === 'Plans' ? (
                <PlansPanel plans={state.plans} run={run} />
              ) : tab === 'Invoices' ? (
                <section>
                  <h3>Recent invoices</h3>
                  {state.invoices?.length === 0 && <p>No invoices yet.</p>}
                  {state.invoices?.map(invoice => <p key={invoice.id}>
                    <time dateTime={invoice.created}>{new Date(invoice.created).toLocaleDateString()}</time>{' · '}
                    {new Intl.NumberFormat(undefined, {style:'currency', currency:invoice.currency, currencyDisplay:'code'}).format(invoice.amount / 100)}
                    {' · '}{invoice.status.replaceAll('_',' ')}
                  </p>)}
                </section>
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
                            . Your files are unchanged.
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
                  {state.daily && (cloud || state.daily === 'drive') && state.next && (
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
                    {cloud && <button
                      aria-pressed={destination === 'cloud'}
                      onClick={() => switchTo('cloud')}
                    >
                      Cloud
                    </button>}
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
                                Your files stay open. Recovered files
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
