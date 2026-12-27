const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { startHome } = require('./home.cjs');

test('companion lookups cannot grant access or leak private mount URLs', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-retro-'));
  const profile = join(dir, 'profile');
  fs.mkdirSync(profile);
  const path = join(dir, 'mounted');
  const archives = join(dir, 'archives');
  let active = true;
  // No real volume, launcher or games. Only the platform adapter is mocked.
  t.mock.method(require('./library-mount.cjs'), 'mountLibrary', async (_, __, app) => ({
    path: app === 'retroarch' ? path : archives,
    active: async () => active,
    stop: async () => {},
  }));
  let home;
  t.after(async () => {
    await home?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  home = await startHome(resolve(process.env.FILES_API), profile, {});
  const packet = {
    op: 'mountedLibrary', v: 1, app: 'retroarch', id: 'retroarch-test',
  };
  const resolveMount = async (change = {}) =>
    (await home.navigate({ ...packet, ...change })).result;
  assert.deepEqual(await resolveMount(), {});
  const { rows, revision } = await home.request({ op: 'read', windowed: true });
  const manage = async (action, app = 'retroarch') => {
    const reply = await home.request({
      op: 'mediaLibrary',
      id: rows[0].id,
      revision,
      windowed: true,
      value: {
        app,
        action,
        folders: [app === 'kiwix' ? 'Archives' : 'Games'],
        consent: 'current-and-future',
      },
    });
    assert.ifError(reply.error);
    return reply.mediaLibrary;
  };
  const grant = await manage('share');
  assert.ok(grant.url);
  assert.deepEqual(await resolveMount(), {});
  if (grant.canMount) {
    await manage('mount');
    assert.deepEqual(await resolveMount(), { path, revision });
    for (const change of [
      { browser: true }, { id: 123 }, { app: 'kiwix' }, { app: 'player' },
      { app: 'kiwix', id: 'kiwix-test' }, { v: 2 },
    ])
      assert.deepEqual(await resolveMount(change), {});
    const kiwix = { app: 'kiwix', id: 'kiwix-test' };
    await manage('share', 'kiwix');
    assert.deepEqual(await resolveMount(kiwix), {});
    await manage('mount', 'kiwix');
    assert.deepEqual(await resolveMount(kiwix), { path: archives, revision });
    assert.deepEqual(await resolveMount({ ...kiwix, browser: true }), {});
    assert.deepEqual(await resolveMount(), { path, revision });
    await manage('revoke', 'kiwix');
    assert.deepEqual(await resolveMount(kiwix), {});
    active = false;
    assert.deepEqual(await resolveMount(), {});
  }
  await manage('revoke');
  assert.deepEqual(await resolveMount(), {});
});
