const assert = require('node:assert/strict');
const {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { createForwarder, LocalRooms } = require('./visit-forwarder.cjs');

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'cg-forwarder-check-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function signal() {
  return new AbortController().signal;
}

test('an explicit executable is required even with a trial server in the environment', async (t) => {
  const dir = scratch(t);
  const missing = join(dir, 'not-installed');
  for (const binary of [undefined, '', 'livekit-server', dir, missing, null]) {
    const service = createForwarder(binary);
    assert.equal(service.configured, false);
    assert.equal(await service.check(signal()), false);
    await service.close();
  }
  const disappearing = join(dir, 'removed');
  writeFileSync(disappearing, '', { mode: 0o700 });
  const service = createForwarder(disappearing);
  rmSync(disappearing);
  assert.equal(await service.check(signal()), false);
  await service.close();
});

for (const action of ['abort', 'close']) {
  test(
    action +
      ' interrupts startup, reaps the child and removes its private config',
    {
      skip: process.platform === 'win32',
      timeout: 8000,
    },
    async (t) => {
      const dir = scratch(t);
      const binary = join(dir, 'waiting-server');
      const marker = join(dir, 'started');
      // macOS packages Node inside "Crux Garden Home.app". A shebang
      // cannot carry that interpreter path, even if we add quotes.
      const quote = (value) => "'" + value.replaceAll("'", "'\\''") + "'";
      const fixture = join(dir, 'waiting-server.cjs');
      writeFileSync(
        binary,
        '#!/bin/sh\nexec ' +
          quote(process.execPath) +
          ' ' +
          quote(fixture) +
          ' "$@"\n',
        { mode: 0o700 },
      );
      writeFileSync(
        fixture,
        'const fs=require("node:fs");\n' +
          'const config=process.argv[3];\n' +
          'const options=JSON.parse(fs.readFileSync(config));\n' +
          'fs.writeFileSync(' +
          JSON.stringify(marker) +
          ',JSON.stringify({pid:process.pid,config,private:(fs.statSync(config).mode&0o077)===0,bind:options.bind_addresses,external:options.rtc.use_external_ip,inherited:Boolean(process.env.LIVEKIT_SERVER)}));\n' +
          'setInterval(()=>{},1000);\n',
        { mode: 0o700 },
      );
      const service = createForwarder(binary);
      t.after(() => service.close());
      const controller = new AbortController();
      assert.equal(await service.check(AbortSignal.abort()), false);
      const checking = service.check(controller.signal);
      assert.equal(await service.check(signal()), false);
      const until = performance.now() + 4000;
      while (!existsSync(marker) && performance.now() < until) await delay(10);
      assert.ok(existsSync(marker));
      const { pid, config, ...settings } = JSON.parse(
        readFileSync(marker, 'utf8'),
      );
      assert.deepEqual(settings, {
        private: true,
        bind: ['127.0.0.1'],
        external: false,
        inherited: false,
      });
      if (action === 'abort') controller.abort();
      else await service.close();
      assert.equal(await checking, false);
      assert.equal(existsSync(config), false);
      assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
      await service.close();
      assert.equal(await service.check(signal()), false);
    },
  );
}

test(
  'real local server proves one empty room, rejects a changed identity and can restart',
  {
    skip: !process.env.LIVEKIT_SERVER,
    timeout: 30000,
  },
  async (t) => {
    const service = createForwarder(process.env.LIVEKIT_SERVER);
    t.after(() => service.close());
    assert.equal(service.configured, true);
    const events = [];
    const names = new Set();
    let mismatch = true;
    const list = LocalRooms.prototype.listRooms;
    t.mock.method(LocalRooms.prototype, 'listRooms', async function (...args) {
      const rooms = await list.apply(this, args);
      events.push(rooms.length);
      if (rooms.length === 1) {
        names.add(rooms[0].name);
        if (mismatch) return [{ ...rooms[0], sid: 'changed' }];
      }
      return rooms;
    });
    const exits = process.listenerCount('exit');
    assert.equal(await service.check(signal()), false);
    assert.deepEqual(events, [1]);
    assert.equal(process.listenerCount('exit'), exits);
    mismatch = false;
    assert.equal(await service.check(signal()), true);
    assert.deepEqual(events, [1, 1, 0]);
    assert.equal(names.size, 2);
    assert.equal(process.listenerCount('exit'), exits);
    await service.close();
    assert.equal(await service.check(signal()), false);
  },
);

test(
  'aborting a pending room RPC stops the server and suppresses later requests',
  {
    skip: !process.env.LIVEKIT_SERVER,
    timeout: 10000,
  },
  async (t) => {
    const service = createForwarder(process.env.LIVEKIT_SERVER);
    t.after(() => service.close());
    const controller = new AbortController();
    const waiting = Promise.withResolvers();
    const response = Promise.withResolvers();
    let listed = false;
    t.mock.method(LocalRooms.prototype, 'createRoom', async ({ name }) => {
      waiting.resolve(name);
      return response.promise;
    });
    t.mock.method(LocalRooms.prototype, 'listRooms', async () => {
      listed = true;
      return [];
    });
    const exits = process.listenerCount('exit');
    const result = service.check(controller.signal);
    const name = await waiting.promise;
    controller.abort();
    assert.equal(await result, false);
    assert.equal(process.listenerCount('exit'), exits);
    response.resolve({ name, sid: 'late', numParticipants: 0 });
    await delay(0);
    assert.equal(listed, false);
  },
);

test(
  'the installed jitless owner checks a private room using only its own startup path',
  {
    skip: !process.env.HOME_RUNTIME || !process.env.LIVEKIT_SERVER,
    timeout: 30000,
  },
  async (t) => {
    // The shared endpoint is already running. Keep the credentials outside
    // the disposable Garden and override inherited settings for both checks.
    const serviceFile = join(scratch(t), 'call.json');
    const secondServiceFile = join(scratch(t), 'second.json');
    const secondUrl = 'wss://second.example.org';
    let service;
    if (process.getuid) {
      const { startHost } = await import('./family-room/host.mjs');
      service = await startHost();
      const { url, apiKey, secret } = service;
      writeFileSync(serviceFile, JSON.stringify({ url, apiKey, secret }), {
        mode: 0o600,
      });
      writeFileSync(secondServiceFile, JSON.stringify({ url: secondUrl }), {
        mode: 0o600,
      });
      t.after(service.stop);
    }
    const dir = mkdtempSync(join(tmpdir(), 'cg-forwarder-owner-'));
    const child = require('node:child_process').spawn(
      process.execPath,
      [
        '--jitless',
        join(process.env.HOME_RUNTIME, 'home.cjs'),
        dir,
        'off',
        'home',
      ],
      {
        env: {
          ...process.env,
          CRUX_HOME_LIVEKIT_SERVER: process.env.LIVEKIT_SERVER,
          CRUX_HOME_CALL_SERVICE_FILE: serviceFile,
          CRUX_HOME_SECOND_CALL_SERVICE_FILE: secondServiceFile,
          LIVEKIT_SERVER: '',
          HOME: dir,
        },
        stdio: ['pipe', 'pipe', 'ignore'],
      },
    );
    const closed = require('node:events').once(child, 'close');
    t.after(async () => {
      child.stdin.end();
      const kill = setTimeout(() => child.kill('SIGKILL'), 4000);
      try {
        assert.equal((await closed)[0], 0);
      } finally {
        clearTimeout(kill);
        rmSync(dir, { recursive: true, force: true });
      }
    });
    const lines = require('node:readline').createInterface({
      input: child.stdout,
    });
    const {
      post,
    } = require('../../apps/home-desktop/garden-view/visit-transport.cjs');
    for await (const line of lines) {
      const { web } = JSON.parse(line);
      if (!web) continue;
      const url = new URL(web);
      const check = async (body, path = '/api/visit-forwarder') => {
        const response = await post(url.origin + path, {
          token: url.hash.slice(1),
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(15000),
        });
        assert.equal(response.statusCode, 200);
        let text = '';
        for await (const part of response) text += part;
        return JSON.parse(text);
      };
      assert.deepEqual(await check({ op: 'status' }), { configured: true });
      assert.deepEqual(await check({ op: 'check', approved: true }), {
        passed: true,
      });
      if (service) {
        const room = (body) => check(body, '/api/visit-service');
        assert.deepEqual(await room({ op: 'status' }), {
          url: service.url,
          canHost: true,
        });
        assert.deepEqual(await room({ op: 'status', alternate: true }), {
          url: secondUrl,
          canHost: false,
        });
        const id = require('node:crypto').randomUUID();
        const result = await room({ op: 'start', approved: true, id, size: 3 });
        assert.equal(result.tickets?.length, 3);
        assert.deepEqual(await room({ op: 'verify', id }), { passed: false });
        assert.deepEqual(await room({ op: 'stop', id }), { stopped: true });
        assert.equal(
          (await new LocalRooms(service, AbortSignal.timeout(3000)).listRooms())
            .length,
          0,
        );
      }
      return;
    }
    assert.fail('No private Home session');
  },
);
