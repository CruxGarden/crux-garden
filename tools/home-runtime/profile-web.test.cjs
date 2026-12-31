const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { createInterface } = require('node:readline');
const { tmpdir } = require('node:os');
const { join, isAbsolute, relative } = require('node:path');
const { chromium } = require('playwright');

test(
  'Profile owner and bundled browser keep Gyro recipients, Shared and unlock separate',
  { timeout: 60000 },
  async (t) => {
    const runtime = process.env.HOME_RUNTIME;
    assert.ok(runtime && isAbsolute(runtime));
    const service = join(runtime, 'home.cjs');
    const root = fs.mkdtempSync(join(tmpdir(), 'garden-profile-web-'));
    // Only the disposable directory is a Home. Inherit no real owner, provider,
    // profile launch ticket, browser data, or registration environment.
    const env = {
      HOME: root,
      USERPROFILE: root,
      TMPDIR: root,
      TEMP: root,
      TMP: root,
      SystemRoot: process.env.SystemRoot,
    };
    const browser = await chromium.launch({ args: ['--disable-webgl'] });
    let child;
    t.after(async () => {
      await browser.close();
      if (child && child.exitCode === null) {
        child.kill();
        await once(child, 'exit');
      }
      fs.rmSync(root, { recursive: true, force: true });
    });
    function control(input) {
      return JSON.parse(
        execFileSync(process.execPath, [service, '--profiles', root], {
          input: JSON.stringify(input),
          env,
          timeout: 10000,
          stdio: ['pipe', 'pipe', 'ignore'],
        }),
      );
    }
    const pin = '312843';
    const anna = control({ op: 'create', name: 'Anna', pin });
    const sam = control({
      op: 'create',
      name: 'Sam',
      pin,
      authorizer: anna.id,
      pinForCurrent: pin,
    });
    const jo = control({ op: 'create', name: 'Jo', pin, authorizer: sam.id, pinForCurrent: pin });
    assert.ok(jo.id && sam.id && anna.id);
    const unlock = (id) => control({ op: 'unlock', id, pin });
    assert.ok(control({ op: 'unlock', id: anna.id, pin: '999999' }).error);

    const errors = [];
    let checkOff = false;
    function requireUnlock(directory) {
      const result = spawnSync(process.execPath, [service, directory, 'off', 'home'], {
        env,
        timeout: 10000,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      assert.equal(result.status, 1);
      assert.equal(result.stdout.length, 0);
    }
    let reject = true;
    async function open(launch) {
      assert.ok(!child && launch.ticket && isAbsolute(launch.directory));
      assert.ok(
        ['Home-v1', join('Profiles-v1', launch.id, 'Home-v1')].includes(
          relative(root, launch.directory),
        ),
      );
      fs.mkdirSync(launch.directory, { recursive: true, mode: 0o700 });
      child = spawn(process.execPath, [service, launch.directory, 'off', 'home'], {
        env: { ...env, CRUX_PEOPLE_ROOT: root, CRUX_PEOPLE_TICKET: launch.ticket },
        stdio: ['pipe', 'pipe', 'ignore'],
      });
      const lines = createInterface({ input: child.stdout });
      let url;
      for await (const line of lines) {
        const packet = JSON.parse(line);
        if (packet.web) {
          url = new URL(packet.web);
          break;
        }
      }
      assert.ok(url && url.protocol === 'http:' && url.hostname === '127.0.0.1');
      const page = await browser.newPage({
        reducedMotion: 'reduce',
        viewport: { width: 1440, height: 900 },
      });
      page.setDefaultTimeout(9000);
      page.on('pageerror', () => errors.push('browser error'));
      await page.route('**/*', (route) => {
        const req = route.request();
        const target = new URL(req.url());
        if (target.origin === url.origin && checkOff && target.pathname==='/api/gyro') {
          checkOff=false;
          const body=req.postDataJSON();
          if (body.op==='list' && body.scope && Object.keys(body).length===2) return route.continue();
        }
        if (target.origin !== url.origin || target.pathname === '/api/gyro') {
          errors.push('unexpected remote or agent request');
          return route.abort();
        }
        if (reject && target.pathname === '/api/people' && req.postDataJSON().op === 'send') {
          // Let the real owner decline an unavailable recipient. The editor
          // must retain the multiline draft for its original recipient.
          reject = false;
          return route.continue({
            postData: JSON.stringify({ ...req.postDataJSON(), to: launch.id }),
          });
        }
        return route.continue();
      });
      await page.goto(url.href);
      return page;
    }
    async function stop() {
      const done = once(child, 'exit');
      child.stdin.end();
      const [code] = await done;
      child = undefined;
      assert.equal(code, 0);
    }
    const button = (view, name) => view.getByRole('button', { name, exact: true });
    const click = (view, name) => button(view, name).click();
    const drawer = (page) => page.getByRole('dialog', { name: 'Gyro' });
    const shared = (page) => page.getByRole('dialog', { name: 'Shared' });
    const read = (panel) => panel.getByRole('log');
    const first = await open(unlock(anna.id));
    await click(first, 'Open Gyro');
    const panel = drawer(first);
    await click(panel,'Connected people');
    const visit=panel.getByRole('dialog',{name:'Visit'});
    await button(visit,'Create invitation').waitFor();
    assert.equal(await visit.getByLabel('Visit message',{exact:true}).count(),0);
    await click(visit,'Close');
    await click(panel, 'People');
    await panel.getByLabel('Sam').check();
    await click(panel, 'Open conversation');
    const draft = panel.getByLabel('Message', { exact: true });
    const direct = 'A private plan\nMeet at the bridge 🌱';
    await draft.fill('A private plan');
    await draft.press('Shift+Enter');
    await draft.pressSequentially('Meet at the bridge ');
    await first.keyboard.insertText('🌱');
    assert.equal(await draft.inputValue(), direct);
    await click(panel, 'Send');
    await panel.getByRole('alert').filter({ hasText: 'Check the conversation' }).waitFor();
    const rejection =
      !reject &&
      (await draft.inputValue()) === direct &&
      !(await read(panel).innerText()).includes('bridge');
    assert.ok(rejection);
    await click(panel, 'Send');
    await read(panel).getByText(direct).waitFor();
    assert.equal(await draft.inputValue(), '');
    await click(panel,'Ask agents');
    await panel.getByLabel(/A private plan/).check();
    await click(panel,'Choose agents');
    await panel.getByText('No agents available.').waitFor();
    await click(panel,'Cancel');
    await click(panel, 'Back');
    await click(panel, 'People');
    await panel.getByLabel('Sam').check();
    await panel.getByLabel('Jo').check();
    await click(panel, 'Open conversation');
    assert.ok(!(await read(panel).innerText()).includes('bridge'));
    await draft.fill('A picnic together');
    await click(panel, 'Send');
    await read(panel).getByText('A picnic together').waitFor();
    await click(panel, 'Close');
    // Follow the selected Atlas identity without sharing the sender's title
    // or contents. The same two people still have a separate direct chat.
    const privateTitle = 'Private trip brief';
    await click(first, 'New note');
    await first.getByLabel('Name', { exact: true }).fill(privateTitle);
    await click(first, 'Save');
    await first.getByRole('heading', { name: privateTitle, exact: true }).waitFor();
    await click(first, 'Atlas');
    await click(first, 'Conversations');
    await panel.getByText('About ' + privateTitle).waitFor();
    checkOff=true;
    await click(panel,'Agent');
    await panel.getByText('Gyro is off on Home.').waitFor();
    assert.equal(checkOff,false);
    await click(panel,'Back');
    await click(panel, 'People');
    await panel.getByLabel('Sam').check();
    await click(panel, 'Open conversation');
    await read(panel).getByText('No messages yet').waitFor();
    await draft.fill('Bring the map');
    await click(panel, 'Send');
    await read(panel).getByText('Bring the map').waitFor();
    await click(panel, 'Back');
    await click(panel, 'People');
    await panel.getByLabel('Sam').check();
    await click(panel, 'Open conversation');
    await read(panel).getByText('No messages yet').waitFor();
    await draft.fill('Check the weather');
    await click(panel,'Send');
    await read(panel).getByText('Check the weather').waitFor();
    await click(panel,'Back');
    const related=button(panel,'Open conversation with Sam · '+privateTitle);
    await related.filter({hasText:'Check the weather'}).waitFor();
    const separated=(await related.count())===2;
    await related.filter({hasText:'Bring the map'}).click();
    await read(panel).getByText('Bring the map').waitFor();
    const independent=separated && !(await read(panel).innerText()).includes('Check the weather');
    await click(first, 'Open Gyro');
    await click(panel, 'Open conversation with Sam');
    await read(panel).getByText(direct).waitFor();
    assert.equal(await read(panel).getByText('Bring the map').count(), 0);
    await click(panel, 'Close');
    await click(first, 'Atlas');
    await click(first, 'Shared');
    const library = shared(first);
    await click(library, 'New folder');
    await library.getByLabel('Title').fill('Trips');
    await click(library, 'Create');
    await click(library, 'Trips');
    await click(library, 'New note');
    await library.getByLabel('Title').fill('Packing');
    await library.getByLabel('Note', { exact: true }).fill('A picnic blanket');
    await click(library, 'Save');
    await button(library, 'Packing').waitFor();
    await click(library, 'Close');
    await click(first, 'New note');
    await first.getByLabel('Name', { exact: true }).fill('Unsaved private title');
    await stop();
    await first.getByRole('alert').filter({ hasText: 'Reopen from Files on Home.' }).waitFor();
    assert.equal(await first.locator('textarea,input,dialog').count(), 0);
    assert.ok(await first.evaluate(() => !sessionStorage.getItem('home') && !history.state));
    await first.close();
    requireUnlock(join(root, 'Home-v1'));

    const second = await open(unlock(sam.id));
    await click(second, 'Open Gyro');
    const replies = drawer(second);
    await button(replies,'Open conversation with Anna').filter({hasText:'Bring the map'}).click();
    await read(replies).getByText('Bring the map').waitFor();
    const scope=!(await replies.innerText()).includes(privateTitle)&&!(await read(replies).innerText()).includes('Check the weather');
    assert.equal(await read(replies).getByText(direct).count(), 0);
    await click(replies, 'Back');
    await button(replies,'Open conversation with Anna').filter({hasText:'bridge'}).click();
    await read(replies).getByText(direct).waitFor();
    const compose = (await read(replies).getByText(direct).textContent()) === direct;
    await click(replies, 'Close');
    await click(second, 'Shared');
    await click(shared(second), 'Trips');
    await click(shared(second), 'Packing');
    const sharedNote =
      (await shared(second).getByRole('textbox', { name: 'Note', exact: true }).inputValue()) ===
      'A picnic blanket';
    const launch = unlock(jo.id);
    await second.getByRole('alert').filter({ hasText: 'Reopen from Files on Home.' }).waitFor();
    await stop();
    await second.close();
    requireUnlock(join(root, 'Profiles-v1', sam.id, 'Home-v1'));
    const third = await open(launch);
    await click(third, 'Open Gyro');
    const groupChat = drawer(third);
    await groupChat.getByText('1 unread').waitFor();
    assert.equal(await button(groupChat, 'Open conversation with Anna').count(), 0);
    await click(
      groupChat,
      'Open conversation with ' + (anna.id < sam.id ? 'Anna, Sam' : 'Sam, Anna') + ' · group',
    );
    await read(groupChat).getByText('A picnic together').waitFor();
    const group =
      (await read(groupChat).getByText('A picnic together').count()) === 1 &&
      !(await read(groupChat).innerText()).includes('bridge');
    await third.close();
    await stop();
    assert.deepEqual(errors, []);
    const results = { compose, rejection, shared: sharedNote, group, scope, independent };
    assert.ok(Object.values(results).every(Boolean));
    console.log('PROFILE_UI ' + JSON.stringify(results));
  },
);

test('The bundled drawer sends only explicitly selected lines to two local agents', {timeout:45000}, async t=>{
  const runtime=process.env.HOME_RUNTIME;
  assert.ok(runtime && isAbsolute(runtime));
  const {startHome}=require(join(runtime,'home.cjs'));
  const {openPeople}=require('../../apps/home-desktop/garden-view/people.cjs');
  const root=fs.mkdtempSync(join(tmpdir(),'garden-agent-browser-'));
  const people=openPeople(root);
  const launch=people.control({op:'create',name:'Anna',pin:'312843'});
  assert.equal(launch.directory,join(root,'Home-v1'));
  fs.mkdirSync(launch.directory,{mode:0o700});
  const person=people.session(launch.directory,launch.ticket);
  const calls=[];
  const models=['fern','lake'];
  let home,browser;
  t.after(async()=>{
    await browser?.close();
    await home?.close();
    people.close();
    fs.rmSync(root,{recursive:true,force:true});
  });
  home=await startHome(runtime,launch.directory,{
    person,access:()=> 'drafts',loopbackPairing:true,
    localInference:{
      discoverModels:async()=>models,
      streamChat:async({provider,model,messages,onText})=>{
        calls.push({provider,model,messages:messages.filter(m=>m.role!=='system')});
        const answer='Answer from '+model;
        onText(answer);
        return answer;
      }
    }
  });
  const provider='ollama';
  await home.chat({op:'models',provider});
  assert.ok((await home.chat({op:'connect',provider,model:models[0]})).connected);
  browser=await chromium.launch({args:['--disable-webgl']});
  const page=await browser.newPage({reducedMotion:'reduce'});
  page.setDefaultTimeout(9000);
  const origin=new URL(home.url).origin;
  const errors=[];
  page.on('pageerror',()=>errors.push('page error'));
  await page.route('**/*',route=>{
    if(new URL(route.request().url()).origin===origin)return route.continue();
    errors.push('remote request');
    return route.abort();
  });
  await page.goto(home.url);
  const panel=page.getByRole('dialog',{name:'Gyro'});
  const button=name=>panel.getByRole('button',{name,exact:true});
  const click=name=>button(name).click();
  await page.getByRole('button',{name:'Open Gyro',exact:true}).click();
  await click('Home');
  const log=panel.getByRole('log');
  for(const text of ['Start here','Unselected plan','End here']){
    await panel.getByLabel('Message',{exact:true}).fill(text);
    await click('Send');
    await log.getByText(text).waitFor();
  }
  await click('Ask agents');
  await panel.getByLabel(/End here/).check();
  await panel.getByLabel(/Start here/).check();
  await click('Choose agents');
  for(const model of models) await panel.getByLabel(new RegExp(model+'.*Local')).check();
  await click('Review');
  const prompt='Start here\n\nEnd here';
  assert.equal(await panel.getByLabel('Selected messages').textContent(),prompt);
  assert.equal(calls.length,0);
  await click('Send');
  for(const model of models){
    await log.getByText('Answer from '+model).waitFor();
    await log.getByText('ollama · '+model+' · Agent').waitFor();
  }
  assert.deepEqual(calls,models.map(model=>({provider,model,messages:[{role:'user',content:prompt}]})));
  await click('Back');
  await click('At this item');
  await click('Agent');
  const input=panel.getByLabel('Message Gyro');
  await input.fill('Can we see the stars?');
  await click('Send');
  await panel.getByText(/Answer from fern/).waitFor();
  assert.deepEqual(calls[2].messages,[{role:'user',content:'Can we see the stars?'}]);
  await click('New chat');
  assert.equal(await input.inputValue(),'');
  assert.equal(await button('Save reply as note').count(),0);
  await click('History');
  await button('Can we see the stars?').waitFor();
  assert.equal(await button('Conversation').count(),0);
  assert.deepEqual(errors,[]);
});
