import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { openTrial } from './trial.mjs';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const picker = (page) => page.getByLabel('Send file', { exact: true });
const pair = ['Rowan', 'Fern', 'Ash'];

async function offerToFern(sender, file) {
  const previous = await sender.evaluate(() => window.wire.offered);
  await picker(sender).setInputFiles(file);
  const review = sender.getByRole('region', { name: 'Review files' });
  await review.locator('strong').filter({ hasText: 'Share with Fern?' }).waitFor();
  assert.equal(await sender.evaluate(() => window.wire.offered), previous);
  await button(review, 'Offer 1 file').click();
}

async function participants(t) {
  const trial = await openTrial(true, { pair });
  t.after(async () => {
    await trial.close();
    assert.deepEqual(trial.errors, []);
  });
  const pages = await Promise.all(pair.map((id) => trial.participant(id)));
  for (const page of pages) await button(page, 'Codes match').click();
  for (const page of pages) {
    await page.evaluate(() => {
      // Observe the actual pair channels, including packets the UI ignores.
      window.wire = { names: 0, bytes: 0, offered: 0, sent: 0, gateway: 0 };
      const name = 'private-test.bin';
      const send = WebSocket.prototype.send;
      WebSocket.prototype.send = function (value) {
        if (typeof value !== 'string' || value.includes(name)) wire.gateway++;
        return send.call(this, value);
      };
      const write = RTCDataChannel.prototype.send;
      RTCDataChannel.prototype.send = function (value) {
        if (typeof value === 'string') {
          if (value.includes(name)) wire.offered++;
        } else wire.sent += value.byteLength;
        return write.call(this, value);
      };
      function observe(channel) {
        channel.addEventListener('message', ({ data }) => {
          if (typeof data === 'string') {
            if (data.includes(name)) wire.names++;
          } else wire.bytes += data.byteLength ?? data.size;
        });
      }
      window.RTCPeerConnection = class extends RTCPeerConnection {
        constructor(...args) {
          super(...args);
          this.addEventListener('datachannel', ({ channel }) =>
            observe(channel),
          );
        }
        createDataChannel(...args) {
          const channel = super.createDataChannel(...args);
          observe(channel);
          return channel;
        }
      };
    });
    await button(page, 'Audio only').click();
  }
  for (const page of pages) {
    await page.locator('main[data-host=Direct] video').nth(2).waitFor();
  }
  return pages;
}

test(
  'only the chosen person sees the filename and each file needs acceptance',
  { timeout: 45000 },
  async (t) => {
    const [a, b, c] = await participants(t);
    const wire = (page) => page.evaluate(() => window.wire);
    const file = {
      name: 'private-test.bin',
      mimeType: 'application/octet-stream',
      buffer: Buffer.alloc(300007, 73),
    };
    assert.equal(await picker(a).count(), 0);
    await button(a, 'Share files with Fern').waitFor({ timeout: 3000 });
    await button(a, 'Share files with Fern').click();
    await button(b, 'Decline sharing').click();
    assert.equal(await picker(b).count(), 0);
    await button(a, 'Share files with Fern').click();
    await button(b, 'Allow sharing with Rowan').click();
    await offerToFern(a, file);
    await button(b, 'Decline file').click();
    await a.getByText('File declined.').waitFor();
    await offerToFern(a, file);
    await button(b, 'Accept file').waitFor();
    assert.equal((await wire(a)).sent, 0);
    assert.equal((await wire(a)).offered, 2);
    assert.equal((await wire(b)).names, 2);
    assert.equal((await wire(b)).bytes, 0);
    await button(b, 'Accept file').click();
    await a.getByText('File delivered.').waitFor();
    const link = b.getByRole('link', { name: 'Download file' });
    assert.equal(await link.getAttribute('download'), file.name);
    const transfer = b.waitForEvent('download');
    await link.click();
    assert.ok(readFileSync(await (await transfer).path()).equals(file.buffer));
    assert.equal((await wire(a)).sent, file.buffer.length);
    assert.equal((await wire(b)).bytes, file.buffer.length);
    assert.deepEqual(await wire(c), {
      names: 0,
      bytes: 0,
      offered: 0,
      sent: 0,
      gateway: 0,
    });
    for (const page of [a, b, c]) {
      assert.equal((await wire(page)).gateway, 0);
      assert.equal(await button(page, 'Choose from Files').count(), 0);
      assert.equal(await button(page, 'Save to Files').count(), 0);
    }
  },
);

test(
  'a held approval cannot move to another person, and a host change cancels a delayed read',
  { timeout: 50000 },
  async (t) => {
    const [a, b, c] = await participants(t);
    await button(a, 'Share files with Fern').click();
    await button(b, 'Allow sharing with Rowan').focus();
    await b.keyboard.down('Space');
    await button(a, 'Cancel sharing').click();
    await button(b, 'Share files with Ash').waitFor();
    await button(c, 'Share files with Fern').click();
    await button(b, 'Allow sharing with Ash').waitFor();
    await b.keyboard.up('Space');
    assert.equal(await picker(b).count(), 0);
    await button(b, 'Allow sharing with Ash').click();
    await c.evaluate(() => {
      const read = Blob.prototype.arrayBuffer;
      Blob.prototype.arrayBuffer = function () {
        Blob.prototype.arrayBuffer = read;
        return new Promise((resolve) => {
          window.finishRead = () => resolve(read.call(this));
        });
      };
    });
    await offerToFern(c, {
      name: 'private-test.bin',
      mimeType: 'application/octet-stream',
      buffer: Buffer.alloc(2024, 7),
    });
    await button(b, 'Accept file').click();
    await c.waitForFunction(() => !!window.finishRead);
    await button(a, 'Birch').click();
    for (const page of [a, b, c]) {
      await page.locator('main[data-host=Birch]').waitFor();
      assert.equal(await page.locator('#sharing, input[type=file]').count(), 0);
      assert.equal(
        await page.getByRole('button', { name: /Share files with/ }).count(),
        0,
      );
    }
    await c.evaluate(() => window.finishRead());
    await button(a, 'Direct').click();
    for (const page of [a, b, c]) {
      await page.locator('main[data-host=Direct]').waitFor();
      assert.equal(
        await page.locator('#sharing, input[type=file], a[download]').count(),
        0,
      );
    }
    await button(c, 'Share files with Fern').click();
    await button(b, 'Allow sharing with Ash').waitFor();
    assert.equal(await c.evaluate(() => wire.sent), 0);
    assert.equal(await b.evaluate(() => wire.bytes), 0);
    assert.equal(await a.evaluate(() => wire.names), 0);
    await b.keyboard.press('Escape');
    await button(c, 'Share files with Fern').waitFor();
    assert.equal(await b.locator('video').count(), 3);
  },
);

test(
  'removing a guest withdraws their unanswered offer without sending any bytes',
  { timeout: 45000 },
  async (t) => {
    const [owner, guest, sender] = await participants(t);
    await button(sender, 'Share files with Fern').click();
    await button(guest, 'Allow sharing with Ash').click();
    await offerToFern(sender, {
      name: 'private-test.bin',
      mimeType: 'application/octet-stream',
      buffer: Buffer.alloc(2048, 14),
    });
    await button(guest, 'Accept file').waitFor();
    await button(owner, 'Manage people').click();
    await button(owner, 'Remove Ash').click();
    await sender.getByText('Invitation closed').waitFor();
    await button(guest, 'Share files with Rowan').waitFor();
    for (const page of [owner, guest, sender]) {
      assert.equal(
        await page.locator('#sharing, input[type=file], a[download]').count(),
        0,
      );
      assert.equal(await page.evaluate(() => wire.bytes + wire.sent), 0);
    }
    assert.equal(await owner.evaluate(() => wire.names), 0);
    assert.equal(await guest.evaluate(() => wire.names), 1);
    // A remaining participant must ask again. No inherited acceptance.
    await button(owner, 'Share files with Fern').click();
    await button(guest, 'Allow sharing with Rowan').waitFor();
    assert.equal(await picker(guest).count(), 0);
  },
);
