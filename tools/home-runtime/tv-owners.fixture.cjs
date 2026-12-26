// Test-only. Launch isolated Home runtime processes, retaining TLS checks.
// Redirect only the pinned TV service to the test's loopback port.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');

module.exports = function ownerFixture(
  root,
  cert,
  owners,
  portFor,
  servername = 'tv.test',
) {
  const preload = join(root, 'local-only.cjs');
  fs.writeFileSync(
    preload,
    `
 const https=require('node:https'), original=https.request;
 https.request=(url,options,receive)=>{
  if (url!=='https://connect.crux.garden/v1/tv') throw Error('Unexpected TV service');
  return original('https://127.0.0.1:'+process.env.TEST_PORT+'/v1/tv',
  {...options,servername:process.env.TEST_SERVER,rejectUnauthorized:true},receive);
 };
 `,
  );
  return function owner(name) {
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
          TEST_PORT: String(portFor(name)),
          TEST_SERVER: servername,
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
      // In the Qt walkthrough the remote supplies the entire action,
      // including the attempt ID. Never synthesize a missing field here.
      sendRemote(tvGardens) {
        child.stdin.write(JSON.stringify({ tvGardens }) + '\n');
      },
      async followRemote(receive) {
        for await (const line of input) {
          const { tvGardens } = JSON.parse(line);
          if (tvGardens) receive(tvGardens);
        }
      },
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
  };
};
