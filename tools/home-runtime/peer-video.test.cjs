// Opt-in, isolated, no user media or external services. The browser file
// pickers use a real disk-backed handle inside its disposable profile.
const { spawn, execFileSync } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { createHash } = require('node:crypto');
const { chromium } = require('playwright');
const { limitRequests } = require('./visit-fixtures.cjs');

// This relay is a disposable child. Terminate it mid-stream without a
// protocol-level cancellation. Each new visit gets a fresh pair of passes.
async function startRelay(dir, binary) {
  const { once } = require('node:events');
  const grants = join(dir, 'grants');
  fs.mkdirSync(grants, { mode: 0o700 });
  const child = spawn(binary, ['--listen', '127.0.0.1:0', '--grants', grants], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const ended = once(child, 'exit');
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await ended;
  };
  try {
    const line = await Promise.race([
      require('node:readline')
        .createInterface({ input: child.stdout })
        [Symbol.asyncIterator]()
        .next(),
      ended.then(() => {
        throw Error('Test relay exited early');
      }),
    ]);
    assert.match(line.value, /^ready 127\.0\.0\.1:\d+$/);
    for (const side of ['a', 'b']) {
      execFileSync(
        process.execPath,
        [
          join(__dirname, 'family-pass.cjs'),
          'issue-family',
          grants,
          'turn:' + line.value.split(' ')[1] + '?transport=tcp',
          join(dir, side + '.family-relay'),
        ],
        { stdio: 'ignore' },
      );
    }
    return stop;
  } catch (e) {
    await stop();
    throw e;
  }
}

const GiB = 1024 ** 3;
const batch = 256 * 1024;
async function hash(file, size) {
  const digest = createHash('sha256');
  for await (const chunk of fs.createReadStream(file, { end: size - 1 }))
    digest.update(chunk);
  return digest.digest('hex');
}

for (const route of ['direct', 'relay']) {
  test(
    'two Homes continue a video after losing the ' + route + ' connection',
    {
      skip:
        process.env.CG_VISIT_VIDEO !== route &&
        process.env.CG_VISIT_VIDEO !== 'both',
      timeout: 2400000,
    },
    async (t) => {
      const relay = route === 'relay';
      const { bavail, bsize } = fs.statfsSync(tmpdir());
      assert.ok(
        bavail * bsize >= (relay ? 10 : 20) * GiB,
        'Insufficient free space for the video test',
      );
      const { startHome } = require(join(process.env.HOME_RUNTIME, 'home.cjs'));
      const root = fs.mkdtempSync(join(tmpdir(), 'visit-video-'));
      const homes = [],
        errors = [];
      const receiver = join(root, 'receiver');
      t.after(async () => {
        try {
          await Promise.all(homes.map((home) => home.close()));
        } finally {
          fs.rmSync(root, { force: true, recursive: true });
        }
      });
      // Two distinct video containers. Generate the source locally so this
      // exercise never opens anyone's camera, microphone, library or account.
      const video = join(root, relay ? 'picnic.mp4' : 'trip.mov');
      const flags = relay
        ? [
            '-t',
            '150',
            '-vcodec',
            'libx264',
            '-threads',
            '4',
            '-preset',
            'ultrafast',
            '-b:v',
            '128M',
            '-minrate',
            '128M',
            '-maxrate',
            '128M',
            '-bufsize',
            '128M',
            '-x264-params',
            'nal-hrd=cbr',
          ]
        : [
            '-frames:v',
            '1417',
            '-vcodec',
            'rawvideo',
            '-pix_fmt',
            'uyvy422',
            '-threads',
            '2',
          ];
      execFileSync('ffmpeg', [
        '-nostdin',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=1920x1080:rate=30',
        '-an',
        ...flags,
        video,
      ]);
      const size = fs.statSync(video).size;
      assert.ok(size > (relay ? 2 : 5) * GiB);
      const binary = join(root, 'relay');
      if (relay)
        execFileSync(
          'go',
          ['build', '-mod=readonly', '-o', binary, './cmd/family-relay'],
          { cwd: join(__dirname, 'visit-relay') },
        );
      for (const id of ['a', 'b']) {
        const dir = join(root, id);
        fs.mkdirSync(dir, { mode: 0o700 });
        homes.push(await startHome(process.env.HOME_RUNTIME, dir));
      }
      const button = (p, name) =>
        p.getByRole('dialog').getByRole('button', { name, exact: true });
      const click = (p, name) => button(p, name).click();
      async function transfer(prior, stop) {
        const passDir = relay && fs.mkdtempSync(join(root, 'passes-'));
        const down = relay ? await startRelay(passDir, binary) : null;
        const contexts = [];
        try {
          const pages = [];
          for (const [i, home] of homes.entries()) {
            const ctx = await chromium.launchPersistentContext(
              i ? receiver : join(root, 'sender'),
              {
                headless: true,
                args: ['--disable-features=WebRtcHideLocalIpsWithMdns'],
                permissions: ['local-network-access'],
                reducedMotion: 'reduce',
                deviceScaleFactor: 0.35,
              },
            );
            contexts.push(ctx);
            const p = ctx.pages()[0];
            pages.push(p);
            p.setDefaultTimeout(20000);
            p.on('pageerror', (e) => errors.push(e.name));
            const url = new URL(home.url);
            await limitRequests(p, url.origin, false, errors);
            await p.addInitScript((relayOnly) => {
              window.payload = 0;
              window.RTCPeerConnection = class extends RTCPeerConnection {
                // Both peers are on one Mac. As in peer-visit, simulate
                // unreachable direct paths and verify the chosen ICE pair.
                setRemoteDescription(desc) {
                  if (!relayOnly) return super.setRemoteDescription(desc);
                  const sdp = desc.sdp
                    .split('\r\n')
                    .filter(
                      (line) =>
                        !line.startsWith('a=candidate:') ||
                        line.includes(' typ relay'),
                    )
                    .join('\r\n');
                  if (!sdp.includes(' typ relay'))
                    throw Error('No relay candidates');
                  return super.setRemoteDescription({ ...desc, sdp });
                }
                createDataChannel(label, options) {
                  const channel = super.createDataChannel(label, options);
                  if (label === 'files') {
                    window.link = this;
                    channel.addEventListener('message', (e) => {
                      if (typeof e.data !== 'string')
                        window.payload += e.data.byteLength;
                    });
                  }
                  return channel;
                }
              };
            }, !!relay);
            await p.goto(home.url.replace('#', '#visit:'));
            await p
              .getByRole('dialog', { name: 'Visit another Garden' })
              .waitFor();
            if (relay) {
              await click(p, 'Use a family pass');
              await p
                .getByLabel('Family connection pass')
                .setInputFiles(
                  join(passDir, (i ? 'b' : 'a') + '.family-relay'),
                );
              await click(p, 'Use for this visit');
              await p.getByText(/Family connection ready/).waitFor();
            }
          }
          const [a, b] = pages;
          await click(a, 'Create invitation');
          await b
            .getByPlaceholder('Paste invitation')
            .fill(await a.getByLabel('Your invitation').inputValue());
          await click(b, 'Join visit');
          await a
            .getByPlaceholder('Paste reply')
            .fill(await b.getByLabel('Your reply').inputValue());
          await click(a, 'Connect');
          const [one, two] = await Promise.all(
            pages.map((p) =>
              p.locator('dialog.visit .visit-number').innerText(),
            ),
          );
          assert.ok(
            /^\d{4} \d{4}$/.test(one) && one === two,
            'Comparison mismatch',
          );
          for (const p of pages) await click(p, 'Numbers match');
          for (const p of pages)
            await p
              .getByText(relay ? 'Connected · Via relay' : 'Connected · Direct')
              .waitFor();
          for (const page of pages) {
            const path = await page.evaluate(async () => {
              const stats = await window.link.getStats();
              const transport = [...stats.values()].find(
                (row) => row.type === 'transport',
              );
              const pair = stats.get(transport.selectedCandidatePairId);
              return [
                stats.get(pair.localCandidateId).candidateType,
                stats.get(pair.remoteCandidateId).candidateType,
              ];
            });
            assert.deepEqual(
              path,
              relay ? ['relay', 'relay'] : ['host', 'host'],
            );
          }
          await b.evaluate(async () => {
            const root = await navigator.storage.getDirectory();
            window.target = await root.getFileHandle('video.part', {
              create: true,
            });
            window.showSaveFilePicker = async () => target;
            window.showOpenFilePicker = async () => [target];
          });
          const saved = () =>
            b.evaluate(async () => (await target.getFile()).size);
          assert.equal(await saved(), prior);
          await a.getByLabel('Send file', { exact: true }).setInputFiles(video);
          await a.getByRole('button', { name: 'Offer 1 file', exact: true }).click();
          await b.getByText('Keep progress if disconnected').click();
          assert.equal(await b.evaluate(() => window.payload), 0);
          await click(b, prior ? 'Continue from disk' : 'Save with recovery');
          const began = Date.now();
          const status = async () =>
            b.evaluate(() => [window.payload, window.link.connectionState]);
          let last = 0,
            stamp = began;
          for (;;) {
            const [count, state] = await status();
            if (count !== last) {
              last = count;
              stamp = Date.now();
            }
            if (count + prior >= stop) break;
            assert.equal(state, 'connected');
            if (Date.now() - stamp > (prior && !count ? 900000 : 60000))
              throw Error('No progress at ' + (prior + count));
            await new Promise((r) => setTimeout(r, 250));
          }
          if (stop < size) {
            if (down) await down();
            else await a.evaluate(() => window.link.close());
            await b.waitForFunction(
              () =>
                ['closed', 'disconnected', 'failed'].includes(
                  window.link.connectionState,
                ),
              null,
              { timeout: 60000 },
            );
            await b.waitForFunction(
              async (prior) => (await target.getFile()).size > prior,
              prior,
              { timeout: 60000 },
            );
            await b.getByText(/Ask for the same file again/).waitFor();
          } else {
            await a.getByText('File delivered.').waitFor();
            await b.getByText(/Saved to disk/).waitFor();
          }
          const [received] = await status();
          const stored = await saved();
          console.log(
            JSON.stringify({
              prior,
              received,
              stored,
              seconds: (Date.now() - began) / 1000,
            }),
          );
          if (stop < size) {
            assert.ok(stored > prior && stored < size && stored % batch === 0);
            assert.ok(
              prior + received - stored >= 0 &&
                prior + received - stored <= 1024 * 1024,
            );
          } else {
            assert.equal(received, size - prior);
            assert.equal(stored, size);
          }
          return stored;
        } finally {
          try {
            await Promise.all(contexts.map((ctx) => ctx.close()));
          } finally {
            await down?.();
          }
        }
      }
      let prior = 0;
      for (const stop of relay ? [GiB, size] : [GiB, 4 * GiB, size]) {
        prior = await transfer(prior, stop);
        // Both browser processes have exited. Read the committed OPFS file
        // directly from the isolated Chromium profile in bounded chunks.
        const store = join(receiver, 'Default', 'File System');
        const matches = fs
          .readdirSync(store, { recursive: true })
          .map((path) => join(store, path))
          .filter(
            (file) =>
              fs.lstatSync(file).isFile() && fs.statSync(file).size === prior,
          );
        assert.equal(matches.length, 1);
        const actual = await hash(matches[0], prior);
        assert.equal(actual, await hash(video, prior));
        console.log('Verified', prior, actual);
      }
      assert.equal(prior, size);
      assert.deepEqual(errors, []);
    },
  );
}
