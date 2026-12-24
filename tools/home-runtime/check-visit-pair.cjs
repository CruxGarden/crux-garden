// Test-only Qt builds. No launch credential in arguments, logs or files.
'use strict';
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const { createInterface } = require('node:readline');
const { setTimeout: delay } = require('node:timers/promises');
const { meetingServer } = require('./visit-meeting.cjs');
const {
  visitBrowser,
  limitRequests,
  closeVisitBrowser,
} = require('./visit-fixtures.cjs');
const { visitPair } = require('./visit-pair-browser.cjs');

function check(value) {
  if (!value) throw Error('Unexpected visit state');
}
async function within(promise, ms) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Timed out')), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
function native(binary) {
  const child = spawn(
    binary,
    [
      '--check-home-navigation',
      '--check-companions',
      '--ai-off',
      '--silent',
      '--check-visit-pair',
    ],
    {
      stdio: ['ignore', 'ignore', 'ignore', 'pipe'],
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        TMPDIR: process.env.TMPDIR,
        QT_QPA_PLATFORM: 'offscreen',
        QT_QUICK_BACKEND: 'software',
        QT_QPA_PLATFORM_PLUGIN_PATH: process.env.QT_QPA_PLATFORM_PLUGIN_PATH,
        QML_IMPORT_PATH: process.env.QML_IMPORT_PATH,
      },
    },
  );
  const pipe = child.stdio[3];
  const exited = once(child, 'exit').then(
    ([result]) => result,
    () => -1,
  );
  const reader = createInterface({ input: pipe });
  pipe.on('error', () => reader.close());
  reader.on('error', () => reader.close());
  const lines = reader[Symbol.asyncIterator]();
  const state = { phase: 'launch' };
  async function read(ms) {
    const { done, value } = await within(lines.next(), ms);
    check(!done && value.length < 512);
    return value;
  }
  async function command(action) {
    check(!pipe.destroyed);
    pipe.write(action + '\n');
    return JSON.parse(await read(10000));
  }
  async function until(stage) {
    for (let i = 0; i < 160; i++) {
      const view = await command('state');
      if (!stage || view.stage === stage) return view;
      await delay(60);
    }
    throw Error('Missing remote state');
  }
  async function remote(action, expected) {
    state.phase = action;
    let view = await until(expected);
    if (action === 'state') return view;
    if (action === 'open') {
      check(view.shelf && !view.opened);
      view = await command('open');
      check(view.opened && view.focus === 'visitStatus');
      return view;
    }
    check(view.opened);
    if (action === 'back') {
      view = await command('back');
      check(!view.opened && view.shelf);
      return view;
    }
    const name = {
      ring: 'Ring',
      ask: 'Ask',
      declineCall: 'DeclineCall',
      requestAudio: 'RequestAudio',
      requestVideo: 'RequestVideo',
      mute: 'Mute',
      audio: 'Audio',
      end: 'End',
    }[action];
    check(name);
    for (let i = 0; i < 5; i++) {
      view = await command('down');
      check(view.stage === expected);
      if (view.focus !== 'visit' + name) continue;
      const result = await command('ok');
      if (action === 'mute')
        return until(expected === 'liveVideo' ? 'mutedVideo' : 'muted');
      if (action === 'audio')
        return until(expected === 'mutedVideo' ? 'muted' : 'live');
      return result;
    }
    throw Error('Missing remote action');
  }
  async function connect(browser, meeting, errors) {
    const url = new URL(await read(60000));
    check(
      url.origin === 'http://127.0.0.1:' + url.port &&
        url.pathname === '/' &&
        !url.search &&
        !url.username &&
        !url.password &&
        /^#visit:[0-9a-f]{64}$/.test(url.hash),
    );
    state.phase = 'browser';
    const page = await browser.newPage({
      permissions: ['camera', 'microphone', 'local-network-access'],
      reducedMotion: 'reduce',
      deviceScaleFactor: 0.35,
      serviceWorkers: 'block',
    });
    page.setDefaultTimeout(11000);
    page.on('pageerror', () => errors.push('page'));
    await limitRequests(page, url.origin, false, errors);
    await page.addInitScript(() => {
      // Count even a camera requested and immediately detached on an
      // audio-only answer. The sender list alone could miss that.
      const devices = navigator.mediaDevices;
      const capture = devices.getUserMedia.bind(devices);
      window.captures = [];
      window.tracks = [];
      devices.getUserMedia = async (constraints) => {
        window.captures.push([!!constraints.audio, !!constraints.video]);
        const stream = await capture(constraints);
        window.tracks.push(...stream.getTracks());
        return stream;
      };
      window.RTCPeerConnection = class extends RTCPeerConnection {
        constructor(config) {
          super(config);
          window.pc = this;
        }
      };
    });
    await page.goto(url.href);
    await page.locator('dialog.visit[open]').waitFor();
    const api = async (input) => {
      const response = await fetch(url.origin + '/api/visit-contacts', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
        headers: {
          Authorization: 'Bearer ' + url.hash.slice(7),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(input),
      });
      check(response.ok);
      return response.json();
    };
    state.phase = 'contacts';
    return { page, remote, api, meeting, origin: url.origin };
  }
  async function close() {
    try {
      if (!pipe.destroyed) pipe.end('quit\n');
      return await within(exited, 5000);
    } catch {
      child.kill('SIGKILL');
      return -1;
    } finally {
      reader.close();
      pipe.destroy();
    }
  }
  return { connect, close, state };
}
async function run(binary) {
  check(binary && process.env.CRUX_OS_SESSION === undefined);
  const token = randomBytes(32).toString('base64url');
  const server = meetingServer(token);
  const errors = [],
    clients = [];
  let browser, result;
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const meeting = {
      origin: 'http://127.0.0.1:' + server.address().port,
      token,
    };
    browser = await visitBrowser();
    for (let i = 0; i < 2; i++) clients.push(native(binary));
    const [a, b] = await Promise.all(
      clients.map((c) => c.connect(browser, meeting, errors)),
    );
    check(a.origin !== b.origin);
    result = await visitPair(a, b);
    check(result.calls === 3 && !errors.length);
  } finally {
    server.closeAllConnections();
    server.close();
    try {
      if (browser) await closeVisitBrowser(browser);
    } finally {
      const codes = await Promise.all(clients.map((c) => c.close()));
      console.log(
        'Personal Qt pair:',
        clients.map((c, i) => c.state.phase + '/' + codes[i]).join(', '),
      );
      if (codes.some((code) => code !== 0)) process.exitCode = 1;
    }
  }
  if (!process.exitCode) console.log('HOME_PAIR ' + JSON.stringify(result));
}
run(process.argv[2]).catch((error) => {
  // Browser diagnostics can contain owner URLs and comparison codes.
  const safe = (error.stack || '').match(
    /(?:check-visit-pair|visit-pair-browser)\.cjs:\d+:\d+/g,
  );
  console.error(
    'Two-Home check failed',
    safe?.join(' ') || 'launch or teardown',
  );
  process.exitCode = 1;
});
