// Exercise the real panels with a synthetic owner. No session, network,
// microphone, alert sound or saved credentials are needed.
const assert = require('node:assert/strict');
const test = require('node:test');
const { resolve } = require('node:path');
const { buildSync } = require('esbuild');
const { chromium } = require('playwright');

const bundle = buildSync({
  stdin: {
    contents: `
      import {createRoot} from 'react-dom/client';
      import {Household} from './Household';
      createRoot(document.querySelector('main')).render(<Household token="fixture" />);
    `,
    loader: 'tsx',
    resolveDir: resolve(__dirname, '../../apps/home-web/src'),
  },
  jsx: 'automatic',
  bundle: true,
  write: false,
}).outputFiles[0].text;

async function panel(t, prepare) {
  const browser = await chromium.launch({ headless: true, args: ['--mute-audio'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  page.setDefaultTimeout(3000);
  await page.setContent('<main></main>');
  await page.evaluate(() => {
    const at = Date.now() - 500;
    const item = {
      id: '1', kind: 'reminder', title: 'Private reminder', at, due: true,
      occurrence: at, revision: 1, repeat: 'none', condition: 'always', missed: 'latest',
    };
    const lamp = { id: 'light.study', name: 'Private lamp', state: 'off', failed: false };
    window.ops = [];
    window.fetch = async (path, { body }) => {
      const { op } = JSON.parse(body);
      window.ops.push(op);
      if (window.stall) {
        window.stall = false;
        const status = window.denied;
        await new Promise((resolve) => { window.release = resolve; });
        if (status) return new Response(null, { status });
        return Response.json({ items: [item], due: [item], history: [] });
      }
      if (window.denied) return new Response(null, { status: window.denied });
      if (path === '/api/lights') return Response.json({
        connected: true, revision: 1, lights: [lamp], thermostats: [], failedIds: [], applied: 0,
      });
      if (op === 'tick') return Response.json({ count: 1 });
      return Response.json({ items: [item], due: [item], history: [] });
    };
  });
  if (prepare) await page.evaluate(prepare);
  await page.addScriptTag({ content: bundle });
  await page.getByRole('button', { name: /Calendar.*1 due/ }).waitFor();
  return page;
}

test('Activity follows the current schedule after moving a due or snoozed item', async (t) => {
  const { createAgenda } = require('../../apps/home-desktop/garden-view/agenda.cjs');
  const now = new Date(2024, 2, 29, 12).getTime();
  const sunday = new Date(2024, 2, 31, 12).getTime();
  let stored;
  const db = {
    async get() { return stored; },
    async putSetting(key, value) { stored = { value }; },
  };
  const { run } = createAgenda({ db, profile: 'fixture', now: () => now });
  const ref = ({ id, occurrence, revision }) => ({ id, occurrence, revision });
  for (const kind of ['task', 'event']) {
    const added = await run({ op: 'add', kind, title: 'Old ' + kind, at: now, repeat: 'daily' });
    let item = added.items.find((entry) => entry.kind === kind);
    if (kind === 'task') {
      const saved = await run({ op: 'snooze', ...ref(item), seconds: 600 });
      item = saved.items.find((entry) => entry.id === item.id);
    }
    await run({ op: 'edit', ...ref(item), title: 'New ' + kind, at: sunday, condition: 'weekdays' });
    await run({ op: 'add', kind, title: 'Old ' + kind, at: sunday });
  }
  const snapshot = await run({ op: 'list' });
  assert.deepEqual(snapshot.history.map((row) => row.state).sort(), ['due', 'snoozed']);
  const page = await panel(t);
  await page.evaluate((snapshot) => {
    window.ops = [];
    window.fetch = async (path, { body }) => {
      window.ops.push(JSON.parse(body).op);
      return Response.json(snapshot);
    };
  }, snapshot);
  await page.getByRole('button', { name: /^Calendar/ }).click();
  const dialog = page.getByRole('dialog');
  for (const event of snapshot.history) {
    await dialog.getByRole('button', { name: 'Activity', exact: true }).click();
    const row = dialog.locator('section').filter({ has: page.getByText(event.title, { exact: true }) });
    const current = snapshot.items.find((item) => item.id === event.id);
    const stamp = await page.evaluate((at) => new Date(at).toLocaleString(), current.at);
    const destination = current.title + ' · ' + stamp;
    const link = row.getByRole('button', { name: 'View in Month' });
    assert.equal(await link.count(), 1);
    assert.equal(await link.getAttribute('aria-description'), destination);
    await row.getByText('Current schedule · ' + destination, { exact: true }).waitFor();
    await link.press('Enter');
    await dialog.locator('.calendar-month button[aria-pressed="true"]:focus').waitFor();
    await dialog.getByText(current.title, { exact: true }).waitFor();
    assert.equal(await dialog.getByText(event.title, { exact: true }).count(), 0);
  }
  assert.deepEqual(await page.evaluate(() => window.ops), ['list']);
});

async function calendarWithAudio(t) {
  const page = await panel(t, () => {
    Object.defineProperty(navigator, 'locks', {
      value: { request: (_, options, acquired) => acquired({}) },
    });
    window.chimes = 0;
    window.AudioContext = class {
      state = 'running';
      sampleRate = 8000;
      async resume() {}
      async close() {}
      createBuffer() { return { getChannelData: () => new Float32Array(12000) }; }
      createBufferSource() { return { connect() {}, start() { window.chimes++; } }; }
    };
    const fetch = window.fetch;
    window.fetch = (path, init) => path === '/api/agenda/changes'
      ? Promise.resolve(new Response(null, { status: 204 })) : fetch(path, init);
  });
  await page.getByRole('button', { name: /^Calendar/ }).click();
  return page;
}

test('a hidden Calendar reconnects for a short timer without a busy retry loop', async (t) => {
  const page = await calendarWithAudio(t);
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 60000));
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true });
    window.connections = 0;
    window.reads = [];
    window.fetch = async (path, { body }) => {
      if (path === '/api/agenda/changes') {
        if (++window.connections === 3) return new Response(null, { status: 403 });
        return new Response(new ReadableStream({
          start(controller) {
            window.drop = () => controller.error(new Error('Disconnected'));
            window.finish = () => controller.close();
            controller.enqueue(new Uint8Array([10]));
          },
        }));
      }
      const request = JSON.parse(body);
      window.reads.push(request);
      if (request.op === 'chime') return Response.json({ play: true });
      const due = Date.now() >= window.at;
      const timers = window.at ? [{ id: 'remote', at: window.at, due }] : [];
      return Response.json({ count: Number(due), timers });
    };
  });
  await page.getByRole('button', { name: 'Alert sound' }).click();
  await page.waitForFunction(() => window.reads.length === 1);
  const at = await page.evaluate(() => {
    window.drop();
    // A phone starts a timer while the tab cannot see change signals.
    window.at = Date.now() + 3000;
    return window.at;
  });
  await page.clock.fastForward(1200);
  assert.equal(await page.evaluate(() => window.connections), 2);
  await page.evaluate(() => window.finish());
  await page.clock.fastForward(2000);
  const tick = { op: 'tick', alerts: true };
  assert.deepEqual(await page.evaluate(() => window.reads), [
    tick, tick, tick, { op: 'chime', deadlines: [{ id: 'remote', at }] },
  ]);
  assert.equal(await page.evaluate(() => window.connections), 2);
  await page.clock.fastForward(15000);
  await page.clock.fastForward(20000);
  assert.equal(await page.evaluate(() => window.connections), 3);
  assert.equal(await page.evaluate(() => window.chimes), 1);
});

test('late sound approvals respect newer hidden Calendar decisions', async (t) => {
  const page = await calendarWithAudio(t);
  await page.getByRole('button', { name: 'Alert sound' }).click();
  await page.getByRole('button', { name: 'Alert sound', pressed: true }).waitFor();
  const played = await page.evaluate(async () => {
    Object.defineProperty(document, 'hidden', { value: true });
    let now = Date.now();
    Date.now = () => now;
    let reminders, denied, approve, finishCancel, approvedAt;
    const drain = () => new Promise((resolve) => setTimeout(resolve, 0));
    const played = {};
    const refresh = async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await drain();
    };
    window.fetch = async (_, { body }) => {
      const { op } = JSON.parse(body);
      if (op === 'cancel') {
        await new Promise((resolve) => { finishCancel = resolve; });
        return { ok: true, json: async () => ({ items: [], due: [], history: [] }) };
      }
      if (op === 'chime') {
        await new Promise((resolve) => { approve = resolve; });
        return { ok: true, json: async () => ({ play: true, approvedAt }) };
      }
      if (denied) return new Response(null, { status: 403 });
      const count = reminders.filter(item => item.due).length;
      return { ok: true, json: async () => ({ count, reminders }) };
    };
    for (const scenario of [
      'local', 'denied', 'cancelled', 'snoozed', 'moved', 'rollback',
      'unchanged', 'other', 'approvedCancelled', 'approvedStillDue', 'missingTimes',
    ]) {
      const at = now + 60000;
      reminders = [{ id: '1', at, due: false }];
      approvedAt = undefined;
      if (scenario === 'other') {
        reminders.push({ id: 'second', at, due: false });
        approvedAt = [at];
      }
      // On wake the desktop has already claimed the second deadline.
      const mixed = ['approvedCancelled', 'approvedStillDue', 'missingTimes'].includes(scenario);
      if (mixed) {
        reminders.push({ id: 'second', at: at + 1, due: false });
        if (scenario !== 'missingTimes') approvedAt = [at];
      }
      await refresh();
      now = mixed ? at + 1 : at;
      reminders = reminders.map(item => ({ ...item, due: true }));
      await refresh();
      if (scenario === 'cancelled') reminders = [];
      if (scenario === 'snoozed') reminders = [{ id: '1', at: at + 600000, due: false }];
      if (scenario === 'moved') reminders = [{ id: '1', at: at - 1, due: true }];
      if (scenario === 'other') reminders = reminders.slice(1);
      if (mixed) reminders = [reminders[scenario === 'approvedStillDue' ? 0 : 1]];
      denied = scenario === 'denied';
      if (scenario === 'local') {
        // Stop the sound even while the owner's cancellation reply is pending.
        Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'Cancel').click();
      } else await refresh();
      if (denied) {
        denied = false;
        await refresh(); // Reapproval must not revive the previous claim.
      }
      if (scenario === 'rollback') now -= 1000;
      const before = window.chimes;
      approve();
      approve = undefined;
      await drain();
      played[scenario] = window.chimes - before;
      if (scenario === 'local') {
        finishCancel();
        await drain();
      }
    }
    return played;
  });
  assert.deepEqual(played, {
    local: 0, denied: 0, cancelled: 0, snoozed: 0, moved: 0, rollback: 0, unchanged: 1, other: 1,
    approvedCancelled: 0, approvedStillDue: 1, missingTimes: 0,
  });
});

test('a timer retry needs a successful manual read and ends with this Calendar visit', async (t) => {
  const page = await panel(t, () => {
    const fetch = window.fetch;
    window.writes = [];
    window.fetch = async (path, init) => {
      const request = JSON.parse(init.body);
      if (request.op !== 'timer') return fetch(path, init);
      window.writes.push(request);
      if (window.holdTimer) await new Promise((resolve) => { window.releaseTimer = resolve; });
      return new Response(null, { status: window.rejectTimer ? 400 : 503 });
    };
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const open = () => page.getByRole('button', { name: /^Calendar/ }).click();
  const ask = page.getByText('Ask Gyro to set a timer');
  async function start() {
    await ask.click();
    await page.getByLabel('Timer request').fill('Set a 5-minute timer');
    await button('Review').click();
    await button('Start timer · 5 minutes').click();
  }
  const refresh = button('Refresh Calendar');
  const retry = button('Retry timer');
  await open();
  await start();
  await refresh.waitFor();
  // The ordinary foreground poll and a failed manual check cannot approve a retry.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForFunction(() => window.ops.length >= 3);
  assert.equal(await retry.count(), 0);
  await page.evaluate(() => { window.denied = 503; });
  await refresh.click();
  await page.getByRole('alert').waitFor();
  assert.equal(await retry.count(), 0);
  await page.evaluate(() => { window.denied = 0; });
  await refresh.click();
  await retry.click();
  await refresh.waitFor();
  const writes = await page.evaluate(() => window.writes);
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[0], writes[1]);
  await button('Clear retry').click();
  await start();
  await refresh.click();
  await retry.waitFor();
  await button('Back').click();
  await open();
  await ask.waitFor();
  assert.equal(await retry.count(), 0);
  await start();
  await page.evaluate(() => { window.denied = 403; });
  await refresh.click();
  await page.getByText(/Access ended/).waitFor();
  await page.evaluate(() => {
    window.denied = 0;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await ask.waitFor();
  assert.equal(await button('Clear retry').count(), 0);
  // A late failure after hiding and returning cannot recreate that review.
  await page.evaluate(() => { window.holdTimer = true; });
  await start();
  await page.waitForFunction(() => !!window.releaseTimer);
  await page.evaluate(() => {
    for (const value of [true, false]) {
      Object.defineProperty(document, 'hidden', { value, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }
    window.releaseTimer();
  });
  await ask.waitFor();
  assert.equal(await button('Clear retry').count(), 0);
  assert.equal(await page.evaluate(() => window.writes.length), 5);
  // An explicit rejection cannot be retried as a missing response.
  await page.evaluate(() => {
    window.holdTimer = false;
    window.rejectTimer = true;
  });
  await start();
  await page.getByText('Home declined the timer.').waitFor();
  assert.equal(await button('Clear retry').count(), 0);
  // Another Calendar write retires the earlier timer decision.
  await page.evaluate(() => { window.rejectTimer = false; });
  await start();
  await refresh.click();
  await retry.waitFor();
  await button('Dismiss').click();
  await page.waitForFunction(() => window.ops.includes('dismiss'));
  assert.equal(await retry.count(), 0);
});

test('a refused Calendar poll retires the visible reminder and edit draft', async (t) => {
  const page = await panel(t);
  await page.getByRole('button', { name: /^Calendar/ }).click();
  await page.getByRole('button', { name: 'Edit Private reminder' }).click();
  const title = page.getByLabel('Title');
  await title.fill('Private draft');
  await page.evaluate(() => {
    window.denied = 403;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await title.waitFor({ state: 'detached' });
  assert.equal(await page.getByText('Private reminder').count(), 0);
  assert.equal(await page.locator('button.devices').first().textContent(), 'Calendar');
  assert.match(await page.getByRole('alert').innerText(), /Access ended/);
  await page.evaluate(() => {
    window.denied = 0;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.getByRole('button', { name: 'Edit Private reminder' }).waitFor();
  assert.equal(await page.getByRole('alert').count(), 0);
  assert.equal(await title.inputValue(), '');
  assert.deepEqual(await page.evaluate(() => window.ops), ['tick', 'list', 'list', 'list']);
});

test('Smart Home controls cannot transfer a draft or selection to a replacement device', async (t) => {
  const page = await panel(t, () => {
    const original = window.fetch;
    window.commands = [];
    window.fetch = async (path, init) => {
      if (path !== '/api/lights') return original(path, init);
      const command = JSON.parse(init.body);
      window.commands.push(command);
      const replaced = window.commands.length > 1;
      return Response.json({
        connected: true, revision: window.commands.length, failedIds: [],
        lights: [{ id: 'light.one', name: replaced ? 'Porch' : 'Desk', state: 'off', failed: false }],
        thermostats: [{
          id: 'climate.hall', name: replaced ? 'Studio' : 'Hall', state: replaced ? 'cool' : 'heat',
          target: command.target ?? 20.3, current: 19, unit: '°C', min: 15, max: 28, step: 0.5,
          adjustable: true, failed: false,
        }],
        applied: command.op === 'temperature' ? 1 : 0,
      });
    };
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  await button('Smart Home').click();
  await page.getByRole('spinbutton', { name: /New target for Hall/ }).fill('23.5');
  await page.getByLabel('Include Desk in Evening').check();
  await button('Refresh').click();

  const target = page.getByRole('spinbutton', { name: /New target for Studio/ });
  const porch = page.getByLabel('Include Porch in Evening');
  assert.deepEqual([await target.inputValue(), await porch.isChecked()], ['20.3', false]);
  assert.equal(await button('Run Evening (0)').isDisabled(), true);
  // A reported target between steps is visible but cannot be submitted as-is.
  await button('Set').click();
  assert.equal(await target.evaluate((input) => input.validity.stepMismatch), true);
  await target.press('ArrowUp');
  assert.equal(await target.inputValue(), '20.5');
  assert.deepEqual(await page.evaluate(() => window.commands.map((c) => c.op)), ['status', 'refresh']);
  await button('Set').click();
  await page.getByText('Target verified at 20.5°C.').waitFor();
  assert.deepEqual(await page.evaluate(() => window.commands.slice(2)), [
    { op: 'temperature', id: 'climate.hall', target: 20.5, revision: 2 },
  ]);
});

test('Smart Home discards inconsistent Evening, retry and manual switch results', async (t) => {
  const page = await panel(t, () => {
    const original = window.fetch;
    const den = { id: 'light.den', name: 'Den', state: 'off', failed: false };
    const study = { id: 'light.study', name: 'Study', state: 'off', failed: true };
    const snapshot = {
      connected: true, lights: [den, study], thermostats: [], failedIds: [], applied: 0,
    };
    const failed = { ...snapshot, failedIds: [study.id] };
    const replies = [
      snapshot, failed, // Only Den was selected.
      failed, { ...snapshot, lights: [{ ...den, failed: true }, study], failedIds: [den.id] },
      failed, failed, // A manual switch retires Study's retry even when unconfirmed.
      failed, null, // A broken reply must not leave the old retry active.
      failed, { ...failed, failedIds: null },
      failed, 403,
    ];
    window.commands = [];
    window.fetch = async (path, init) => {
      if (path !== '/api/lights') return original(path, init);
      window.commands.push(JSON.parse(init.body));
      const reply = replies.shift();
      if (reply === 403) return new Response(null, { status: reply });
      if (!reply) return new Response('{');
      return Response.json({ ...reply, revision: window.commands.length });
    };
  });
  const button = (name) => page.getByRole('button', { name });
  await button('Smart Home').click();
  await page.getByLabel('Include Den in Evening').check();
  await button('Run Evening (1)').click();
  for (const action of ['retry', 'switch', 'retry', 'retry', 'deny']) {
    await page.getByText(/Change unconfirmed/).waitFor();
    assert.equal(await button('Retry failed lights').count(), 0);
    assert.equal(await page.getByRole('switch').count(), 0);
    await button('Refresh').click();
    await page.getByText('Retry applies Evening to Study.').waitFor();
    assert.equal(await page.getByLabel('Include Den in Evening').isChecked(), false);
    if (action === 'switch') await page.getByRole('switch', { name: 'Study' }).click();
    else await button('Retry failed lights').click();
  }
  await page.getByText(/Access ended/).waitFor();
  assert.equal(await button('Retry failed lights').count(), 0);
  assert.equal(await page.getByRole('switch').count(), 0);
  const commands = await page.evaluate(() => window.commands);
  assert.deepEqual(commands.map(({ op }) => op), [
    'status', 'evening', 'refresh', 'retry', 'refresh', 'setLight',
    'refresh', 'retry', 'refresh', 'retry', 'refresh', 'retry',
  ]);
  assert.deepEqual(commands[1].ids, ['light.den']);
  assert.deepEqual(commands[3], { op: 'retry', revision: 3 });
});

test('a matching light state needs a newer Home revision before the switch is verified', async (t) => {
  const page = await panel(t, () => {
    const original = window.fetch;
    const revisions = [7, 6, 8];
    window.fetch = async (path, init) => {
      const response = await original(path, init);
      if (path !== '/api/lights') return response;
      const snapshot = await response.json();
      const address = '/garden/01234567-89ab-cdef-0123-456789abcdef/crux/a4dac01f-91cc-8eab-86bf-2cdf3f2d9cce';
      snapshot.locations = { [snapshot.lights[0].id]: address };
      if (JSON.parse(init.body).op !== 'setLight') return Response.json({ ...snapshot, revision: 7 });
      if (JSON.parse(init.body).address !== address) throw Error('Missing reviewed device address');
      snapshot.lights[0].state = 'on';
      return Response.json({ ...snapshot, revision: revisions.shift(), applied: 1 });
    };
  });
  await page.getByRole('button', { name: 'Smart Home' }).click();
  const lamp = page.getByRole('switch', { name: 'Private lamp' });
  for (let i = 0; i < 2; ++i) {
    await lamp.click();
    await page.getByText(/Change unconfirmed|Light verified/).first().waitFor();
    assert.equal(await page.getByText(/Light verified/).count(), 0);
    assert.equal(await lamp.count(), 0);
    await page.getByRole('button', { name: 'Refresh' }).click();
  }
  await lamp.click();
  await page.getByText(/Light verified on/).first().waitFor();
  assert.equal(await lamp.getAttribute('aria-checked'), 'true');
  assert.deepEqual(await page.evaluate(() => window.ops.filter((op) => op !== 'tick')),
    ['status', 'setLight', 'refresh', 'setLight', 'refresh', 'setLight']);
});

test('a refused Smart Home refresh removes the light and Evening selection', async (t) => {
  const page = await panel(t);
  await page.getByRole('button', { name: 'Smart Home' }).click();
  await page.getByLabel('Include Private lamp in Evening').check();
  await page.evaluate(() => { window.denied = 401; });
  await page.getByRole('button', { name: 'Refresh' }).click();
  await page.getByRole('alert').waitFor();
  assert.equal(await page.getByRole('switch').count(), 0);
  assert.equal(await page.getByText('Private lamp').count(), 0);
  assert.equal(await page.getByText(/Run Evening/).count(), 0);
  assert.match(await page.getByRole('alert').innerText(), /Reopen from Files on Home\./);
  await page.getByRole('button', { name: 'Back' }).click();
  await page.evaluate(() => { window.denied = 0; });
  await page.getByRole('button', { name: 'Smart Home' }).click();
  const evening = page.getByLabel('Include Private lamp in Evening');
  await evening.waitFor();
  assert.equal(await evening.isChecked(), false);
  assert.deepEqual(await page.evaluate(() => window.ops), ['tick', 'status', 'refresh', 'status']);
});

test('a late Calendar list cannot override a newer access decision', async (t) => {
  const page = await panel(t);
  for (const denied of [true, false]) {
    await page.evaluate((deny) => {
      window.stall = true;
      window.denied = deny ? 0 : 403;
      window.release = undefined;
    }, denied);
    await page.getByRole('button', { name: /^Calendar/ }).click();
    await page.waitForFunction(() => !!window.release);
    await page.evaluate((deny) => {
      window.denied = deny ? 403 : 0;
      document.dispatchEvent(new Event('visibilitychange'));
    }, denied);
    const alert = page.getByRole('alert');
    const title = page.getByText('Private reminder', { exact: true });
    await (denied ? alert : title).waitFor();
    await page.evaluate(() => window.release());
    await page.getByText('Checking…').waitFor({ state: 'detached' });
    assert.equal(await title.count(), Number(!denied));
    assert.equal(await alert.count(), Number(denied));
    await page.getByRole('button', { name: 'Back' }).click();
  }
});

test('a refused Calendar count leaves the active Smart Home selection alone', async (t) => {
  const page = await panel(t);
  await page.getByRole('button', { name: 'Smart Home' }).click();
  const evening = page.getByLabel('Include Private lamp in Evening');
  await evening.check();
  await page.evaluate(() => {
    window.denied = 403;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForFunction(() => document.querySelector('button.devices').textContent === 'Calendar');
  assert.equal(await evening.isChecked(), true);
  assert.equal(await page.getByRole('alert').count(), 0);
  assert.deepEqual(await page.evaluate(() => window.ops), ['tick', 'status', 'tick']);
});
