const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { openFiles } = require('./file-owner.cjs');
const { review } = require('./gog-backup.cjs');

function temp(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-games-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const url = (dir) => pathToFileURL(dir).href;

test('GOG review rejects mixed, missing, empty and nested originals', async (t) => {
  for (const names of [
    ['setup_a.exe', 'setup_b.exe'],
    ['setup_a.exe', 'setup_a-2.bin'],
    ['setup_a.exe', 'setup_b-1.bin'],
    ['setup_a.exe', 'setup_a-1.bin', 'setup_a-3.bin'],
    ['setup_a.exe', 'setup_a-01.bin'],
    ['setup_a-1.bin'],
    ['setup_a.sh', 'setup_a-1.bin'],
    ['setup_a.exe', 'unexpected.txt'],
    ['setup.exe', 'other.pdf'],
    ['setup_a.exe', '.hidden'],
    ['setup_a.exe', 'setup_a.bin'],
  ]) {
    const folder = temp(t);
    for (const file of names) fs.writeFileSync(join(folder, file), 'fixture');
    await assert.rejects(review(folder));
  }
  const folder = temp(t);
  fs.writeFileSync(join(folder, 'setup.exe'), '');
  await assert.rejects(review(folder));
  fs.writeFileSync(join(folder, 'setup.exe'), 'fixture');
  fs.mkdirSync(join(folder, 'subfolder'));
  await assert.rejects(review(folder));
  for (const [format, platform] of [
    ['sh', 'Linux'],
    ['dmg', 'macOS'],
    ['pkg', 'macOS'],
    ['exe', 'Windows'],
  ]) {
    const dir = temp(t);
    fs.writeFileSync(join(dir, 'offline.' + format), 'fixture');
    assert.equal((await review(dir)).platform, platform);
  }
});

async function fixture(t, progress, signal) {
  const profile = temp(t),
    dir = temp(t),
    dest = temp(t);
  const folder = join(dir, 'Moonlight');
  fs.mkdirSync(folder);
  const files = {
    'setup_game.exe': Buffer.from('synthetic header'),
    'setup_game-1.bin': Buffer.alloc(40, 27),
    'setup_game-2.bin': Buffer.alloc(4 * 1024 * 1024, 92),
  };
  for (const [name, data] of Object.entries(files))
    fs.writeFileSync(join(folder, name), data);
  let owner, state;
  const restart = async () => {
    if (owner) await owner.close();
    owner = await openFiles(
      resolve(process.env.FILES_API),
      profile,
      progress,
      () => 'off',
      false,
      async () => {},
    );
    state = await owner.request({ op: 'read', windowed: true });
  };
  await restart();
  t.after(() => owner.close());
  const send = async (op, value, id = state.rows[0].id, browser = false) => {
    const result = await owner.request(
      {
        op,
        windowed: true,
        id,
        revision: state.revision,
        value,
        browser,
      },
      op === 'migrate' && signal && !signal.aborted ? signal : undefined,
    );
    if (result.rows) state = result;
    return result;
  };
  const inspect = () => send('inspect', { urls: [url(folder)], folder: 'gog' });
  const approve = () => ({
    approve: state.migration.gog.review,
    files: state.migration.count,
  });
  return {
    inspect,
    send,
    approve,
    restart,
    profile,
    folder,
    dest,
    files,
    rows: () => state.rows,
  };
}

test('verified GOG backup survives restart and restores all originals, no overwrites or hidden files', async (t) => {
  const {
    inspect,
    send,
    approve,
    restart,
    profile,
    folder,
    dest,
    files,
    rows,
  } = await fixture(t);
  assert.ok(
    (
      await send(
        'inspect',
        { urls: [url(folder)], folder: 'gog' },
        undefined,
        true,
      )
    ).error,
  );
  const first = await inspect();
  assert.ifError(first.error);
  assert.equal(first.migration.count, 3);
  assert.equal(first.migration.gog.platform, 'Windows');
  assert.equal(first.migration.gog.installer, 'setup_game.exe');
  assert.ok((await send('migrate', { ...approve(), files: 2 })).error);
  assert.ok((await send('migrate', approve(), undefined, true)).error);
  assert.ifError((await send('migrate', approve())).error);
  fs.rmSync(folder, { recursive: true });
  await restart();
  const archive = rows().find((item) => item.gogBackup);
  assert.equal(archive.title, 'Moonlight');
  const { receipt } = await send('transferHistory', { index: 0 });
  assert.equal(receipt.source, 'GOG installers');
  assert.equal(receipt.verified, 3);
  const restore = (to, browser) =>
    send('restoreGog', url(to), archive.id, browser);
  assert.ok((await restore(dest, true)).error);
  assert.ok((await restore(profile)).error);
  assert.deepEqual(fs.readdirSync(dest), []);
  assert.ifError((await restore(dest)).error);
  const output = join(dest, 'Moonlight');
  assert.deepEqual(fs.readdirSync(output).sort(), Object.keys(files).sort());
  for (const [name, data] of Object.entries(files))
    assert.deepEqual(fs.readFileSync(join(output, name)), data);
  fs.writeFileSync(join(output, 'setup_game.exe'), 'preserve this');
  assert.ok((await restore(dest)).error);
  assert.equal(
    fs.readFileSync(join(output, 'setup_game.exe'), 'utf8'),
    'preserve this',
  );
  const bin = rows().find((item) => item.title === 'setup_game-1.bin');
  assert.ifError((await send('trash', true, bin.id)).error);
  const another = temp(t);
  assert.ok((await restore(another)).error);
  assert.deepEqual(fs.readdirSync(another), []);
});

test('a changed GOG source cannot create a restore action for a partial set', async (t) => {
  const { inspect, send, approve, folder, rows } = await fixture(t);
  await inspect();
  fs.writeFileSync(join(folder, 'setup_game.exe'), 'different');
  assert.ok((await send('migrate', approve())).error);
  assert.ok(!rows().some((item) => item.gogBackup));
});

test('an interrupted GOG import becomes restorable only after verified resume', async (t) => {
  const pause = new AbortController();
  const { inspect, send, approve, restart, rows, dest } = await fixture(
    t,
    (done, total) => {
      if (done === 2 && total === 4) pause.abort();
    },
    pause.signal,
  );
  await inspect();
  const result = await send('migrate', approve());
  assert.equal(result.migration.completed, 2);
  assert.ok(!rows().some((item) => item.gogBackup));
  await restart();
  assert.ok(!rows().some((item) => item.gogBackup));
  assert.ifError((await send('migrate')).error);
  const archive = rows().find((item) => item.gogBackup);
  assert.equal(rows().filter((item) => item.gogBackup).length, 1);
  assert.ifError((await send('restoreGog', url(dest), archive.id)).error);
  assert.equal(fs.readdirSync(join(dest, 'Moonlight')).length, 3);
});

test('only a selected local folder of standalone files can be a backup', async (t) => {
  const { send, folder } = await fixture(t);
  const inspect = (dir) => send('inspect', { urls: [url(dir)], folder: 'gog' });
  const another = temp(t);
  fs.symlinkSync(folder, join(another, 'games'), 'junction');
  assert.ok((await inspect(join(another, 'games'))).error);
  fs.linkSync(join(folder, 'setup_game.exe'), join(another, 'setup.exe'));
  assert.ok((await inspect(folder)).error);
});
