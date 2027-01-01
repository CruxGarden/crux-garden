const { test } = require('node:test');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { createRequire } = require('node:module');
const { build } = require('esbuild');
const { chromium } = createRequire(join(__dirname, '../../../tools/home-runtime/package.json'))(
  'playwright',
);

// The real web entry, isolated from Home, providers, devices and the network.
test('Gyro keeps drafts separate and Shared preserves a conflicting note', async (t) => {
  const result = await build({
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
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  page.setDefaultTimeout(4000);
  const token = '1'.repeat(64);
  const me = { id: 'a', name: 'Lee' };
  const log = [],
    errors = [];
  const neighbors = Array.from({ length: 20 }, (_, i) => ({
    id: 'test' + i,
    name: 'Neighbor ' + i,
  }));
  const root = { id: 'library', title: 'Library', parent: null, garden: true, canCreate: true };
  const note = { id: 'note', title: 'Dawn', text: 'Private body', parent: root.id };
  const shared = {
    revision: 'r1',
    folder: { id: 'root', title: 'Shared', parent: null },
    rows: [],
  };
  const messages = new Map();
  const exchange=[
    {id:'one',from:'b',name:'Sam',text:'A first line',at:120,attachment:{mime:'image/png',bytes:128}},
    {id:'media',from:'b',name:'Sam',text:'',at:125,attachment:{mime:'video/mp4',bytes:1024}},
    {id:'two',from:'c',name:'Jo',text:'Not selected'.padEnd(2000,'.'),at:130},
    {id:'three',from:'agent',name:'Local model',agent:true,text:'Previous answer',at:140},
  ];
  let scoped;
  let valid = true;
  let sharedAllowed = true;
  let lost = true,
    cloud = false;
  const device = { id: 'phone', name: 'Example phone', people: false, shared: false, edit: false };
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
    const bundle = result.outputFiles.find((f) => f.path.endsWith(url.pathname));
    if (bundle)
      return route.fulfill({
        contentType: url.pathname.endsWith('js') ? 'application/javascript' : 'text/css',
        body: bundle.text,
      });
    if (req.headers().authorization !== 'Bearer ' + token) return route.abort();
    if (url.pathname === '/api/session') {
      assert.equal(req.method(), 'HEAD');
      return valid ? route.fulfill({ status: 204 }) : route.abort();
    }
    // An older owner may have no panel addresses. Shared still supports
    // deliberate title insertion without borrowing a Library location.
    if (url.pathname === '/api/locations') return route.fulfill({ json: { locations: {} } });
    if (url.pathname === '/api/shelf')
      return route.fulfill({
        headers: { 'X-Home-Profile': 'private' },
        json: {
          revision: 'current',
          items: [root, note],
          focus: url.searchParams.get('id') || root.id,
        },
      });
    if (url.pathname === '/api/atlas') {
      const id = url.searchParams.get('id');
      const item =
        id === 'note'
          ? note
          : id === 'apps'
            ? { id, title: 'Apps' }
            : { id: 'agent', title: 'Gyro', role: 'gyro' };
      return route.fulfill({
        json: {
          revision: 'current',
          canBuildApps: true,
          nodes: [item],
          edges: [],
          place: { library: 'library', home: 'agent', apps: 'apps', shortcuts: [] },
          window: { focus: item.id, ids: [], total: 0, start: 0 },
          detail: { id: item.id, title: item.title, tags: [], children: 0 },
        },
      });
    }
    if (url.pathname === '/api/devices') {
      if (req.method() === 'POST') {
        const body = req.postDataJSON();
        log.push([url.pathname, body]);
        device[body.op] = body.enabled;
      }
      return route.fulfill({ json: { devices: [device], hosts: [] } });
    }
    if (req.method() !== 'POST') return route.abort();
    const body = req.postDataJSON();
    const op = body.op;
    log.push([url.pathname, body]);
    if (url.pathname === '/api/gyro') {
      if (!cloud) return route.fulfill({ json: { error: 'Gyro is off on Home.' } });
      if (body.op === 'list')
        return route.fulfill({
          json: {
            topics: body.scope ? [{id:'scoped-agent',revision:'v0',name:'Scoped question'}] : [],
            session: 'example',
            cloud: true,
            provider: 'Test',
            model: 'Sample',
          },
        });
      if (body.op === 'topic')
        return route.fulfill({json:{topic:{id:body.topicId,revision:body.revision,name:'Scoped question',turns:['Question','Scoped reply']}}});
      if (body.op === 'send')
        return route.fulfill({
          json: {
            topic: {
              id: 'one',
              revision: 'v1',
              name: 'A question',
              turns: [body.text, 'Answer'],
            },
          },
        });
    }
    if (url.pathname === '/api/people') {
      if (op === 'profile') return route.fulfill({ json: {
        profile: { ...me, role: 'admin', homeName: 'Home', shared: true, homeChat: true, external: true, ai: true },
      } });
      if (op==='agents') return route.fulfill({json:{agents:[
        {id:'local',name:'Small model',remote:false},{id:'remote',name:'Example provider',remote:true},
      ]}});
      if (body.room==='new-group') {
        if (op==='ask') exchange.push({id:body.agent,from:body.agent,agent:true,name:body.agent,text:'Reply from '+body.agent,at:150});
        return route.fulfill({json:{to:body.to,room:body.room,messages:exchange}});
      }
      if (op === 'list' && body.scope) {
        assert.ok(['agent','note'].includes(body.scope));
        assert.equal(body.page,undefined);
        return route.fulfill({
          json: { me, people: [me, { id: 'c', name: 'Jo' }], threads: body.scope==='note'&&scoped ? [scoped] : [] },
        });
      }
      if (op !== 'list' && (body.scope || body.room)) {
        if (body.scope) assert.equal(body.scope, 'note');
        if (body.room) assert.ok(!body.scope);
        if (op === 'send') {
          scoped = { to: 'home', name: 'Home', text: body.text, room: 'first', scopeTitle: 'Dawn' };
          if (body.scope && !scoped.resent && !messages.has(body.requestId)) {messages.set(body.requestId,{text:body.text});return route.abort();}
        }
        return route.fulfill({
          json: { to: body.to, room: body.room ?? scoped?.room, messages: [] },
        });
      }
      if (op === 'list' && body.page!==undefined) {
        assert.equal(body.page,1);
        return route.fulfill({json:{me,people:[me,{id:'c',name:'Jo'}],threads:[
          {to:'c', name:'Jo', room:'early', subject:'An older idea', text:'Hello', unread:0,at:1}
        ]}});
      }
      if (op === 'list')
        return route.fulfill({
          json: {
            me,
            more:true,
            people: [me, { id: 'c', name: 'Jo' }, { id: 'b', name: 'Sam' }, ...neighbors],
            threads: [
              ...(scoped
                ? [scoped, { to: 'c', name: 'Jo', room: 'other', subject:'New subject', text: 'About an item', unread: 0,at:123 }]
                : []),
              { to: 'c', name: 'Jo', text: 'Good morning', at: 150, unread: 3 },
              ...neighbors.map(({ id, name }) => ({
                to: id,
                name,
                text: 'Hello',
                at: 100,
                unread: 0,
              })),
            ],
          },
        });
      if (op === 'send') {
        messages.set(body.requestId, {
          id: body.requestId,
          text: body.text,
          at: 100,
          from: me.id,
          name: me.name,
        });
        if (lost) {
          lost = false;
          return route.abort();
        }
      }
      return route.fulfill({
        json: { to: body.to, room:body.start?'new-group':undefined, messages: Array.isArray(body.to) ? [...messages.values(),...exchange] : [] },
      });
    }
    if (url.pathname === '/api/visit-contacts') return route.fulfill({ json: { items: [] } });
    if (url.pathname === '/api/shared') {
      if (!sharedAllowed) return route.fulfill({status:403});
      if (op === 'save')
        return route.fulfill({ status: 409, json: { error: 'Note changed. Copy your draft.' } });
      if (op === 'folder')
        shared.rows = [{ id: 'plans', title: body.title, by: 'Lee', kind: 'folder' }];
      if (op === 'list' && body.id === 'plans') {
        shared.folder = { id: 'plans', parent: 'root', title: 'Plans' };
        shared.rows = [];
        shared.revision = 'r2';
      }
      if (op === 'note') {
        shared.rows = [{ id: 'trip', title: body.title, by: 'Lee', kind: 'note' }];
        shared.revision = 'r3';
      }
      return route.fulfill({
        json: op === 'open' ? { ...shared, note: { ...shared.rows[0], text: 'Lake' } } : shared,
      });
    }
    return route.abort();
  });
  await page.goto('http://localhost/#' + token);
  const button = (name, container = page) => container.getByRole('button', { name, exact: true });
  await button('Dawn').click();
  await page.getByRole('heading', { name: 'Dawn' }).waitFor();
  const route = await page.evaluate(() => history.state);
  const article = page.locator('.panes > article');
  const before = await article.boundingBox();
  await button('Open Conversations').click();
  const panel = page.getByRole('dialog', { name: 'Conversations' });
  async function checkEdges() {
    const {width,height} = page.viewportSize();
    const box = await panel.boundingBox();
    assert.equal(box.y,0);
    assert.equal(box.height,height);
    assert.equal(box.x+box.width,width);
    assert.ok(await panel.evaluate(el => el.scrollWidth === el.clientWidth));
  }
  await panel.getByText('3 unread').waitFor();
  const toggle=button('Close Conversations');
  await toggle.hover();
  const clipped=()=>toggle.locator('.tool-label').evaluate(el=>getComputedStyle(el).clipPath!=='none');
  assert.equal(await clipped(),false);
  await page.mouse.move(0,0);
  assert.equal(await clipped(),true);
  await checkEdges();
  await panel.getByRole('heading',{name:'Conversations'}).waitFor();
  for(const name of ['Agent','Home','People','Connected people']) {
    const item=button(name,panel);
    assert.equal(await item.locator('svg').count(),1);
    assert.ok((await item.boundingBox()).height>=44);
  }
  const left = await page.locator('.panes > section').boundingBox();
  const work = await article.boundingBox();
  const right = await panel.boundingBox();
  assert.ok(
    before.width > work.width && left.x + left.width <= work.x && work.x + work.width <= right.x,
  );
  assert.equal(await panel.evaluate((el) => el.matches(':modal')), false);
  assert.ok(
    await panel.evaluate(
      (el) =>
        el.scrollHeight > el.clientHeight &&
        ['scroll', 'auto'].includes(getComputedStyle(el).overflowY),
    ),
  );
  assert.equal(
    log.some(([, b]) => b.op === 'read'),
    false,
  );
  async function back() {
    assert.equal(await panel.getByRole('group', { name: 'Conversation' }).count(), 0);
    await button('Back', panel).click();
  }
  await panel.getByRole('heading',{name:'New conversation'}).waitFor();
  const older=button('Older conversations',panel),newer=button('Newer conversations',panel);
  assert.ok(await newer.isDisabled());
  await older.click();
  await panel.getByText('An older idea').waitFor();
  assert.ok(await older.isDisabled());
  await newer.click();
  await panel.getByText('3 unread').waitFor();
  await older.click();
  await panel.getByText('An older idea').waitFor();
  await button('At this item', panel).click();
  await panel.getByText('About Dawn').waitFor();
  await panel.getByText('Choose who to talk to.').waitFor();
  assert.equal(await older.count()+await newer.count(),0);
  await button('All conversations', panel).click();
  await panel.getByText('3 unread').waitFor();
  await button('Agent', panel).click();
  await panel.getByText('Gyro is off on Home.').waitFor();
  await back();
  await button('Home', panel).click();
  const input = panel.getByLabel('Message', { exact: true });
  await input.fill('For everyone');
  await back();
  await button('People', panel).click();
  await panel.getByLabel('Jo').check();
  await button('Open conversation', panel).click();
  await input.fill('Just Jo');
  await back();
  await button('People', panel).click();
  assert.equal(await panel.getByLabel('Jo').isChecked(), false);
  await panel.getByLabel('Jo').check();
  await panel.getByLabel('Sam').check();
  assert.equal(log.filter(([, b]) => b.op === 'read' && Array.isArray(b.to)).length, 0);
  await button('Open conversation', panel).click();
  assert.equal(await input.inputValue(), '');
  await input.fill('Plans');
  await button('Include title', panel).click();
  assert.match(await input.inputValue(), /Dawn/);
  await button('Send', panel).click();
  await panel.getByRole('alert').waitFor();
  await button('Send', panel).click();
  await panel.getByRole('log').getByText(/Dawn/).waitFor();
  const sends = log.filter(([, b]) => b.op === 'send').map(([, b]) => b);
  assert.ok(sends[0].start);
  assert.equal(log.filter(([,b])=>b.op==='read').length,0);
  assert.deepEqual(sends[0].to, ['b', 'c']);
  assert.equal(sends.length, 2);
  assert.deepEqual(sends[0], sends[1]);
  assert.doesNotMatch(JSON.stringify(log), /Private body|Just Jo|For everyone/);
  await input.fill('Unsent human draft');
  assert.equal(await button('Open photo',panel).count(),1);
  assert.equal(await button('Open video',panel).count(),1);
  await button('Ask agents',panel).click();
  assert.equal(await panel.getByRole('checkbox').count(),4);
  await panel.getByLabel(/Previous answer/).check();
  await panel.getByLabel(/Not selected/).check();
  assert.equal(await button('Choose agents',panel).isDisabled(),true);
  await panel.getByLabel(/Not selected/).uncheck();
  await panel.getByLabel(/A first line/).check();
  await button('Choose agents',panel).click();
  await panel.getByLabel(/Small model/).check();
  await panel.getByLabel(/Example provider/).check();
  await button('Review',panel).click();
  assert.equal(log.some(([,body])=>body.op==='ask'),false);
  assert.equal(await panel.getByLabel('Selected messages').textContent(),'A first line\n\nPrevious answer');
  await panel.getByText('Provider charges may apply.').waitFor();
  await button('Send',panel).click();
  await panel.getByRole('log').getByText('Reply from remote').waitFor();
  const asks=log.filter(([,b])=>b.op==='ask').map(([,b])=>b);
  assert.ok(!log.some(([,b])=>b.op==='download'));
  assert.ok(!JSON.stringify(asks).includes('attachment'));
  assert.equal(asks.length,2);
  assert.notEqual(asks[0].requestId,asks[1].requestId);
  assert.deepEqual(asks,['local','remote'].map((agent,i)=>({op:'ask',to:['b','c'],room:'new-group',agent,
    messageIds:['one','three'],requestId:asks[i].requestId,confirm:true})));
  assert.equal(await input.inputValue(),'Unsent human draft');
  await back();
  await button('Open conversation with Jo', panel).click();
  assert.equal(await input.inputValue(), '');
  await back();
  await button('People',panel).click();
  await panel.getByLabel('Jo').check();
  await button('Open conversation',panel).click();
  assert.equal(await input.inputValue(), 'Just Jo');
  await back();
  await button('Home', panel).click();
  assert.equal(await input.inputValue(), 'For everyone');
  await back();
  await button('Connected people', panel).click();
  await button('Create invitation',panel).waitFor();
  const visit=panel.getByRole('dialog',{name:'Visit'});
  assert.equal(await visit.evaluate(el=>el.matches(':modal')),false);
  assert.doesNotMatch(await visit.innerText(),/Dawn|Just Jo|For everyone/);
  await button('Close', page.locator('dialog.visit')).click();
  await button('Home', panel).click();
  assert.deepEqual(await page.evaluate(() => history.state), route);
  assert.deepEqual(
    log.filter(([p]) => p === '/api/gyro').map(([, b]) => b.op),
    ['list'],
  );
  // Choose a different place while keeping the message draft open.
  await button('Atlas').click();
  await button('Conversations', page.getByRole('group', { name: 'Atlas view' })).click();
  await panel.getByText('About Dawn').waitFor();
  assert.equal(log.filter(([p,b])=>p==='/api/gyro' && b.scope).length,0);
  assert.equal(await button('Connected people', panel).count(), 0);
  await button('Home', panel).click();
  assert.equal(await input.inputValue(), '');
  await input.fill('About this note');
  await button('Send', panel).click();
  await panel.getByRole('alert').waitFor();
  await back();
  await button('Home', panel).click();
  assert.equal(await input.inputValue(),'About this note');
  await button('Send',panel).click();
  await page.waitForFunction(
    () => document.querySelector('textarea[aria-label="Message"]')?.value === '',
  );
  const sent = log.find(([, body]) => body.op === 'send' && body.scope)?.[1];
  assert.deepEqual(sent, {
    op: 'send',
    to: 'home',
    scope: 'note', start:true,
    requestId: sent?.requestId,
    text: 'About this note',
  });
  assert.equal(log.filter(([,body])=>body.start && body.requestId===sent.requestId).length,2);
  await input.fill('Scoped draft');
  await button('Open Conversations').click();
  await button('Open conversation with Jo', panel).filter({hasText:'New subject'}).click();
  await panel.getByText('New subject', { exact: true }).waitFor();
  assert.equal(await panel.getByText('Viewing Dawn').count(),0);
  assert.equal(await button('Include title', panel).count(), 0);
  await back();
  await button('Open conversation with Home · everyone · Dawn', panel).click();
  assert.equal(await input.inputValue(), 'Scoped draft');
  await back();
  await button('Home', panel).click();
  assert.equal(await input.inputValue(), 'For everyone');
  assert.ok(log.some(([, body]) => body.op === 'read' && body.room === 'first' && !body.scope));
  assert.ok(log.filter(([, body]) => body.scope || body.room).every(([p]) => p === '/api/people'));
  await button('Conversations', page.getByRole('group', { name: 'Atlas view' })).click();
  cloud = true;
  await button('Agent',panel).click();
  await button('Scoped question',panel).click();
  await panel.getByText(/Scoped reply/).waitFor();
  assert.equal(await button('Files & navigation',panel).count(),0);
  assert.equal(await button('Save reply as note',panel).count(),0);
  const scopedAgent = panel.getByLabel('Message Gyro');
  assert.equal(await scopedAgent.inputValue(),'');
  await scopedAgent.fill('A new question');
  await panel.getByRole('checkbox').check();
  await button('Include title',panel).click();
  assert.equal(await button('Send',panel).isDisabled(),true);
  assert.equal(await scopedAgent.inputValue(),'A new question\nDawn');
  await panel.getByRole('checkbox').check();
  await button('Send',panel).click();
  await panel.getByText(/Answer/).first().waitFor();
  assert.deepEqual(log.filter(([p,b])=>p==='/api/gyro' && b.scope).map(([,b])=>b),[
    {op:'list',scope:'note'},
    {op:'topic',scope:'note',topicId:'scoped-agent',revision:'v0'},
    {op:'send',scope:'note',text:'A new question\nDawn',share:true,session:'example',topicId:'scoped-agent',revision:'v0'}
  ]);
  await button('Open Conversations').click();
  await button('Home',panel).click();
  await button('Home', page.getByRole('group', { name: 'Places' })).click();
  await panel.getByText('Viewing Gyro').waitFor();
  assert.equal(await input.inputValue(), 'For everyone');
  await button('Close', panel).click();
  cloud = true;
  await button('Talk to Gyro').click();
  await panel.getByText('Cloud agent · Test · Sample').waitFor();
  const agent = panel.getByLabel('Message or Library command');
  const consent = panel.getByRole('checkbox');
  assert.equal(await agent.inputValue(), '');
  await agent.fill('Question');
  await consent.check();
  await back();
  await button('At this item',panel).click();
  await button('Agent',panel).click();
  assert.equal(await scopedAgent.inputValue(),'');
  await scopedAgent.fill('Separate scoped draft');
  await back();
  await button('All conversations',panel).click();
  await button('Agent',panel).click();
  assert.equal(await agent.inputValue(),'Question');
  assert.equal(await consent.isChecked(),false);
  await consent.check();
  await button('Include title', panel).click();
  assert.equal(await consent.isChecked(), false);
  assert.equal(await button('Send', panel).isDisabled(), true);
  await back();
  await button('Home', panel).click();
  assert.equal(await input.inputValue(), 'For everyone');
  await back();
  await button('Agent', panel).click();
  assert.equal(await agent.inputValue(), 'Question\nGyro');
  await consent.check();
  await button('Send', panel).click();
  await panel
    .getByText(/Answer/)
    .first()
    .waitFor();
  assert.equal(log.filter(([p, b]) => p === '/api/gyro' && b.op === 'send' && !b.scope).length, 1);
  await back();
  await button('Home', panel).click();
  await button('Apps', page.getByRole('group', { name: 'Places' })).click();
  await button('New app').click();
  const editor = page.getByRole('dialog', { name: 'Build an app' });
  await editor.getByLabel('App name').fill('Stargazing');
  await panel.getByText('Viewing Stargazing').waitFor();
  assert.equal(await input.inputValue(), 'For everyone');
  await button('Include title', panel).click();
  assert.equal(await input.inputValue(), 'For everyone\nStargazing');
  await input.fill('For everyone');
  await button('Cancel', editor).click();
  assert.equal(await input.inputValue(), 'For everyone');
  await page.setViewportSize({ width: 390, height: 780 });
  if (!(await panel.isVisible())) await button('Open Conversations').click();
  await page.waitForFunction(() => document.querySelector('dialog[aria-label="Conversations"]:modal'));
  await checkEdges();
  assert.ok((await button('Send',panel).boundingBox()).y>page.viewportSize().height-100);
  assert.equal(await panel.locator('input[type="file"]:visible').count(),0);
  await back();
  await button('Connected people',panel).waitFor();
  await checkEdges();
  await button('Close', panel).click();
  await button('Atlas').click();
  await button('Shared').click();
  const library = page.getByRole('dialog', { name: 'Shared' });
  await button('New folder', library).click();
  await library.getByLabel('Title').fill('Plans');
  await button('Create', library).click();
  await button('Plans', library).click();
  await button('New note', library).click();
  await library.getByLabel('Title').fill('Trip');
  await library.getByRole('textbox', { name: 'Note', exact: true }).fill('Lake');
  await button('Open Conversations', library).click();
  await button('Home', panel).click();
  await panel.getByText('Viewing Trip').waitFor();
  await button('Include title', panel).click();
  assert.equal(await input.inputValue(), 'For everyone\nTrip');
  await input.fill('For everyone');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForFunction(() => !document.querySelector('dialog[aria-label="Conversations"]:modal'));
  const writer = await library.boundingBox();
  const side = await panel.boundingBox();
  assert.ok(writer.x + writer.width < side.x);
  await library.getByLabel('Title').fill('A different name');
  await panel.getByText('Viewing A different name').waitFor();
  await library.getByLabel('Title').fill('Trip');
  await button('Close', panel).click();
  assert.equal(
    await library.getByRole('textbox', { name: 'Note', exact: true }).inputValue(),
    'Lake',
  );
  await button('Save', library).click();
  await button('Trip', library).click();
  await library.getByRole('textbox', { name: 'Note', exact: true }).fill('Updated');
  await button('Save', library).click();
  await library.getByText('Note changed. Copy your draft.').waitFor();
  assert.equal(
    await library.getByRole('textbox', { name: 'Note', exact: true }).inputValue(),
    'Updated',
  );
  assert.deepEqual(
    log
      .filter(([p, b]) => p === '/api/shared' && ['folder', 'note', 'save'].includes(b.op))
      .map(([, b]) => b),
    [
      { op: 'folder', id: 'root', title: 'Plans', revision: 'r1' },
      { op: 'note', id: 'plans', title: 'Trip', text: 'Lake', revision: 'r2' },
      { op: 'save', id: 'trip', title: 'Trip', text: 'Updated', revision: 'r3' },
    ],
  );
  page.on('dialog', (d) => d.accept());
  await button('Open Conversations',library).click();
  await button('Home',panel).click();
  await panel.getByText('Viewing Trip').waitFor();
  sharedAllowed=false;
  await button('Save',library).click();
  await library.getByText('Reopen Home to check access.').waitFor();
  assert.equal(await library.getByRole('textbox',{name:'Note',exact:true}).count(),0);
  assert.equal(await panel.getByText('Viewing Trip').count(),0);
  assert.equal(await button('Include title',panel).count(),0);
  assert.equal(await input.inputValue(),'For everyone');
  await button('Close',panel).click();
  await button('Close', library).click();
  await button('Devices').click();
  const devices = page.getByRole('dialog', { name: 'Devices' });
  for (const [open, allow, revoke] of [
    ['Share local conversations', 'Allow local conversations', 'Turn off local conversations'],
    ['Enable Shared folder', 'Allow Shared folder', 'Turn off Shared folder'],
  ]) {
    await button(open, devices).click();
    await button('Cancel', devices).click();
    assert.equal(device.people || device.shared, false);
    await button(open, devices).click();
    if (open === 'Enable Shared folder') await devices.getByText(/read-only access/).waitFor();
    await button(allow, devices).click();
    await button(revoke, devices).click();
    await button(open, devices).waitFor();
  }
  assert.deepEqual(
    log.filter(([p]) => p === '/api/devices').map(([, b]) => b),
    ['people', 'shared'].flatMap((op) =>
      [true, false].map((enabled) => ({ op, enabled, id: 'phone' })),
    ),
  );
  await page.keyboard.press('Escape');
  await button('New note').click();
  await button('Open Conversations').click();
  await button('Home', panel).click();
  // An unnamed draft must not inherit the title of the previous selection.
  assert.equal(await button('Include title', panel).count(), 0);
  await button('Close', panel).click();
  await page.getByLabel('Name', { exact: true }).fill('Secret draft');
  await button('Open Conversations').click();
  await button('Home', panel).click();
  await button('Include title', panel).click();
  assert.equal(await input.inputValue(), 'For everyone\nSecret draft');
  valid = false;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForFunction(() => document.documentElement.hidden);
  valid = true;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForFunction(() => !document.documentElement.hidden);
  assert.equal(await input.inputValue(), 'For everyone\nSecret draft');
  valid = false;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.getByRole('alert').filter({ hasText: 'Reopen from Files on Home.' }).waitFor();
  assert.equal(await page.locator('textarea,input,dialog').count(), 0);
  assert.ok(await page.evaluate(() => !sessionStorage.getItem('home') && !history.state));
  // The embedded desktop Visit has no route to the personal workspace.
  await page.addInitScript(()=>{
    window.events=[];
    window.webkit={messageHandlers:{visitPane:{postMessage:value=>window.events.push(value)}}};
  });
  await page.goto('about:blank');
  await page.goto('http://localhost/#visit-pane:'+token);
  await page.getByText('Unlock your profile and reopen Visit.').waitFor();
  assert.equal(await button('Create invitation').count(),0);
  valid = true;
  for (const [invite,action,signal] of [
    ['', 'Close','close'],
    ['aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee:', 'Open in browser','browser'],
  ]) {
    await page.goto('about:blank');
    await page.goto('http://localhost/#visit-pane:'+invite+token);
    await button('Create invitation').waitFor();
    assert.deepEqual(await page.evaluate(()=>window.events),['ready']);
    assert.equal(await button('Open Conversations').count(),0);
    assert.equal(await button('Open Gyro').count(),0);
    assert.ok(await page.evaluate(()=>!location.hash && !sessionStorage.getItem('home')));
    await button(action).click();
    assert.deepEqual(await page.evaluate(()=>window.events),['ready',signal]);
    await page.reload();
    await page.getByText('Open Visit from Home.').waitFor();
    assert.equal(await button('Open Conversations').count(),0);
    assert.equal(await button('Open Gyro').count(),0);
  }
  assert.deepEqual(errors, []);
});
