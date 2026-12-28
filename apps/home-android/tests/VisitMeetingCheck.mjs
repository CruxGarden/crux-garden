// Launched by check-meeting.py on its own disposable AVD. Only the HTTP
// transport is substituted. Run the packaged Android code against the TV
// C++ helper and family signaling service with generated identities.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  configureMeeting,
  meetingServer,
} from '../../../tools/home-runtime/visit-meeting.cjs';

import { verifyPairMedia } from '../../../tools/home-runtime/visit-fixtures.cjs';

const [tv, adb, ...launch] = process.argv.slice(2);
function code(type) {
  const sdp = [
    'v=0',
    ...['host', 'srflx', 'relay'].map(
      (kind, i) =>
        'a=candidate:' +
        i +
        ' 1 udp 111 ' +
        (i === 0 ? '192.168.1.4' : '192.31.196.10') +
        ' 54444 typ ' +
        kind,
    ),
    '',
  ].join('\r\n');
  return (
    'crux-visit-1.' +
    Buffer.from(
      JSON.stringify({ type, until: Date.now() + 60000, sdp }),
    ).toString('base64')
  );
}
const swift = process.env.CG_IOS_MEETING_CHECK;
const cases = [
  [2, 0, false],
  [2, 1, true],
  [3, 1, false],
  [2, 0, false, false, false, true],
  [3, 1, false, false, false, true],
];
if (swift) cases.push([3, 1, true, true]);
// Fresh identities for the app UI. Chromium supplies only synthetic tracks.
cases.push([2, 0, false, false, true]);
for (const [count, mobile, lookup, mixed, media, viaRelay] of cases) {
  test(
    'Android seat ' +
      (mobile + 1) +
      ' of ' +
      count +
      (lookup ? ' with incoming lookup ring' : '') +
      (viaRelay ? ' with relay' : '') +
      (mixed ? ' alongside iOS + TV' : '') +
      (media ? ' with bidirectional TV media' : ''),
    { timeout: media ? 60000 : 30000 },
    async (t) => {
      const dir = mkdtempSync(join(realpathSync(tmpdir()), 'android-visit-'));
      t.after(() => rmSync(dir, { recursive: true, force: true }));
      const server = join(dir, 'server.json'),
        dest = join(dir, 'keys');
      configureMeeting(['--create', server, 'https://family.example']);
      configureMeeting([
        count === 2 ? '--pair-tvs' : '--group-tvs',
        server,
        dest,
      ]);
      const { token } = JSON.parse(readFileSync(server, 'utf8'));
      const service = meetingServer(token, 3500);
      let packets = 0;
      service.on('request', () => packets++);
      service.listen(0, '127.0.0.1');
      await once(service, 'listening');
      t.after(() => {
        service.closeAllConnections();
        service.close();
      });
      const { port } = service.address();
      const family = '127.0.0.1:' + port;
      const discovery = 'stun:127.0.0.1:3478';
      const relay = viaRelay ? 'turns:relay.example:443' : undefined;
      const pass = viaRelay ? {
        format: 'crux-family-relay-1', address: relay,
        user: randomBytes(16).toString('hex'), credential: randomBytes(32).toString('hex'),
        expires: Math.floor(Date.now()/1000) + 900,
      } : undefined;
      const route = lookup ? { family, discovery } : viaRelay ? { family, relay } : { family };
      const prefix = count === 2 ? 'family-' : 'group-';
      const profiles = ['first', 'second', 'third']
        .slice(0, count)
        .map((label) => ({
          ...JSON.parse(readFileSync(join(dest, label, 'family.json'), 'utf8')),
          origin: 'https://' + family,
          discovery,
        }));
      const line = (bin, args, env = process.env) => {
        const p = spawn(bin, args, { env, stdio: ['pipe', 'pipe', 'inherit'] });
        t.after(() => p.kill());
        const lines = createInterface({ input: p.stdout })[
          Symbol.asyncIterator
        ]();
        return [
          (data) => p.stdin.write(data + '\n'),
          async () => {
            const row = await lines.next();
            assert.ok(!row.done, 'Visit fixture exited');
            return row.value;
          },
        ];
      };
      const phone = (listen = false) => {
        const [send, next] = line(adb, launch);
        send(JSON.stringify(profiles[mobile]));
        send(JSON.stringify({ pass, listen }));
        return async (request, corrupt = false) => {
          send(JSON.stringify(request));
          for (;;) {
            const packet = JSON.parse(await next());
            if (packet.result || packet.rejected) return packet;
            assert.ok(/^[0-9a-f]{64}$/.test(packet.room));
            if (pass) assert.ok(!JSON.stringify(packet).includes(pass.credential));
            if (corrupt) {
              // Echoing our own signed nonce cannot solicit a confirmation or SDP.
              send(packet.data);
              assert.equal(JSON.parse(await next()).rejected, true);
              return;
            }
            const response = await fetch('http://' + family + '/v1/meet', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: 'Bearer ' + token,
              },
              body: JSON.stringify(packet),
            });
            assert.equal(response.status, 200);
            send((await response.json()).data);
          }
        };
      };
      const infoFor = (profile) => ({
        ...process.env,
        CG_TV_TEST_MEETING_TOKEN: token,
        CG_TV_TEST_DISCOVERY: discovery,
        CG_TV_TEST_RELAY_ADDRESS: relay,
        CG_TV_TEST_SIGNING_KEY: profile.signingKey,
        CG_TV_TEST_GROUP_KEYS: profile.groupKeys?.join(','),
        CG_TV_TEST_PEER_KEY: profile.peerKey,
      });
      const listen = count === 2 && lookup;
      const screens = await Promise.all(
        profiles.map(async (profile, index) => {
          if (index === mobile) {
            const request = phone(listen);
            const exchange = async (data) => {
              const packet = await request(data);
              assert.ok(packet.result, data.action);
              return packet.result;
            };
            if (media) return exchange;
            // Qt must start the incoming ring before Android can read its
            // approved answer route. Defer this options read to avoid deadlock.
            if (listen) return exchange;
            const info = await exchange({ action: 'options' });
            assert.deepEqual(
              info,
              count === 2
                ? { family, discovery, paired: true, canRing: true, ...(relay && { relay }) }
                : {
                    family,
                    discovery,
                    ...(relay && { relay }),
                    groupOnly: true,
                    temporary: true,
                    groupSeat: mobile,
                  },
            );
            return exchange;
          }
          if (mixed && index === 0) {
            const [send, next] = line(swift, []);
            const ask = async (message) => {
              send(JSON.stringify(message));
              const { status, body } = JSON.parse(await next());
              assert.equal(status, 200);
              return body;
            };
            await ask({ file: JSON.stringify(profile) });
            await ask({ approve: true });
            assert.equal((await ask({ action: 'options' })).groupSeat, index);
            return ask;
          }
          const [, next] = line(tv, ['--serve', String(port)], infoFor(profile));
          const origin = 'http://' + (await next());
          assert.match(origin, /^http:\/\/127\.0\.0\.1:[0-9]+$/);
          const request = async (data) => {
            const response = await fetch(origin + '/exchange', {
              method: 'POST',
              headers: { origin, 'Content-Type': 'application/json' },
              body: JSON.stringify(data),
            });
            assert.equal(response.status, 200, data.action);
            return response.json();
          };
          if (!media)
            assert.equal((await request({ action: 'options' })).family, family);
          return request;
        }),
      );
      if (media) {
        const observations = await verifyPairMedia(t, screens[0], screens[1], () =>
          assert.equal(packets, 0),
        );
        assert.ok(packets > 0);
        t.diagnostic('VISIT_PAIR_MEDIA ' + JSON.stringify(observations));
        return;
      }
      if (listen) {
        await Promise.all([
          screens[0]({action: 'ring', ...route}),
          screens[1]({action: 'options'}).then(info => assert.deepEqual(info,
            { family, discovery, paired: true, answerDiscovery: discovery })),
        ]);
      } else if (viaRelay && count === 2) {
        const [, ring] = line(tv, ['--listen-relay', String(port)], infoFor(profiles[1]));
        await screens[0]({action: 'ring', ...route});
        assert.equal(await ring(), 'RING');
      }
      if (viaRelay) await screens[mobile]({action: 'testGrant', address: relay});
      const verify = (result, type) => {
        assert.equal(result.verifiedPair, true);
        const data = JSON.parse(
          Buffer.from(result.code.split('.')[1], 'base64'),
        );
        assert.equal(data.type, type);
        assert.deepEqual(
          data.sdp.match(/typ \w+/g),
          viaRelay ? ['typ relay'] : lookup ? ['typ host', 'typ srflx'] : ['typ host'],
        );
      };
      const edge = (other) => (count === 2 ? {} : { other });
      for (let i = 0; i < count; i++)
        for (let j = i + 1; j < count; j++) {
          const host = screens[i]({
            action: prefix + 'host',
            ...route,
            ...edge(j),
            code: code('offer'),
          });
          const offer = await screens[j]({
            action: prefix + 'join',
            ...route,
            ...edge(i),
          });
          verify(offer, 'offer');
          const reply = await screens[j]({
            action: prefix + 'reply',
            ...edge(i),
            code: code('answer'),
          });
          assert.equal(reply.verifiedPair, true);
          verify(await host, 'answer');
        }
      await screens[mobile]({ action: 'stop' });
      const start = { action: prefix + 'join', ...route, ...edge(0) };
      const expectBlocked = async (request) => {
        const ask = phone();
        await ask({ action: 'options' });
        assert.equal((await ask(request)).rejected, true);
      };
      await expectBlocked({ ...start, family: 'unapproved.invalid' });
      await expectBlocked({ ...start, discovery: 'stun:other.invalid:53' });
      await expectBlocked({ ...start, relay: 'turn:other.invalid:53' });
      await expectBlocked({ action: 'direct-status' });
      if (count === 3) await expectBlocked({ ...start, other: 2 });
      if (viaRelay) {
        await expectBlocked(start);
        await expectBlocked({action: 'testGrant', address: 'turns:wrong.example:443'});
        return;
      }
      const tamper = phone();
      await tamper({ action: 'options' });
      await tamper(start, true);
    },
  );
}
