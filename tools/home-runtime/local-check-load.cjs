// Check generated copies after moving the source out of reach.
// The large-file run uses a copy of a closed, packed Atlas fixture.
// --many generates its own isolated source and empty profile instead.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const runtime = resolve(process.env.HOME_RUNTIME);
const { startHome } = require(join(runtime, 'home.cjs'));
const many = process.argv[2] === '--many';
const count = many ? 100000 : 1;
const size = many ? count * 64 : 2 * 1024 ** 3;

function generate(source) {
  if (many) {
    for (let n = 0; n < count; n++) {
      const folder = join(source, 'Batch ' + Math.floor(n / 100));
      if (n % 100 === 0) fs.mkdirSync(folder);
      fs.writeFileSync(
        join(folder, 'Note ' + n + '.txt'),
        String(n).padStart(64, '0'),
        { flag: 'wx' },
      );
    }
  } else {
    const fd = fs.openSync(join(source, 'Large file.bin'), 'wx', 0o600);
    try {
      fs.ftruncateSync(fd, size);
    } finally {
      fs.closeSync(fd);
    }
  }
}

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
// Record the first request separately. A lone sample can include opening
// the connection, switching shelves or queueing behind a batch of work.
async function readSeries(home) {
  const samples = [];
  for (let i = 0; i < 6; i++) samples.push(await readShelf(home));
  const [{ items, readMs }, ...warm] = samples;
  assert.ok(warm.every((sample) => sample.items === items));
  const times = warm.map((sample) => sample.readMs).sort((a, b) => a - b);
  return {
    items,
    firstMs: readMs,
    warmMedianMs: times[2],
    warmMaxMs: times[4],
  };
}
async function run(dir) {
  const base = fs.mkdtempSync(join(tmpdir(), 'garden-large-check-'));
  const source = join(base, 'Input');
  fs.mkdirSync(source);
  const stop = new AbortController();
  let home, onStart;
  try {
    generate(source);
    const begin = performance.now();
    let stage = 'review';
    let mark = 0;
    home = await startHome(runtime, dir, {
      progress(done, total) {
        if (done === 0 && total === count) onStart?.();
        if (many && done >= mark + 10000) {
          mark = done;
          console.log(stage, done, Math.round(performance.now() - begin));
        }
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
    assert.equal(review.migration.count, count);
    stage = 'import';
    mark = 0;
    await send('migrate');
    const importMs = Math.round(performance.now() - begin);
    const afterCommit = await readSeries(home);
    mark = 0;
    stage = 'check';
    const record = await send('transferHistory', { index: 0 });
    assert.equal(record.receipt.verifiedBytes, size);
    const value = { index: 0, stamp: record.stamp };
    // Simulate the source disappearing without removing any files yet.
    fs.renameSync(source, source + '-offline');
    onStart = () => setTimeout(() => stop.abort(), 100);
    const interrupted = await send('checkCopies', value, stop.signal);
    assert.match(interrupted.error, /stopped/);
    let web;
    onStart = () => {
      web = readSeries(home)
        .then((series) => ({
          ...series,
          elapsedMs: Math.round(performance.now() - start),
        }))
        .catch((error) => ({ error }));
    };
    const start = performance.now();
    const { copies, checkId } = await send('checkCopies', value);
    const checkMs = Math.round(performance.now() - start);
    assert.equal(copies.verifiedBytes, size);
    assert.equal(copies.verified, count);
    const last = performance.now();
    const result = await send('checkedCopy', {
      checkId,
      state: 'verified',
      index: count - 1,
    });
    assert.equal(result.copy.total, count);
    const detailBytes = Buffer.byteLength(JSON.stringify(result));
    assert.ok(detailBytes < 1024);
    const detailMs = Math.round(performance.now() - last);
    const found = await home.request({
      op: 'read',
      revision,
      windowed: true,
      shelf: { id: result.copy.id, locate: true },
    });
    assert.ifError(found.error);
    assert.ok(found.rows.length <= 144);
    assert.ok(
      (found.shelf?.ids || found.rows.map((row) => row.id)).includes(
        result.copy.id,
      ),
    );
    const shelf = await web;
    assert.ifError(shelf.error);
    assert.ok(shelf.elapsedMs < checkMs);
    console.log(
      JSON.stringify({
        count,
        importMs,
        checkMs,
        detailMs,
        detailBytes,
        afterCommit,
        duringCheck: shelf,
        bytes: copies.verifiedBytes,
        peakMiB: Math.round(process.resourceUsage().maxRSS / 1024),
      }),
    );
  } finally {
    try {
      await home?.close();
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  }
}
async function emptyProfile() {
  const dir = fs.mkdtempSync(join(tmpdir(), 'garden-many-check-'));
  try {
    await run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
(many ? emptyProfile() : require('./cloud-trial.cjs')(run)).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
