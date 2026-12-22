// Optional Mac integration test with Kiwix Serve and the indexed English
// Knots archive. Never write to the original archive or a real profile.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { tmpdir } = require('node:os');
const { createServer } = require('node:net');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');

async function main() {
  assert.equal(process.platform, 'darwin');
  const runtime = resolve(process.env.HOME_RUNTIME);
  const { startHome } = require(join(runtime, 'home.cjs'));
  const archive = resolve(process.env.KIWIX_ARCHIVE);
  const binary = resolve(process.env.KIWIX_SERVE);
  await fs.access(archive);
  await fs.access(binary);
  const dir = await fs.mkdtemp(join(tmpdir(), 'crux-editions-'));
  const profile = join(dir, 'profile');
  let home, child, state, closed;
  const mounts = [];
  async function send(op, value) {
    const result = await home.request({
      op,
      value,
      windowed: true,
      id: state?.rows[0].id,
      revision: state?.revision,
    });
    assert.ifError(result.error);
    if (result.rows) state = result;
    return result.mediaLibrary;
  }
  async function share(app, folder) {
    await send('mediaLibrary', {
      app,
      action: 'share',
      folders: [folder],
      consent: 'current-and-future',
    });
    const { path } = await send('mediaLibrary', { app, action: 'mount' });
    assert.ok(path);
    mounts.push(path);
    return join(path, folder);
  }
  try {
    await fs.mkdir(profile);
    home = await startHome(runtime, profile);
    await send('read');
    const games = await share('retroarch', 'Games');
    const editions = await share('kiwix', 'Archives');
    const game = join(dir, 'Original.nes');
    const bytes = Buffer.alloc(16 + 16384);
    bytes.set([78, 69, 83, 26, 1]);
    await fs.writeFile(game, bytes);
    for (const file of [archive, game]) {
      await send('inspect', {
        urls: [pathToFileURL(file).href],
        folder: false,
      });
      await send('migrate');
    }
    await fs.unlink(game);
    const titles = await fs.readdir(games);
    assert.equal(titles.length, 1);
    assert.deepEqual(await fs.readFile(join(games, titles[0])), bytes);
    const books = await fs.readdir(editions);
    assert.equal(books.length, 1);
    const listener = createServer().listen(0, '127.0.0.1');
    await once(listener, 'listening');
    const { port } = listener.address();
    await new Promise((done) => listener.close(done));
    child = spawn(
      binary,
      ['-i', '127.0.0.1', '-p', String(port), '-b', join(editions, books[0])],
      { stdio: 'ignore' },
    );
    closed = once(child, 'close').catch(() => {});
    for (let i = 0; i < 80 && child.exitCode === null; i++) {
      const res = await fetch(
        'http://127.0.0.1:' +
          port +
          '/search?format=xml&pageLength=5&pattern=bowline',
        { signal: AbortSignal.timeout(5000), redirect: 'error' },
      ).catch(() => null);
      if (res?.ok) {
        const body = await res.text();
        assert.ok(
          /<item>[\s\S]*?<title>[^<]*bowline/i.test(body),
          'No matching article',
        );
        console.log(
          'Separate game and archive mounts passed. Kiwix found Bowline in the live Garden archive.',
        );
        return;
      }
      await wait(125);
    }
    throw Error('Kiwix did not return search results.');
  } finally {
    if (child) {
      child.kill();
      await closed;
    }
    await home?.close();
    for (const path of mounts)
      assert.equal((await fs.stat(path)).dev, (await fs.stat(dir)).dev);
    await fs.rm(dir, { recursive: true, force: true });
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
