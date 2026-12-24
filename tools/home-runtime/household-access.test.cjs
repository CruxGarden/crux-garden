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

async function panel(t) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(3000);
  await page.setContent('<main></main>');
  await page.evaluate(() => {
    const at = Date.now() - 500;
    const item = {
      id: '1', kind: 'reminder', title: 'Private reminder', at, due: true,
      occurrence: at, revision: 1, repeat: 'none', condition: 'always', missed: 'latest',
    };
    const lamp = { id: 'light.study', name: 'Private lamp', state: 'off' };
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
        connected: true, revision: 1, lights: [lamp], thermostats: [], failedIds: [],
      });
      if (op === 'tick') return Response.json({ count: 1 });
      return Response.json({ items: [item], due: [item], history: [] });
    };
  });
  await page.addScriptTag({ content: bundle });
  await page.getByRole('button', { name: /Calendar.*1 due/ }).waitFor();
  return page;
}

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
  assert.match(await page.getByRole('alert').innerText(), /Open this page again from Files/);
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
