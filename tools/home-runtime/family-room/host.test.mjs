import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { RoomServiceClient } from 'livekit-server-sdk';
import { startHost } from './host.mjs';

function service(host, credentials = host) {
  return new RoomServiceClient(
    host.url.replace('ws:', 'http:'),
    credentials.apiKey,
    credentials.secret,
  );
}

test('host needs an explicitly supplied executable', async () => {
  await assert.rejects(startHost({ binary: '' }), /LIVEKIT_SERVER/);
  await assert.rejects(
    startHost({ binary: 'livekit-server' }),
    /LIVEKIT_SERVER/,
  );
  await assert.rejects(startHost({ binary: '/dev/null' }), /did not start/);
});

test(
  'two isolated hosts reject each other’s credentials and report independent shutdown',
  { skip: !process.env.LIVEKIT_SERVER, timeout: 25_000 },
  async (t) => {
    const first = await startHost();
    t.after(first.stop);
    const second = await startHost();
    t.after(second.stop);
    assert.notEqual(first.url, second.url);
    assert.notEqual(first.mediaPort, second.mediaPort);
    for (const host of [first, second]) {
      assert.match(host.url, /^ws:\/\/127\.0\.0\.1:\d+$/);
      assert.deepEqual(await service(host).listRooms(), []);
      if (process.platform === 'darwin') {
        // Confirm the real UDP mux and HTTP sockets bind only to loopback.
        const endpoints = execFileSync(
          '/usr/sbin/lsof',
          ['-anP', '-i', '-p', String(host.pid), '-Fn'],
          { encoding: 'utf8' },
        )
          .split('\n')
          .filter((line) => line.startsWith('n'))
          .map((line) => line.slice(1).split('->')[0]);
        assert.deepEqual(
          new Set(endpoints),
          new Set([new URL(host.url).host, '127.0.0.1:' + host.mediaPort]),
        );
      }
    }
    await assert.rejects(service(first, second).listRooms(), (err) =>
      [401, 403].includes(err.status),
    );
    process.kill(first.pid, 'SIGKILL');
    await first.closed;
    await first.stop();
    assert.deepEqual(await service(second).listRooms(), []);
    await second.stop();
    await second.closed;
  },
);
