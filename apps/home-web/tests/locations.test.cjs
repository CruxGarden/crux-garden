const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { join } = require('node:path');
const { createRequire } = require('node:module');
const { build } = require('esbuild');
const { chromium } = createRequire(
  join(__dirname, '../../../tools/home-runtime/package.json'),
)('playwright');

test('Private panels scope Conversations from the authenticated location and never the underlying item', async (t) => {
  const bundle = await build({
    entryPoints: [join(__dirname, '../src/main.tsx')],
    bundle: true,
    jsx: 'automatic',
    write: false,
    outdir: 'out',
    define: { 'process.env.NODE_ENV': '"production"' },
    loader: { '.frag': 'text' },
    external: ['/*.ttf', '/*.png', '/*.webp', '/*.jpg'],
  });
  const browser = await chromium.launch({ args: ['--disable-webgl'] });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(7000);
  const token = 'e'.repeat(64);
  const person = {
    name: 'Robin',
    id: randomUUID(),
    shared: true,
    homeChat: true,
    role: 'member',
    ai: false,
    external: false,
  };
  const root = {
    id: randomUUID(),
    parent: null,
    garden: true,
    title: 'Library',
    canCreate: true,
  };
  const privateNote = {
    id: randomUUID(),
    parent: root.id,
    title: 'Private note',
    text: 'Do not send',
  };
  const people = randomUUID(),
    shared = randomUUID(),
    agenda = randomUUID(),
    devices = randomUUID(),
    visit = randomUUID();
  const path = (id) => '/garden/' + root.id + '/crux/' + id;
  let invalid = false;
  let allowShared;
  const ready = new Promise((resolve) => {
    allowShared = resolve;
  });
  const log = [],
    errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (url.origin !== 'http://localhost') return route.abort();
    if (url.pathname === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: '<div id="home"></div><link rel="stylesheet" href="/main.css"><script src="/main.js"></script>',
      });
    const file = bundle.outputFiles.find((f) => f.path.endsWith(url.pathname));
    if (file)
      return route.fulfill({
        contentType: url.pathname.endsWith('css')
          ? 'text/css'
          : 'application/javascript',
        body: file.text,
      });
    if (req.headers().authorization !== 'Bearer ' + token) return route.abort();
    const body = req.postDataJSON() ?? {};
    const reply = (json, id) =>
      route.fulfill({
        json,
        headers: id ? { 'X-Home-Location': path(id) } : {},
      });
    log.push([url.pathname, body, req.method()]);
    switch (url.pathname) {
      case '/api/session':
        return route.fulfill({ status: 204 });
      case '/api/shelf':
        return route.fulfill({
          headers: {
            'X-Home-Profile': 'private',
            'X-Home-Location': path(root.id),
          },
          json: {
            revision: 'r1',
            items: [root, privateNote],
            focus: url.searchParams.get('id') || root.id,
          },
        });
      case '/api/locations':
        return reply({
          locations: {
            people: path(people),
            devices: path(devices),
            visits: path(visit),
          },
        });
      case '/api/shared':
        return ready.then(() =>
          reply(
            {
              folder: { id: randomUUID(), title: 'Shared' },
              revision: 'r1',
              rows: [],
            },
            shared,
          ),
        );
      case '/api/devices':
        return reply(
          { devices: [], hosts: [] },
          invalid ? devices + '?graft=' + root.id : devices,
        );
      case '/api/agenda':
        return reply({ items: [], history: [], due: [], count: 0 }, agenda);
      case '/api/people':
        if (body.op === 'profile') return reply({ profile: person });
        if (body.op === 'list')
          return reply({ me: person, people: [person], threads: [] }, people);
        if (body.op === 'send')
          return reply(
            {
              to: body.to,
              room: randomUUID(),
              messages: [
                {
                  id: randomUUID(),
                  from: person.id,
                  name: person.name,
                  text: body.text,
                  at: 100,
                },
              ],
            },
            people,
          );
    }
    return route.abort();
  });
  await page.goto('http://localhost/#' + token);
  const button = (name, scope = page) =>
    scope.getByRole('button', { name, exact: true });
  const dialog = (name) => page.getByRole('dialog', { name, exact: true });
  const drawer = dialog('Conversations');
  const check = async (parent, title, scope) => {
    await button('Open Conversations', parent).click();
    await drawer.getByText('About ' + title, { exact: true }).waitFor();
    await button('Home', drawer).waitFor();
    await page.waitForFunction(() =>
      document.querySelector(
        'dialog.gyro-drawer .conversation-audience button:not(:disabled)',
      ),
    );
    const left = await parent.boundingBox(),
      right = await drawer.boundingBox();
    assert.ok(left.x + left.width <= right.x);
    await button('Home', drawer).click();
    const input = drawer.getByRole('textbox', { name: 'Message' });
    await input.fill('Just this message');
    await button('Send', drawer).click();
    await drawer.getByText('Just this message', { exact: true }).waitFor();
    const sent = log
      .filter(([p, b]) => p === '/api/people' && b.op === 'send')
      .at(-1)[1];
    assert.deepEqual(sent, {
      op: 'send',
      text: 'Just this message',
      scope,
      start: true,
      to: 'home',
      requestId: sent.requestId,
    });
    await button('Close', drawer).click();
  };
  await button('Private note').click();
  await button('Home profile').click();
  await check(dialog('Home profile'), 'Home profile', people);
  await button('Close', dialog('Home profile')).click();
  await button('Calendar').click();
  await check(dialog('Calendar'), 'Calendar', agenda);
  await button('Back', dialog('Calendar')).click();
  await button('Devices').click();
  await check(dialog('Devices'), 'Devices', devices);
  await button('Done', dialog('Devices')).click();
  invalid = true;
  await button('Devices').click();
  await button('Open Conversations', dialog('Devices')).click();
  await drawer.getByRole('heading', { name: 'Conversations' }).waitFor();
  assert.equal(await button('At this item', drawer).count(), 0);
  assert.doesNotMatch(
    await drawer.innerText(),
    /Library|Private note|About Devices/,
  );
  await button('Close', drawer).click();
  await button('Done', dialog('Devices')).click();
  await button('Shared').click();
  await button('Open Conversations', dialog('Shared')).waitFor();
  assert.ok(await button('Open Conversations', dialog('Shared')).isDisabled());
  allowShared();
  await check(dialog('Shared'), 'Shared', shared);
  await button('Close', dialog('Shared')).click();
  await button('Open Conversations').click();
  await button('At this item', drawer).click();
  await drawer.getByText('About Private note').waitFor();
  // Never transplant an existing scoped conversation into another panel.
  await button('Calendar').click();
  await button('Open Conversations', dialog('Calendar')).click();
  await drawer.getByText('About Calendar').waitFor();
  assert.doesNotMatch(await drawer.innerText(), /Private note/);
  await button('Back', dialog('Calendar')).click();
  await drawer.waitFor({ state: 'hidden' });
  await button('Open Conversations').click();
  await drawer.getByText('Viewing Private note').waitFor();
  assert.equal(log.find(([p]) => p === '/api/locations')[2], 'GET');
  assert.ok(
    !log.some(
      ([p, b]) =>
        p === '/api/people' &&
        (b.scope === root.id || b.text?.includes('Private note')),
    ),
  );
  const scopes = log.filter(([path, body]) => path === '/api/people' && body.op === 'send')
    .map(([, body]) => body.scope);
  console.log('PANEL_SCOPES ' + JSON.stringify([scopes.length, new Set(scopes).size]));
  assert.deepEqual(errors, []);
});
