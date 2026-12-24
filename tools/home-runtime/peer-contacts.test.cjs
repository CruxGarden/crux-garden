const { chromium } = require('playwright');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { startHome } = require(process.env.HOME_RUNTIME + '/home.cjs');

function setup(t) {
  const root = fs.mkdtempSync(join(tmpdir(), 'contact-pair-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return async (id, config = {}) => {
    const dir = join(root, id);
    fs.mkdirSync(dir, { mode: 0o700, recursive: true });
    const home = await startHome(process.env.HOME_RUNTIME, dir, config);
    const { origin, hash } = new URL(home.url);
    const request = (input, token = hash.slice(1)) =>
      fetch(origin + '/api/visit-contacts', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(input),
      });
    const api = async (input) => {
      const response = await request(input);
      assert.equal(response.status, 200);
      return response.json();
    };
    let closed = false;
    const close = async () => {
      if (!closed) {
        closed = true;
        await home.close();
      }
    };
    t.after(close);
    return { close, url: home.url, api, request, dir };
  };
}
test('a contact is private to one Home and proofs apply to exactly one visit', async (t) => {
  const start = setup(t);
  const a = await start('a'),
    b = await start('b');
  const list = { op: 'list' };
  assert.equal((await a.request(list, 'wrong')).status, 401);
  for (const mode of ['device', 'demo']) {
    const blocked = await start(mode, { [mode]: true });
    assert.equal((await blocked.request(list)).status, 403);
  }
  const x = await a.api({ op: 'offer', name: 'At home' });
  const y = await b.api({ op: 'offer', name: 'Away' });
  assert.deepEqual(Object.keys(x).sort(), ['card', 'id']);
  assert.deepEqual(await a.api(list), { items: [] });
  await a.api({ op: 'save', id: x.id, card: y.card });
  await b.api({ op: 'save', id: y.id, card: x.card });
  const root = join(a.dir, 'visit-contacts');
  const file = join(root, x.id);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(root).mode & 0o077, 0);
    assert.equal(fs.statSync(file).mode & 0o077, 0);
  }
  assert.deepEqual(Object.keys((await a.api(list)).items[0]).sort(), [
    'id',
    'name',
  ]);
  assert.equal(
    (await a.request({ op: 'save', id: x.id, card: y.card })).status,
    410,
  );
  assert.equal((await b.request({ op: 'forget', id: x.id })).status, 404);
  const fp = (byte) => Array(32).fill(byte).join(':');
  const prove = { op: 'prove', id: x.id, local: fp('AA'), remote: fp('BB') };
  const { proof } = await a.api(prove);
  const check = {
    op: 'check',
    id: y.id,
    proof,
    local: prove.remote,
    remote: prove.local,
  };
  await b.api(check);
  assert.equal((await b.request({ ...check, local: fp('CC') })).status, 403);
  assert.equal((await b.request({ ...check, remote: fp('CC') })).status, 403);
  assert.equal(
    (await a.request({ ...prove, remote: prove.local })).status,
    400,
  );
  assert.equal(
    (await a.request({ op: 'offer', name: ' AT HOME ' })).status,
    409,
  );
  assert.equal(
    (await b.request({ ...check, proof: 'A'.repeat(86) })).status,
    403,
  );
  const stale = await a.api({ op: 'offer', name: 'No response' });
  await a.api({ op: 'cancel', id: stale.id });
  assert.equal(
    (await a.request({ op: 'save', id: stale.id, card: y.card })).status,
    410,
  );
  // A linked record must never be used to prove identity or removed as a contact.
  const link = join(a.dir, 'link');
  fs.linkSync(file, link);
  try {
    assert.ok((await a.request(prove)).status >= 400);
    assert.ok((await a.request({ op: 'forget', id: x.id })).status >= 400);
    assert.ok(fs.existsSync(file));
  } finally {
    fs.unlinkSync(link);
  }
  await a.api({ op: 'forget', id: x.id });
  assert.ok(!fs.existsSync(file));
  assert.equal((await a.request(prove)).status, 404);
  assert.deepEqual(await b.api(list), { items: [{ id: y.id, name: 'Away' }] });
});

const button = (p, name) =>
  p.getByRole('dialog').getByRole('button', { name, exact: true });
test(
  'two personal Homes save names privately and recognize a fresh visit after restart',
  { timeout: 65000 },
  async (t) => {
    const start = setup(t);
    const browser = await chromium.launch({
      args: ['--disable-features=WebRtcHideLocalIpsWithMdns'],
    });
    t.after(() => browser.close());
    const errors = [];
    async function open(id) {
      const home = await start(id);
      const p = await browser.newPage({
        permissions: ['local-network-access'],
        reducedMotion: 'reduce',
        deviceScaleFactor: 0.35,
      });
      p.setDefaultTimeout(9000);
      p.on('pageerror', (e) => errors.push(e.name));
      await p.route('**/*', (r) =>
        new URL(r.request().url()).origin === new URL(home.url).origin
          ? r.continue()
          : r.abort(),
      );
      await p.goto(home.url.replace('#', '#visit:'));
      return { p, home };
    }
    const labels = ['Fern away', 'Rowan at home'];
    for (const visit of ['first', 'invalid', 'return']) {
      const returning = visit !== 'first';
      const homes = await Promise.all(['rowan', 'fern'].map(open));
      const [a, b] = homes.map((h) => h.p);
      if (returning)
        for (const [i, p] of [a, b].entries()) {
          await button(p, 'Saved contacts').click();
          await button(p, labels[i]).click();
        }
      if (visit === 'invalid') {
        // Corrupt the proof on its way to the other Home. No comparison or chat there.
        await a.evaluate(() => {
          const send = RTCDataChannel.prototype.send;
          RTCDataChannel.prototype.send = function (data) {
            return send.call(
              this,
              typeof data === 'string' && data.startsWith('p:')
                ? 'p:' + 'A'.repeat(86)
                : data,
            );
          };
        });
      }
      await button(a, 'Create invitation').click();
      const code = await a.getByLabel('Your invitation').inputValue();
      for (const label of labels)
        assert.ok(!atob(code.split('.')[1]).includes(label));
      await b.getByPlaceholder('Paste invitation').fill(code);
      await button(b, 'Join visit').click();
      const reply = await b.getByLabel('Your reply').inputValue();
      await a.getByPlaceholder('Paste reply').fill(reply);
      await button(a, 'Connect').click();
      if (visit === 'invalid') {
        await b.getByText(/Could not verify the saved contact/).waitFor();
        assert.equal(await button(b, 'Numbers match').count(), 0);
        assert.equal(await b.getByRole('log').count(), 0);
        for (const { p, home } of homes) {
          await p.close();
          await home.close();
        }
        continue;
      }
      for (const [i, p] of [a, b].entries()) {
        await button(p, 'Numbers match').waitFor();
        if (returning)
          await p
            .getByText('Saved contact verified · ' + labels[i], { exact: true })
            .waitFor();
        assert.equal(await button(p, 'Video call').count(), 0);
        assert.equal(
          await p.getByText(labels[1 - i], { exact: true }).count(),
          0,
        );
      }
      assert.ok(
        (await a.locator('.visit-number').innerText()) ===
          (await b.locator('.visit-number').innerText()),
      );
      for (const p of [a, b]) await button(p, 'Numbers match').click();
      if (!returning) {
        for (const [i, p] of [a, b].entries()) {
          if (i === 1) {
            await p.getByText(/would like to save you/).waitFor();
            for (const { home } of homes)
              assert.deepEqual(await home.api({ op: 'list' }), { items: [] });
          }
          await p.getByText('Save contact', { exact: true }).click();
          await p.getByLabel('Contact name').fill(labels[i]);
          await button(p, 'Save this contact').click();
        }
        for (const p of [a, b])
          await p.getByText('Contact saved on this Home.').waitFor();
      } else {
        await a
          .getByLabel('Visit message', { exact: true })
          .fill('Hello again');
        await button(a, 'Send').click();
        await b.getByRole('log').getByText('Hello again').waitFor();
        assert.equal(
          await b.getByText('Save contact', { exact: true }).count(),
          0,
        );
        await button(a, 'Leave visit').click();
        await a.getByRole('button', { name: 'Visit', exact: true }).click();
        await button(a, 'Saved contacts').click();
        a.once('dialog', (d) => d.accept());
        await button(a, 'Forget ' + labels[0]).click();
        await a.getByText(/To add a contact/).waitFor();
        assert.deepEqual(await homes[0].home.api({ op: 'list' }), {
          items: [],
        });
      }
      for (const { p, home } of homes) {
        await p.close();
        await home.close();
      }
    }
    assert.deepEqual(errors, []);
  },
);
