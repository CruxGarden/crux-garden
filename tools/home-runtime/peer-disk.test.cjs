const assert = require('node:assert/strict');
const test = require('node:test');
const { resolve } = require('node:path');
const { buildSync } = require('esbuild');
const { chromium } = require('playwright');

// Opt in with CG_VISIT_LARGE_FILE=1. Use real WebRTC and a disposable
// Chromium profile. Only the native picker is replaced by a private handle.
// No Home profile, signaling, remote requests or real files.
const script = buildSync({
  stdin: {
    loader: 'jsx',
    resolveDir: resolve(__dirname, '../../apps/home-web/src'),
    contents: `
      import { createRoot } from 'react-dom/client';
      import { PeerFiles } from './PeerFiles';
      const root = createRoot(document.body);
      window.pc = new RTCPeerConnection({iceServers:[]});
      window.channel = pc.createDataChannel('files',{id:2,negotiated:true});
      root.render(<PeerFiles channel={window.channel}/>);
    `,
  },
  bundle: true,
  jsx: 'automatic',
  write: false,
}).outputFiles[0].text;

const fs = require('node:fs');
test(
  'real WebRTC transfer to a synthetic private disk choice',
  { timeout: 1020000, skip: process.env.CG_VISIT_LARGE_FILE !== '1' },
  async (t) => {
    const temp = require('node:os').tmpdir();
    const { bavail, bsize } = fs.statfsSync(temp);
    if (bavail * bsize < 12 * 1024 ** 3)
      return t.skip('Needs 12 GiB free for test files');
    const dir = fs.mkdtempSync(resolve(temp, 'visit-disk-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = dir + '/synthetic.bin',
      size = 4 * 1024 ** 3 + 7;
    const fd = fs.openSync(file, 'wx');

    const spots = [
      0,
      134217727,
      2147483647,
      2147483648,
      4294967295,
      4294967296,
      size - 1,
    ];
    try {
      fs.ftruncateSync(fd, size);
      spots.forEach((offset, i) =>
        fs.writeSync(fd, Buffer.from([121 + i]), 0, 1, offset),
      );
    } finally {
      fs.closeSync(fd);
    }
    const browser = await chromium.launchPersistentContext('', {
      headless: true,
      args: ['--disable-features=WebRtcHideLocalIpsWithMdns'],
    });
    t.after(() => browser.close());
    const [a, b] = await Promise.all(
      ['a', 'b'].map(async (label) => {
        const p = await browser.newPage();
        await p.route('**/*', (r) =>
          r.request().url() === 'http://localhost/' + label
            ? r.fulfill({ contentType: 'text/html', body: '<body></body>' })
            : r.abort(),
        );
        await p.goto('http://localhost/' + label);
        await p.addScriptTag({ content: script });
        return p;
      }),
    );
    const setup = async (p, sdp) =>
      p.evaluate(async (sdp) => {
        if (sdp) await pc.setRemoteDescription(sdp);
        await pc.setLocalDescription();
        if (pc.iceGatheringState !== 'complete')
          await new Promise(
            (r) =>
              (pc.onicegatheringstatechange = () => {
                if (pc.iceGatheringState === 'complete') r();
              }),
          );
        return pc.localDescription.toJSON();
      }, sdp);
    const answer = await setup(b, await setup(a));
    await a.evaluate((answer) => pc.setRemoteDescription(answer), answer);
    await b.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      window.target = await root.getFileHandle('receiver.bin', {
        create: true,
      });
      window.showSaveFilePicker = async () => target;
    });
    for (const p of [a, b])
      await p.waitForFunction(() => channel.readyState === 'open');
    await a.getByLabel('Send file').setInputFiles(file);
    await b.getByText('Save directly to disk').click();

    await a.waitForFunction(
      () =>
        /File delivered|cancelled|timed out|Couldn’t/.test(
          document.body.innerText,
        ),
      null,
      { timeout: 990000 },
    );
    assert.match(await a.locator('body').innerText(), /File delivered/);
    const got = await b.evaluate(async (spots) => {
      const f = await target.getFile();
      const result = [
        f.size,
        ...(await Promise.all(
          spots.map(
            async (pos) =>
              new Uint8Array(await f.slice(pos, pos + 1).arrayBuffer())[0],
          ),
        )),
      ];
      await (
        await navigator.storage.getDirectory()
      ).removeEntry('receiver.bin');
      return result;
    }, spots);
    assert.deepEqual(got, [size, ...spots.map((_, i) => 121 + i)]);
  },
);

test(
  'a personal visit saves and streams an original beyond the batch budget',
  {
    timeout: 620000,
    skip: process.env.CG_VISIT_LARGE_FILE !== '1' || !process.env.HOME_RUNTIME,
  },
  async (t) => {
    const temp = require('node:os').tmpdir();
    const { bavail, bsize } = fs.statfsSync(temp);
    if (bavail * bsize < 18 * 1024 ** 3)
      return t.skip('Needs 18 GiB free for temporary copies');
    const { startHome } = require(
      resolve(process.env.HOME_RUNTIME, 'home.cjs'),
    );
    const dir = fs.mkdtempSync(resolve(temp, 'visit-original-'));
    let home;
    t.after(async () => {
      await home?.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });
    home = await startHome(process.env.HOME_RUNTIME, dir);
    const url = new URL(home.url);
    const headers = {
      Authorization: 'Bearer ' + url.hash.slice(1),
      'Content-Type': 'application/json',
    };
    const { items, revision } = await (
      await fetch(url.origin + '/api/files', { headers })
    ).json();
    // Stream the request too. In Node a fetch body built from an async
    // iterable can retain every outgoing chunk for the lifetime of the request.
    const name = 'large-test.bin';
    const size = 4 * 1024 ** 3 + 7;
    const head = Buffer.from(
      JSON.stringify({
        id: items[0].id,
        revision,
        files: [{ path: name, size }],
      }) + '\n',
    );
    const { createHash } = require('node:crypto');
    const expected = createHash('sha256');
    async function* payload() {
      yield head;
      for (let n = 0; n < size; n += 1024 ** 2) {
        const bytes = Buffer.alloc(
          Math.min(1024 ** 2, size - n),
          Math.floor(n / 1024 ** 2) % 251,
        );
        expected.update(bytes);
        yield bytes;
      }
    }
    const saved = await new Promise((resolve, reject) => {
      const req = require('node:http').request(
        url.origin + '/api/drop',
        {
          method: 'POST',
          headers: {
            ...headers,
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(head.length + size),
            'X-Garden-Visit': 'single',
          },
        },
        (res) => {
          res.resume();
          resolve({ status: res.statusCode });
        },
      );
      require('node:stream/promises').pipeline(payload(), req).catch(reject);
    });
    assert.equal(saved.status, 201);
    const state = await home.request({ op: 'read' });
    const row = state.rows.find((x) => x.title === name);
    assert.equal(row.size, size);
    const selection = { id: row.id, revision: state.revision, name, size };
    const post = (data) =>
      fetch(url.origin + '/api/visit-file', {
        method: 'POST',
        headers,
        body: JSON.stringify({ ...selection, ...data }),
      });
    const ready = await post({ op: 'prepare' });
    assert.equal(ready.status, 200);
    const { ticket } = await ready.json();
    const reply = await post({ op: 'stream', ticket });
    assert.equal(reply.status, 200);
    const got = createHash('sha256');
    let total = 0;
    for await (const buf of reply.body) {
      got.update(buf);
      total += buf.length;
    }
    assert.equal(total, size);
    assert.equal(got.digest('hex'), expected.digest('hex'));
    assert.equal((await post({ op: 'stream', ticket })).status, 409);
    t.diagnostic(
      'Verified ' +
        total +
        ' bytes. Peak test process RSS ' +
        process.resourceUsage().maxRSS +
        ' KiB.',
    );
  },
);
