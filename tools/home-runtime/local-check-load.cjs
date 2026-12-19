// Check a large synthetic original after removing only its generated input.
// The trial harness accepts only a closed, packed Atlas fixture and copies it.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const runtime = resolve(process.env.HOME_RUNTIME);
const { startHome } = require(join(runtime, 'home.cjs'));
const size = 2 * 1024 ** 3;

// Use the web app's paged endpoint. Node's fetch needs WebAssembly, which
// is absent in the packaged --jitless service.
async function readShelf(home) {
  const { origin, hash } = new URL(home.url);
  const start = performance.now();
  const body = await new Promise((resolve, reject) => {
    http
      .get(
        origin + '/api/shelf?view=files',
        { headers: { Authorization: 'Bearer ' + hash.slice(1) } },
        (response) => {
          let data = '';
          response.setEncoding('utf8');
          response.on('data', (part) => {
            data += part;
          });
          response.on('error', reject);
          response.on('end', () =>
            response.statusCode === 200
              ? resolve(data)
              : reject(Error('Shelf unavailable')),
          );
        },
      )
      .on('error', reject);
  });
  const { items } = JSON.parse(body);
  assert.ok(items.length > 0 && items.length <= 144);
  return { items: items.length, readMs: Math.round(performance.now() - start) };
}
async function run(dir) {
  const source = fs.mkdtempSync(join(tmpdir(), 'garden-large-check-'));
  const stop = new AbortController();
  let home, onStart;
  try {
    const path = join(source, 'Large file.bin');
    const fd = fs.openSync(path, 'wx', 0o600);
    try {
      fs.ftruncateSync(fd, size);
    } finally {
      fs.closeSync(fd);
    }
    home = await startHome(runtime, dir, {
      progress(done, total) {
        if (done === 0 && total === 1) onStart?.();
      },
    });
    const { ids } = await home.navigate({ v: 1, id: 1, op: 'hello' });
    const id = ids.library;
    let revision;
    async function send(op, value, signal) {
      const result = await home.request(
        { op, value, id, revision, windowed: true, shelf: { id, start: 0 } },
        signal,
      );
      revision = result.revision;
      if (!signal) assert.ifError(result.error);
      return result;
    }
    await send('read');
    const review = await send('inspect', {
      folder: 'incoming',
      urls: [pathToFileURL(source).href],
    });
    assert.equal(review.migration.bytes, size);
    await send('migrate');
    const record = await send('transferHistory', { index: 0 });
    assert.equal(record.receipt.verifiedBytes, size);
    const value = { index: 0, stamp: record.stamp };
    fs.unlinkSync(path);
    onStart = () => setTimeout(() => stop.abort(), 100);
    const interrupted = await send('checkCopies', value, stop.signal);
    assert.match(interrupted.error, /stopped/);
    let web;
    onStart = () => {
      web = readShelf(home).catch((error) => ({ error }));
    };
    const start = performance.now();
    const { copies } = await send('checkCopies', value);
    const checkMs = Math.round(performance.now() - start);
    assert.equal(copies.verifiedBytes, size);
    assert.equal(copies.verified, 1);
    const shelf = await web;
    assert.ifError(shelf.error);
    assert.ok(shelf.readMs < checkMs);
    console.log(
      JSON.stringify({
        checkMs,
        ...shelf,
        bytes: copies.verifiedBytes,
        peakMiB: Math.round(process.resourceUsage().maxRSS / 1024),
      }),
    );
  } finally {
    try {
      await home?.close();
    } finally {
      fs.rmSync(source, { recursive: true, force: true });
    }
  }
}
require('./cloud-trial.cjs')(run).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
