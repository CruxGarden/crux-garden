// No server, account, saved credentials or wall-clock waits.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { homeAccount, AccountError } = require('./home-account.cjs');

const login = {
  op: 'login',
  email: 'owner@example.test',
  code: 'fixture-code',
};
const credentials = {
  accessToken: 'fixture-access',
  refreshToken: 'fixture-refresh',
  expiresIn: 120,
};
const renewal = {
  ...credentials,
  accessToken: 'fixture-renewed-access',
  refreshToken: 'fixture-renewed-refresh',
};
const usage = {
  planId: 'gardener',
  available: true,
  eligible: true,
  windows: [5, 720].map((durationHours) => ({
    durationHours,
    limitMicrodollars: 10,
    remainingMicrodollars: 3,
  })),
  recentRequests: [{ id: 'private-request' }],
};
const turn = {
  requestId: '1bb63ad1-17de-445a-87d6-3591bf1e9f95',
  body: {
    model: 'garden-included',
    messages: [{ role: 'user', content: 'Fern?' }],
  },
};

function reply(value, statusCode = 200) {
  const bytes = Buffer.isBuffer(value)
    ? value
    : Buffer.from(JSON.stringify(value));
  return Object.assign(Readable.from([bytes]), { statusCode, headers: {} });
}

function fixture(...responses) {
  let clock = 0;
  const calls = [];
  const account = homeAccount(
    async (request) => {
      calls.push(request);
      assert.ok(responses.length, 'Unexpected transport request');
      return responses.shift();
    },
    () => clock,
  );
  return {
    account,
    calls,
    advance(ms) {
      clock += ms;
    },
    login: () => account.authenticate(login),
    infer: (identity = account.identity(), signal) =>
      account.inference({ ...turn, identity, signal }),
  };
}

test('email code and login keep credentials private and project only the two usage windows', async () => {
  const { account, calls } = fixture(
    reply({}),
    reply(credentials),
    reply(usage),
  );
  for (const packet of [
    { ...login, email: 'bad' },
    { ...login, code: '' },
    { ...login, code: 'a'.repeat(257) },
    { ...login, op: '../auth/token' },
  ])
    await assert.rejects(account.authenticate(packet), AccountError);
  assert.equal(calls.length, 0);
  await account.authenticate({ ...login, op: 'code' });
  assert.equal(account.identity(), undefined);
  assert.deepEqual(JSON.parse(calls[0].body), { email: login.email });
  assert.equal(await account.authenticate(login), undefined);
  assert.equal(account.email(), login.email);
  assert.deepEqual(JSON.parse(calls[1].body), {
    email: login.email,
    code: login.code,
  });
  assert.ok(account.identity());
  assert.doesNotMatch(JSON.stringify(account.identity()), /fixture|example/);
  await assert.rejects(account.authenticate(login), AccountError);
  assert.deepEqual(await account.usage(), {
    plan: 'gardener',
    available: true,
    eligible: true,
    windows: [5, 720].map((hours) => ({ hours, limit: 10, remaining: 3 })),
  });
  assert.deepEqual(
    calls.map((c) => [c.method, c.path, c.headers.authorization]),
    [
      ['POST', '/auth/code', undefined],
      ['POST', '/auth/login', undefined],
      ['GET', '/inference/usage', 'Bearer fixture-access'],
    ],
  );
});

test('usage and chat share one renewal, rotate both tokens and retain the original session identity', async () => {
  const renewalPending = Promise.withResolvers();
  const { account, calls, advance, infer, login } = fixture(
    reply(credentials),
    reply(usage),
    renewalPending.promise,
    reply(usage),
    reply({}),
    reply(credentials),
    reply(usage),
  );
  await login();
  const original = account.identity();
  advance(29_999);
  await account.usage();
  assert.equal(calls[1].headers.authorization, 'Bearer fixture-access');
  advance(1);
  const pending = Promise.all([account.usage(), infer()]);
  assert.equal(calls.length, 3);
  assert.equal(calls[2].path, '/auth/token');
  assert.equal(calls[2].headers.authorization, undefined);
  assert.deepEqual(JSON.parse(calls[2].body), {
    refreshToken: credentials.refreshToken,
  });
  renewalPending.resolve(reply(renewal));
  const [, stream] = await pending;
  stream.destroy();
  assert.equal(account.identity(), original);
  assert.deepEqual(
    calls.slice(3).map((c) => c.path),
    ['/inference/usage', '/inference/v1/messages'],
  );
  for (const request of calls.slice(3))
    assert.equal(
      request.headers.authorization,
      'Bearer fixture-renewed-access',
    );
  assert.equal(calls[4].headers['x-request-id'], turn.requestId);
  advance(30_000);
  await account.usage();
  assert.deepEqual(JSON.parse(calls[5].body), {
    refreshToken: renewal.refreshToken,
  });
});

test('a delayed login cannot restore credentials or replace a newer sign-in after logout', async () => {
  const delayed = Promise.withResolvers();
  const { login, calls, account } = fixture(delayed.promise, reply(renewal));
  const old = login();
  await assert.rejects(login(), AccountError);
  account.signOut();
  assert.ok(calls[0].signal.aborted);
  await login();
  const current = account.identity();
  const late = reply(credentials);
  delayed.resolve(late);
  await assert.rejects(old, { name: 'AbortError' });
  assert.ok(late.destroyed);
  assert.equal(account.identity(), current);
});

test('a late refresh cannot authorize requests in a new visit or sign it out', async () => {
  const delayed = Promise.withResolvers();
  const { login, calls, account, advance, infer } = fixture(
    reply(credentials),
    delayed.promise,
    reply(renewal),
  );
  await login();
  const previous = account.identity();
  const backup = account.remoteStore();
  advance(120_000);
  const oldTurn = infer();
  account.signOut();
  assert.ok(calls[1].signal.aborted);
  assert.equal(account.identity(), undefined);
  assert.equal(account.email(), undefined);
  await assert.rejects(account.usage(), AccountError);
  await assert.rejects(infer(), AccountError);
  await login();
  const current = account.identity();
  assert.notEqual(current, previous);
  delayed.resolve(reply({}, 401));
  await assert.rejects(oldTurn, { name: 'AbortError' });
  assert.equal(account.identity(), current);
  await assert.rejects(infer(previous), AccountError);
  await assert.rejects(backup.list(), AccountError);
  assert.equal(calls.length, 3);
});

test('cancelling an included turn during shared refresh spares usage and prevents chat dispatch', async () => {
  const delayed = Promise.withResolvers();
  const { login, calls, account, advance, infer } = fixture(
    reply(credentials),
    delayed.promise,
    reply(usage),
  );
  await login();
  advance(120_000);
  const controller = new AbortController();
  const turn = infer(account.identity(), controller.signal);
  const status = account.usage();
  controller.abort();
  delayed.resolve(reply(renewal));
  await assert.rejects(turn, { name: 'AbortError' });
  assert.equal((await status).eligible, true);
  assert.deepEqual(
    calls.map((c) => c.path),
    ['/auth/login', '/auth/token', '/inference/usage'],
  );
});

test('an expired refresh token ends access without sending the metered request', async () => {
  const { login, calls, account, advance, infer } = fixture(
    reply(credentials),
    reply({}, 401),
  );
  await login();
  advance(120_000);
  await assert.rejects(infer(), AccountError);
  assert.equal(account.identity(), undefined);
  assert.equal(account.email(), undefined);
  assert.equal(calls.length, 2);
});

test('a late AI stream is destroyed when the caller stops the turn or the owner signs out', async () => {
  for (const logout of [false, true]) {
    const delayed = Promise.withResolvers();
    const { login, account, calls, infer } = fixture(
      reply(credentials),
      delayed.promise,
    );
    await login();
    const controller = new AbortController();
    const identity = account.identity();
    const turn = infer(identity, controller.signal);
    if (logout) account.signOut();
    else controller.abort();
    assert.ok(calls[1].signal.aborted);
    const late = reply({ detail: 'fixture-private' });
    delayed.resolve(late);
    await assert.rejects(turn, { name: 'AbortError' });
    assert.ok(late.destroyed);
    assert.equal(calls.length, 2);
    assert.equal(account.identity(), logout ? undefined : identity);
  }
});

test('a lost cloud snapshot receipt retries the same publication without a second copy', async (t) => {
  const waits = [];
  t.mock.method(require('node:timers/promises'), 'setTimeout', async (ms) => {
    waits.push(ms);
  });
  const id = 'c'.repeat(64);
  const snapshots = new Map();
  const attempts = [];
  const account = homeAccount(async ({ method, path, body }) => {
    if (path === '/auth/login') return reply(credentials);
    assert.equal(method, 'POST');
    assert.equal(path, '/home-backups/snapshots');
    const key = JSON.parse(body).id;
    attempts.push(key);
    if (!snapshots.has(key)) {
      snapshots.set(key, { id: key, createdAt: new Date(0).toISOString() });
      throw Object.assign(Error('Lost receipt'), { code: 'ECONNRESET' });
    }
    return reply(snapshots.get(key));
  });
  await account.authenticate(login);
  const receipt = await account.remoteStore().commit(id);
  assert.deepEqual(receipt, snapshots.get(id));
  assert.equal(snapshots.size, 1);
  assert.deepEqual(attempts, [id, id]);
  assert.deepEqual(waits, [1000]);
});

test('backup retries never replay quota refusals or a lost token renewal', async (t) => {
  t.mock.method(require('node:timers/promises'), 'setTimeout', async () => {
    assert.fail('Unexpected retry');
  });
  const reset = Promise.withResolvers();
  const { account, calls, login, advance } = fixture(
    reply(credentials),
    reply({}, 402),
    reset.promise,
  );
  await login();
  const store = account.remoteStore();
  const id = 'b'.repeat(64);
  await assert.rejects(store.put(id, Buffer.from('fixture')), { status: 402 });
  advance(30_000);
  const pending = store.missing([id]);
  reset.reject(Object.assign(Error('Lost renewal'), { code: 'ECONNRESET' }));
  await assert.rejects(pending, { code: 'ECONNRESET' });
  assert.deepEqual(
    calls.map((c) => c.path),
    ['/auth/login', '/home-backups/objects/' + id, '/auth/token'],
  );
});

test('immutable backup reads respect Retry-After and stop at the retry budget', async (t) => {
  const timers = require('node:timers/promises');
  const waits = [];
  t.mock.method(timers, 'setTimeout', async (ms) => {
    waits.push(ms);
  });
  const limited = (seconds) => {
    const response = reply({}, 429);
    response.headers['retry-after'] = String(seconds);
    return response;
  };
  const id = 'a'.repeat(64);
  const { login, account, calls } = fixture(
    reply(credentials),
    limited(3),
    reply({ missing: [id] }),
    limited(1),
    limited(1),
    limited(1),
    limited(1),
    limited(120),
  );
  await login();
  const remote = account.remoteStore();
  assert.deepEqual(await remote.missing([id]), [id]);
  assert.deepEqual(waits, [3000]);
  await assert.rejects(remote.missing([id]), { status: 429 });
  assert.deepEqual(waits, [3000, 1000, 1000, 1000]);
  await assert.rejects(remote.missing([id]), { status: 429 });
  assert.equal(waits.length, 4);
  assert.equal(calls.length, 8);
  for (const call of calls.slice(1)) {
    assert.equal(call.path, '/home-backups/missing');
    assert.deepEqual(JSON.parse(call.body), { ids: [id] });
  }
});

test('chat passes refusals through once, propagates logout and invalidates only an unauthorized account', async () => {
  const codes = [402, 403, 429, 503, 401];
  const { login, calls, account, infer } = fixture(
    reply(credentials),
    ...codes.map((code) => reply({}, code)),
  );
  await login();
  const original = account.identity();
  for (const code of codes) {
    const stream = await infer();
    assert.equal(stream.statusCode, code);
    stream.destroy();
    assert.equal(account.identity(), code === 401 ? undefined : original);
  }
  assert.equal(calls.length, 1 + codes.length);
  assert.ok(calls.at(-1).signal.aborted);
});

test('bad login responses, oversized data and error bodies never become credentials or diagnostic text', async () => {
  for (const response of [
    reply({ ...credentials, accessToken: '' }),
    reply({ ...credentials, refreshToken: null }),
    reply({ ...credentials, expiresIn: -1 }),
    reply({ detail: 'fixture-private' }, 302),
    reply({ detail: 'fixture-private' }, 401),
    reply(Buffer.alloc(1024 * 1024 + 1)),
    reply(Buffer.from('fixture-private malformed')),
  ]) {
    const { login, calls, account } = fixture(response);
    await assert.rejects(login(), (error) => {
      assert.ok(error instanceof AccountError);
      assert.doesNotMatch(error.message, /fixture|example/);
      return true;
    });
    assert.equal(account.identity(), undefined);
    assert.equal(calls.length, 1);
  }
});

test('usage rejects malformed or unbounded amounts and never forwards private request data', async () => {
  for (const windows of [
    {},
    [{ ...usage.windows[0], durationHours: -1 }],
    [{ ...usage.windows[0], limitMicrodollars: Number.MAX_SAFE_INTEGER + 1 }],
    [{ ...usage.windows[0], remainingMicrodollars: '3' }],
  ]) {
    const { login, account } = fixture(
      reply(credentials),
      reply({ ...usage, windows }),
    );
    await login();
    await assert.rejects(account.usage(), AccountError);
  }
});

const meter = {
  planName: 'Gardener',
  planId: 'gardener',
  storageBytes: 5,
  usedBytes: 10,
  limitBytes: 8,
  hardLimitBytes: 16,
  publishedBytes: 3,
  transferBytes: 12,
  transferLimitBytes: 64,
  publishedTransferBytes: 6,
};
test('allowances exclude private site and backup details and reject impossible totals', async () => {
  const { account, login, calls } = fixture(
    reply(credentials),
    reply({ ...meter, snapshots: ['private'], customer: 'private' }),
    reply({ ...meter, storageBytes: 20 }),
    reply({ ...meter, transferBytes: -1 }),
    reply({ ...meter, publishedTransferBytes: 20 }),
    reply({ ...meter, hardLimitBytes: 4 }),
  );
  await login();
  const { planName: name, planId: plan, ...amounts } = meter;
  assert.deepEqual(await account.allowance(), { plan, name, ...amounts });
  assert.equal(calls[1].path, '/home-backups/usage');
  assert.equal(calls[1].headers.authorization, 'Bearer fixture-access');
  for (let i = 0; i < 4; i++)
    await assert.rejects(account.allowance(), AccountError);
});

test('AI projects the estimated next reply and the release time without request history', async () => {
  const { account, login } = fixture(
    reply(credentials),
    reply({
      ...usage,
      windows: [{ ...usage.windows[0], nextReleaseAt: '2026-12-30T11:00:00Z' }],
      nextRequest: { fits: false, contextTokens: 1000 },
    }),
  );
  await login();
  assert.deepEqual(await account.usage(), {
    plan: 'gardener',
    available: true,
    eligible: true,
    fits: false,
    windows: [
      {
        hours: 5,
        limit: 10,
        remaining: 3,
        nextRelease: '2026-12-30T11:00:00.000Z',
      },
    ],
  });
});

test('billing reports only the effective plan and event, with no automatic checkout or renewal promise', async () => {
  const at = '2027-03-02T11:00:00.000Z';
  const plan = 'gardener_plus';
  const period = {
    plan: { id: plan },
    status: 'active',
    renewsAt: at,
    customer: 'private',
  };
  const { login, account, calls } = fixture(
    reply(credentials),
    reply({ ...period, attention: { message: 'private' }, graceEndsAt: at }),
    reply({ ...period, cancelAtPeriodEnd: true, endsAt: at }),
    reply({ ...period, status: 'trialing', trialEndsAt: at }),
    reply({ ...period, pendingCheckout: true }),
    reply({ plan: { id: 'free' }, status: 'none' }),
  );
  await login();
  for (const kind of ['attention', 'ending', 'trial'])
    assert.deepEqual(await account.subscription(), { plan, kind, at });
  assert.deepEqual(await account.subscription(), { plan, kind: 'pending' });
  assert.deepEqual(await account.subscription(), {
    plan: 'free',
    kind: 'free',
  });
  assert.ok(
    calls.slice(1).every((r) => r.path === '/billing/me' && r.method === 'GET'),
  );
});

const free = {
  provider: 'stripe',
  plan: { id: 'free' },
  status: 'none',
  pendingCheckout: false,
  trialEligible: true,
};
const price = {
  amount: 700,
  currency: 'usd',
  interval: 'month',
  priceId: 'private-price',
};
const entry = {
  plan: { id: 'gardener', storageBytes: 10737418240 },
  prices: [price],
  includedCollaboration: {
    fiveHourMicrodollars: 750000,
    thirtyDayMicrodollars: 4000000,
    effort: 'medium',
  },
};
const catalog = {
  provider: 'stripe',
  instant: false,
  taxBehavior: 'exclusive',
  trialDays: 7,
  plans: [entry],
};
function offer(
  storage = reply({ ...meter, planId: 'free' }),
  inference = reply({ ...usage, planId: 'free', eligible: false }),
) {
  return [reply(free), reply(catalog), storage, inference];
}
const order = {
  storageBytes: entry.plan.storageBytes,
  fiveHour: 750000,
  thirtyDay: 4000000,
  effort: 'medium',
  backupsAvailable: true,
  aiAvailable: true,
  op: 'checkout',
  confirm: true,
  planId: 'gardener',
  interval: 'month',
  amount: 700,
  currency: 'USD',
  trialDays: 7,
  tax: 'exclusive',
};
test('an owner sees only current public offers, and checkout posts exactly the reviewed choice', async () => {
  const url = 'https://checkout.stripe.com/c/pay/test#opaque';
  const { account, login, calls } = fixture(
    reply(credentials),
    ...offer(),
    ...offer(),
    reply({ url }),
  );
  await login();
  const { plans } = await account.billing({ op: 'plans' });
  assert.equal(plans.trialDays, 7);
  assert.equal(plans.choices.length, 1);
  assert.doesNotMatch(JSON.stringify(plans), /private-price/);
  assert.deepEqual(
    await account.billing({
      ...order,
      email: 'ignored',
      url: 'https://invalid.test',
    }),
    { billingUrl: url },
  );
  const posts = calls.filter(
    (c) => c.path.startsWith('/billing/') && c.method === 'POST',
  );
  assert.equal(posts.length, 1);
  assert.equal(posts[0].path, '/billing/checkout');
  assert.deepEqual(JSON.parse(posts[0].body), {
    planId: 'gardener',
    interval: 'month',
  });
});

test('stale prices, trial or tax changes, past due, pending, non-Stripe and double submits cannot start a second checkout', async () => {
  for (const patch of [
    { amount: 600 },
    { storageBytes: 9000 },
    { fiveHour: 10000 },
    { effort: 'high' },
    { aiAvailable: false },
    { tax: 'inclusive' },
    { trialDays: 0 },
    { planId: 'gardener_plus' },
    { interval: 'year' },
    { confirm: false },
  ]) {
    const { account, login, calls } = fixture(reply(credentials), ...offer());
    await login();
    await assert.rejects(account.billing({ ...order, ...patch }), AccountError);
    assert.equal(
      calls.some((c) => c.path === '/billing/checkout'),
      false,
    );
  }
  for (const patch of [
    { status: 'past_due' },
    { status: 'incomplete' },
    { pendingCheckout: true },
    { provider: 'simulation' },
    { provider: 'mock' },
    { attention: { action: 'portal' } },
  ]) {
    const { account, login, calls } = fixture(
      reply(credentials),
      reply({ ...free, ...patch }),
    );
    await login();
    await assert.rejects(account.billing(order), AccountError);
    assert.equal(calls.length, 2);
  }
  const { account, login } = fixture(reply(credentials), ...offer());
  await login();
  const first = account.billing({ op: 'plans' });
  await assert.rejects(account.billing(order), /in progress/);
  await first;
});

test('owner billing accepts only the matching hosted destination and discards a response after sign-out', async () => {
  const manage = {
    ...free,
    canManage: true,
    status: 'active',
    plan: { id: 'gardener' },
  };
  for (const url of [
    'https://billing.stripe.com.invalid.test/',
    'http://billing.stripe.com/x',
    'https://billing.stripe.com@invalid.test/x',
    'https://billing.stripe.com:8080/',
    'https://checkout.stripe.com/c/',
    'file:///tmp/x',
  ]) {
    const { account, login } = fixture(
      reply(credentials),
      reply(manage),
      reply({ url }),
    );
    await login();
    await assert.rejects(
      account.billing({ op: 'portal', confirm: true }),
      AccountError,
    );
  }
  const { account, login, calls } = fixture(reply(credentials), ...offer());
  await login();
  const request = account.billing(order);
  account.signOut();
  await assert.rejects(request);
  assert.equal(calls.length, 2);
});
test('resume and cancel operate on the open checkout only', async () => {
  const pending = { ...free, pendingCheckout: true };
  const url = 'https://checkout.stripe.com/c/pay/pending';
  const { account, login, calls } = fixture(
    reply(credentials),
    reply(pending),
    reply({ url }),
    reply(pending),
    reply(free),
    ...offer(),
  );
  await login();
  assert.deepEqual(
    await account.billing({ op: 'resumeCheckout', confirm: true }),
    { billingUrl: url },
  );
  const result = await account.billing({ op: 'cancelCheckout', confirm: true });
  assert.equal(result.plans.pending, false);
  assert.deepEqual(
    calls.filter((c) => c.method === 'POST').map((c) => c.path),
    ['/auth/login', '/billing/checkout/resume', '/billing/checkout/cancel'],
  );
});

test('a missing backup route is visible before purchase and an old quote cannot be used', async () => {
  const offline = () => reply({}, 404);
  const { account, login, calls } = fixture(
    reply(credentials),
    ...offer(offline()),
    ...offer(offline()),
    ...offer(offline(), offline()),
    ...offer(reply(meter)),
  );
  await login();
  const { plans } = await account.billing({ op: 'plans' });
  assert.equal(plans.backupsAvailable, false);
  assert.equal(plans.aiAvailable, true);
  assert.equal(plans.choices.length, 1);
  await assert.rejects(account.billing(order), /plan changed/);
  assert.deepEqual((await account.billing({ op: 'plans' })).plans.choices, []);
  await assert.rejects(account.billing({ op: 'plans' }), /plan changed/);
  assert.equal(calls.filter((c) => c.path === '/billing/checkout').length, 0);
});

test('one Home binds one verified account across logouts and exposes only invoice summaries', async (t) => {
  const fs = require('node:fs');
  const root = fs.mkdtempSync(
    require('node:path').join(require('node:os').tmpdir(), 'one-plan-'),
  );
  const index = require('./people.cjs').openPeople(root);
  t.after(() => {
    index.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const admin = index.control({ op: 'create', name: 'Ana', pin: '892347' });
  const session = index.session(admin.directory, admin.ticket);
  const linked = require('node:crypto').randomUUID();
  let accountId = linked;
  const account = homeAccount(
    async ({ path, headers }) => {
      if (path === '/auth/login') return reply(credentials);
      assert.equal(headers.authorization, 'Bearer fixture-access');
      if (path === '/account') return reply({ id: accountId });
      assert.equal(path, '/billing/invoices');
      return reply([
        {
          date: '2026-10-01T00:00:00.000Z',
          totalCents: 499,
          currency: 'usd',
          hostedUrl: 'private',
          pdfUrl: 'private',
          id: 'private',
          status: 'paid',
        },
      ]);
    },
    Date.now,
    session.bindAccount,
  );
  await account.authenticate(login);
  assert.deepEqual(await account.billing({ op: 'invoices' }), {
    invoices: [
      {
        id: '0',
        created: '2026-10-01T00:00:00.000Z',
        amount: 499,
        currency: 'USD',
        status: 'paid',
      },
    ],
  });
  account.signOut();
  accountId = require('node:crypto').randomUUID();
  await assert.rejects(account.authenticate(login), /linked/);
  assert.equal(account.identity(), undefined);
  accountId = linked;
  await account.authenticate({ ...login, email: 'changed@example.test' });
  assert.ok(account.identity());
  const other = index.control({
    op: 'create',
    name: 'Ada',
    pin: '162874',
    role: 'admin',
    authorizer: admin.id,
    pinForCurrent: '892347',
  });
  const another = index.session(other.directory, other.ticket);
  assert.equal(another.bindAccount(require('node:crypto').randomUUID()), false);
  assert.equal(another.bindAccount(linked), true);
  assert.equal(session.bindAccount(linked), false);
});

test('billing changes and cancellation are targeted portal reviews for the live plan only', async () => {
  const active = {
    plan: { id: 'gardener' },
    status: 'active',
    provider: 'stripe',
    canManage: true,
  };
  for (const flow of ['payment', 'update', 'cancel']) {
    const { account, calls, login } = fixture(
      reply(credentials),
      reply(active),
      reply({ url: 'https://billing.stripe.com/review' }),
    );
    await login();
    assert.equal(
      (
        await account.billing({
          op: 'portal',
          flow,
          confirm: true,
          customer: 'ignore',
        })
      ).billingUrl,
      'https://billing.stripe.com/review',
    );
    assert.equal(calls[2].path, '/billing/portal');
    assert.deepEqual(JSON.parse(calls[2].body), { flow });
  }
  const { account, login, calls } = fixture(
    reply(credentials),
    reply({ ...active, cancelAtPeriodEnd: true }),
    reply(active),
  );
  await login();
  for (const flow of ['cancel', 'unknown'])
    await assert.rejects(
      account.billing({ op: 'portal', flow, confirm: true }),
      /Refresh/,
    );
  assert.ok(!calls.some((req) => req.path === '/billing/portal'));
});

test('a profile can use the linked plan for a session without getting cloud archives, billing or an account email', async (t) => {
  const fs = require('node:fs');
  const root = fs.mkdtempSync(
    require('node:path').join(require('node:os').tmpdir(), 'home-benefits-'),
  );
  const index = require('./people.cjs').openPeople(root);
  t.after(() => {
    index.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const owner = index.control({ op: 'create', name: 'Parent', pin: '843129' });
  const user = index.control({
    op: 'create',
    name: 'Member',
    pin: '649381',
    authorizer: owner.id,
    pinForCurrent: '843129',
  });
  const linked = require('node:crypto').randomUUID();
  const first = index.session(user.directory, user.ticket);
  assert.equal(first.bindAccount(linked), false);
  assert.equal(first.linked(), false);
  const p = index.control({ op: 'unlock', id: owner.id, pin: '843129' });
  assert.ok(index.session(p.directory, p.ticket).bindAccount(linked));
  const unlocked = index.control({ op: 'unlock', id: user.id, pin: '649381' });
  const me = index.session(unlocked.directory, unlocked.ticket);
  let id = require('node:crypto').randomUUID();
  const account = homeAccount(
    async ({ path }) => {
      if (path === '/auth/login') return reply(credentials);
      if (path === '/inference/v1/messages') return reply({ answer: 'test' });
      assert.equal(path, '/account');
      return reply({ id });
    },
    Date.now,
    me.bindAccount,
  );
  const vault = require('./home-protection.cjs').protection({
    account,
    ai: true,
    member: true,
    linked: me.linked,
  });
  t.after(() => vault.close());
  const initial = await vault.command({ op: 'status' });
  assert.equal(initial.planAccess, true);
  await assert.rejects(
    vault.command({ ...login, revision: initial.revision }),
    /linked/,
  );
  assert.equal(account.identity(), undefined);
  id = linked;
  const authorized = await vault.command({
    ...login,
    revision: initial.revision,
  });
  const { revision } = authorized;
  assert.ok(authorized.usingPlan);
  assert.equal(authorized.email, undefined);
  const replyStream = await account.inference({
    ...turn,
    identity: account.identity(),
  });
  assert.equal(replyStream.statusCode, 200);
  replyStream.destroy();
  for (const op of [
    'plans',
    'portal',
    'checkout',
    'invoices',
    'usage',
    'backup',
    'list',
    'restore',
    'syncNow',
  ])
    await assert.rejects(
      vault.command({ op, destination: 'cloud', revision }),
      AccountError,
    );
  assert.equal(
    (await vault.command({ op: 'logout', revision })).usingPlan,
    false,
  );
  assert.equal(account.identity(), undefined);
});
