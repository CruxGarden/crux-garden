// Run with HOME_RUNTIME=... node tools/home-runtime/library-load.cjs <generated-fixture-folder>
// Copies into an isolated profile. Never point at a personal collection.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const { pathToFileURL } = require('node:url');
const { setTimeout: delay } = require('node:timers/promises');
async function hashFile(path) {
  const hash = require('node:crypto').createHash('sha256');
  for await (const chunk of fs.createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}
const runtime = resolve(process.env.HOME_RUNTIME);
const { startHome } = require(join(runtime, 'home.cjs'));
const root = fs.realpathSync(process.argv[2]);
const seed = process.argv[3];
if (seed) {
  assert.match(
    require('node:path').basename(seed),
    /^Garden-Trial-[A-Za-z0-9]+$/,
  );
  assert.ok(fs.existsSync(join(seed, 'Sources', 'Expeditions')));
}
const dir = fs.mkdtempSync(join(tmpdir(), 'media-trial-'));
async function run() {
  let session,
    revision,
    focus,
    seq = 0,
    phase = 'setup';
  const progress = (done, total) => {
    if (total && done === total) console.log('Verified entries', done);
  };
  const open = async () => {
    session = await startHome(runtime, dir, { progress });
  };
  const close = async () => {
    await session.close();
    session = null;
  };
  const call = async (op, id, value) => {
    const data = await session.request({
      op,
      id,
      revision,
      value,
      windowed: true,
    });
    assert.ifError(data.error);
    revision = data.revision;
    return data;
  };
  const records = {};
  async function measure(action) {
    phase = action;
    const url = new URL(session.url),
      headers = { Authorization: 'Bearer ' + url.hash.slice(1) };
    const times = { atlas: [], files: [], browser: [] };
    const initial = revision;
    if (seed) headers['If-None-Match'] = '"' + initial + '"';
    let busy = true;
    async function monitor(kind) {
      while (busy) {
        await delay(25);
        if (!busy) break;
        const start = performance.now();
        let result;
        if (kind === 'atlas') {
          const map = await session.navigate({
            v: 1,
            id: ++seq,
            op: 'map',
            windowed: true,
            focus,
          });
          assert.ok(map.result.nodes?.length);
          result = map.result;
        } else if (kind === 'files') {
          result = await session.request({
            op: 'read',
            windowed: true,
            shelf: { id: focus },
          });
          assert.ok(result.rows.some((r) => r.id === focus));
        } else {
          result = await new Promise((resolve, reject) => {
            require('node:http')
              .get(url.origin + '/api/files', { headers }, (response) => {
                let data = '';
                response.setEncoding('utf8');
                response.on('data', (part) => {
                  data += part;
                });
                response.on('error', reject);
                response.on('end', () => {
                  try {
                    if (seed && response.statusCode === 304)
                      return resolve({ revision: initial });
                    assert.equal(response.statusCode, 200);
                    resolve(JSON.parse(data));
                  } catch (e) {
                    reject(e);
                  }
                });
              })
              .on('error', reject);
          });
          if (!seed) assert.ok(result.items.some((r) => r.id === focus));
        }
        if (result.revision === revision)
          times[kind].push(performance.now() - start);
      }
    }
    const start = performance.now();
    const task = call(action, focus, {
      urls: [pathToFileURL(root).href],
      folder: true,
    }).finally(() => {
      busy = false;
    });
    const [reply] = await Promise.all([
      task,
      ...Object.keys(times).map(monitor),
    ]);
    const result = { seconds: (performance.now() - start) / 1000 };
    for (const [key, x] of Object.entries(times)) {
      x.sort((a, b) => a - b);
      result[key] = {
        count: x.length,
        p95ms: x[Math.ceil(0.95 * x.length) - 1],
        maxms: x.at(-1),
      };
    }
    records[action] = result;
    console.log(JSON.stringify({ phase, ...result }));
    return reply;
  }
  try {
    if (seed) {
      const base = join(seed, 'Home-v1');
      assert.ok(!fs.existsSync(join(base, 'owner.lock')));
      assert.equal(fs.readdirSync(join(base, 'objects')).length, 0);
      for (const file of ['files.db', 'objects.db', 'files.version']) {
        assert.ok(!fs.existsSync(join(base, file + '-wal')));
        fs.copyFileSync(
          join(base, file),
          join(dir, file),
          fs.constants.COPYFILE_EXCL,
        );
      }
    }
    await open();
    const first = await call('read');
    focus = first.rows[0].id;
    await call('create', focus, {
      title: 'Before import',
      description: 'Already here',
    });
    const plan = await measure('inspect');
    const done = await measure('migrate');
    assert.equal(done.migration, null);
    await close();
    await open();
    const after = await call('read');
    if (seed) {
      assert.ok(after.shelf);
      const folder = after.rows.find(
        (r) => r.title === require('node:path').basename(root),
      );
      assert.ok(folder);
      const page = await session.request({
        op: 'read',
        windowed: true,
        shelf: { id: folder.id },
      });
      assert.ok(page.shelf.total > 0);
      console.log(
        JSON.stringify({
          entries: plan.migration.count,
          bytes: plan.migration.bytes,
          peakKiB: process.resourceUsage().maxRSS,
          records,
        }),
      );
      return;
    }
    const files = after.rows.filter((r) => r.file === 'original');
    assert.equal(files.length, plan.migration.count);
    const scratch = fs.mkdtempSync(join(tmpdir(), 'media-export-'));
    let size = 0,
      largest = 0;
    try {
      for (const file of files) {
        const path = [file.title];
        let parent = after.rows[file.parent];
        while (parent.parent > 0) {
          path.unshift(parent.title);
          parent = after.rows[parent.parent];
        }
        const original = join(root, ...path),
          target = join(scratch, 'check');
        await call('export', file.id, pathToFileURL(target).href);
        assert.equal(await hashFile(target), await hashFile(original));
        size += file.size;
        largest = Math.max(largest, file.size);
        fs.unlinkSync(target);
      }
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
    assert.equal(size, plan.migration.bytes);
    await close();
    const loose = fs.readdirSync(join(dir, 'objects'));
    const allocated = loose.reduce(
      (n, f) => n + fs.statSync(join(dir, 'objects', f)).blocks * 512,
      0,
    );
    console.log(
      JSON.stringify({
        count: files.length,
        bytes: size,
        largest,
        uniqueLoose: loose.length,
        allocated,
        peakKiB: process.resourceUsage().maxRSS,
        records,
      }),
    );
  } finally {
    if (session) await close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
