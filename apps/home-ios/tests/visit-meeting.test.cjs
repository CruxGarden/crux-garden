// The iOS harness is built by meeting-check.sh. Optionally set CG_TV_CALL_EXCHANGE
// to the same test-only check-exchange used in ExchangeMeeting.test.cjs to run
// one Swift client against real Qt peers. Never use a packaged Home or profile.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { randomBytes, generateKeyPairSync } = require('node:crypto');
const {
  meetingServer,
} = require('../../../tools/home-runtime/visit-meeting.cjs');

const swift = process.env.CG_IOS_MEETING_CHECK;
const tv = process.env.CG_TV_CALL_EXCHANGE;
const options = { timeout: 30000, skip: !swift };
const observed = new Set();
test.after(() => {
  if (swift) {
    const roles = ['pair-host', 'pair-guest', 'group'].filter((role) =>
      observed.has(role),
    );
    console.log('ASSISTED_VISITS', ...roles);
  }
});

async function setup(t, count = 2, expiry = 3000) {
  const token = randomBytes(32).toString('hex');
  const server = meetingServer(token, expiry);
  const packets = [];
  server.on('request', (req) => {
    let packet = '';
    req.on('data', (chunk) => {
      packet += chunk.toString();
    });
    req.on('end', () => packets.push(packet));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const port = server.address().port;
  const family = '127.0.0.1:' + port;
  const keys = Array.from({ length: count }, () => {
    const { d, x } = generateKeyPairSync('ed25519').privateKey.export({
      format: 'jwk',
    });
    return [d, x].map((raw) => Buffer.from(raw, 'base64url').toString('hex'));
  });
  const discovery = 'stun:127.0.0.1:3478';
  const files = keys.map(([signingKey], i) => ({
    origin: 'https://' + family,
    token,
    signingKey,
    discovery,
    ...(count === 2
      ? { peerKey: keys[1 - i][1] }
      : { groupKeys: keys.map((k) => k[1]) }),
  }));

  async function screen(i, useTV = false, relay = '') {
    const file = files[i];
    const child = useTV
      ? spawn(tv, ['--serve', String(port)], {
          env: {
            ...process.env,
            ...(process.env.OPENSSL_ROOT_DIR && {
              DYLD_LIBRARY_PATH: process.env.OPENSSL_ROOT_DIR + '/lib',
            }),
            CG_TV_TEST_SIGNING_KEY: file.signingKey,
            CG_TV_TEST_MEETING_TOKEN: token,
            CG_TV_TEST_DISCOVERY: discovery,
            CG_TV_TEST_RELAY_ADDRESS: relay,
            ...(count === 2
              ? { CG_TV_TEST_PEER_KEY: file.peerKey }
              : { CG_TV_TEST_GROUP_KEYS: file.groupKeys.join(',') }),
          },
          stdio: ['ignore', 'pipe', 'inherit'],
        })
      : spawn(swift, [], { stdio: ['pipe', 'pipe', 'inherit'] });
    t.after(() => child.kill());
    const lines = createInterface({ input: child.stdout })[
      Symbol.asyncIterator
    ]();
    if (useTV) {
      const host = (await lines.next()).value;
      assert.match(host, /^127\.0\.0\.1:\d+$/);
      const origin = 'http://' + host;
      return async (message) => {
        const response = await fetch(origin + '/exchange', {
          method: 'POST',
          headers: { origin, 'Content-Type': 'application/json' },
          body: JSON.stringify(message),
        });
        assert.equal(response.status, 200, message.action);
        return response.json();
      };
    }
    return async (command, expected = 200) => {
      child.stdin.write(JSON.stringify(command) + '\n');
      const { status, body } = JSON.parse((await lines.next()).value);
      assert.equal(status, expected, command.action || 'profile');
      return body;
    };
  }
  return { files, family, discovery, packets, screen };
}

function code(type) {
  return (
    'crux-visit-1.' +
    Buffer.from(
      JSON.stringify({
        type,
        until: Date.now() + 60000,
        sdp: [
          'v=0',
          'a=candidate:1 1 udp 1234 192.168.1.4 54444 typ host',
          'a=candidate:2 1 udp 1234 192.31.196.10 54444 typ srflx ufrag raddr',
          'a=candidate:3 1 udp 1234 192.31.196.11 54444 typ relay',
          '',
        ].join('\r\n'),
      }),
    ).toString('base64')
  );
}

test(
  'iOS requires a valid private file and fresh approval without sending anything',
  options,
  async (t) => {
    const { files, family, discovery, packets, screen } = await setup(t);
    const phone = await screen(0);
    const original = JSON.stringify(files[0]);
    for (const value of [
      original.replace('{', '{"origin":"https://other.example",'),
      original.replace('127.0.0.1', '127.1'),
      original.replace('127.0.0.1', 'user@127.0.0.1'),
      original.replace('https://', 'http://'),
      original.replace('stun:127.0.0.1', 'stun:other.example'),
      original + ' '.repeat(4096),
      JSON.stringify({ ...files[0], peerKey: files[1].peerKey }),
      JSON.stringify({ ...files[0], peerKey: undefined }),
      JSON.stringify({ ...files[0], relay: 'turns:unknown.example:443' }),
    ]) {
      await phone({ file: value }, 400);
      await phone({ approve: true }, 403);
    }
    for (const attempted of [
      { action: 'family-join', family: 'other.example' },
      { action: 'family-join', family, discovery: 'stun:other.example:3478' },
      { action: 'family-join', family, relay: 'turns:other.example:443' },
      { action: 'family-reply', code: code('answer') },
      { action: 'direct-status' },
    ]) {
      await phone({ file: original });
      await phone({ action: 'options' }, 403);
      await phone({ approve: true });
      assert.deepEqual(await phone({ action: 'options' }), {
        family,
        discovery,
        paired: true,
        canRing: true,
      });
      await phone(attempted, 409);
      await phone({ action: 'family-join', family }, 409);
    }
    await phone({ file: original });
    await phone({ approve: true });
    await phone({ leave: true });
    assert.deepEqual(await phone({ action: 'options' }), {});
    assert.equal(packets.length, 0);
  },
);

for (const count of [2, 3])
  for (const path of ['direct', 'lookup', 'relay']) {
    const lookup = path === 'lookup';
    const relayed = path === 'relay';
    test(
      'iOS signed ' + count + '-seat visit via ' + path,
      options,
      async (t) => {
        const { files, family, discovery, packets, screen } = await setup(
          t,
          count,
        );
        const peers = [];
        for (let i = 0; i < count; ++i) {
          const useTV = !!tv && (count === 2 ? i === +lookup : i !== 1);
          const peer = await screen(i, useTV, relayed ? relay : '');
          peers.push(peer);
          if (!useTV) {
            await peer({ file: JSON.stringify(files[i]) });
            await peer({
              approve: true,
              ...(relayed && { pass: JSON.stringify(freshPass()) }),
            });
          }
          assert.deepEqual(await peer({ action: 'options' }), {
            family,
            discovery,
            ...(relayed && { relay }),
            ...(count === 2
              ? { paired: true, ...(!useTV && { canRing: true }) }
              : {
                  groupSeat: i,
                  ...(!useTV && { temporary: true, groupOnly: true }),
                }),
          });
          if (!useTV && relayed) await peer({ grant: relay });
        }
        assert.equal(packets.length, 0);
        const prefix = count === 2 ? 'family-' : 'group-';
        const other = (i) => (count === 2 ? {} : { other: i });
        const route = {
          family,
          ...(lookup && { discovery }),
          ...(relayed && { relay }),
        };
        function check(response) {
          assert.equal(response.verifiedPair, true);
          const { sdp } = JSON.parse(
            Buffer.from(response.code.split('.')[1], 'base64'),
          );
          assert.equal(sdp.includes('typ host'), !relayed);
          assert.equal(sdp.includes('typ srflx'), lookup);
          assert.equal(sdp.includes('typ relay'), relayed);
        }
        for (let i = 0; i < count; ++i)
          for (let j = i + 1; j < count; ++j) {
            const pending = peers[i]({
              action: prefix + 'host',
              ...route,
              ...other(j),
              code: code('offer'),
            });
            check(
              await peers[j]({
                action: prefix + 'join',
                ...route,
                ...other(i),
              }),
            );
            assert.deepEqual(
              await peers[j]({
                action: prefix + 'reply',
                ...other(i),
                code: code('answer'),
              }),
              { verifiedPair: true },
            );
            check(await pending);
          }
        assert.equal(packets.length, count === 2 ? 8 : 24);
        for (const file of files)
          for (const secret of [file.token, file.signingKey]) {
            assert.ok(packets.every((p) => !p.includes(secret)));
          }
        const phoneSeat = count === 2 && lookup ? 0 : 1;
        const phone = peers[phoneSeat];
        await phone({ action: prefix + 'join', ...route, ...other(0) }, 409);
        observed.add(
          count === 3 ? 'group' : phoneSeat === 0 ? 'pair-host' : 'pair-guest',
        );
      },
    );
  }

test(
  'an unrelated signing key cannot solicit a session description',
  options,
  async (t) => {
    const { files, family, packets, screen } = await setup(t);
    const unrelated = await setup(t);
    const a = await screen(0);
    const b = await screen(1);
    await a({
      file: JSON.stringify({
        ...files[0],
        peerKey: unrelated.files[0].peerKey,
      }),
    });
    await b({
      file: JSON.stringify({
        ...files[1],
        peerKey: unrelated.files[1].peerKey,
      }),
    });
    await a({ approve: true });
    await b({ approve: true });
    await Promise.all([
      a({ action: 'family-host', family, code: code('offer') }, 409),
      b({ action: 'family-join', family }, 409),
    ]);
    assert.equal(packets.length, 2);
    for (const packet of packets) assert.doesNotMatch(packet, /crux-visit-1/);
  },
);

test(
  'three-person meetings reject wrong seats and route changes',
  options,
  async (t) => {
    const { files, family, discovery, packets, screen } = await setup(t, 3);
    const a = await screen(0);
    const b = await screen(1);
    for (const other of [2, 0, '1', true]) {
      await a({ file: JSON.stringify(files[0]) });
      await a({ approve: true });
      await a(
        { action: 'group-host', family, other, code: code('offer') },
        409,
      );
    }
    assert.equal(packets.length, 0);
    await a({ file: JSON.stringify(files[0]) });
    await b({ file: JSON.stringify(files[1]) });
    await a({ approve: true });
    await b({ approve: true });
    const pending = a({
      action: 'group-host',
      family,
      other: 1,
      code: code('offer'),
    });
    await b({ action: 'group-join', family, other: 0 });
    await b({ action: 'group-reply', other: 0, code: code('answer') });
    await pending;
    await a(
      {
        action: 'group-host',
        family,
        discovery,
        other: 2,
        code: code('offer'),
      },
      409,
    );
    assert.equal(packets.length, 8);
  },
);

test(
  'a redirect cannot move an approved visit to another destination',
  options,
  async (t) => {
    const { files, screen } = await setup(t);
    const requests = [];
    const redirect = createServer((request, response) => {
      requests.push(request.url);
      request.resume();
      if (request.url === '/v1/meet')
        response.writeHead(307, { Location: '/elsewhere' }).end();
      else response.writeHead(403).end();
    });
    redirect.listen(0, '127.0.0.1');
    await once(redirect, 'listening');
    t.after(() => {
      redirect.closeAllConnections();
      redirect.close();
    });
    const family = '127.0.0.1:' + redirect.address().port;
    const phone = await screen(0);
    await phone({
      file: JSON.stringify({ ...files[0], origin: 'https://' + family }),
    });
    await phone({ approve: true });
    await phone({ action: 'family-join', family }, 409);
    assert.deepEqual(requests, ['/v1/meet']);
  },
);

// Real offers through both native transports. Chromium provides simulated
// media and the two actual client pages, with all audio output muted.
test(
  'a Swift phone and Qt TV verify a pair, exchange audio and video, then release both devices',
  { timeout: 45000, skip: !swift || !tv },
  async (t) => {
    const {
      verifyPairMedia,
    } = require('../../../tools/home-runtime/visit-fixtures.cjs');
    const { files, screen, packets } = await setup(t);
    const phone = await screen(0);
    const television = await screen(1, true);
    await phone({ file: JSON.stringify(files[0]) });
    await phone({ approve: true });
    const observed = await verifyPairMedia(t, phone, television, () =>
      assert.equal(packets.length, 0),
    );
    t.diagnostic('VISIT_PAIR_MEDIA ' + JSON.stringify(observed));
  },
);

const relay = 'turns:relay.example:5349';
function freshPass() {
  return {
    format: 'crux-family-relay-1',
    address: relay,
    user: randomBytes(16).toString('hex'),
    credential: randomBytes(32).toString('hex'),
    expires: Math.floor(Date.now() / 1000) + 3600,
  };
}
test(
  'relay requires a separate valid pass and a single matching native prompt',
  options,
  async (t) => {
    const { files, family, screen, packets } = await setup(t);
    const phone = await screen(0);
    const file = JSON.stringify(files[0]);
    const pass = freshPass();
    for (const mutation of [
      { expires: 2 },
      { expires: pass.expires + 90 * 86400 },
      { address: 'turn:relay.example:5349' },
      { address: 'turns:relay.example:65536' },
      { credential: 'short' },
      { url: 'https://unexpected.example' },
    ]) {
      await phone({ file });
      await phone(
        { approve: true, pass: JSON.stringify({ ...pass, ...mutation }) },
        400,
      );
    }
    await phone({ file });
    await phone({ approve: true, pass: JSON.stringify(pass) });
    await phone({ action: 'family-join', family, relay }, 409);
    await phone({ file });
    await phone({ approve: true, pass: JSON.stringify(pass) });
    await phone({ grant: 'turns:different.example:5349' }, 403);
    await phone({ grant: relay });
    await phone({ grant: relay }, 403);
    await phone({ action: 'family-join', family }, 409);
    assert.equal(packets.length, 0);
  },
);

for (const listen of ['Direct', 'Address lookup', 'Family relay']) {
  test(
    'Swift accepts a signed invitation on the reviewed route only: ' + listen,
    options,
    async (t) => {
      const { files, family, discovery, screen, packets } = await setup(t);
      const pass = freshPass();
      const usingRelay = listen === 'Family relay';
      const lookup = listen === 'Address lookup';
      const route = {
        family,
        ...(usingRelay ? { relay } : lookup ? { discovery } : {}),
      };
      const caller = await screen(0, !!tv, usingRelay ? relay : '');
      const receiver = await screen(1);
      if (!tv) {
        await caller({ file: JSON.stringify(files[0]) });
        await caller({
          approve: true,
          ...(usingRelay && { pass: JSON.stringify(freshPass()) }),
        });
      }
      assert.equal((await caller({ action: 'options' })).paired, true);
      await receiver({ file: JSON.stringify(files[1]) });
      const wait = receiver({
        approve: true,
        listen,
        ...(usingRelay && { pass: JSON.stringify(pass) }),
      });
      await Promise.all([caller({ action: 'ring', ...route }), wait]);
      assert.equal(packets.length, 4);
      await receiver({ action: 'options' }, 403);
      await receiver({ grant: relay }, 403);
      await receiver({ accept: true });
      assert.deepEqual(await receiver({ action: 'options' }), {
        ...route,
        paired: true,
        ...(usingRelay
          ? { answerRelay: relay }
          : lookup
            ? { answerDiscovery: discovery }
            : { answerDirect: true }),
      });
      if (usingRelay) {
        if (!tv) await caller({ grant: relay });
        await receiver({ grant: relay });
      }
      const host = caller({
        action: 'family-host',
        ...route,
        code: code('offer'),
      });
      const offer = await receiver({ action: 'family-join', ...route });
      await receiver({ action: 'family-reply', code: code('answer') });
      const answer = await host;
      for (const reply of [offer, answer]) {
        assert.equal(reply.verifiedPair, true);
        const { sdp } = JSON.parse(
          Buffer.from(reply.code.split('.')[1], 'base64'),
        );
        assert.equal(sdp.includes('typ relay'), usingRelay);
        assert.equal(sdp.includes('typ host'), !usingRelay);
        assert.equal(sdp.includes('typ srflx'), lookup);
      }
      for (const packet of packets) {
        assert.ok(
          !packet.includes(pass.credential) && !packet.includes(pass.user),
        );
      }
    },
  );
}

test(
  'a phone can retry an empty listener timeout and decline without opening WebRTC',
  options,
  async (t) => {
    const { files, family, packets, screen } = await setup(t, 2, 800);
    const [a, b] = await Promise.all([screen(0), screen(1)]);
    await a({ file: JSON.stringify(files[0]) });
    await b({ file: JSON.stringify(files[1]) });
    await a({ approve: true });
    const waiting = b({ approve: true, listen: 'Direct' });
    for (let i = 0; i < 200 && packets.length < 2; ++i)
      await new Promise((r) => setTimeout(r, 25));
    assert.equal(packets.length, 2);
    await a({ action: 'ring', family });
    await waiting;
    await b({ leave: true });
    await b({ accept: true }, 403);
    await a({ action: 'ring', family }, 409);
    assert.equal(packets.length, 5);
    assert.ok(packets.every((p) => !p.includes('crux-visit-1')));
  },
);
