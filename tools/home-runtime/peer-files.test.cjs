const assert = require('node:assert/strict');
const test = require('node:test');
const { resolve } = require('node:path');
const { buildSync } = require('esbuild');
const { chromium } = require('playwright');

// Drive the actual React component with a controllable ordered channel.
// No Home profile, signaling, remote requests or real files.
const script = buildSync({
  stdin: {
    loader: 'jsx',
    resolveDir: resolve(__dirname, '../../apps/home-web/src'),
    contents: `
      import { createRoot } from 'react-dom/client';
      import { PeerFiles } from './PeerFiles';
      import { GroupDestination, GroupFiles } from './GroupFiles';
      import { ReviewLink } from './reviewLink';
      window.confirmOffer = () => {
        const button = Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'Offer 1 file');
        if (!button) throw Error('Missing local offer review');
        button.click();
      };
      const root = createRoot(document.body);
      window.channel = Object.assign(new EventTarget(), {
        readyState: 'open', bufferedAmount: 0, packets: [], bytes: 0,
        send(value) {
          if (typeof value === 'string') this.packets.push(JSON.parse(value));
          else {
            this.bytes += value.byteLength;
            this.bufferedAmount += value.byteLength;
          }
        },
        receive(value) {
          const data = value instanceof ArrayBuffer ? value : JSON.stringify(value);
          this.dispatchEvent(new MessageEvent('message', { data }));
        },
        detach() { root.unmount(); },
      });
      window.saving = [];
      const onSavingProgress = value => saving.push(value);
      window.render = (destination, token, ended) => root.render(
        <PeerFiles channel={window.channel} destination={destination} token={token}
          ended={ended} onSavingProgress={onSavingProgress} />
      );
      window.render();
      window.renderGroup = (peer, destination, guest) => {
        if (guest) {
          // Replace only meeting setup. No server, contacts or real network.
          ReviewLink.prototype.openFiles = async function() {
            this.channel = window.channel;
            return this.channel;
          };
        }
        root.render(
          <GroupDestination.Provider value={destination}>
            <GroupFiles token="fixture" names={['Host', 'Guest', 'Other']}
              peers={new Map([[guest ? 0 : 1, peer]])} guest={guest} />
          </GroupDestination.Provider>
        );
      };
    `,
  },
  bundle: true,
  jsx: 'automatic',
  write: false,
}).outputFiles[0].text;

async function client(t) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.route('**/*', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<body></body>' }),
  );
  await page.goto('http://localhost/');
  await page.addScriptTag({ content: script });
  await page.getByLabel('Send file').waitFor();
  return page;
}

async function groupReceipt(page, betweenGuests) {
  await page.evaluate((betweenGuests) => {
    window.peer = {};
    window.saves = 0;
    const route = betweenGuests ? {
      contacts: [{ id: 'other', meeting: 'test.invalid', name: 'Saved contact' }],
      seat: 1, signal: new AbortController().signal,
    } : undefined;
    renderGroup(peer, {
      id: 'folder', revision: 'v1', path: 'Family',
      prepare: async () => 'v1',
      save: async () => {
        window.saves++;
        await new Promise(resolve => { window.finishSave = resolve; });
      },
    }, route);
    Object.assign(channel, {
      label: 'crux-private-files-1', ordered: true,
      maxRetransmits: null, maxPacketLifeTime: null,
      close() { this.readyState = 'closed'; },
    });
    const send = channel.send.bind(channel);
    channel.send = (value) => {
      if (value !== 'approved') send(value);
    };
  }, betweenGuests);
  await page.getByText('Share privately').waitFor();
  if (betweenGuests) {
    await page.getByText('Share privately').click();
    await page.getByText('Share with Other').click();
    await page.getByRole('button', { name: 'Saved contact' }).click();
    await page.getByText('Connect for files').click();
  } else {
    await page.evaluate(() => peer.ondatachannel({ channel }));
    await page.getByText('Allow sharing').click();
    await page.evaluate(() => channel.onmessage({ data: 'ready' }));
  }
  await page.getByLabel('Send file', { exact: true }).waitFor();
}

async function stopDuringSave(t, betweenGuests) {
  const page = await client(t);
  await groupReceipt(page, betweenGuests);
  await page.evaluate(() => {
    window.id = crypto.randomUUID();
    channel.receive({ type: 'offer', id, name: 'Only-two.txt', size: 3 });
  });
  await page.getByText('Accept file').click();
  await page.evaluate(() => {
    channel.receive(new TextEncoder().encode('abc').buffer);
    channel.receive({ type: 'finish', id });
  });
  await page.getByText('Save to Files').click();
  await page.getByText('Save file', { exact: true }).click();
  await page.waitForFunction(() => !!window.finishSave);
  await page.getByText('Stop sharing').click();
  assert.equal(await page.evaluate(() => channel.readyState), 'closed');
  const download = page.getByRole('link', { name: 'Download file' });
  assert.equal(await download.count(), 1);
  const close = page.getByText('Close files');
  assert.ok(await close.isDisabled());
  await page.evaluate(() => {
    channel.receive({ type: 'offer', id: crypto.randomUUID(), name: 'Late.txt', size: 3 });
    finishSave();
  });
  await page.getByText('Saved to Files.').waitFor();
  assert.equal(await page.evaluate(() => saves), 1);
  assert.equal(await page.getByText(/Late\.txt/).count(), 0);
  assert.equal(await download.evaluate(async link => (await fetch(link.href)).text()), 'abc');
  await close.click();
  await page.getByText('Share privately').waitFor();
  assert.equal(await download.count(), 0);
}

test('stopping a private group share keeps a pending local save and its download',
  (t) => stopDuringSave(t, false));
test('stopping a private group share between guests keeps a pending save and download',
  (t) => stopDuringSave(t, true));

test('stopping a private group share preserves confirmed disk progress', async (t) => {
  const page = await client(t);
  await groupReceipt(page, false);
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    window.part = await root.getFileHandle('family.part', { create: true });
    window.showOpenFilePicker = async () => [part];
    window.showSaveFilePicker = async () => ({
      getFile: () => part.getFile(),
      createWritable: async (options) => {
        const writer = await part.createWritable(options);
        const close = writer.close.bind(writer);
        writer.close = async () => {
          await new Promise(resolve => { window.finishCheckpoint = resolve; });
          await close();
        };
        return writer;
      },
    });
    channel.receive({
      type: 'offer', id: crypto.randomUUID(), name: 'Private.mov',
      size: 17000000, stream: 1, recovery: 1,
    });
  });
  await page.getByText('Keep progress if disconnected').click();
  await page.getByText('Save with recovery').click();
  await page.waitForFunction(() => channel.packets[0]?.type === 'accept');
  await page.evaluate(() => {
    const block = new Uint8Array(16384).fill(23).buffer;
    for (let n = 0; n < 17; n++) channel.receive(block);
  });
  await page.getByText('Save progress and stop').waitFor();
  await page.getByText('Stop sharing').click();
  await page.waitForFunction(() => !!window.finishCheckpoint);
  assert.equal(await page.evaluate(() => channel.readyState), 'closed');
  const close = page.getByText('Close files');
  assert.ok(await close.isDisabled());
  await page.evaluate(() => finishCheckpoint());
  await page.getByText(/Ask for the same file again/).waitFor();
  assert.ok(await page.evaluate(async () => {
    const bytes = new Uint8Array(await (await part.getFile()).arrayBuffer());
    return bytes.length === 262144 && bytes.every(byte => byte === 23);
  }));
  await close.click();
  await page.getByText('Share privately').waitFor();
});

test('file offers require consent, bounded names and sizes, and complete bytes', async (t) => {
  const page = await client(t);
  const offer = {
    type: 'offer',
    id: 'ab'.repeat(18),
    name: 'Garden.txt',
    size: 3,
  };
  const declines = await page.evaluate((offer) => {
    for (const values of [
      { name: '../../bad' },
      { name: 'CON.txt' },
      { name: 'bad\u202etxt' },
      { size: '3' },
      { size: -1 },
      { size: 16777217 },
      { size: 0.25 },
    ])
      channel.receive({ ...offer, ...values });
    channel.receive(offer);
    channel.receive(new ArrayBuffer(3));
    channel.receive({ ...offer, type: 'finish' });
    return channel.packets.map((p) => p.type);
  }, offer);
  assert.deepEqual(declines, Array(7).fill('decline'));
  await page.getByText('Accept file').click();
  const finish = { ...offer, type: 'finish' };
  await page.evaluate((finish) => channel.receive(finish), finish);
  await page.getByText('Incomplete file.').waitFor();
  await page.evaluate((offer) => channel.receive(offer), offer);
  await page.getByText('Accept file').click();
  await page.evaluate(() => channel.receive(new ArrayBuffer(4)));
  await page.getByText('File size mismatch.').waitFor();

  await page.evaluate((offer) => channel.receive(offer), offer);
  await page.getByText('Accept file').click();
  await page.evaluate((finish) => {
    channel.receive(new Uint8Array([1, 2, 3]).buffer);
    channel.receive(finish);
  }, finish);
  const link = page.getByRole('link', { name: 'Download file' });
  const url = await link.getAttribute('href');
  assert.equal(await link.getAttribute('download'), offer.name);
  assert.deepEqual(
    await page.evaluate(
      async (url) => [
        ...new Uint8Array(await (await fetch(url)).arrayBuffer()),
      ],
      url,
    ),
    [1, 2, 3],
  );
  await page.evaluate((offer) => channel.receive(offer), offer);
  assert.equal(
    await page.evaluate(() => channel.packets.at(-1).type),
    'decline',
  );
  await page.evaluate(() => channel.detach());
  assert.equal(
    await page.evaluate(
      (url) =>
        fetch(url).then(
          () => true,
          () => false,
        ),
      url,
    ),
    false,
  );
});

test('a second offer waits for dismissal and fresh consent without replacing a download', async (t) => {
  const page = await client(t);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const link = page.getByRole('link', { name: 'Download file' });
  const first = {
    type: 'offer',
    id: 'aa'.repeat(18),
    name: 'one.txt',
    size: 1,
  };
  const next = { ...first, id: 'bb'.repeat(18), name: 'two.txt' };
  const extra = { ...first, id: 'cc'.repeat(18), name: 'three.txt' };
  const packets = () => page.evaluate(() => channel.packets);
  const bytes = () =>
    link.evaluate(async (a) => [
      ...new Uint8Array(await (await fetch(a.href)).arrayBuffer()),
    ]);
  await page.evaluate((offer) => channel.receive(offer), first);
  await button('Accept file').click();
  await page.evaluate(
    ([first, next]) => {
      channel.receive(new Uint8Array([1]).buffer);
      channel.receive({ type: 'finish', id: first.id });
      channel.receive(next);
    },
    [first, next],
  );
  const receipts = [
    { type: 'accept', id: first.id },
    { type: 'received', id: first.id },
  ];
  assert.deepEqual(await packets(), receipts);
  await page.getByText(/two.txt.*Dismiss/).waitFor();
  assert(await button('Accept file').isDisabled());
  await page.evaluate(
    ([next, extra]) => {
      channel.receive(new Uint8Array([9]).buffer);
      channel.receive({ type: 'finish', id: next.id });
      channel.receive(extra);
    },
    [next, extra],
  );
  receipts.push({ type: 'decline', id: extra.id });
  assert.deepEqual(await packets(), receipts);
  assert.equal(await link.getAttribute('download'), first.name);
  assert.deepEqual(await bytes(), [1]);
  await button('Dismiss').click();
  assert.deepEqual(await packets(), receipts);
  await button('Accept file').click();
  await page.evaluate((id) => {
    channel.receive(new Uint8Array([2]).buffer);
    channel.receive({ type: 'finish', id });
  }, next.id);
  assert.equal(await link.getAttribute('download'), next.name);
  assert.deepEqual(await bytes(), [2]);
  assert.deepEqual(await packets(), [
    ...receipts,
    { type: 'accept', id: next.id },
    { type: 'received', id: next.id },
  ]);
});

for (const action of ['Space', 'mouse']) {
  test(`a replacement file cannot inherit a held ${action} press`, async (t) => {
    const page = await client(t);
    const first = {
      type: 'offer',
      id: 'ab'.repeat(18),
      name: 'First.txt',
      size: 3,
    };
    // The recipient must still choose again if the sender reuses an ID.
    const replacement = {
      ...first,
      id: action === 'Space' ? 'cd'.repeat(18) : first.id,
      name: 'Other.txt',
    };
    const accept = page.getByRole('button', { name: 'Accept file' });
    await page.evaluate((offer) => channel.receive(offer), first);
    if (action === 'Space') {
      await accept.focus();
      await page.keyboard.down('Space');
    } else {
      await accept.hover();
      await page.mouse.down();
    }
    await page.evaluate(
      ({ first, replacement }) => {
        channel.receive({ type: 'cancel', id: first.id });
        channel.receive(replacement);
      },
      { first, replacement },
    );
    await page.getByText(/Other.txt/).waitFor();
    if (action === 'Space') await page.keyboard.up('Space');
    else await page.mouse.up();
    assert.deepEqual(await page.evaluate(() => channel.packets), []);
    await accept.click();
    assert.deepEqual(await page.evaluate(() => channel.packets), [
      { type: 'accept', id: replacement.id },
    ]);
  });
}

test('file sends wait for acceptance, pause for backpressure and stop on cancellation', async (t) => {
  const page = await client(t);
  const file = {
    name: 'Garden.bin',
    mimeType: 'application/octet-stream',
    buffer: Buffer.alloc(300000),
  };
  const picker = page.getByLabel('Send file');
  const accept = () =>
    page.evaluate(() => {
      const { id } = channel.packets.at(-1);
      channel.receive({ type: 'accept', id });
      channel.receive({ type: 'accept', id });
    });
  const drain = () =>
    page.evaluate(() => {
      channel.bufferedAmount = 0;
      channel.dispatchEvent(new Event('bufferedamountlow'));
    });
  await picker.setInputFiles(file);
  assert.deepEqual(await page.evaluate(() => channel.packets), []);
  await page.getByRole('button', { name: 'Cancel selection' }).click();
  assert.deepEqual(await page.evaluate(() => channel.packets), []);
  await picker.setInputFiles(file);
  await page.getByRole('button', { name: 'Offer 1 file', exact: true }).click();
  assert.equal(await page.evaluate(() => channel.bytes), 0);
  await accept();
  await page.waitForFunction(() => channel.bytes === 256 * 1024);
  await page.getByText('Cancel send').click();
  await drain();
  assert.equal(
    await page.evaluate(() => channel.packets.at(-1).type),
    'cancel',
  );
  assert.equal(await page.evaluate(() => channel.bytes), 256 * 1024);

  await picker.setInputFiles(file);
  await page.getByRole('button', { name: 'Offer 1 file', exact: true }).click();
  await accept();
  await page.waitForFunction(() => channel.bufferedAmount === 256 * 1024);
  await drain();
  await page.waitForFunction(() => channel.packets.at(-1).type === 'finish');
  assert.equal(
    await page.evaluate(() => channel.bytes),
    256 * 1024 + file.buffer.length,
  );
  await page.evaluate(() => channel.dispatchEvent(new Event('close')));
  await page.getByText(/Delivery unconfirmed. Check with the recipient/).waitFor();
  assert(await picker.isDisabled());
  await page.evaluate(() => render(undefined, undefined, true));
  await picker.waitFor({ state: 'hidden' });
  await page.getByText(/Check with the recipient before sending again/).waitFor();
  assert.equal(await page.getByText(/Garden\.bin/).count(), 0);
});

test('a received file checks its folder before review and saves only the approved revision', async (t) => {
  const page = await client(t);
  const button = (name) => page.getByRole('button', { name, exact: true });
  await page.evaluate(() => {
    window.saves = [];
    window.offerId = 'ef'.repeat(18);
    window.pick = (id, revision) =>
      render({
        path: 'Library',
        id,
        revision,
        prepare: () =>
          new Promise((resolve, reject) => {
            window.release = resolve;
            window.fail = reject;
          }),
        async save(file, approved) {
          saves.push([id, approved, file.name]);
        },
      });
    pick('first', '1');
    channel.receive({ type: 'offer', id: offerId, name: 'photo.txt', size: 0 });
  });
  await button('Accept file').click();
  await page.evaluate(() => channel.receive({ type: 'finish', id: offerId }));
  await button('Save to Files').click();
  await button('Checking folder…').waitFor();
  await page.evaluate(() => pick('other', '2'));
  await button('Save to Files').waitFor();
  await page.evaluate(() => release('3'));
  await button('Save to Files').click();
  await page.evaluate(() => fail(Error('private details')));
  await page.getByText(/Check the folder in Files/).waitFor();
  assert.equal(await button('Save file').count(), 0);
  await button('Save to Files').click();
  await page.evaluate(() => release('4'));
  await button('Save file').waitFor();
  await page.evaluate(() => pick('other', '4'));
  assert.deepEqual(await page.evaluate(() => saves), []);
  await button('Save file').click();
  await page.getByText('Saved to Files.').waitFor();
  assert.deepEqual(await page.evaluate(() => saves), [
    ['other', '4', 'photo.txt'],
  ]);
});

test('a received file cannot follow a stale folder review or retry an uncertain save', async (t) => {
  const page = await client(t);
  const button = (name) => page.getByRole('button', { name, exact: true });
  await page.evaluate(() => {
    window.saves = [];
    window.offerId = 'de'.repeat(18);
    window.pick = (id, revision) =>
      render({
        path: 'Private folder',
        id,
        revision,
        async prepare() {
          return revision;
        },
        async save(file, approved) {
          saves.push([id, approved, file.name, file.size]);
          await new Promise((done) => {
            window.release = done;
          });
          throw Error('private details');
        },
      });
    channel.receive({ type: 'offer', id: offerId, name: 'empty.txt', size: 0 });
  });
  await button('Accept file').click();
  await page.evaluate(() => channel.receive({ type: 'finish', id: offerId }));
  await page.getByRole('link', { name: 'Download file' }).waitFor();
  assert.equal(await button('Save to Files').count(), 0);
  await page.evaluate(() => pick('first', '1'));
  for (const target of [['second', '1'], ['second', '2'], null]) {
    await button('Save to Files').click();
    await button('Save file').waitFor();
    await page.evaluate(
      (target) => (target ? pick(...target) : render()),
      target,
    );
    await button('Save file').waitFor({ state: 'detached' });
  }
  assert.deepEqual(await page.evaluate(() => saves), []);
  await page.evaluate(() => pick('last', '3'));
  await button('Save to Files').click();
  await button('Save file').evaluate((el) => {
    el.click();
    el.click();
  });
  await page.getByText('Saving…').waitFor();
  assert(await button('Dismiss').isDisabled());
  // Both sides can withdraw the next offer while this save is in flight.
  const next = {
    type: 'offer',
    id: 'fa'.repeat(18),
    name: 'next.txt',
    size: 1,
  };
  await page.evaluate((next) => channel.receive(next), next);
  await button('Decline file').click();
  await page.getByText('File declined.').waitFor();
  await page.evaluate((next) => channel.receive(next), next);
  await button('Decline file').waitFor();
  await page.evaluate((id) => channel.receive({ type: 'cancel', id }), next.id);
  await page.getByText('Sender cancelled.').waitFor();
  assert.equal(await button('Accept file').count(), 0);
  assert(await button('Dismiss').isDisabled());
  await page.evaluate(() => {
    pick('other', '4');
    release();
  });
  await page
    .getByRole('alert')
    .filter({ hasText: /Check Files/ })
    .waitFor();
  assert.equal(await button('Save to Files').count(), 0);
  assert.equal(await page.getByText('private details').count(), 0);
  assert.deepEqual(await page.evaluate(() => saves), [
    ['last', '3', 'empty.txt', 0],
  ]);
  assert.deepEqual(
    await page.evaluate(() => channel.packets.map((p) => p.type)),
    ['accept', 'received', 'decline'],
  );
  await button('Dismiss').click();
});

test('a delayed local read cannot offer a file after cancellation, disconnect or a stale review', async (t) => {
  const page = await client(t);
  await page.evaluate(() => {
    const file = {
      id: 'item',
      name: 'photo.jpg',
      size: 3,
      path: 'Private folder',
      folder: false,
    };
    const view = {
      items: [file],
      title: 'Files',
      folder: 'root',
      revision: 'one',
      start: 0,
      total: 1,
      limit: 96,
    };
    // Keep the response alive even after AbortController.abort().
    window.fetch = async (url, init) => {
      if (url !== '/api/visit-file') throw Error('Unexpected destination');
      const input = JSON.parse(init.body);
      if (input.op === 'list') return Response.json(view);
      return new Promise((resolve) => {
        window.respond = (status) => {
          window.respond = null;
          resolve(
            new Response(new Uint8Array(3), {
              status,
              headers: { 'content-type': 'application/octet-stream' },
            }),
          );
        };
      });
    };
    window.render(undefined, 'owner');
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  for (const action of ['cancel', 'stale', 'disconnect']) {
    await button('Choose from Files').click();
    await button('photo.jpg').click();
    await button('Offer file').click();
    await page.waitForFunction(() => !!window.respond);
    if (action === 'cancel') await button('Cancel offer').click();
    if (action === 'disconnect') {
      await page.evaluate(() => channel.dispatchEvent(new Event('close')));
      await button('Cancel offer').waitFor({ state: 'detached' });
    }
    await page.evaluate(
      (status) => window.respond(status),
      action === 'stale' ? 409 : 200,
    );
    if (action === 'stale') {
      await page.getByText(/Nothing was offered/).waitFor();
      await button('Close Files').click();
    }
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => resolve())),
    );
    assert.deepEqual(await page.evaluate(() => channel.packets), []);
  }
});

test('a cancelled direct picker cannot touch a destination or accept a replacement offer', async (t) => {
  const page = await client(t);
  await page.evaluate(() => {
    window.offer = {
      type: 'offer', id: crypto.randomUUID(), name: 'First.mov',
      size: 17 * 1024 ** 2, stream: 1,
    };
    window.touched = [];
    window.showSaveFilePicker = () => new Promise(resolve => {
      window.release = () => resolve({
        getFile: async () => {
          touched.push('read');
          return new File([], 'private.mov', { lastModified: 100 });
        },
        createWritable: async () => {
          touched.push('write');
          return { abort: async () => touched.push('abort') };
        },
      });
    });
    channel.receive(offer);
  });
  await page.getByText('Save directly to disk').click();
  await page.waitForFunction(() => !!window.release);
  await page.evaluate(() => {
    channel.receive({ type: 'cancel', id: offer.id });
    channel.receive({ ...offer, id: crypto.randomUUID(), name: 'Next.mov' });
    release();
  });
  await page.getByText(/Next\.mov/).waitFor();
  assert.deepEqual(await page.evaluate(() => touched), []);
  assert.deepEqual(await page.evaluate(() => channel.packets), []);
});

test('a multi-terabyte offer waits for a disk choice and cancellation aborts a delayed writer', async (t) => {
  const page = await client(t);
  await page.evaluate(() => {
    window.offer = {
      type: 'offer',
      id: 'dc'.repeat(18),
      size: 3 * 1024 ** 4,
      name: 'Trip.mov',
      stream: 1,
    };
    window.showSaveFilePicker = async () => ({
      getFile: async () => new File([], 'Trip.mov', { lastModified: 100 }),
      createWritable: async () =>
        new Promise((resolve) => {
          window.release = () =>
            resolve({
              abort: async () => (window.aborted = true),
              write: async () => {
                throw Error('Unexpected write');
              },
            });
        }),
    });
    channel.receive(offer);
  });
  await page.getByText('Save directly to disk').click();
  await page.waitForFunction(() => !!window.release);
  assert.deepEqual(await page.evaluate(() => channel.packets), []);
  await page.evaluate(() => {
    channel.receive({ type: 'cancel', id: offer.id });
    window.release();
  });
  await page.waitForFunction(() => window.aborted);
  assert.deepEqual(await page.evaluate(() => channel.packets), []);
});

test('large file approval limits queued writes, rolls back on overflow and reports disk failure', async (t) => {
  const page = await client(t);
  const button = (name) => page.getByRole('button', { name, exact: true });
  await page.evaluate(() => {
    window.offer = {
      type: 'offer',
      id: 'be'.repeat(18),
      name: 'film.mov',
      stream: 1,
      size: 4294967303,
    };
    window.attempts = 0;
    window.showSaveFilePicker = async () => ({
      getFile: async () => new File([], 'film.mov', { lastModified: 100 }),
      createWritable: async () => ({
        write: async () => {
          window.attempts++;
          throw Error('Disk full');
        },
        close: async () => {
          throw Error('Never commit a partial transfer');
        },
        abort: async () => (window.aborted = true),
      }),
    });
    channel.receive(offer);
  });
  await button('Save directly to disk').click();
  await page.waitForFunction(() => channel.packets.at(-1)?.type === 'accept');
  await page.evaluate(() => {
    for (let i = 0; i < 65; i++) channel.receive(new ArrayBuffer(16384));
  });
  await page.getByText('File arrived too quickly.').waitFor();
  await page.waitForFunction(() => window.aborted);
  assert.equal(await page.evaluate(() => window.attempts), 0);
  await page.evaluate(() => {
    window.aborted = false;
    channel.receive({ ...offer, id: 'ed'.repeat(18) });
  });
  await button('Save directly to disk').click();
  await page.waitForFunction(() => channel.packets.at(-1)?.type === 'accept');
  await page.evaluate(() => {
    for (let i = 0; i < 16; i++) channel.receive(new ArrayBuffer(16384));
  });
  await page.getByText('Couldn’t write file. Check free space.').waitFor();
  await page.waitForFunction(() => window.aborted);
  assert.deepEqual(
    await page.evaluate(() => channel.packets.map((p) => p.type)),
    ['accept', 'stop', 'accept', 'stop'],
  );
});

async function finishLargeFile(page) {
  await page.waitForFunction(() => channel.packets[0]?.type === 'accept');
  await page.evaluate(async () => {
    const block = new ArrayBuffer(16384);
    for (let batch = 0; batch < 64; batch++) {
      for (let n = 0; n < 16; n++) channel.receive(block);
      const deadline = performance.now() + 3000;
      while (channel.packets.length < batch + 2) {
        if (performance.now() >= deadline) throw Error('Disk credit timed out');
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      if (channel.packets.at(-1).type !== 'written') throw Error('Missing disk credit');
    }
    channel.receive(new ArrayBuffer(1));
    channel.receive({ type: 'finish', id });
  });
}

for (const change of ['while opening', 'after acceptance', 'none']) {
  test('direct save checks for a competing local edit: ' + change, async (t) => {
    const page = await client(t);
    await page.evaluate(async (change) => {
      const root = await navigator.storage.getDirectory();
      window.target = await root.getFileHandle('local.mov', { create: true });
      window.replace = async (text) => {
        const other = await target.createWritable();
        await other.write(text);
        await other.close();
      };
      await replace('original');
      window.showSaveFilePicker = async () => ({
        getFile: () => target.getFile(),
        createWritable: async (options) => {
          window.requested = options;
          // Simulate a browser ignoring exclusive mode. A different tab
          // can now replace the file while our first writer is pending.
          const writer = await target.createWritable();
          if (change === 'while opening') await replace('new local edit');
          return writer;
        },
      });
      window.id = crypto.randomUUID();
      channel.receive({
        type: 'offer', id, name: 'Trip.mov', size: 16 * 1024 ** 2 + 1, stream: 1,
      });
    }, change);
    await page.getByText('Save directly to disk').click();
    await page.waitForFunction(() => channel.packets.length > 0);
    if (change === 'while opening') {
      assert.deepEqual(await page.evaluate(() => channel.packets.map(p => p.type)), ['decline']);
    } else {
      if (change === 'after acceptance')
        await page.evaluate(() => replace('new local edit'));
      await finishLargeFile(page);
      await page.waitForFunction(() => ['received', 'stop'].includes(channel.packets.at(-1)?.type));
      if (change === 'after acceptance')
        await page.getByText(/file changed on disk|Saved to disk/).waitFor();
    }
    if (change === 'none') {
      assert.equal(await page.evaluate(async () => (await target.getFile()).size), 16 * 1024 ** 2 + 1);
      assert.equal(await page.evaluate(() => channel.packets.at(-1).type), 'received');
      await page.getByText(/Saved to disk/).waitFor();
    } else {
      assert.equal(await page.evaluate(async () => (await target.getFile()).slice(0, 32).text()),
        'new local edit');
      if (change === 'after acceptance')
        assert.equal(await page.evaluate(() => channel.packets.at(-1).type), 'stop');
      assert.equal(await page.getByText(/Saved to disk|local\.mov/).count(), 0);
      await page.getByText(/file changed on disk/).waitFor();
    }
    assert.equal(await page.evaluate(() => window.requested?.mode), 'exclusive');
  });
}

test('a lost destination after close cannot confirm disk delivery', async (t) => {
  const page = await client(t);
  await page.evaluate(() => {
    window.id = crypto.randomUUID();
    window.bytesWritten = 0;
    window.showSaveFilePicker = async () => ({
      getFile: async () => {
        if (window.offline) throw Error('Drive disconnected');
        return new File([], 'Trip.mov', { lastModified: 100 });
      },
      createWritable: async () => ({
        write: async (bytes) => { window.bytesWritten += bytes.size; },
        close: async () => { window.offline = true; },
        abort: async () => {},
      }),
    });
    channel.receive({
      type: 'offer', id, name: 'Trip.mov', size: 16 * 1024 ** 2 + 1, stream: 1,
    });
  });
  await page.getByText('Save directly to disk').click();
  await finishLargeFile(page);
  await page.waitForFunction(() => ['received', 'stop'].includes(channel.packets.at(-1)?.type));
  assert.equal(await page.evaluate(() => bytesWritten), 16 * 1024 ** 2 + 1);
  assert.equal(await page.evaluate(() => channel.packets.at(-1).type), 'stop');
  assert.equal(await page.getByText(/Saved to disk/).count(), 0);
  await page.getByText(/file changed on disk/).waitFor();
});

for (const [result, notice] of [
  ['intact', /Saved to disk/],
  ['lost', /file changed on disk/],
  ['rejected', /Couldn’t confirm the save/],
]) {
  test('disconnect during final save waits for local verification, destination ' + result, async (t) => {
    const page = await client(t);
    await page.evaluate(async () => {
      window.id = crypto.randomUUID();
      const root = await navigator.storage.getDirectory();
      const file = await root.getFileHandle('partial', { create: true });
      window.showOpenFilePicker = async () => [file];
      window.showSaveFilePicker = async () => ({
        getFile: () => file.getFile(),
        createWritable: async (options) => {
          const writer = await file.createWritable(options);
          const close = writer.close.bind(writer);
          writer.close = async () => {
            await close();
            await new Promise((resolve, reject) => {
              window.acknowledgeClose = (failed) =>
                failed ? reject(Error('private-path')) : resolve();
            });
          };
          return writer;
        },
      });
      channel.receive({
        type: 'offer', id, name: 'Trip.mov', size: 16 * 1024 ** 2 + 1,
        stream: 1, recovery: 1,
      });
    });
    await page.getByText('Keep progress if disconnected').click();
    await page.getByText('Save with recovery').click();
    await finishLargeFile(page);
    await page.waitForFunction(() => !!window.acknowledgeClose);
    await page.evaluate(() => {
      channel.dispatchEvent(new Event('close'));
      render(undefined, undefined, true);
    });
    await page.getByLabel('Send file').waitFor({ state: 'hidden' });
    assert.deepEqual(await page.evaluate(() => saving), [true]);
    await page.getByText(/Finishing save/).waitFor();
    await page.evaluate(async (result) => {
      if (result === 'lost') await (await navigator.storage.getDirectory()).removeEntry('partial');
      acknowledgeClose(result === 'rejected');
    }, result);
    await page.getByText(notice).waitFor();
    assert.deepEqual(await page.evaluate(() => saving), [true, false]);
    assert.equal(await page.getByText(/Trip\.mov|private-path|Ask for the same file/).count(), 0);
    assert.equal(await page.evaluate(() => channel.packets.some(
      p => p.type === 'received' || p.type === 'stop')), false);
  });
}

test('disk sender waits for written bytes before reading beyond one window and ignores fake credits', async (t) => {
  const page = await client(t);
  await page.evaluate(async () => {
    const picker = document.querySelector('input[type=file]');
    window.reads = 0;
    const source = {
      name: 'movie.mov',
      size: 5 * 1024 ** 3,
      stream: () =>
        new ReadableStream(
          {
            pull(c) {
              window.reads++;
              c.enqueue(new Uint8Array(16384));
            },
          },
          { highWaterMark: 0 },
        ),
    };
    Object.defineProperty(picker, 'files', { value: [source] });
    picker.dispatchEvent(new Event('change', { bubbles: true }));
    await Promise.resolve();
    window.confirmOffer();
    window.id = channel.packets[0].id;
    window.drain = () => {
      channel.bufferedAmount = 0;
      channel.dispatchEvent(new Event('bufferedamountlow'));
    };
    channel.receive({ type: 'accept', id });
  });
  const batch = 256 * 1024;
  for (let n = 1; n <= 4; n++) {
    await page.waitForFunction((total) => channel.bytes === total, n * batch);
    await page.evaluate(() => drain());
  }
  await page.evaluate(() => {
    channel.receive({ type: 'written', id, written: 1024 * 1024 });
    channel.receive({
      type: 'written',
      id: 'af'.repeat(18),
      written: 256 * 1024,
    });
    drain();
  });
  assert.deepEqual(await page.evaluate(() => [channel.bytes, reads]), [
    batch * 4,
    64,
  ]);
  await page.evaluate(() =>
    channel.receive({ type: 'written', id, written: 256 * 1024 }),
  );
  await page.waitForFunction((total) => channel.bytes === total, 5 * batch);
  await page.getByText('Cancel send').click();
  await page.evaluate(() => drain());
  assert.equal(
    await page.evaluate(() => channel.packets.at(-1).type),
    'cancel',
  );
  assert.equal(await page.evaluate(() => reads), 80);
});

test('pause preserves a pending source block and stops the clock on network inactivity', async (t) => {
  const page = await client(t);
  await page.clock.install();
  await page.evaluate(async () => {
    const picker = document.querySelector('input[type=file]');
    const source = {
      name: 'clip.mov',
      size: 5 * 1024 ** 3,
      stream: () =>
        new ReadableStream({
          start(c) {
            window.releaseBlock = () => c.enqueue(new Uint8Array(16384));
          },
        }),
    };
    Object.defineProperty(picker, 'files', { value: [source] });
    picker.dispatchEvent(new Event('change', { bubbles: true }));
    await Promise.resolve();
    window.confirmOffer();
    window.id = channel.packets[0].id;
    channel.receive({ type: 'accept', id, pause: 1 });
  });
  await page.getByText('Pause send').click();
  await page.evaluate(() => {
    releaseBlock();
    channel.receive({ type: 'resume-receipt', id });
    channel.receive({ type: 'pause-receipt', id: 'af'.repeat(18) });
  });
  await page.clock.fastForward(65000);
  assert.equal(await page.evaluate(() => channel.bytes), 0);
  await page.getByText('Resume send').click();
  await page.waitForFunction(() => channel.bytes === 16384);
  await page.clock.fastForward(65000);
  await page.getByText('Send timed out.').waitFor();
  assert.deepEqual(
    await page.evaluate(() => channel.packets.map((p) => p.type)),
    ['offer', 'pause-send', 'resume-send', 'cancel'],
  );
});

test('a paused receipt drains at most one window and cancellation never commits a partial file', async (t) => {
  const page = await client(t);
  await page.evaluate(() => {
    window.id = 'ad'.repeat(18);
    window.writes = 0;
    window.showSaveFilePicker = async () => ({
      getFile: async () => new File([], 'film.mov', { lastModified: 100 }),
      createWritable: async () => ({
        write: async () => {
          window.writes++;
        },
        close: async () => {
          window.committed = true;
        },
        abort: async () => {
          window.aborted = true;
        },
      }),
    });
    channel.receive({
      type: 'offer',
      name: 'film.mov',
      size: 4294967303,
      id,
      stream: 1,
      pause: 1,
    });
  });
  await page.getByText('Save directly to disk').click();
  await page.getByText('Pause receipt').click();
  await page.evaluate(() => {
    for (let n = 0; n < 64; n++) channel.receive(new ArrayBuffer(16384));
  });
  await page.waitForFunction(() => window.writes === 4);
  assert.deepEqual(
    await page.evaluate(() => channel.packets.map((p) => p.type)),
    ['accept', 'pause-receipt'],
  );
  await page.evaluate(() => channel.receive(new ArrayBuffer(16384)));
  await page.getByText('File arrived too quickly.').waitFor();
  await page.waitForFunction(() => window.aborted);
  assert.equal(await page.evaluate(() => !!window.committed), false);
});

for (const stage of ['reading', 'waiting for acceptance']) {
  test('a recovery check that expires while ' + stage + ' cannot resume after sleep', async (t) => {
    const page = await client(t);
    const id = await page.evaluate(async (stage) => {
      const picker = document.querySelector('input[type=file]');
      const source = new File([new Uint8Array(17000000)], 'Trip.mov');
      Object.defineProperty(picker, 'files', { value: [source] });
      picker.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
      window.confirmOffer();
      const { id } = channel.packets[0];
      channel.receive({ type: 'check', id, written: 262144 });
      if (stage === 'reading') {
        const wall = Date.now;
        Date.now = () => wall() + 15 * 60000 + 1;
      }
      return id;
    }, stage);
    await page.waitForFunction(() => channel.packets.length > 1);
    if (stage === 'waiting for acceptance') {
      assert.equal(await page.evaluate(() => channel.packets[1].type), 'prefix');
      await page.evaluate((id) => {
        const wall = Date.now;
        Date.now = () => wall() + 15 * 60000 + 1;
        channel.receive({ type: 'accept', id, written: 262144 });
      }, id);
      await page.waitForFunction(() => channel.bytes || channel.packets.length > 2);
    }
    assert.equal(await page.evaluate(() => channel.bytes), 0);
    assert.equal(await page.evaluate(() => channel.packets.at(-1).type), 'cancel');
    await page.getByText('Progress check timed out.').waitFor();
  });
}

test('a recovery check that expires before local verification keeps the saved part', async (t) => {
  const page = await client(t);
  await page.evaluate(async () => {
    const dir = await navigator.storage.getDirectory();
    window.part = await dir.getFileHandle('Trip.mov', { create: true });
    const writer = await part.createWritable();
    await writer.write(new Uint8Array(262144));
    await writer.close();
    window.showOpenFilePicker = async () => [part];
    window.showSaveFilePicker = async () => part;
    channel.receive({ type: 'offer', id: crypto.randomUUID(), name: 'Trip.mov',
      size: 17000000, stream: 1, recovery: 1 });
  });
  await page.getByText('Keep progress if disconnected').click();
  await page.getByText('Continue from disk').click();
  await page.waitForFunction(() => channel.packets[0]?.type === 'check');
  await page.evaluate(async () => {
    const { id, written } = channel.packets[0];
    const hash = await crypto.subtle.digest('SHA-256', new Uint8Array(32 + written));
    const digest = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
    const wall = Date.now;
    Date.now = () => wall() + 15 * 60000 + 1;
    channel.receive({ type: 'prefix', id, written, digest });
  });
  await page.waitForFunction(() => channel.packets.length > 1);
  assert.deepEqual(await page.evaluate(() => channel.packets.map(p => p.type)), ['check', 'decline']);
  await page.getByText('Progress check timed out.').waitFor();
  assert.equal(await page.evaluate(async () => (await part.getFile()).size), 262144);
});

test('after sleep a stalled source read cannot send before its overdue timer runs', async (t) => {
  const page = await client(t);
  await page.evaluate(async () => {
    const picker = document.querySelector('input[type=file]');
    const files = [new File(['private'], 'Letter.txt')];
    Object.defineProperty(picker, 'files', { value: files });
    picker.dispatchEvent(new Event('change', { bubbles: true }));
    await Promise.resolve();
    window.confirmOffer();
    channel.receive({ type: 'accept', id: channel.packets[0].id });
    const wall = Date.now;
    Date.now = () => wall() + 60001;
  });
  await page.waitForFunction(() => channel.bytes || channel.packets.length > 1);
  assert.equal(await page.evaluate(() => channel.bytes), 0);
  assert.equal(await page.evaluate(() => channel.packets.at(-1).type), 'cancel');
});

test('after sleep a late block cannot restart a stalled receipt', async (t) => {
  const page = await client(t);
  await page.evaluate(() => {
    channel.receive({ type: 'offer', id: 'af'.repeat(18), name: 'Letter.txt', size: 1 });
  });
  await page.getByText('Accept file').click();
  const last = await page.evaluate(() => {
    const wall = Date.now;
    Date.now = () => wall() + 60001;
    channel.receive(new ArrayBuffer(1));
    return channel.packets.at(-1);
  });
  assert.equal(last.type, 'stop');
  await page.getByText('Receipt timed out.').waitFor();
});

test('a disk write delayed by sleep cannot grant more credit after expiry', async (t) => {
  const page = await client(t);
  await page.evaluate(() => {
    window.showSaveFilePicker = async () => ({
      getFile: async () => new File([], 'Trip.mov', { lastModified: 100 }),
      createWritable: async () => ({
        write: () => new Promise((resolve) => { window.finishWrite = resolve; }),
        abort: async () => { window.aborted = true; },
      }),
    });
    channel.receive({
      type: 'offer', id: 'ac'.repeat(18), name: 'Trip.mov', size: 2 ** 34, stream: 1,
    });
  });
  await page.getByText('Save directly to disk').click();
  await page.waitForFunction(() => channel.packets[0]?.type === 'accept');
  await page.evaluate(() => {
    for (let i = 0; i < 16; i++) channel.receive(new ArrayBuffer(16384));
  });
  await page.waitForFunction(() => !!window.finishWrite);
  await page.evaluate(() => {
    const wall = Date.now;
    Date.now = () => wall() + 60001;
    finishWrite();
  });
  assert.deepEqual(await page.evaluate(() => channel.packets.map((p) => p.type)), ['accept', 'stop']);
  await page.waitForFunction(() => window.aborted);
});

test('a remote resume after sleep cannot release a pending send before its overdue timer runs', async (t) => {
  const page = await client(t);
  const last = await page.evaluate(async () => {
    const picker = document.querySelector('input[type=file]');
    const source = {
      name: 'Trip.mov',
      size: 5 * 1024 ** 3,
      stream: () => new ReadableStream({ start(c) { c.enqueue(new Uint8Array(16384)); } }),
    };
    Object.defineProperty(picker, 'files', { value: [source] });
    picker.dispatchEvent(new Event('change', { bubbles: true }));
    await Promise.resolve();
    window.confirmOffer();
    const { id } = channel.packets[0];
    channel.receive({ type: 'accept', id, pause: 1 });
    channel.receive({ type: 'pause-receipt', id });
    // A clock correction must not let a queued resume extend the hold.
    const elapsed = performance.now() + 15 * 60000 + 1;
    Object.defineProperty(performance, 'now', { configurable: true, value: () => elapsed });
    channel.receive({ type: 'resume-receipt', id });
    delete performance.now;
    return channel.packets.at(-1);
  });
  assert.equal(last.type, 'cancel');
  assert.equal(last.interrupted, true);
  await page.getByText('Send timed out.').waitFor();
  assert.equal(await page.evaluate(() => channel.bytes), 0);
});

test('resuming an expired receipt after sleep keeps confirmed bytes for a fresh offer', async (t) => {
  const page = await client(t);
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    window.part = await root.getFileHandle('private.part', { create: true });
    window.showOpenFilePicker = async () => [part];
    window.showSaveFilePicker = async () => part;
    channel.receive({
      type: 'offer', id: 'ab'.repeat(18), name: 'Trip.mov', size: 2 ** 34,
      stream: 1, pause: 1, recovery: 1,
    });
  });
  await page.getByText('Keep progress if disconnected').click();
  await page.getByText('Save with recovery').click();
  await page.getByText('Pause receipt').click();
  await page.evaluate(() => {
    for (let n = 0; n < 17; n++) channel.receive(new Uint8Array(16384).fill(31).buffer);
  });
  await page.getByText('Save progress and stop').waitFor();
  // Wall time advances during system sleep even on platforms that freeze performance.now().
  await page.evaluate(() => {
    const wall = Date.now;
    Date.now = () => wall() + 15 * 60000 + 1;
  });
  await page.getByText('Resume receipt').click();
  const last = await page.evaluate(() => channel.packets.at(-1));
  assert.equal(last.type, 'stop');
  assert.equal(last.interrupted, true);
  await page.getByText(/Ask for the same file again/).waitFor();
  assert.equal(await page.evaluate(async () => {
    const saved = new Uint8Array(await (await part.getFile()).arrayBuffer());
    return saved.length === 262144 && saved.every((v) => v === 31);
  }), true);
});

test('a second pause cannot extend the deadline or revive an expired receipt', async (t) => {
  const page = await client(t);
  await page.clock.install();
  await page.evaluate(() => {
    window.id = 'ae'.repeat(18);
    window.showSaveFilePicker = async () => ({
      getFile: async () => new File([], 'Trip.mov', { lastModified: 100 }),
      createWritable: async () => ({
        abort: async () => {
          window.aborted = true;
        },
      }),
    });
    channel.receive({
      type: 'offer',
      id,
      name: 'Trip.mov',
      size: 2 ** 34,
      stream: 1,
      pause: 1,
    });
  });
  await page.getByText('Save directly to disk').click();
  await page.getByText('Pause receipt').click();
  await page.clock.fastForward(14 * 60000);
  await page.evaluate(() => channel.receive({ type: 'pause-send', id }));
  await page.getByText(/Paused by both/).waitFor();
  await page.getByText('Resume receipt').click();
  await page.clock.fastForward(61000);
  await page.getByText('Receipt timed out.').waitFor();
  await page.evaluate(() => channel.receive({ type: 'resume-send', id }));
  await page.waitForFunction(() => window.aborted);
  assert.equal(await page.evaluate(() => channel.packets.at(-1).type), 'stop');
  assert.equal(await page.getByText('Pause receipt').count(), 0);
});

test('stop with progress only keeps confirmed writes, even during a pause and a competing offer', async (t) => {
  const page = await client(t);
  await page.evaluate(() => {
    window.id = 'da'.repeat(18);
    window.offer = (id) => channel.receive({
      type: 'offer', name: 'Reunion.mov', size: 17000000, id, stream: 1, pause: 1, recovery: 1,
    });
    window.showOpenFilePicker = async () => { throw Error(); };
    window.showSaveFilePicker = async () => ({
      getFile: async () => new File([new Uint8Array(window.committedBytes ?? 0)], 'Reunion.mov', { lastModified: 100 }),
      createWritable: async () => ({
        write: () => new Promise((r) => { window.finishWrite = r; }),
        truncate: async (n) => { window.savedBytes = n; },
        close: () => new Promise((r) => {
          window.finishSave = () => {
            window.committedBytes = window.savedBytes;
            r();
          };
        }),
      }),
    });
    offer(id);
  });
  await page.getByText('Keep progress if disconnected').click();
  await page.getByText('Save with recovery').click();
  await page.getByText('Pause receipt').click();
  await page.evaluate(() => {
    for (let n = 0; n < 17; n++) channel.receive(new ArrayBuffer(16384));
  });
  await page.waitForFunction(() => !!window.finishWrite);
  const stop = page.getByText('Save progress and stop');
  assert.equal(await stop.count(), 0);
  await page.evaluate(() => finishWrite());
  await stop.click();
  await page.waitForFunction(() => !!window.finishSave);
  await page.evaluate(() => offer('aa'.repeat(18)));
  assert.equal(await page.evaluate(() => savedBytes), 262144);
  assert.deepEqual(await page.evaluate(() => channel.packets.map(p => p.type)),
    ['accept', 'pause-receipt', 'stop', 'decline']);
  assert.equal(await page.evaluate(() => channel.packets[2].interrupted), true);
  await page.getByText(/Saving progress/).waitFor();
  await page.evaluate(() => finishSave());
  await page.getByText(/Ask for the same file again/).waitFor();
  await page.evaluate(() => offer('fa'.repeat(18)));
  await page.getByText('Decline file').waitFor();
  assert.equal(await page.getByText(/Ask for the same file again/).count(), 0);
});

test('a truncated checkpoint is not advertised for recovery after closing the file', async (t) => {
  const page = await client(t);
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    window.part = await root.getFileHandle('private.part', { create: true });
    window.showOpenFilePicker = async () => [part];
    window.showSaveFilePicker = async () => ({
      getFile: () => part.getFile(),
      createWritable: async (options) => {
        const writer = await part.createWritable(options);
        const close = writer.close.bind(writer);
        writer.close = async () => {
          await close();
          // A second writer replaces the file before close is acknowledged.
          const other = await part.createWritable();
          await other.write('new content');
          await other.close();
        };
        return writer;
      },
    });
    channel.receive({
      type: 'offer', id: crypto.randomUUID(), name: 'Trip.mov',
      size: 17000000, stream: 1, recovery: 1,
    });
  });
  await page.getByText('Keep progress if disconnected').click();
  await page.getByText('Save with recovery').click();
  await page.waitForFunction(() => channel.packets[0]?.type === 'accept');
  await page.evaluate(() => {
    for (let i = 0; i < 16; i++) channel.receive(new ArrayBuffer(16384));
  });
  await page.getByText('Save progress and stop').click();
  await page.getByText(/Ask for the same file again|file changed on disk/).waitFor();
  assert.equal(await page.evaluate(async () => (await part.getFile()).text()), 'new content');
  assert.equal(await page.getByText(/Ask for the same file again/).count(), 0);
  await page.getByText(/file changed on disk/).waitFor();
});

test('saving a paused receipt on a new visit cannot overwrite a newer disk checkpoint', async (t) => {
  const page = await client(t);
  const batch = 256 * 1024;
  const stop = page.getByText('Save progress and stop');
  async function pause(resume) {
    await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      window.part = await root.getFileHandle('private.part', { create: true });
      window.showSaveFilePicker = async () => part;
      // Simulate a picker that ignores exclusive mode. Both writers below
      // still use Chromium's real private disk, never a user-selected file.
      window.showOpenFilePicker = async () => [{
        getFile: () => part.getFile(),
        createWritable: ({ keepExistingData }) => part.createWritable({ keepExistingData }),
      }];
      window.id = crypto.randomUUID();
      channel.receive({
        type: 'offer', id, name: 'Trip.mov', size: 17000000,
        stream: 1, pause: 1, recovery: 1,
      });
    });
    await page.getByText('Keep progress if disconnected').click();
    await page.getByText(resume ? 'Continue from disk' : 'Save with recovery').click();
    if (resume) {
      await page.waitForFunction(() => channel.packets[0]?.type === 'check');
      assert.equal(await page.evaluate(() => channel.packets[0].written), batch);
      await page.evaluate(async (written) => {
        const hash = await crypto.subtle.digest('SHA-256', new Uint8Array(32 + written));
        const digest = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
        channel.receive({ type: 'prefix', id, written, digest });
      }, batch);
    }
    await page.getByText('Pause receipt').click();
    await page.evaluate(() => {
      for (let n = 0; n < 16; n++) channel.receive(new ArrayBuffer(16384));
    });
    await stop.waitFor();
  }

  await pause(false);
  await stop.click();
  await page.getByText(/Ask for the same file again/).waitFor();
  await page.reload();
  await page.addScriptTag({ content: script });
  await page.getByLabel('Send file').waitFor();
  await pause(true);
  await page.evaluate(async (size) => {
    const newer = await part.createWritable();
    await newer.write(new Uint8Array(size).fill(41));
    await newer.close();
  }, 3 * batch);
  await stop.click();
  await page.getByText(/Ask for the same file again|file changed on disk/).waitFor();
  assert.equal(await page.evaluate(async () => (await part.getFile()).size), 3 * batch);
  assert.ok(await page.evaluate(async () =>
    new Uint8Array(await (await part.getFile()).arrayBuffer()).every(b => b === 41),
  ));
  await page.getByText(/file changed on disk/).waitFor();
  assert.deepEqual(await page.evaluate(() => channel.packets.map(p => p.type)),
    ['check', 'accept', 'pause-receipt', 'stop']);
});

test('family selections stay local until review, then need individual receipts and consent', async (t) => {
  const page = await client(t);
  const pick = page.getByLabel('Send file', { exact: true });
  const packet = () => page.evaluate(() => channel.packets.at(-1));
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  const files = ['Family.jpg', 'private.txt', 'Trip.mov', 'Notes.pdf'].map((name, i) => ({
    name, mimeType: 'application/octet-stream', buffer: Buffer.alloc(3 + i, i),
  }));
  await pick.setInputFiles(files);
  await click('Remove private.txt');
  await click('Cancel selection');
  await pick.setInputFiles(files);
  await click('Remove private.txt');
  assert.deepEqual(await page.evaluate(() => channel.packets), []);
  await click('Offer 3 files');
  const first = await packet();
  assert.equal(first.name, 'Family.jpg');
  await page.evaluate(({ id }) => {
    channel.receive({ type: 'received', id });
    channel.receive({ type: 'accept', id });
  }, first);
  await page.waitForFunction(() => channel.packets.at(-1).type === 'finish');
  assert.equal(await page.evaluate(() => channel.bytes), 3);
  await page.evaluate(({ id }) => {
    channel.receive({ type: 'received', id });
    channel.receive({ type: 'received', id });
    channel.receive({ type: 'accept', id });
  }, first);
  const second = await packet();
  assert.equal(second.name, 'Trip.mov');
  assert.notEqual(first.id, second.id);
  assert.equal(await page.evaluate(() => channel.bytes), 3);
  await page.evaluate(({ id }) => channel.receive({ type: 'decline', id }), second);
  await page.getByText(/1 of 3 delivered.*File declined/).waitFor();
  await pick.setInputFiles(files[0]);
  await page.getByRole('button', { name: 'Offer 1 file', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => channel.packets.filter(p => p.type === 'offer').map(p => p.name)),
    ['Family.jpg', 'Trip.mov', 'Family.jpg']);
});

test('cancel, invalid names and a closed visit never release the rest of a selection', async (t) => {
  const page = await client(t);
  const pick = page.getByLabel('Send file', { exact: true });
  const files = ['Family.jpg', 'Notes.pdf', 'bad:name'].map(name => ({
    name, mimeType: 'application/octet-stream', buffer: Buffer.alloc(1),
  }));
  await pick.setInputFiles(files);
  assert.ok(await page.getByRole('button', { name: 'Offer 3 files' }).isDisabled());
  await page.getByRole('button', { name: 'Remove bad:name' }).click();
  await page.getByRole('button', { name: 'Offer 2 files' }).click();
  await page.getByText('Cancel send', { exact: true }).click();
  await page.evaluate(() => {
    const { id } = channel.packets[0];
    channel.receive({ type: 'accept', id });
    channel.receive({ type: 'received', id });
  });
  await pick.setInputFiles(files.slice(0, 2));
  await page.getByRole('button', { name: 'Offer 2 files' }).click();
  await page.evaluate(() => {
    const { id } = channel.packets.at(-1);
    channel.receive({ type: 'accept', id });
    channel.dispatchEvent(new Event('close'));
    channel.receive({ type: 'received', id });
  });
  await page.getByText(/File transfer interrupted/).waitFor();
  assert.deepEqual(await page.evaluate(() => channel.packets.filter(p => p.type === 'offer').map(p => p.name)),
    ['Family.jpg', 'Family.jpg']);
});

test('paged selections are discarded on a change of recipient', async (t) => {
  const page = await client(t);
  const pick = page.getByLabel('Send file', { exact: true });
  const files = Array.from({ length: 11 }, (_, i) => ({
    name: 'photo-' + i + '.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([i]),
  }));
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  await pick.setInputFiles(files);
  await click('More files');
  await click('Remove photo-10.jpg');
  await page.getByRole('button', { name: 'Remove photo-0.jpg' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'More files' }).count(), 0);
  const submit = await page.getByRole('button', { name: 'Offer 10 files' }).elementHandle();
  await page.evaluate(() => {
    window.previous = channel;
    window.channel = Object.assign(new EventTarget(), {
      readyState: 'open', packets: [], send: previous.send,
    });
    render();
  });
  await pick.waitFor();
  await submit.evaluate(el => el.click());
  assert.deepEqual(await page.evaluate(() => [previous.packets, channel.packets]), [[], []]);
  await pick.setInputFiles(files[10]);
  await page.getByRole('button', { name: 'Offer 1 file', exact: true }).click();
  assert.equal(await page.evaluate(() => channel.packets[0].name), 'photo-10.jpg');
});

test('Home selections span folders and search with no eager reads or leaked paths', async (t) => {
  const page = await client(t);
  const button = (name) => page.getByRole('button', { name, exact: true });
  await page.evaluate(() => {
    window.reads = [];
    window.revision = 'first';
    const original = id => ({
      id, name: id + '.jpg', size: 3, path: 'Private ' + id, folder: false,
    });
    window.fetch = async (url, init) => {
      if (url !== '/api/visit-file' || init.headers.Authorization !== 'Bearer owner')
        throw Error('Unexpected request');
      const input = JSON.parse(init.body);
      if (input.op === 'list') return Response.json({
        title: 'Personal', folder: input.folder || 'root', revision,
        items: input.query ? [original('A'), original('B')] : input.folder === 'inner'
          ? [original('B')] : [original('A'), { folder: true, id: 'inner', name: 'Photos' }],
        start: 0, total: 2, limit: 96,
      });
      reads.push(input);
      if (input.id === 'B') return new Promise(resolve => {
        window.finishRead = status => resolve(new Response(new Uint8Array(3), {
          status, headers: { 'Content-Type': 'application/octet-stream' },
        }));
      });
      return new Response(new Uint8Array(3), { headers: { 'Content-Type': 'application/octet-stream' } });
    };
    render(undefined, 'owner');
  });

  const select = async () => {
    await button('Choose from Files').click();
    await button('Select several').click();
    await button('A.jpg').click();
    await button('Open folder Photos').click();
    await button('B.jpg').click();
    await page.getByLabel('Find a file').fill('jpg');
    await button('Find').click();
    await button('Clear search').waitFor();
    for (const name of ['A.jpg', 'B.jpg'])
      assert.equal(await button(name).getAttribute('aria-pressed'), 'true');
  };
  await select();
  await page.evaluate(() => { window.revision = 'newer'; });
  await button('Clear search').click();
  await page.getByText(/Files changed/).waitFor();
  assert.equal(await button('Review 2 files').count(), 0);
  await button('Close Files').click();

  for (const action of ['decline', 'stale', 'cancel', 'close']) {
    await page.evaluate(() => {
      window.finishRead = null;
      channel.packets = [];
      window.reads = [];
    });
    await select();
    await button('Review 2 files').click();
    await page.getByText('Private B', { exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => [reads, channel.packets]), [[], []]);
    await button('Offer 2 files').click();
    await page.waitForFunction(() => channel.packets.length);
    assert.deepEqual(await page.evaluate(() => reads),
      [{ op: 'read', id: 'A', name: 'A.jpg', size: 3, revision: 'newer' }]);
    assert.deepEqual(await page.evaluate(() => Object.keys(channel.packets[0]).sort()),
      ['id', 'name', 'size', 'type']);
    await page.evaluate(action => channel.receive({
      type: action === 'decline' ? 'decline' : 'accept', id: channel.packets[0].id,
    }), action);
    if (action === 'decline') {
      await page.getByText(/File declined/).waitFor();
      assert.equal(await page.evaluate(() => reads.length), 1);
      continue;
    }
    await page.waitForFunction(() => channel.packets.at(-1).type === 'finish');
    assert.equal(await page.evaluate(() => reads.length), 1);
    await page.evaluate(() => channel.receive({ type: 'received', id: channel.packets[0].id }));
    await page.waitForFunction(() => !!window.finishRead);
    if (action === 'cancel') await button('Cancel send').click();
    if (action === 'close') await page.evaluate(() => channel.dispatchEvent(new Event('close')));
    await page.evaluate(s => finishRead(s), action === 'stale' ? 409 : 200);
    await page.getByText(/1 of 2 delivered/).waitFor();
    assert.deepEqual(await page.evaluate(() => channel.packets.filter(p => p.type === 'offer').map(p => p.name)),
      ['A.jpg']);
  }
});

test('wrong local progress file allows another choice before contacting the sender', async (t) => {
  const page = await client(t);
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const part = await root.getFileHandle('part', { create: true });
    const writer = await part.createWritable();
    await writer.write(new Uint8Array(262144));
    await writer.close();
    window.pickers = [];
    window.showSaveFilePicker = async (options) => {
      pickers.push(options);
      throw new DOMException('Cancelled', 'AbortError');
    };
    window.showOpenFilePicker = async (options) => {
      pickers.push(options);
      return pickers.length === 2
        ? [{ getFile: async () => new File(['wrong'], 'private.txt') }]
        : [part];
    };
    channel.receive({
      type: 'offer', id: crypto.randomUUID(), name: 'Trip.mov',
      size: 17000000, stream: 1, recovery: 1,
    });
  });
  const details = page.getByText('Keep progress if disconnected');
  await details.click();
  await page.getByText('Save with recovery').click();
  await page.getByText(/Accept uses temporary browser storage.*No file chosen/).waitFor();
  assert.deepEqual(await page.evaluate(() => channel.packets), []);
  await page.getByText('Continue from disk').click();
  await page.getByText(/Choose another unfinished file/).waitFor();
  assert.deepEqual(await page.evaluate(() => channel.packets), []);
  assert.equal(await page.getByText(/private\.txt/).count(), 0);
  await page.getByText('Continue from disk').click();
  await page.waitForFunction(() => channel.packets[0]?.type === 'check');
  const [save, first, second] = await page.evaluate(() => pickers);
  assert.ok(save.id && save.suggestedName === 'Trip.mov');
  assert.deepEqual(first, { id: save.id });
  assert.deepEqual(second, first);
  await page.getByText('Cancel receipt').click();
  assert.deepEqual(await page.evaluate(() => channel.packets.map(p => p.type)), ['check', 'decline']);
});

test('a cancelled recovery picker belongs only to its live offer, and writer failures still decline', async (t) => {
  const page = await client(t);
  await page.evaluate(() => {
    window.offer = (id, name) => channel.receive({
      type: 'offer', id, name, size: 17000000, stream: 1, recovery: 1,
    });
    window.showOpenFilePicker = () => new Promise((_, reject) => {
      window.dismissPicker = () => reject(new DOMException('Cancelled', 'AbortError'));
    });
    window.first = crypto.randomUUID();
    offer(first, 'First.mov');
  });
  const details = page.getByText('Keep progress if disconnected');
  const resume = page.getByText('Continue from disk');
  await details.click();
  await resume.click();
  await page.waitForFunction(() => !!window.dismissPicker);
  await page.evaluate(() => {
    channel.receive({ type: 'cancel', id: first });
    offer(crypto.randomUUID(), 'Second.mov');
    dismissPicker();
  });
  await page.getByText(/Second\.mov/).waitFor();
  assert.equal(await page.getByText(/First\.mov|No file chosen/).count(), 0);
  await details.click();
  await resume.click();
  await page.evaluate(() => dismissPicker());
  await page.getByText(/No file chosen/).waitFor();
  assert.deepEqual(await page.evaluate(() => channel.packets), []);
  await page.getByText('Decline file').click();
  await page.getByText('File declined.').waitFor();
  assert.deepEqual(await page.evaluate(() => channel.packets.map(p => p.type)), ['decline']);
  await page.evaluate(() => {
    window.showOpenFilePicker = async () => [{
      getFile: async () => ({ size: 262144 }),
      createWritable: async () => { throw new DOMException('Write failed', 'AbortError'); },
    }];
    offer(crypto.randomUUID(), 'Third.mov');
  });
  await details.click();
  await resume.click();
  await page.getByText(/Check write permission/).waitFor();
  assert.equal(await resume.count(), 0);
  assert.deepEqual(await page.evaluate(() => channel.packets.map(p => p.type)), ['decline', 'decline']);
});

test('revoked access or a file disappearing after writer creation ends recovery', async (t) => {
  const page = await client(t);
  for (const revoked of [true, false]) {
    await page.evaluate((revoked) => {
      window.writerState = 'unopened';
      window.showOpenFilePicker = async () => [{
        getFile: async () => {
          if (revoked) throw new DOMException('private-path', 'NotAllowedError');
          if (writerState === 'open') throw new DOMException('private-path', 'NotFoundError');
          return { size: 262144 };
        },
        createWritable: async () => {
          window.writerState = 'open';
          return { abort: async () => { window.writerState = 'aborted'; } };
        },
      }];
      channel.receive({
        type: 'offer', id: crypto.randomUUID(), name: 'Film.mov',
        size: 17000000, stream: 1, recovery: 1,
      });
    }, revoked);
    await page.getByText('Keep progress if disconnected').click();
    await page.getByText('Continue from disk').click();
    await page.getByText(/Check write permission/).waitFor();
    assert.equal(await page.getByText(/private-path|Continue from disk/).count(), 0);
    assert.equal(await page.evaluate(() => writerState), revoked ? 'unopened' : 'aborted');
  }
  assert.deepEqual(await page.evaluate(() => channel.packets.map(p => p.type)), ['decline', 'decline']);
});
