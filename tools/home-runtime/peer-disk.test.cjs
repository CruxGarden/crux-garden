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
    // CG_VISIT_LARGE_RESUME=1 closes the real channel beyond signed
    // 32-bit offsets. Both pages and peer connections start over.
    const recover = process.env.CG_VISIT_LARGE_RESUME === '1';
    async function offer(drop) {
      const answer = await setup(b, await setup(a));
      await a.evaluate((answer) => pc.setRemoteDescription(answer), answer);
      await b.evaluate(async (drop) => {
        const root = await navigator.storage.getDirectory();
        window.target = await root.getFileHandle('receiver.bin', {
          create: true,
        });
        window.showSaveFilePicker = async () => target;
        window.showOpenFilePicker = async () => [target];
        window.received = 0;
        channel.addEventListener('message', ({ data }) => {
          if (typeof data === 'string') return;
          window.received += data.byteLength;
          if (drop && window.received >= 2064 * 1024 ** 2) channel.close();
        });
      }, drop);
      for (const p of [a, b])
        await p.waitForFunction(() => channel.readyState === 'open');
      await a.getByLabel('Send file').setInputFiles(file);
      await a.getByRole('button', { name: 'Offer 1 file', exact: true }).click();
      if (!recover) return b.getByText('Save directly to disk').click();
      await b.getByText('Keep progress if disconnected').click();
      await b.getByText(drop ? 'Save with recovery' : 'Continue from disk', {
        exact: true,
      }).click();
    }
    let saved = 0;
    if (recover) {
      await offer(true);
      await b.waitForFunction(() => channel.readyState === 'closed', null, {
        timeout: 490000,
      });
      await b.getByText(/Ask for the same file again/).waitFor();
      saved = await b.evaluate(async () => (await target.getFile()).size);
      assert.ok(saved > 2 ** 31 && saved < size && saved % (256 * 1024) === 0);
      for (const p of [a, b]) {
        await p.reload();
        await p.addScriptTag({ content: script });
      }
    }
    await offer(false);
    await a.waitForFunction(
      () =>
        /File delivered|cancelled|timed out|Couldn’t/.test(
          document.body.innerText,
        ),
      null,
      { timeout: 990000 },
    );
    assert.match(await a.locator('body').innerText(), /File delivered/);
    const received = await b.evaluate(() => window.received);
    assert.equal(received, size - saved);
    t.diagnostic('Saved ' + saved + ' bytes. Received ' + received + ' in the final visit.');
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

// CDP cannot select a path in the native picker. Drop a disposable file
// to obtain an OS-backed handle and move it before Home checks the choice.
async function movedPartial(t, page, session, choose, prefix) {
  const dir = fs.mkdtempSync(
    resolve(require('node:os').tmpdir(), 'visit-picker-'),
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const path = resolve(dir, 'private-prefix.mov');
  fs.writeFileSync(path, prefix, { flag: 'wx' });
  await page.evaluate(() => {
    document.ondragover = (event) => event.preventDefault();
    document.ondrop = (event) => {
      event.preventDefault();
      window.localPart = event.dataTransfer.items[0].getAsFileSystemHandle();
    };
  });
  for (const type of ['dragEnter', 'dragOver', 'drop']) {
    await session.send('Input.dispatchDragEvent', {
      type,
      x: 1,
      y: 1,
      data: { items: [], dragOperationsMask: 1, files: [path] },
    });
  }
  const size = await page.evaluate(async () => {
    const part = await localPart;
    window.showOpenFilePicker = () =>
      new Promise((resolve) => {
        window.finishChoice = () => resolve([part]);
      });
    return (await part.getFile()).size;
  });
  assert.equal(size, prefix.length);
  await choose.click();
  await page.waitForFunction(() => !!window.finishChoice);
  fs.renameSync(path, path + '.moved');
  await page.evaluate(() => finishChoice());
  await page.getByText(/file is no longer available/).waitFor();
  assert.equal(await page.getByText(/private-prefix/).count(), 0);
  assert.equal(await page.evaluate(() => window.received), 0);
  assert.ok(fs.readFileSync(path + '.moved').equals(prefix));
}

// Separate peer connections and pages for every offer. Chromium opens and
// cancels real picker requests. Successful selections use private storage
// because CDP cannot choose a native path or read the initial directory.
test(
  'a fresh visit checks the saved bytes before sending only the missing suffix',
  { timeout: 90000 },
  async (t) => {
    const browser = await chromium.launch({
      args: ['--disable-features=WebRtcHideLocalIpsWithMdns'],
    });
    t.after(() => browser.close());
    const contexts = await Promise.all(
      [0, 1].map(() =>
        browser.newContext({ permissions: ['local-network-access'] }),
      ),
    );
    const errors = [];
    const size = 17 * 1024 * 1024 + 19;
    const original = Buffer.alloc(size, 87);
    original[1234] = 66;
    original[size - 1] = 72;
    const expected = require('node:crypto')
      .createHash('sha256')
      .update(original)
      .digest('hex');
    const batch = 256 * 1024;
    // Changing this key would forget the browser's prior folder selection.
    const recoveryPicker = 'home-visit-recovery';
    async function offer(mode) {
      const [a, b] = await Promise.all(
        contexts.map(async (ctx) => {
          const page = await ctx.newPage();
          page.on('pageerror', (err) => errors.push(err.name));
          page.setDefaultTimeout(15000);
          await page.route('**/*', (r) =>
            r.request().url() === 'http://localhost/'
              ? r.fulfill({ contentType: 'text/html', body: '<body></body>' })
              : r.abort(),
          );
          await page.goto('http://localhost/');
          await page.addScriptTag({ content: script });
          return page;
        }),
      );
      const describe = (p, sdp) =>
        p.evaluate(async (desc) => {
          if (desc) await pc.setRemoteDescription(desc);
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
      const answer = await describe(b, await describe(a));
      await a.evaluate((desc) => pc.setRemoteDescription(desc), answer);
      for (const p of [a, b])
        await p.waitForFunction(() => channel.readyState === 'open');
      await b.evaluate(async (mode) => {
        const root = await navigator.storage.getDirectory();
        window.target = await root.getFileHandle('family.mov', {
          create: true,
        });
        window.choices = [];
        window.selectPart = () => {
          window.showSaveFilePicker = async (options) => {
            choices.push(options);
            return target;
          };
          window.showOpenFilePicker = async (options) => {
            choices.push(options);
            return [target];
          };
        };
        if (mode.startsWith('final-')) {
          // Only finish flushes this file's 19-byte tail. Hold the real
          // writer's acknowledgement after the browser has staged the bytes.
          const open = target.createWritable.bind(target);
          target.createWritable = async (options) => {
            const writer = await open(options);
            const write = writer.write.bind(writer);
            writer.write = async (bytes) => {
              await write(bytes);
              if (bytes.size === 19)
                await new Promise((resolve) => {
                  window.releaseTail = resolve;
                });
            };
            return writer;
          };
        }
        window.received = 0;
        channel.addEventListener('message', ({ data }) => {
          if (typeof data === 'string') return;
          window.received += data.byteLength;
          if (
            (mode === 'drop' || mode === 'again') &&
            window.received >= 2 * 1024 * 1024
          )
            channel.close();
          if (mode === 'cancel' && window.received >= 1024 * 1024)
            Array.from(document.querySelectorAll('button'))
              .find((el) => el.textContent === 'Cancel receipt')
              ?.click();
        });
      }, mode);
      const prior = await b.evaluate(async () => (await target.getFile()).size);
      const bytes = Buffer.from(original);
      if (mode === 'mismatch') bytes[1234]++;
      await a
        .getByLabel('Send file')
        .setInputFiles({
          name: 'family.mov',
          mimeType: 'video/quicktime',
          buffer: bytes,
        });
        await a.getByRole('button', { name: 'Offer 1 file', exact: true }).click();
      await b.getByText('Keep progress if disconnected').click();
      assert.equal(await b.evaluate(() => window.received), 0);
      const choose = b.getByText(
        mode === 'drop' ? 'Save with recovery' : 'Continue from disk',
        { exact: true },
      );
      const expectedOptions = mode === 'drop'
        ? { id: recoveryPicker, suggestedName: 'family.mov' }
        : { id: recoveryPicker };
      if (mode === 'drop' || mode === 'resume') {
        const session = await b.context().newCDPSession(b);
        const dialogs = [];
        session.on('Page.fileChooserOpened', (event) => dialogs.push(event));
        await session.send('Page.enable');
        await session.send('Page.setInterceptFileChooserDialog', {
          enabled: true,
          cancel: true,
        });
        await b.evaluate((picker) => {
          const nativePicker = window[picker].bind(window);
          window[picker] = (options) => {
            window.nativeOptions = structuredClone(options);
            return nativePicker(options);
          };
        }, mode === 'drop' ? 'showSaveFilePicker' : 'showOpenFilePicker');
        await choose.click();
        await b.getByText(/No file chosen/).waitFor();
        assert.deepEqual(await b.evaluate(() => window.nativeOptions), expectedOptions);
        assert.equal(dialogs.length, 1);
        assert.equal(dialogs[0].mode, 'selectSingle');
        assert.equal(dialogs[0].backendNodeId, undefined);
        assert.equal(await b.evaluate(() => window.received), 0);
        if (mode === 'resume')
          await movedPartial(t, b, session, choose, original.subarray(0, prior));
        await session.detach();
      }
      await b.evaluate(() => selectPart());
      await choose.click();
      const choices = await b.evaluate(() => window.choices);
      assert.deepEqual(choices, [expectedOptions]);
      if (mode.startsWith('final-')) {
        await b.waitForFunction(() => !!window.releaseTail);
        if (mode === 'final-cancel') {
          await b.getByText('Cancel receipt').click();
          await a.getByText('Recipient cancelled.').waitFor();
          await b.getByText('Receipt cancelled.').waitFor();
        } else {
          await b.evaluate(
            () =>
              new Promise((resolve) => {
                channel.addEventListener('close', () => resolve(), {
                  once: true,
                });
                channel.close();
              }),
          );
        }
        await b.evaluate(() => releaseTail());
        if (mode === 'final-drop')
          await b.getByText(/Ask for the same file again/).waitFor();
      } else if (mode === 'drop' || mode === 'again') {
        await b.waitForFunction(() => channel.readyState === 'closed');
        await b.evaluate(async (minimum) => {
          const limit = performance.now() + 5000;
          while ((await target.getFile()).size <= minimum) {
            if (performance.now() > limit) throw Error('No saved prefix');
            await new Promise((resolve) => setTimeout(resolve, 25));
          }
        }, prior);
      } else if (mode === 'cancel') {
        await b.getByText('Receipt cancelled.').waitFor();
        await a.getByText('Recipient cancelled.').waitFor();
      } else if (mode === 'mismatch') {
        await b.getByText(/saved part differs/).waitFor();
        await a.getByText('File declined.').waitFor();
      } else {
        await a.getByText('File delivered.').waitFor();
        await b.getByText(/Saved to disk/).waitFor();
      }
      const result = await b.evaluate(async () => {
        const file = await target.getFile();
        const hash = await crypto.subtle.digest(
          'SHA-256',
          await file.arrayBuffer(),
        );
        return {
          size: file.size,
          bytes: window.received,
          digest: Array.from(new Uint8Array(hash), (b) =>
            b.toString(16).padStart(2, '0'),
          ).join(''),
        };
      });
      await Promise.all([a.close(), b.close()]);
      return result;
    }
    const part = await offer('drop');
    assert.ok(
      part.size >= batch && part.size < size && part.size % batch === 0,
    );
    assert.deepEqual(await offer('mismatch'), { ...part, bytes: 0 });
    const stopped = await offer('cancel');
    assert.equal(stopped.size, part.size);
    assert.equal(stopped.digest, part.digest);
    const second = await offer('again');
    assert.ok(second.size > part.size && second.size % batch === 0);
    const cancelled = await offer('final-cancel');
    assert.deepEqual(cancelled, { ...second, bytes: size - second.size });
    const last = await offer('final-drop');
    assert.equal(last.bytes, size - second.size);
    assert.equal(last.size, size - 19);
    assert.deepEqual(await offer('resume'), {
      size,
      bytes: size - last.size,
      digest: expected,
    });
    assert.deepEqual(errors, []);
  },
);
