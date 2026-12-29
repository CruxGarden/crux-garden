// Two private Homes, their built clients, separate browser profiles, real
// WebRTC. Keep fixtures off the network and permissions in the owning tab.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const {
  visitBrowser,
  limitRequests,
  closeVisitBrowser,
} = require('./visit-fixtures.cjs');
const runtime = process.env.HOME_RUNTIME;
const { startHome } = require(join(runtime, 'home.cjs'));
const button = (page, name) => page.getByRole('button', { name, exact: true });
const click = (page, name) => button(page, name).click();
const content = (page) => page.getByLabel('Project content', { exact: true });
const waitText = (page, expected) =>
  page.waitForFunction(
    (text) =>
      document.querySelector('[aria-label="Project content"]')?.value === text,
    expected,
  );

async function profile(t) {
  const dir = mkdtempSync(join(tmpdir(), 'garden-live-'));
  const home = await startHome(runtime, dir);
  t.after(async () => {
    await home.close();
    rmSync(dir, { recursive: true, force: true });
  });
  let id = 0;
  await home.navigate({ v: 1, id: ++id, op: 'hello' });
  const command = async (value, revision) => {
    const { result } = await home.navigate({
      v: 1,
      id: ++id,
      op: 'builder',
      value,
      revision,
    });
    assert.ifError(result.error);
    return result;
  };
  const list = () => command({ action: 'list' });
  const write = async (value) => command(value, (await list()).revision);
  return {
    home,
    pin: (id) => write({ action: 'addToApps', id }),
    read: async (id) => (await command({ action: 'read', id })).project,
    save: async (draft) => (await write({ ...draft, action: 'save' })).project,
    invite: async (id) => (await write({ action: 'invite', id })).inviteId,
    projects: async () => (await list()).projects,
  };
}

async function pair(t, seed) {
  const owner = await profile(t);
  const guest = await profile(t);
  const original = await owner.save(seed);
  const ticket = await owner.invite(original.id);
  const browser = await visitBrowser(t);
  t.after(() => closeVisitBrowser(browser));
  const errors = [];
  const actions = [];
  async function open(profile, inviteId) {
    const page = await browser.newPage({
      permissions: ['local-network-access'],
      reducedMotion: 'reduce',
    });
    page.setDefaultTimeout(12000);
    page.on('pageerror', (e) => errors.push(e.name));
    page.on('request', (r) => {
      if (new URL(r.url()).pathname === '/api/builder-project')
        actions.push([
          profile === owner ? 'owner' : 'guest',
          r.postDataJSON().action,
        ]);
    });
    await limitRequests(page, new URL(profile.home.url).origin, false, errors);
    await page.addInitScript(() => {
      window.framesSent = [];
      window.RTCPeerConnection = class extends RTCPeerConnection {
        createDataChannel(label, options) {
          const channel = super.createDataChannel(label, options);
          if (['project-v1', 'jam-v1'].includes(label)) {
            const send = channel.send.bind(channel);
            channel.send = (data) => {
              window.framesSent.push(JSON.parse(data));
              send(data);
            };
          }
          return channel;
        }
      };
    });
    await page.goto(
      profile.home.url.replace(
        '#',
        inviteId ? '#visit:' + inviteId + ':' : '#visit:',
      ),
    );
    await page
      .getByRole('dialog', { name: 'Visit another Garden' })
      .waitFor({ timeout: 30000 });
    assert.equal(new URL(page.url()).hash, '');
    assert.equal(
      await page.evaluate(
        (id) =>
          JSON.stringify([
            sessionStorage,
            localStorage,
            history.state,
          ]).includes(id),
        ticket,
      ),
      false,
    );
    return page;
  }
  const [a, b] = await Promise.all([open(owner, ticket), open(guest)]);
  await click(a, 'Create invitation');
  await b
    .getByPlaceholder('Paste invitation')
    .fill(await a.getByLabel('Your invitation').inputValue());
  await click(b, 'Join visit');
  await a
    .getByPlaceholder('Paste reply')
    .fill(await b.getByLabel('Your reply').inputValue());
  await click(a, 'Connect');
  await click(a, 'Numbers match');
  await click(b, 'Numbers match');
  await button(a, 'Review Crux from Atlas').waitFor();
  assert.equal(await button(b, 'Review Crux from Atlas').count(), 0);
  assert.deepEqual(actions, []);
  await click(a, 'Review Crux from Atlas');
  const preview = a.getByRole('region', { name: 'Review Atlas invitation' });
  await preview.getByText(seed.title, { exact: true }).waitFor();
  await preview.getByText('Guest', { exact: true }).waitFor();
  assert.deepEqual(await a.evaluate(() => window.framesSent), []);
  await click(a, 'Send invitation');
  const music = seed.kind === 'music';
  const join = music ? 'Join music' : 'Join Builder';
  await button(b, join).waitFor();
  const before = await a.evaluate(() => window.framesSent);
  assert.equal(before.length, 1);
  const [[action, id, ...info]] = before;
  assert.equal(action, 'invite');
  assert.ok(id !== ticket && id !== original.id);
  assert.deepEqual(info, music ? [] : [seed.kind, 2]);
  assert.deepEqual(actions, [['owner', 'claim']]);
  assert.equal(await b.getByText(seed.title, { exact: true }).count(), 0);
  await click(b, join);
  await button(a, music ? 'End music' : 'End session').waitFor();
  for (const page of [a, b]) {
    await button(page, 'Leave visit').waitFor();
    await page.locator('.visit-identity').getByText('Guest').waitFor();
  }
  const check = async () => {
    for (const page of [a, b]) {
      const sent = await page.evaluate(() => JSON.stringify(window.framesSent));
      for (const secret of [
        ticket,
        original.id,
        new URL(owner.home.url).hash.slice(1),
        new URL(guest.home.url).hash.slice(1),
      ])
        assert.ok(!sent.includes(secret), 'a local identifier left the device');
    }
    assert.deepEqual(errors, []);
  };
  return { a, b, owner, guest, original, actions, check };
}

test(
  'Atlas invitation scopes edits to one Crux, freezes local approval and leaves the guest a copy',
  { timeout: 60000 },
  async (t) => {
    const seed = {
      kind: 'file',
      title: 'A night in the garden',
      body: 'We brought blankets to the hill.',
    };
    const { a, b, owner, guest, original, actions, check } = await pair(
      t,
      seed,
    );
    const text = seed.body + '\n\nThe first star appeared above the oak.';
    await waitText(b, seed.body);
    await content(b).fill(text);
    await waitText(a, text);
    await a.getByLabel('Project title').fill('Our stargazing journal');
    await b.waitForFunction(
      () =>
        document.querySelector('[aria-label="Project title"]')?.value ===
        'Our stargazing journal',
    );
    await click(a, 'Review changes');
    await a.getByText('Save changes to', { exact: false }).waitFor();
    await content(b).fill('A later draft');
    await waitText(a, 'A later draft');
    assert.equal(await a.locator('.builder-save pre').textContent(), text);
    assert.deepEqual(await owner.read(original.id), original);
    assert.deepEqual(await guest.projects(), []);
    await click(a, 'Save changes');
    await a.getByText(/Saved changes to/).waitFor();
    assert.deepEqual(await owner.read(original.id), {
      ...original,
      body: text,
    });
    await click(b, 'Keep in Library');
    await click(b, 'Save copy');
    await b.getByText(/Saved .* to your Library/).waitFor();
    const [copy] = await guest.projects();
    assert.notEqual(copy.id, original.id);
    assert.equal((await guest.read(copy.id)).body, 'A later draft');
    assert.equal(copy.title, 'Our stargazing journal');
    assert.deepEqual(actions, [
      ['owner', 'claim'],
      ['owner', 'update'],
      ['guest', 'save'],
    ]);
    // A stale grant cannot overwrite an independent edit made in Atlas.
    await click(a, 'Review changes');
    const changed = await owner.save({
      ...seed,
      id: original.id,
      body: 'Private changes',
    });
    await click(a, 'Save changes');
    await a.getByText(/The original changed/).waitFor();
    await button(a, 'Save copy').waitFor();
    assert.deepEqual(await owner.read(original.id), changed);
    const released = a.waitForResponse(
      (r) =>
        r.url().endsWith('/api/builder-project') &&
        r.request().postDataJSON().action === 'release',
    );
    await click(b, 'End session');
    await released;
    await a.getByText('Keep the last Builder draft').click();
    await click(a, 'Keep in Library');
    await a.locator('.builder-recovery summary').last().click();
    assert.equal(
      await a.locator('.builder-recovery pre').textContent(),
      'A later draft',
    );
    assert.equal(await button(a, 'Review changes').count(), 0);
    await check();
    // Dropping the remote browser entirely must not discard the last local
    // draft or promote a recovery copy to write access.
    await click(a, 'Build together');
    await click(a, 'Write');
    await click(b, 'Join Builder');
    await content(a).fill('A new draft before the connection dropped.');
    await waitText(b, 'A new draft before the connection dropped.');
    await b.close();
    await a.locator('.builder-recovery > summary').click({ timeout: 20000 });
    await click(a, 'Keep in Library');
    await a.locator('.builder-recovery summary').last().click();
    assert.equal(
      await a.locator('.builder-recovery pre').textContent(),
      'A new draft before the connection dropped.',
    );
    assert.equal(await button(a, 'Review changes').count(), 0);
  },
);

test(
  'An Atlas music invitation shares only the selected lane after acceptance',
  { timeout: 60000 },
  async (t) => {
    const body = [
      '1000000000000000',
      ...Array(7).fill('0000000000000000'),
    ].join('\n');
    const { a, b, owner, original, check } = await pair(t, {
      kind: 'music',
      title: 'Morning bells',
      body,
      voice: 2,
    });
    await button(b, 'Row 1, step 1, friend playing').waitFor();
    await b.getByText('Friend · bell').waitFor();
    await click(b, 'Row 2, step 2');
    await button(a, 'Row 2, step 2, friend playing').waitFor();
    await click(a, 'Pluck');
    await click(a, 'Row 3, step 3');
    await click(a, 'Review changes');
    await click(a, 'Save changes');
    await a.getByText(/Saved changes to/).waitFor();
    assert.deepEqual(await owner.read(original.id), {
      ...original,
      voice: 1,
      body: body.slice(0, 36) + '1' + body.slice(37),
    });
    await click(a, 'End music');
    await check();
  },
);

test(
  'Atlas app drafts are shared by consent, play privately and save to the same Crux',
  { timeout: 60000 },
  async (t) => {
    const seed = {
      kind: 'app',
      title: 'Family game',
      body: '# Table\n= Stars',
    };
    const { a, b, owner, guest, original, check } = await pair(t, seed);
    await waitText(b, seed.body);
    const body =
      seed.body +
      '\n[ ] Ready\n> Rules\n# Rules\n<img src=x onerror=alert(1)>\n> Table';
    await content(b).fill(body);
    await waitText(a, body);
    for (const page of [a, b]) await click(page, 'Preview');
    await click(a, 'Increase Stars');
    assert.equal(await b.locator('.app-page output').textContent(), '0');
    await click(a, 'Rules →');
    assert.equal(await a.locator('.app-page img').count(), 0);
    await click(a, 'Previous page');
    assert.equal(await a.locator('.app-page output').textContent(), '1');
    assert.deepEqual(await owner.read(original.id), original);
    await click(a, 'Edit');
    await click(a, 'Review changes');
    await click(a, 'Save changes');
    await a.getByText(/Saved changes to/).waitFor();
    assert.deepEqual(await owner.read(original.id), { ...original, body });
    await click(b, 'Edit');
    await click(b, 'Keep in Library');
    await click(b, 'Save copy');
    await b.getByText(/Saved .* to your Library/).waitFor();
    const [copy] = await guest.projects();
    const local = await guest.read(copy.id);
    assert.equal(local.fromConnect, true);
    assert.equal(local.pinned, false);
    await assert.rejects(guest.pin(copy.id), { name: 'AssertionError' });
    assert.equal((await guest.read(copy.id)).pinned, false);
    await check();
  },
);

test(
  'Web Atlas opens the same app from Apps and Library and restores its route',
  { timeout: 45000 },
  async (t) => {
    const owner = await profile(t);
    const original = await owner.save({
      kind: 'app',
      title: 'Night sky',
      body: '# Game\n= Stars\n[ ] Ready',
    });
    await owner.pin(original.id);
    const browser = await visitBrowser(t);
    t.after(() => closeVisitBrowser(browser));
    const page = await browser.newPage({ reducedMotion: 'reduce' });
    page.setDefaultTimeout(6500);
    await page.goto(owner.home.url);
    // Initial Plasma compilation can outlast an ordinary interaction on
    // software rendering hosts. Wait for startup without repeating input.
    await button(page, 'Atlas').waitFor({ timeout: 30000 });
    await click(page, 'Atlas');
    const places = page.getByRole('group', { name: 'Places', exact: true });
    await click(places, 'Apps');
    await click(
      page.getByRole('group', { name: 'Added to Apps' }),
      original.title,
    );
    await click(places, 'Address');
    const address = '/garden/' + original.parentId + '/crux/' + original.id;
    const route = await page.locator('.atlas-address').textContent();
    assert.ok(route.startsWith(address + '?graft='));
    await click(page, 'Run app');
    await click(page, 'Increase Stars');
    await click(page, 'Meta');
    assert.equal(await page.locator('.app-page output').textContent(), '1');
    await click(places, 'Library');
    await click(page.getByRole('region', { name: 'Atlas' }), 'Back');
    await click(places, 'Address');
    assert.equal(await page.locator('.atlas-address').textContent(), route);
    assert.equal(await page.locator('.app-page').count(), 0);
    assert.equal(new URL(page.url()).search, '');
    assert.deepEqual(
      (await owner.projects()).map((x) => x.id),
      [original.id],
    );
  },
);
