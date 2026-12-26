// Each disposable OS owner has a separate local TLS listener simulating
// an approved household address. This does not simulate NAT or media traffic.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { spawn, execFileSync } = require('node:child_process');
const { createInterface } = require('node:readline');
const { once } = require('node:events');
const https = require('node:https');
const http = require('node:http');
const { randomBytes } = require('node:crypto');
const { configureTvConnect } = require('./tv-connect-server.cjs');

test(
  'packaged TV owners survive lost approvals over TLS and can redial after both exit mid-call',
  { timeout: 75000 },
  async (t) => {
    const root = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'tv-owners-')));
    const key = join(root, 'tls.key'),
      cert = join(root, 'tls.pem');
    const households = {
      a: '192.0.2.10',
      b: '198.51.100.20',
      c: '2001:db8::30',
    };
    const dir = join(root, 'pilot');
    execFileSync(
      process.execPath,
      [require.resolve('./tv-connect-server.cjs'), '--prepare-pilot', dir],
      { input: Object.values(households).join('\n') },
    );
    const { proxyKey } = JSON.parse(fs.readFileSync(join(dir, 'pilot.json')));
    const grants = join(dir, 'grants');
    configureTvConnect(['--check-pilot', dir, '--relay']);
    let broker;
    const owners = new Set();
    const proxies = new Map();
    let interruptPoll = false;
    t.after(async () => {
      for (const child of owners) child.kill();
      for (const service of [...proxies.values(), broker]) {
        if (!service) continue;
        service.closeAllConnections();
        service.close();
      }
      fs.rmSync(root, { force: true, recursive: true });
    });
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '1',
        '-keyout',
        key,
        '-out',
        cert,
        '-subj',
        '/CN=tv.test',
        '-addext',
        'subjectAltName=DNS:tv.test',
      ],
      { stdio: 'ignore' },
    );
    // Exercise the operator's actual startup path on a disposable port.
    const listen = http.Server.prototype.listen;
    const mock = t.mock.method(
      http.Server.prototype,
      'listen',
      function (port, host) {
        assert.equal(port, 8776);
        assert.equal(host, '127.0.0.1');
        return listen.call(this, 0, host);
      },
    );
    broker = configureTvConnect(['--serve-pilot', dir, '--relay']);
    mock.mock.restore();
    await once(broker, 'listening');
    let requests = 0;
    // Simulate Wi-Fi dropping a successful response after the broker commits.
    const drop = new Set([
      'confirm',
      'answer',
      'approve-relay-trio',
      'ring-group',
      'ring',
    ]);
    const counts = new Map();
    const forwardRequest = (name) => (req, res) => {
      requests++;
      assert.equal(req.method, 'POST');
      assert.equal(req.url, '/v1/tv');
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      const forward = http.request(
        {
          hostname: '127.0.0.1',
          port: broker.address().port,
          method: 'POST',
          path: req.url,
          headers: {
            ...req.headers,
            'x-crux-tv-proxy': proxyKey,
            'x-crux-tv-ip': households[name],
          },
        },
        (response) => {
          const { action } = JSON.parse(body);
          counts.set(action, (counts.get(action) || 0) + 1);
          if (interruptPoll && name === 'b' && action === 'poll') {
            interruptPoll = false;
            response.resume();
            res.writeHead(503);
            res.end();
            return;
          }
          if (response.statusCode === 200 && drop.delete(action)) {
            response.resume();
            res.destroy();
            return;
          }
          res.writeHead(response.statusCode, response.headers);
          response.pipe(res);
        },
      );
      forward.on('error', () => res.destroy());
      req.pipe(forward);
    };
    for (const name of Object.keys(households)) {
      const proxy = https.createServer(
        { key: fs.readFileSync(key), cert: fs.readFileSync(cert) },
        forwardRequest(name),
      );
      proxies.set(name, proxy);
      proxy.listen(0, '127.0.0.1');
      await once(proxy, 'listening');
    }
    const preload = join(root, 'local-only.cjs');
    fs.writeFileSync(
      preload,
      `
 const https=require('node:https'), original=https.request;
 https.request=(url,options,receive)=>{
  if (url!=='https://connect.crux.garden/v1/tv') throw Error('Unexpected TV service');
  return original('https://127.0.0.1:'+process.env.TEST_PORT+'/v1/tv',
  {...options,servername:'tv.test',rejectUnauthorized:true},receive);
 };
 `,
    );
    function owner(name) {
      const home = join(root, name);
      const directory = join(
        home,
        '.local',
        'share',
        'Crux Garden Home',
        'Home-v1',
      );
      fs.mkdirSync(directory, { recursive: true });
      const child = spawn(
        process.execPath,
        [
          '--jitless',
          '--require',
          preload,
          join(process.env.HOME_RUNTIME, 'home.cjs'),
          directory,
          'off',
          'home',
          'device:',
        ],
        {
          env: {
            HOME: home,
            TEST_PORT: String(proxies.get(name).address().port),
            PATH: process.env.PATH,
            CRUX_OS_SESSION: '1',
            NODE_EXTRA_CA_CERTS: cert,
          },
          stdio: ['pipe', 'pipe', 'ignore'],
        },
      );
      owners.add(child);
      const input = createInterface({ input: child.stdout })[
        Symbol.asyncIterator
      ]();
      let attempt;
      async function read(state, onIncoming) {
        for (;;) {
          const { value, done } = await input.next();
          assert.ok(!done, 'owner stopped before ' + state);
          const packet = JSON.parse(value);
          if (state === 'ready' && packet.web && packet.profile) return;
          const data = packet.tvGardens;
          if (!data) continue;
          if (state === 'launch' && data.launch) {
            assert.equal(data.launch.attempt, attempt);
            assert.ok(data.launch.until > Date.now());
            return data.launch;
          }
          assert.ok(data.view, 'unexpected helper launch');
          assert.doesNotMatch(
            JSON.stringify(data.view),
            /signingKey|credential|ticket|token|peerKey/,
          );
          if (data.view.state === 'error') assert.fail(data.view.message);
          if (data.view.state === 'incoming') onIncoming?.(data.view);
          if (data.view.state === state) return data.view;
        }
      }
      function act(action, fields = {}) {
        if (/^(call|answer|approve-)/.test(action))
          attempt = randomBytes(16).toString('hex');
        child.stdin.write(
          JSON.stringify({ tvGardens: { action, attempt, ...fields } }) + '\n',
        );
      }
      return {
        act,
        read,
        async start() {
          await read('ready');
          act('init');
          return read('idle');
        },
        async powerLoss() {
          const exit = once(child, 'exit');
          assert.ok(child.kill('SIGKILL'));
          await exit;
          owners.delete(child);
        },
        async close() {
          const exit = once(child, 'exit');
          child.stdin.end();
          assert.equal((await exit)[0], 0);
          owners.delete(child);
        },
      };
    }
    let a = owner('a'),
      first = owner('b');
    for (const tv of [a, first]) {
      assert.equal((await tv.start()).enabled, false);
      tv.act('enable');
      assert.equal((await tv.read('idle')).enabled, true);
    }
    assert.equal(requests, 0);
    a.act('check');
    assert.equal((await a.read('idle')).serviceCheck, 'checking');
    assert.equal((await a.read('idle')).serviceCheck, 'relay');
    assert.equal(requests, 1);
    // Temporary group setup on three fresh OS owners must not create
    // private contacts, require a USB profile or grant a relay.
    const third = owner('c');
    await third.start();
    third.act('enable');
    await third.read('idle');
    const group = [a, first, third];
    a.act('create-trio');
    const { code } = await a.read('trioInvite');
    for (const guest of group.slice(1)) guest.act('join-trio', { code });
    const screens = await Promise.all(group.map((tv) => tv.read('trioVerify')));
    assert.match(screens[0].safety, /^\d{8}$/);
    for (const [i, tv] of group.entries()) {
      const { safety, contactId } = screens[i];
      assert.ok(contactId && safety === screens[0].safety);
      tv.act('approve-trio', { id: contactId, safety });
    }
    const launches = await Promise.all(group.map((tv) => tv.read('launch')));
    for (const { trio, profile } of launches) {
      assert.ok(trio && !profile.pass && profile.groupKeys.length === 3);
      assert.deepEqual(profile.groupKeys, launches[0].profile.groupKeys);
      assert.ok(profile.token && profile.token === launches[0].profile.token);
    }
    for (const tv of group) {
      tv.act('finished', { ok: true });
      assert.deepEqual((await tv.read('idle')).contacts, []);
    }
    assert.deepEqual(fs.readdirSync(grants), []);
    a.act('create-relay-trio');
    const next = await a.read('trioInvite');
    for (const guest of group.slice(1))
      guest.act('join-trio', { code: next.code });
    const reviews = await Promise.all(
      group.map((tv) => tv.read('relayVerify')),
    );
    for (const [i, tv] of group.entries()) {
      const { contactId, safety, relay } = reviews[i];
      assert.equal(relay, false);
      assert.equal(safety, reviews[0].safety);
      tv.act('approve-relay-trio', { id: contactId, safety });
    }
    const rooms = await Promise.all(group.map((tv) => tv.read('launch')));
    assert.equal(new Set(rooms.map((room) => room.profile.pass.user)).size, 3);
    assert.equal(fs.readdirSync(grants).length, 3);
    for (const tv of group) {
      tv.act('finished', { ok: true });
      const view = await tv.read('idle');
      assert.equal(view.relay, false);
      assert.deepEqual(view.contacts, []);
    }
    // The third owner can return after restart without a USB profile. Save
    // no private pair contacts and keep relay permission local to this call.
    drop.add('save-trio');
    a.act('create-saved-trio');
    const setup = await a.read('trioInvite');
    for (const tv of group.slice(1)) tv.act('join-trio', { code: setup.code });
    const setupViews = await Promise.all(
      group.map((tv) => tv.read('saveTrioVerify')),
    );
    for (const [i, tv] of group.entries()) {
      const { contactId, safety } = setupViews[i];
      assert.ok(safety && safety === setupViews[0].safety);
      tv.act('save-trio', { id: contactId, safety });
    }
    const records = await Promise.all(group.map((tv) => tv.read('idle')));
    assert.ok(
      records.every((v) => v.contacts.length === 1 && v.contacts[0].group),
    );
    await third.close();
    let returning = owner('c');
    assert.deepEqual((await returning.start()).contacts, records[2].contacts);
    returning.act('call-group-relay', { id: records[2].contacts[0].id });
    const invitations = await Promise.all([
      a.read('incoming'),
      first.read('incoming'),
    ]);
    for (const [i, tv] of [a, first].entries()) {
      const { contactId, inviteId, groupRelay } = invitations[i];
      assert.equal(groupRelay, true);
      assert.equal(contactId, records[i].contacts[0].id);
      tv.act('answer-group-relay', { id: contactId, inviteId });
    }
    const againGroup = [a, first, returning];
    const returnCalls = await Promise.all(
      againGroup.map((tv) => tv.read('launch')),
    );
    assert.ok(
      returnCalls.every(
        (r) => r.trio && r.profile.token === returnCalls[0].profile.token,
      ),
    );
    assert.equal(new Set(returnCalls.map((r) => r.profile.pass.user)).size, 3);
    // Power loss just as the OS is handing the saved group to its helper.
    // No TV can post a completion. Drop the first cleanup response as well.
    await Promise.all(againGroup.map((tv) => tv.powerLoss()));
    assert.equal(fs.readdirSync(grants).length, 3);
    drop.add('end');
    returning = owner('c');
    assert.deepEqual((await returning.start()).contacts, records[2].contacts);
    returning.act('call-group', { id: records[2].contacts[0].id });
    await returning.read('calling');
    a = owner('a');
    first = owner('b');
    const restarted = [a, first, returning];
    const replies = counts.get('answer');
    for (const [i, tv] of [a, first].entries())
      assert.deepEqual((await tv.start()).contacts, records[i].contacts);
    const fresh = await Promise.all([
      a.read('incoming'),
      first.read('incoming'),
    ]);
    assert.equal(counts.get('answer'), replies);
    assert.deepEqual(fs.readdirSync(grants), []);
    for (const [i, tv] of [a, first].entries()) {
      const { contactId, inviteId, groupRelay } = fresh[i];
      assert.notEqual(inviteId, invitations[i].inviteId);
      assert.equal(groupRelay, false);
      tv.act('answer-group', { id: contactId, inviteId });
    }
    const nextCalls = await Promise.all(
      restarted.map((tv) => tv.read('launch')),
    );
    for (const [i, tv] of restarted.entries()) {
      const { attempt, profile, trio } = nextCalls[i];
      assert.ok(trio && !profile.pass);
      assert.equal(profile.token, nextCalls[0].profile.token);
      assert.notEqual(profile.token, returnCalls[i].profile.token);
      assert.notEqual(attempt, returnCalls[i].attempt);
      // A delayed helper completion belongs to the previous owner.
      tv.act('finished', { attempt: returnCalls[i].attempt, ok: false });
      tv.act('finished', { ok: true });
      await tv.read('idle');
      tv.act('forget', { id: records[i].contacts[0].id });
      assert.deepEqual((await tv.read('idle')).contacts, []);
    }
    await returning.close();
    a.act('create');
    first.act('join', { code: (await a.read('invite')).code });
    const { safety } = await a.read('verify');
    assert.equal(safety, (await first.read('verify')).safety);
    for (const tv of [a, first])
      tv.act('confirm', { safety, avatar: 1, name: 'Family' });
    const caller = (await a.read('idle')).contacts[0];
    const guest = (await first.read('idle')).contacts[0];
    first.act('silence', { id: guest.id, value: true });
    assert.equal((await first.read('idle')).contacts[0].silenced, true);
    await first.close();
    const b = owner('b');
    const saved = (await b.start()).contacts[0];
    assert.equal(saved.id, guest.id);
    assert.equal(saved.silenced, true);
    b.act('silence', { id: guest.id, value: false });
    assert.equal((await b.read('idle')).contacts[0].silenced, false);
    // One household loses the operator while the other is ringing. A
    // successful manual check restores listening without a second dial.
    interruptPoll = true;
    a.act('call', { id: caller.id });
    assert.equal((await b.read('idle')).online, false);
    assert.equal(interruptPoll, false);
    const before = counts.get('answer');
    b.act('check');
    assert.equal((await b.read('idle')).serviceCheck, 'checking');
    const checked = await b.read('idle');
    assert.equal(checked.online, true);
    assert.equal(checked.serviceCheck, 'relay');
    const invite = await b.read('incoming');
    assert.equal(counts.get('answer'), before);
    assert.equal(invite.contactId, guest.id);
    b.act('answer', { id: guest.id, inviteId: invite.inviteId });
    const [left, right] = await Promise.all([
      a.read('launch'),
      b.read('launch'),
    ]);
    assert.ok(left.host && !right.host);
    assert.ok(left.profile.token && left.profile.token === right.profile.token);
    assert.ok(!left.profile.pass && !right.profile.pass);
    assert.equal(drop.size, 0);
    assert.deepEqual(fs.readdirSync(grants), []);
    assert.equal(counts.get('create'), 1);
    assert.equal(counts.get('join'), 1);
    assert.equal(counts.get('confirm'), 3);
    // Only the two dials with lost ring replies used a receipt lookup.
    assert.equal(counts.get('ring-group'), 2);
    assert.equal(counts.get('ring'), 1);
    assert.equal(counts.get('find-ring'), 2);
    assert.equal(counts.get('answer'), 6);
    assert.equal(counts.get('save-trio'), 4);
    // Neither side can send a hang-up. A normal startup and an explicit
    // redial must recover without resetting the broker or pairing again.
    await Promise.all([a.powerLoss(), b.powerLoss()]);
    const nextA = owner('a'),
      nextB = owner('b');
    await Promise.all([nextA.start(), nextB.start()]);
    nextA.act('call-fallback', { id: caller.id });
    const again = await nextB.read('incoming');
    assert.equal(again.contactId, guest.id);
    assert.notEqual(again.inviteId, invite.inviteId);
    assert.equal(again.relayOffered, true);
    assert.equal(again.relay, false);
    nextB.act('answer-fallback', { id: guest.id, inviteId: invite.inviteId });
    nextB.act('answer-fallback', { id: guest.id, inviteId: again.inviteId });
    const [host, participant] = await Promise.all([
      nextA.read('launch'),
      nextB.read('launch'),
    ]);
    assert.ok(host.host && !participant.host);
    assert.notEqual(host.profile.token, left.profile.token);
    assert.equal(host.profile.token, participant.profile.token);
    assert.ok(host.profile.pass && participant.profile.pass);
    assert.notEqual(host.profile.pass.user, participant.profile.pass.user);
    for (const tv of [nextA, nextB]) {
      tv.act('finished', { ok: true });
      assert.equal((await tv.read('idle')).relay, false);
    }
    // No new consent. A normal call must be direct again.
    nextA.act('call', { id: caller.id });
    const direct = await nextB.read('incoming');
    assert.equal(direct.relayOffered, false);
    nextB.act('answer', { id: guest.id, inviteId: direct.inviteId });
    for (const tv of [nextA, nextB]) {
      assert.ok(!(await tv.read('launch')).profile.pass);
      tv.act('finished', { ok: true });
    }
    for (const tv of [nextA, nextB]) await tv.read('idle');

    // Both remotes dial before the next incoming poll. Either TV may win.
    // Exactly one sees an offer and makes a fresh direct-only decision.
    const rings = counts.get('ring');
    const answers = counts.get('answer');
    const endpoints = [
      [nextA, caller.id],
      [nextB, guest.id],
    ];
    for (const [tv, id] of endpoints) tv.act('call-fallback', { id });
    let accepted;
    const calls = await Promise.all(
      endpoints.map(async ([tv, id]) => {
        await tv.read('calling');
        return tv.read('launch', (offer) => {
          assert.equal(accepted, undefined);
          assert.equal(counts.get('answer'), answers);
          assert.equal(offer.contactId, id);
          assert.equal(offer.relayOffered, true);
          accepted = tv;
          tv.act('answer-direct', { id, inviteId: offer.inviteId });
        });
      }),
    );
    assert.equal(counts.get('ring'), rings + 2);
    assert.equal(counts.get('answer'), answers + 1);
    assert.ok(accepted && calls[0].profile.token === calls[1].profile.token);
    for (const [i, [tv]] of endpoints.entries()) {
      assert.equal(calls[i].host, tv !== accepted);
      assert.ok(!calls[i].profile.pass);
      tv.act('finished', { ok: true });
    }
    for (const tv of [nextA, nextB]) await tv.read('idle');
    assert.deepEqual(fs.readdirSync(grants), []);

    // Only one household comes back after an interrupted relay launch.
    // Forget before the first poll, with all incoming calls turned off.
    nextA.act('call-fallback', { id: caller.id });
    const last = await nextB.read('incoming');
    nextB.act('answer-fallback', { id: guest.id, inviteId: last.inviteId });
    for (const tv of [nextA, nextB])
      assert.ok((await tv.read('launch')).profile.pass);
    await Promise.all([nextA.powerLoss(), nextB.powerLoss()]);
    assert.equal(fs.readdirSync(grants).length, 2);
    const local = owner('b');
    await local.start();
    local.act('availability', { value: false });
    assert.equal((await local.read('idle')).available, false);
    local.act('forget', { id: guest.id });
    assert.deepEqual((await local.read('idle')).contacts, []);
    for (let i = 0; i < 100 && fs.readdirSync(grants).length; ++i)
      await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(fs.readdirSync(grants), []);
    await local.close();
    const reopened = owner('b');
    assert.deepEqual((await reopened.start()).contacts, []);
    await reopened.close();
  },
);
