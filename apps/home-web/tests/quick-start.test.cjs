const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { join } = require('node:path');
const { createRequire } = require('node:module');
const { build } = require('esbuild');
const { chromium } = createRequire(join(__dirname, '../../../tools/home-runtime/package.json'))('playwright');

test('Quick start follows a private note by identity and leaves other profiles untouched', async t => {
  const { outputFiles } = await build({
    entryPoints: [join(__dirname, '../src/main.tsx')],
    bundle: true, jsx: 'automatic', write: false, outdir: 'out',
    define: { 'process.env.NODE_ENV': '"production"' },
    loader: { '.frag': 'text' },
    external: ['/*.ttf', '/*.png', '/*.webp', '/*.jpg'],
  });
  const browser = await chromium.launch({ args: ['--disable-webgl'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  page.setDefaultTimeout(4000);
  const home = randomUUID(), library = randomUUID(), people = randomUUID(), devices = randomUUID();
  const folder = { id: library, title: 'Library', garden: true, canCreate: true };
  let items = [folder, { id: randomUUID(), title: 'Dawn', parent: library, text: 'Another note' }];
  const adult = { id: randomUUID(), name: 'Sam', homeName: 'Birch', role: 'admin', shared: true, ai: false };
  const child = { id: randomUUID(), name: 'Jo', homeName: 'Pine', role: 'child', shared: false, ai: false };
  let profile = adult;
  const token = '1'.repeat(64);
  const errors = [], progress = [], visits = [], scopes = [];
  page.on('pageerror', e => errors.push(e.name));
  await page.route('**/*', route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname;
    if (url.origin !== 'http://localhost') return route.abort();
    if (path === '/') return route.fulfill({ contentType: 'text/html',
      body: '<div id="home"></div><link rel="stylesheet" href="/main.css"><script src="/main.js"></script>' });
    const bundle = outputFiles.find(f => f.path.endsWith(path));
    if (bundle) return route.fulfill({ contentType: path.endsWith('js') ? 'application/javascript' : 'text/css', body: bundle.text });
    if (req.headers().authorization !== 'Bearer ' + token) return route.abort();
    const input = req.method() === 'POST' ? req.postDataJSON() : {};
    if (path === '/api/agenda' && input.op === 'tick')
      return route.fulfill({ json: { items: [], history: [], due: [], count: 0 } });
    if (path === '/api/devices' && req.method() === 'GET')
      return route.fulfill({ json: { hosts: [], devices: [] } });
    if (path === '/api/session') return route.fulfill({ status: 204 });
    if (path === '/api/locations') return route.fulfill({ json: { locations: {
      home: '/garden/' + home, people: '/garden/' + home + '/crux/' + people,
      devices: '/garden/' + home + '/crux/' + devices,
    } } });
    if (path === '/api/people') {
      if (input.op === 'profile') return route.fulfill({ json: { profile } });
      if (input.op === 'preferences' && input.webGuide) {
        progress.push(input);
        profile.webGuide = input.webGuide;
        return route.fulfill({ json: { profile } });
      }
      if (input.op === 'list') {
        scopes.push(input.scope);
        return route.fulfill({ json: { me: profile, people: [profile], threads: [] } });
      }
    }
    if (path === '/api/shelf') {
      if (input.op === 'create' && !input.garden) items.push({
        id: randomUUID(), title: input.title, parent: input.id, text: input.text, modifiable: true,
      });
      else if (input.op) errors.push(input.op);
      return route.fulfill({ headers: { 'X-Home-Profile': 'private' }, json: {
        revision: String(items.length), items, focus: input.op ? items.at(-1).id : url.searchParams.get('id') || library,
      } });
    }
    if (path === '/api/atlas') {
      const id = url.searchParams.get('id');
      visits.push(id);
      const item = id === home ? { id, title: 'Home', garden: true, role: 'home' } : items.find(i => i.id === id);
      if (!item) return route.fulfill({ status: 404 });
      return route.fulfill({ json: {
        nodes: [item], edges: [], place: { home, library, apps: randomUUID(), shortcuts: [] },
        window: { focus: id, ids: [], total: 0, start: 0 },
        detail: { id, title: item.title, tags: [], children: 0 },
      } });
    }
    if (req.method() === 'POST' || path === '/api/gyro') errors.push(path);
    return route.abort();
  });

  const button = (scope, name) => scope.getByRole('button', { name, exact: true });
  const guide = page.getByRole('complementary', { name: 'Quick start' });
  const choose = name => button(guide, name).click();
  const settings = async name => {
    await button(page, 'Home profile').click();
    await button(page.getByRole('dialog', { name: 'Home profile' }), name).click();
  };
  await page.goto('http://localhost/#' + token);
  await button(guide, 'Start guide').press('Enter');
  await choose('Review devices');
  await button(page.getByRole('dialog', { name: 'Devices' }), 'Done').click();
  await choose('Learn more');
  await guide.getByText(/AI chat/).waitFor();
  await choose('Learn more');
  await choose('Next');
  await choose('Back');
  await choose('Next');
  await choose('Skip');
  await choose('Write a note');
  await page.getByLabel('Name', { exact: true }).fill('Dawn');
  await page.getByRole('textbox', { name: 'Note', exact: true }).fill('Sunrise');
  await choose('Learn more');
  assert.equal(await page.getByRole('textbox', { name: 'Note', exact: true }).inputValue(), 'Sunrise');
  await button(page, 'Save').click();
  await button(guide, 'Go Home').waitFor();
  await page.reload();
  await settings('Resume guide');
  await choose('Use open note');
  await choose('Go Home');
  await choose('Find in Atlas');
  await guide.getByText('Note found').waitFor();
  assert.ok(visits.includes(home));
  assert.equal(visits.at(-1), items.at(-1).id);
  await choose('Read note');
  await page.getByText('Sunrise', { exact: true }).waitFor();
  const list = page.waitForResponse(r => r.url().endsWith('/api/people') && r.request().postDataJSON().op === 'list');
  await choose('Open conversations');
  await page.getByRole('dialog', { name: 'Conversations' }).waitFor();
  await list;
  assert.equal(scopes.at(-1), items.at(-1).id);
  await button(page.getByRole('dialog', { name: 'Conversations' }), 'Close').click();
  await choose('Pause guide');
  await page.reload();
  await settings('Resume guide');
  await choose('Done');
  await guide.waitFor({ state: 'hidden' });
  assert.equal(adult.webGuide, 'done');
  await page.setViewportSize({width: 360, height: 760});
  await settings('Replay guide');
  await guide.getByText('I’m Gyro. Let’s set up your Home.').waitFor();
  assert.equal(items.length, 3);
  items = [folder];
  profile = child;
  await page.goto('http://localhost/?new#' + token);
  await choose('Start guide');
  assert.equal(await button(guide, 'Review devices').count(), 0);
  await choose('Next');
  await choose('Skip');
  await choose('Skip');
  await choose('Learn more');
  assert.doesNotMatch(await guide.innerText(), /Shared|invite/i);
  assert.ok(await guide.evaluate(el => el.scrollWidth <= el.clientWidth));
  await choose('Done');
  await guide.waitFor({ state: 'hidden' });
  assert.equal(child.webGuide, 'done');
  assert.deepEqual(await page.evaluate(() => ({
    persistent: Object.keys(localStorage), temporary: Object.keys(sessionStorage),
  })), { persistent: [], temporary: ['home'] });
  assert.equal(adult.webGuide, 'welcome');
  assert.equal(items.length, 1);
  assert.ok(progress.every(p => Object.keys(p).sort().join() === 'op,webGuide' &&
    ['welcome', 'personalize', 'note', 'find', 'talk', 'done'].includes(p.webGuide)));
  assert.deepEqual(errors, []);
  console.log('GUIDE_PASSED');
});
