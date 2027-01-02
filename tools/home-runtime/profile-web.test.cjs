const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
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
    assert.ok(sam.id && anna.id);
    const joPin='172948';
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
    const transfers = [];
    let lostChunk = false, lostSend = false;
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
        if (target.pathname === '/api/people') {
          const body = req.postDataJSON();
          if (body.op === 'upload' || body.op === 'download' || body.attachment) {
            transfers.push(body);
            if ((body.op === 'upload' && body.offset && !lostChunk) ||
                (body.op === 'send' && !lostSend)) {
              if (body.op === 'send') lostSend = true;
              else lostChunk = true;
              // The owner completed the operation but the reply was lost.
              return route.fetch().then(async response => {
                assert.ok(response.ok());
                await response.dispose();
                return route.abort();
              });
            }
          }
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
    const drawer = (page) => page.getByRole('dialog', { name: 'Conversations' });
    const shared = (page) => page.getByRole('dialog', { name: 'Shared' });
    const read = (panel) => panel.getByRole('log');
    const first = await open(unlock(anna.id));
    await click(first, 'Home profile');
    const profile = first.getByRole('dialog', { name: 'Home profile' });
    const forest = profile.getByRole('region', {name:'Forest'});
    for (const option of ['Slow Gyro', 'Pearl', 'Rare calls']) {
      for (const pressed of ['true', 'false']) {
        await click(profile, option);
        await profile.locator('button[aria-pressed="' + pressed + '"]').filter({hasText:option}).waitFor();
      }
    }
    await first.evaluate(() => {
      const start = AudioBufferSourceNode.prototype.start;
      window.forestLoops = [];
      AudioBufferSourceNode.prototype.start = function(...args) {
        if (this.loop) window.forestLoops.push(this);
        return start.apply(this, args);
      };
    });
    assert.equal(await first.evaluate(() => window.forestLoops.length), 0);
    await click(forest, 'Ambient sound');
    await first.waitForFunction(() => window.forestLoops.length === 5);
    assert.ok(await first.evaluate(() => window.forestLoops.every(track =>
      track.buffer.duration === 24 && track.buffer.getChannelData(0).some(x => Math.abs(x) > .001))));
    await forest.getByLabel('Water').selectOption('25');
    await first.waitForFunction(() => document.querySelector('[aria-label="Forest"] select:nth-of-type(1)') &&
      [...document.querySelectorAll('[aria-label="Forest"] select')].some(s => !s.disabled && s.value === '25'));
    await click(forest, 'Ambient sound');
    await first.waitForFunction(() => window.forestLoops.every(track => track.context.state === 'closed'));
    await profile.getByLabel('Home name').fill('Willow Grove');
    await click(profile, 'Save name');
    await profile.getByText('Name saved.').waitFor();
    await click(profile,'Add profile');
    await profile.getByLabel('Profile name').fill('Jo');
    await profile.getByLabel('Role').selectOption('member');
    await profile.getByLabel('New PIN').fill(joPin);
    await profile.getByLabel('Confirm PIN').fill('000000');
    await profile.getByLabel('Admin PIN').fill(pin);
    await click(profile,'Create profile');
    await profile.getByText('The new PINs don’t match.').waitFor();
    await profile.getByLabel('New PIN').fill(joPin);
    await profile.getByLabel('Confirm PIN').fill(joPin);
    await profile.getByLabel('Admin PIN').fill(pin);
    await click(profile,'Create profile');
    await profile.getByText('Profile created.').waitFor();
    assert.equal(await profile.getByLabel('Admin PIN').inputValue(),'');
    await profile.getByLabel('Admin PIN').fill(pin);
    await click(profile, 'Manage profiles');
    const member = profile.getByRole('combobox', { name: 'Profile', exact: true });
    await member.selectOption({label:'Jo'});
    const jo = {id:await member.inputValue()};
    assert.ok(jo.id && jo.id !== sam.id && jo.id !== anna.id);
    await profile.getByLabel('Role').selectOption('child');
    await profile.getByLabel('Shared').uncheck();
    await profile.getByLabel('Home conversations').uncheck();
    await profile.getByLabel('AI').uncheck();
    await profile.getByLabel('Admin PIN').fill(pin);
    await click(profile, 'Save access');
    await profile.getByText('Access saved.').waitFor();
    await click(profile, 'Close');
    await first.getByLabel('Lighting', {exact:true}).selectOption('Dawn');
    await first.getByLabel('Weather', {exact:true}).selectOption('Rain');
    await first.waitForFunction(() => document.querySelector('main')?.dataset.weather==='Rain');
    await first.reload();
    await button(first, 'Home profile').filter({hasText:'Willow Grove'}).waitFor();
    assert.equal(await first.getByLabel('Lighting', {exact:true}).inputValue(), 'Dawn');
    assert.equal(await first.getByLabel('Weather', {exact:true}).inputValue(), 'Rain');
    await click(first, 'Open Conversations');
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
    const pixel = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPgTNQEAAEKAJRDd0sCAAAAAElFTkSuQmCC',
      'base64',
    );
    const chooseFile = async (mimeType, buffer, extension) => {
      const [pick] = await Promise.all([
        first.waitForEvent('filechooser'),
        click(panel, 'Attach media'),
      ]);
      await pick.setFiles({name:'private-name.'+extension, mimeType, buffer});
    };
    await chooseFile('image/png', pixel, 'png');
    await button(panel,'Remove attachment').waitFor();
    assert.equal(transfers.length, 0);
    await click(panel,'Send');
    await panel.getByRole('alert').waitFor();
    await click(panel,'Send');
    await button(panel,'Open photo').waitFor();
    assert.equal(await button(panel,'Open photo').count(), 1);
    const posted = transfers.filter(t=>t.op==='send');
    assert.equal(posted.length,2);
    assert.deepEqual(posted[0],posted[1]);
    assert.equal(posted[0].text,'');
    const wave = Buffer.alloc(48*1024+44);
    wave.write('RIFF'); wave.writeUInt32LE(wave.length-8,4);
    wave.write('WAVEfmt ',8); wave.writeUInt32LE(16,16);
    wave.writeUInt16LE(1,20); wave.writeUInt16LE(1,22);
    wave.writeUInt32LE(8000,24); wave.writeUInt32LE(16000,28);
    wave.writeUInt16LE(2,32); wave.writeUInt16LE(16,34);
    wave.write('data',36); wave.writeUInt32LE(wave.length-44,40);
    await chooseFile('audio/wav',wave,'wav');
    await draft.fill('A quiet moment');
    await click(panel,'Send');
    await panel.getByRole('alert').waitFor();
    assert.equal(await draft.inputValue(),'A quiet moment');
    await click(panel,'Send');
    await button(panel,'Open audio').waitFor();
    const uploaded = transfers.filter(t=>t.mime==='audio/wav');
    assert.deepEqual(uploaded.map(t=>t.offset),[0,48*1024,48*1024]);
    assert.deepEqual(uploaded[1],uploaded[2]);
    assert.deepEqual(Buffer.concat(uploaded.slice(0,2).map(t=>Buffer.from(t.data,'base64'))),wave);
    assert.ok(!JSON.stringify(transfers).includes('private-name'));
    await click(panel,'Ask agents');
    assert.equal(await panel.getByRole('checkbox').count(),2);
    await panel.getByLabel(/A quiet moment/).check();
    await click(panel,'Cancel');
    // Use only a synthetic canvas. No camera, microphone or local media.
    const clip = await first.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 32;
      const ctx = canvas.getContext('2d');
      const stream = canvas.captureStream(10);
      const writer = new MediaRecorder(stream, {mimeType:'video/webm;codecs=vp8'});
      const chunks = [];
      writer.ondataavailable = event => chunks.push(event.data);
      const done = new Promise(resolve => {writer.onstop = resolve;});
      writer.start();
      for (let i=1;i<=4;i++) {
        ctx.fillRect(0,0,i*8,32);
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      writer.stop();
      await done;
      stream.getTracks().forEach(track=>track.stop());
      return [...new Uint8Array(await new Blob(chunks).arrayBuffer())];
    });
    await chooseFile('video/webm',Buffer.from(clip),'webm');
    await click(panel,'Send');
    await button(panel,'Open video').waitFor();
    await chooseFile('image/png',pixel,'png');
    await button(panel,'Remove attachment').waitFor();
    await click(panel, 'Back');
    await click(panel, 'People');
    await panel.getByLabel('Sam').check();
    await panel.getByLabel('Jo').check();
    await click(panel, 'Open conversation');
    assert.equal(await button(panel,'Remove attachment').count(), 0);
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
    await click(first, 'Open Conversations');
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
    await button(second,'Home profile').waitFor();
    assert.equal(await button(second,'Home profile').filter({hasText:'Willow Grove'}).count(),0);
    assert.equal(await second.getByLabel('Weather',{exact:true}).inputValue(),'Clear');
    await click(second, 'Open Conversations');
    const replies = drawer(second);
    await button(replies,'Open conversation with Anna').filter({hasText:'Bring the map'}).click();
    await read(replies).getByText('Bring the map').waitFor();
    const scope=!(await replies.innerText()).includes(privateTitle)&&!(await read(replies).innerText()).includes('Check the weather');
    assert.equal(await read(replies).getByText(direct).count(), 0);
    await click(replies, 'Back');
    await button(replies,'Open conversation with Anna').filter({hasText:'bridge'}).click();
    await read(replies).getByText(direct).waitFor();
    const compose = (await read(replies).getByText(direct).textContent()) === direct;
    await button(replies,'Open photo').waitFor();
    assert.equal(transfers.some(t=>t.op==='download'), false);
    await second.evaluate(()=>{
      const release=URL.revokeObjectURL.bind(URL);
      window.released=new Set();
      URL.revokeObjectURL=url=>{window.released.add(url);release(url)};
    });
    await click(replies,'Open photo');
    const image=read(replies).getByRole('img',{name:'Photo'});
    assert.equal(await image.evaluate(async img=>{await img.decode();return img.naturalWidth}),1);
    await click(replies,'Open audio');
    const audio=read(replies).locator('audio');
    assert.ok(await audio.evaluate(a=>a.paused && !a.autoplay && a.controls));
    await click(replies,'Open video');
    const video=read(replies).locator('video');
    assert.ok(await video.evaluate(v=>v.paused && !v.autoplay && v.controls));
    assert.deepEqual(transfers.filter(t=>t.op==='download').map(t=>t.offset),[0,0,48*1024,0]);
    const blobs=await read(replies).locator('img,audio,video').evaluateAll(items=>items.map(item=>item.src));
    assert.equal(blobs.length,3);
    for (const player of [audio,video]) {
      await player.evaluate(async element=>{
        element.muted=true;
        await element.play();
        (window.players??=[]).push(element);
      });
    }
    await click(replies, 'Close');
    await second.waitForFunction(urls=>urls.every(url=>window.released.has(url)),blobs);
    const media = lostSend && lostChunk && blobs.length===3 &&
      await second.evaluate(()=>window.players.every(el=>el.paused && !el.hasAttribute('src')));
    assert.ok(media);
    await click(second, 'Shared');
    await click(shared(second), 'Trips');
    await click(shared(second), 'Packing');
    const sharedNote =
      (await shared(second).getByRole('textbox', { name: 'Note', exact: true }).inputValue()) ===
      'A picnic blanket';
    const launch = control({op:'unlock',id:jo.id,pin:joPin});
    await second.getByRole('alert').filter({ hasText: 'Reopen from Files on Home.' }).waitFor();
    await stop();
    await second.close();
    requireUnlock(join(root, 'Profiles-v1', sam.id, 'Home-v1'));
    const third = await open(launch);
    await click(third,'Home profile');
    const childProfile = third.getByRole('dialog',{name:'Home profile'});
    assert.equal(await childProfile.getByLabel('Admin PIN').count(),0);
    assert.equal(await button(childProfile,'Add profile').count(),0);
    await click(childProfile,'Close');
    assert.equal(await button(third,'Shared').count(),0);
    await click(third, 'Open Conversations');
    const groupChat = drawer(third);
    await groupChat.getByText('1 unread').waitFor();
    assert.equal(await button(groupChat,'Home').count(),0);
    assert.equal(await button(groupChat,'Agent').count(),0);
    await click(groupChat,'Connected people');
    const restricted = groupChat.getByRole('dialog',{name:'Visit'});
    await button(restricted,'Saved contacts').waitFor();
    assert.equal(await button(restricted,'Groups').count(),0);
    assert.equal(await button(restricted,'Create invitation').count(),0);
    const profiles = await button(third,'Account').count() === 0 && await button(third,'Backups').count() === 1;
    await click(restricted,'Close');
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
    const results = { compose, rejection, shared: sharedNote, group, scope, independent, media, profiles };
    assert.ok(Object.values(results).every(Boolean));
    console.log('PROFILE_UI ' + JSON.stringify(results));
  },
);

test('A paired Conversations grant must stay current throughout media upload and download',
  {timeout:30000}, async t => {
    const {fixture}=require('./paired-fixture.cjs');
    const {openPeople}=require('../../apps/home-desktop/garden-view/people.cjs');
    const root=fs.mkdtempSync(join(tmpdir(),'garden-media-pair-'));
    const people=openPeople(root);
    const launch=people.control({op:'create',name:'Lee',pin:'312843'});
    assert.equal(launch.directory,join(root,'Home-v1'));
    const person=people.session(launch.directory,launch.ticket);
    let service;
    try {
      service=await fixture(t,{person,access:()=> 'off'});
    } finally {
      t.after(()=>{people.close();fs.rmSync(root,{recursive:true,force:true});});
    }
    const phone=await service.pair('Reader',false);
    const send=(body,status,pause)=>phone.send('/api/people',body,status,pause);
    const grant=on=>phone.allow('people',on);
    const replace=async()=>{await grant(false);await grant(true);};
    const photo=Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPgTNQEAAEKAJRDd0sCAAAAAElFTkSuQmCC','base64');
    const put={op:'upload',mime:'image/png',bytes:photo.length,data:photo.toString('base64'),
      offset:0,upload:randomUUID()};
    await send(put,403);
    await grant(true);
    await send({op:'preferences',homeName:'No edit grant'},403);
    await send({op:'manage',pin:'312843'},403);
    await send({op:'addProfile',name:'New',role:'member',pin:'999999',pinForCurrent:'312843'},403);
    await send({op:'approveContact',authorizer:launch.id,pin:'312843',approved:true,contact:'1'.repeat(32)},403);
    assert.equal((await send(put)).offset,photo.length);
    const post={op:'send',to:'home',attachment:put.upload,text:'',requestId:randomUUID()};
    const {messages}=await send(post);
    assert.equal(messages.length,1);
    const read={op:'download',message:messages[0].id,offset:0};
    assert.equal((await send(read)).data,put.data);
    const pending={...put,upload:randomUUID()};
    assert.equal((await send(pending)).offset,photo.length);
    await grant(false);
    await send({...put,upload:randomUUID()},403);
    await send(read,403);
    await grant(true);
    assert.ok((await send({...post,attachment:pending.upload,requestId:randomUUID()})).error);
    await send({...put,upload:randomUUID()},403,replace);
    await send(read,403,replace);
    assert.equal((await send(read)).data,put.data);
  });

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
  let access='drafts';
  let home,browser;
  t.after(async()=>{
    await browser?.close();
    await home?.close();
    people.close();
    fs.rmSync(root,{recursive:true,force:true});
  });
  home=await startHome(runtime,launch.directory,{
    person,access:()=>access,loopbackPairing:true,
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
  const panel=page.getByRole('dialog',{name:'Conversations'});
  const button=name=>panel.getByRole('button',{name,exact:true});
  const click=name=>button(name).click();
  await page.getByRole('button',{name:'Open Conversations',exact:true}).click();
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
  await click('Can we see the stars?');
  await panel.getByText(/Answer from fern/).waitFor();
  await input.fill('Unsent private draft');
  access='off';
  await click('History');
  await panel.getByText('Gyro is off on Home.').waitFor();
  assert.equal(await input.count(),0);
  assert.equal(await panel.getByText(/Answer from fern/).count(),0);
  assert.equal(await panel.getByText(/Local agent/).count(),0);
  access='drafts';
  await click('History');
  await click('Can we see the stars?');
  await panel.getByText(/Answer from fern/).waitFor();
  assert.equal(await input.inputValue(),'');
  await input.fill('For the first agent only');
  await click('Back');
  await click('Home');
  await log.getByText('No messages yet').waitFor();
  assert.equal(await panel.getByText(/Answer from fern/).count(),0);
  assert.ok((await home.chat({op:'connect',provider,model:models[1]})).connected);
  await click('Back');
  await click('Agent');
  await panel.getByText('Local agent · ollama · lake').waitFor();
  assert.equal(await input.inputValue(),'');
  await input.fill('Do not forward to a different model');
  await home.chat({op:'off'});
  await click('Send');
  await panel.getByText(/model changed or disconnected/).waitFor();
  assert.equal(await input.count(),0);
  assert.equal(await panel.getByText(/Local agent/).count(),0);
  await home.chat({op:'models',provider});
  assert.ok((await home.chat({op:'connect',provider,model:models[0]})).connected);
  await click('History');
  await panel.getByText('Local agent · ollama · fern').waitFor();
  await input.fill('Do not send while off');
  access='off';
  await click('Send');
  await panel.getByText('Gyro is off on Home.').waitFor();
  assert.equal(await input.count(),0);
  // A previous agent selection cannot override a later AI Off choice. The
  // human composer remains usable and its text never enters the excerpt.
  await click('Back');
  await click('All conversations');
  await click('Open conversation with Home · everyone');
  await log.getByText('End here').waitFor();
  const human=panel.getByLabel('Message',{exact:true});
  await human.fill('For people only');
  access='drafts';
  await click('Ask agents');
  await panel.getByLabel(/End here/).check();
  await click('Choose agents');
  await panel.getByLabel(/fern.*Local/).check();
  await click('Review');
  assert.equal(await panel.getByLabel('Selected messages').textContent(),'End here');
  access='off';
  await click('Send');
  await panel.getByRole('alert').waitFor();
  await click('Cancel');
  assert.equal(await human.inputValue(),'For people only');
  assert.equal(calls.length,3);
  assert.deepEqual(errors,[]);
  console.log('PROFILE_UI '+JSON.stringify({addressed:true}));
});

test('Two profiles exchange cards, require admin approval and compare a fresh personal Visit', {timeout:60000}, async t => {
  const runtime=process.env.HOME_RUNTIME;
  assert.ok(runtime && isAbsolute(runtime));
  const {startHome}=require(join(runtime,'home.cjs'));
  const {openPeople}=require('../../apps/home-desktop/garden-view/people.cjs');
  const {launchSimulatedBrowser,limitRequests,closeVisitBrowser}=require('./visit-fixtures.cjs');
  const browser=await launchSimulatedBrowser({args:['--disable-webgl','--use-fake-ui-for-media-stream',
    '--disable-features=WebRtcHideLocalIpsWithMdns']});
  const errors=[], homes=[];
  t.after(async()=>{
    await closeVisitBrowser(browser);
    for (const {service,index,root} of homes) {
      await service.close();
      index.close();
      fs.rmSync(root,{recursive:true,force:true});
    }
  });
  const pin='312843';
  const button=(view,name)=>view.getByRole('button',{name,exact:true});
  const click=(view,name)=>button(view,name).click();
  async function open(child) {
    const root=fs.mkdtempSync(join(tmpdir(),'garden-card-web-'));
    const index=openPeople(root);
    const owner=index.control({op:'create',name:'Brook',pin});
    const profile=child ? index.control({op:'create',name:'Lee',role:'child',pin:'621487',
      authorizer:owner.id,pinForCurrent:pin}) : owner;
    assert.ok(profile.ticket && profile.directory.startsWith(root));
    fs.mkdirSync(profile.directory,{recursive:true,mode:0o700});
    const person=index.session(profile.directory,profile.ticket);
    const service=await startHome(runtime,profile.directory,{person,access:()=> 'off'});
    homes.push({service,index,root});
    const url=new URL(service.url);
    assert.equal(url.hostname,'127.0.0.1');
    const page=await browser.newPage({reducedMotion:'reduce',deviceScaleFactor:0.35,
      viewport:{width:child ? 1330 : 360,height:820}});
    page.setDefaultTimeout(9000);
    await limitRequests(page,url.origin,false,errors);
    page.on('pageerror',()=>errors.push('browser error'));
    if (!child) url.hash='visit-pane:'+url.hash.slice(1);
    await page.goto(url.href);
    if (child) {
      await click(page,'Open Conversations');
      await click(page,'Connected people');
    }
    const visit=page.getByRole('dialog',{name:'Visit'});
    await click(visit,'Saved contacts');
    await click(visit,'Add person');
    await visit.getByLabel('Person’s name').fill(child ? 'Brook' : 'Lee');
    await click(visit,'Create card');
    const card=await visit.getByLabel('Your card').inputValue();
    assert.ok(/^[a-zA-Z0-9_-]{43}$/.test(card));
    return {page,visit,card};
  }
  const {page,visit:a,card:one}=await open(true);
  const {visit:b,card:two}=await open(false);
  for (const [view,card] of [[a,two],[b,one]]) {
    await view.getByLabel('Their card').fill(card);
    await click(view,'Save person');
  }
  await button(a,'Approve Brook').waitFor();
  assert.ok(await button(a,'Brook').isDisabled());
  await click(a,'Approve Brook');
  assert.ok((await a.getByLabel('Their saved card').inputValue())===two);
  await a.getByLabel('Admin PIN').fill('621487');
  await click(a,'Allow visits');
  await a.getByRole('alert').filter({hasText:'admin PIN'}).waitFor();
  assert.equal(await a.getByLabel('Admin PIN').inputValue(),'');
  await a.getByLabel('Admin PIN').fill(pin);
  await click(a,'Allow visits');
  await button(a,'Revoke Brook').waitFor();
  await click(a,'Close');
  const drawer=page.getByRole('dialog',{name:'Conversations'});
  await click(drawer,'People');
  await click(drawer,'Visit Brook');
  await click(b,'Lee');
  await click(a,'Create invitation');
  await b.getByPlaceholder('Paste invitation').fill(await a.getByLabel('Your invitation').inputValue());
  await click(b,'Join visit');
  await a.getByPlaceholder('Paste reply').fill(await b.getByLabel('Your reply').inputValue());
  await click(a,'Connect');
  for(const view of [a,b]) {
    await button(view,'Numbers match').waitFor({timeout:32000});
    assert.equal(await view.getByLabel('Visit message',{exact:true}).count(),0);
  }
  assert.ok((await a.locator('.visit-number').innerText()) === (await b.locator('.visit-number').innerText()));
  for(const view of [a,b]) await click(view,'Numbers match');
  const input=a.getByLabel('Visit message',{exact:true});
  assert.equal(await button(a,'Use a TV').count(),0);
  assert.equal(await button(a,'Ask agents').count(),0);
  await input.fill('Walk by the creek');
  await input.press('Enter');
  await b.getByText('Walk by the creek',{exact:true}).waitFor();
  await click(a,'Leave visit');
  await click(drawer,'Back');
  await click(drawer,'Connected people');
  await click(a,'Saved contacts');
  await click(a,'Revoke Brook');
  await a.getByLabel('Admin PIN').fill(pin);
  await click(a,'Stop visits');
  await button(a,'Approve Brook').waitFor();
  const people=await button(a,'Brook').isDisabled() && !(await button(a,'Create invitation').count());
  assert.ok(people);
  assert.deepEqual(errors,[]);
  console.log('PROFILE_UI '+JSON.stringify({people}));
});

test('Embedded Visit requires a profile session even when a normal owner can visit', {timeout:30000}, async t => {
  const runtime=process.env.HOME_RUNTIME;
  assert.ok(runtime && isAbsolute(runtime));
  const root=fs.mkdtempSync(join(tmpdir(),'garden-visit-pane-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const home=await require(join(runtime,'home.cjs')).startHome(runtime,root,{access:()=> 'off'});
  t.after(()=>home.close());
  const browser=await chromium.launch({args:['--disable-webgl']});
  t.after(()=>browser.close());
  const page=await browser.newPage({reducedMotion:'reduce'});
  page.setDefaultTimeout(9000);
  const origin=new URL(home.url).origin;
  assert.equal(new URL(origin).hostname,'127.0.0.1');
  let offline=false;
  await page.route('**/*',route=>{
    const target=new URL(route.request().url());
    if(target.origin!==origin || (target.pathname==='/api/session' && offline)) return route.abort();
    return route.continue();
  });
  for (const interrupted of [false,true]) {
    offline=interrupted;
    await page.goto(home.url.replace('#','#visit-pane:'));
    await page.getByText('Unlock your profile and reopen Visit.').waitFor();
    assert.equal(await page.getByRole('dialog',{name:'Visit'}).count(),0);
    assert.ok(await page.evaluate(()=>!location.hash && !sessionStorage.getItem('home')));
    await page.getByRole('button',{name:'Close'}).click();
    await page.goto('about:blank');
  }
  offline=false;
  await page.goto(home.url.replace('#','#visit:'));
  await page.getByRole('dialog',{name:'Visit'}).getByRole('button',{name:'Create invitation'}).waitFor();
});
