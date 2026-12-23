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
  'scheduled backups retry a disconnected drive, reject stale callbacks and stop at quit',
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
    const vault = protection({
      directory,
      runtime,
      ai: false,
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
    assert.equal(timers[0].delay, 86400000);
    fs.renameSync(path, missing);
    timers[0].fire();
    assert.match((await finish()).result.error, /original drive/);
    assert.equal(timers[1].delay, 3600000);
    assert.equal(fs.existsSync(path), false);
    fs.renameSync(missing, path);
    timers[1].fire();
    assert.equal((await finish()).daily, 'drive');
    assert.equal(count(), 2);
    timers[0].fire();
    assert.equal((await status()).busy, false);
    await vault.command({ op: 'stopDaily', revision });
    timers[2].fire();
    assert.equal((await status()).busy, false);
    await vault.command(input);
    await vault.command({ op: 'cancel', revision });
    assert.match((await finish()).result.error, /Stopped/);
    assert.equal(count(), 2);
    await vault.command(input);
    await finish();
    await vault.close();
    timers.at(-1).fire();
    assert.equal((await status()).daily, undefined);
    assert.equal(count(), 3);
  },
);
