const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { setTimeout: sleep } = require('node:timers/promises');
const { protection } = require('./home-protection.cjs');
const { homeAccount } = require('./home-account.cjs');
const runtime = process.env.HOME_RUNTIME;

test(
  'daily backups catch up after sleep, retry a disconnected drive and respect Stop',
  { skip: !runtime },
  async (t) => {
    const { startHome } = require(join(runtime, 'home.cjs'));
    const base = fs.mkdtempSync(join(tmpdir(), 'cg-schedule-'));
    t.after(() => fs.rmSync(base, { recursive: true, force: true }));
    const directory = join(base, 'Home-v1'),
      path = join(base, 'drive'),
      missing = join(base, 'unmounted');
    fs.mkdirSync(directory);
    fs.mkdirSync(path);
    const owner = await startHome(runtime, directory);
    t.after(() => owner.close());
    const timers = [];
    const minute = 60000;
    const hour = 60 * minute;
    const day = 24 * hour;
    let wall = Date.UTC(2026, 0, 1);
    let elapsed = 0;
    // A suspended laptop can pass the displayed backup time without
    // advancing the clock used by its pending timeout.
    function advance(wallTime, awakeTime = wallTime) {
      wall += wallTime;
      elapsed += awakeTime;
      const pending = timers.at(-1);
      if (pending.delay <= awakeTime) pending.fire();
    }
    const vault = protection({
      directory,
      runtime,
      ai: false,
      now: () => wall,
      monotonic: () => elapsed,
      account: homeAccount(() => assert.fail('Unexpected network request')),
      setTimer: (fire, delay) => {
        const timer = { fire, delay };
        timers.push(timer);
        return timer;
      },
    });
    t.after(() => vault.close());
    const status = () => vault.command({ op: 'status' });
    async function finish() {
      for (let i = 0; i < 400; i++) {
        const state = await status();
        if (!state.busy) return state;
        await sleep(25);
      }
      assert.fail('Transfer never finished');
    }
    const count = () =>
      fs.readdirSync(join(path, 'Crux Garden Backups', 'snapshots')).length;
    await vault.selectDrive(path);
    const { revision } = await status();
    const input = {
      revision,
      op: 'backup',
      destination: 'drive',
      confirm: true,
      daily: true,
      passphrase: 'fixture-only recovery phrase',
    };
    await vault.command(input);
    await assert.rejects(vault.command(input), /progress/);
    assert.equal((await finish()).daily, 'drive');
    assert.equal(count(), 1);
    assert.equal((await status()).next, wall + day);
    fs.renameSync(path, missing);
    advance(3 * day, minute);
    const missed = await finish();
    assert.equal(missed.next, wall + hour, 'Retry one hour after waking');
    assert.match(missed.result.error, /original drive/);
    assert.equal(fs.existsSync(path), false);

    fs.renameSync(missing, path);
    advance(hour - 5000);
    assert.equal((await status()).busy, false);
    assert.equal(timers.at(-1).delay, 5000);
    advance(2 * hour, 5000);
    const resumed = await finish();
    assert.equal(resumed.daily, 'drive');
    assert.equal(resumed.next, wall + day);
    assert.equal(count(), 2);
    timers[0].fire();
    assert.equal((await status()).busy, false);
    await vault.command({ op: 'stopDaily', revision });
    advance(day);
    assert.equal((await status()).busy, false);
    await vault.command(input);
    await vault.command({ op: 'cancel', revision });
    assert.match((await finish()).result.error, /Stopped/);
    assert.equal(count(), 2);
    await vault.command(input);
    await finish();

    // A rollback must not postpone the next copy past 24 hours of
    // elapsed time. The panel should show the adjusted deadline.
    advance(-day, day - 1000);
    assert.equal((await status()).next, wall + 1000);
    assert.equal((await status()).busy, false);

    // A Stop request can race the scheduled start. Finish that copy
    // without arming the next one.
    const started = timers.at(-1);
    advance(1000);
    const stopping = await vault.command({ op: 'stopDaily', revision });
    assert.equal(stopping.busy, true);
    assert.equal((await finish()).daily, undefined);
    assert.equal(count(), 4);
    assert.equal(timers.at(-1), started);

    // A disconnected drive must not revive a stopped schedule on error.
    await vault.command(input);
    await finish();
    fs.renameSync(path, missing);
    const failed = timers.at(-1);
    advance(day);
    await vault.command({ op: 'stopDaily', revision });
    const stopped = await finish();
    assert.match(stopped.result.error, /original drive/);
    assert.equal(stopped.daily, undefined);
    assert.equal(timers.at(-1), failed);

    fs.renameSync(missing, path);
    await vault.command(input);
    await finish();
    await vault.close();
    advance(day);
    assert.equal((await status()).daily, undefined);
    assert.equal(count(), 6);
  },
);
