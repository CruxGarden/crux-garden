// Integration contract for the installed CLI. The standalone project's
// own tests run in CruxGarden/parity across macOS, Windows and Linux.
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

function run(status, ...args) {
  const out = spawnSync(process.execPath, [
    'node_modules/@cruxgarden/parity/bin/parity.js', ...args, '--json',
  ], { encoding: 'utf8' });
  assert.equal(out.status, status, out.stderr + out.stdout);
  return JSON.parse(out.stdout);
}

test('Home assigns the four clients independently and keeps pair tests in integration', () => {
  const jobs = run(0, 'dispatch', '--feature', 'messages');
  const byRole = Object.fromEntries(jobs.map(j => [j.role, j]));
  const roles = { qt: 'desktop', react: 'web', ios: 'ios', android: 'android' };
  for (const [role, target] of Object.entries(roles)) {
    const job = byRole[role];
    assert.deepEqual(job.targets, [target]);
    assert.deepEqual(job.dependsOn, ['messages-contract']);
    assert.ok(job.criteria.every(c => c.level !== 'pair'));
    assert.ok(byRole.integration.dependsOn.includes(job.id));
  }
  assert.equal(byRole.integration.criteria.filter(c => c.level === 'pair').length, 2);
});

test('local messaging UI checks do not claim paired delivery or privacy coverage', () => {
  const plan = run(0, 'plan', '--feature', 'messages', '--level', 'pair');
  const directions = new Set(plan.rows.map(r => r.target));
  assert.equal(directions.size, 12);
  assert.ok(directions.has('ios->android') && directions.has('android->ios'));
  const ui = run(0, 'plan', '--feature', 'messages', '--level', 'ui');
  assert.deepEqual(ui.rows.filter(r => r.required).map(r => r.test).sort(),
    ['addressed', 'compose', 'group', 'independent', 'media', 'people', 'profiles', 'rejection', 'scope', 'shared']);
  const report = run(1, 'check', '--feature', 'messages', '--level', 'pair', '--strict');
  assert.equal(report.gate, false);
  assert.equal(report.selectedComplete, false);
  assert.ok(report.rows.every(r => r.status === 'planned'));
});

test('the Qt weather task carries its own strict test command', () => {
  const [task] = run(0, 'dispatch', '--feature', 'weather', '--role', 'qt');
  assert.deepEqual(task.verify, ['parity', 'check', '--feature', 'weather', '--target', 'desktop', '--strict']);
  assert.ok(task.writeOnly.includes('tools/parity/probes/home.h'));
});

test('Calendar on Home requires the same four owner journeys on desktop and web', () => {
  const { rows } = run(0, 'plan', '--feature', 'calendar-owner', '--level', 'ui');
  for (const target of ['desktop', 'web']) {
    const required = rows.filter(row => row.target === target && row.required);
    assert.deepEqual(required.map(row => row.test).sort(),
      ['calendar-edit', 'retry-save', 'schedule', 'timer-sound']);
    assert.ok(required.every(row => row.status === 'required'));
  }
  const [qt] = run(0, 'dispatch', '--feature', 'calendar-owner', '--role', 'qt');
  assert.ok(qt.writeOnly.includes('tools/parity/probes/owner/'));
});

test('Household requires both owner entry points for grants and tab handoff', () => {
  const { rows } = run(0, 'plan', '--feature', 'household', '--level', 'ui');
  for (const target of ['desktop', 'web']) {
    const required = rows.filter(row => row.target === target && row.required);
    assert.deepEqual(required.map(row => row.test).sort(),
      ['appliance-access', 'background-reminder', 'calendar-access']);
  }
});

// The pinned CLI sends every test with an expected value to each runner
// for that feature and level, including checks outside the required set.
test('Files runners receive only the checks their client implements', () => {
  const { rows } = run(0, 'plan', '--level', 'logic');
  const { runners } = JSON.parse(readFileSync('parity.json', 'utf8'));
  const suites = [
    ['personal-files', ['android', 'desktop', 'ios', 'web'], ['atlas', 'find', 'placement', 'recovery', 'tags']],
    ['phone-files', ['android', 'ios'], ['import-batch', 'playback-positions']],
  ];
  for (const [feature, targets, tests] of suites) {
    const active = runners.filter(r => r.feature === feature && r.level === 'logic');
    assert.deepEqual(active.map(r => r.target).sort(), targets);
    for (const target of targets) {
      const assigned = rows.filter(row => row.feature === feature && row.target === target);
      assert.deepEqual(assigned.map(row => row.test).sort(), tests);
      assert.ok(assigned.every(row => row.required), target + ' received extra tests');
    }
  }
});

test('personal Files assigns shared outcomes with separate client and test paths', () => {
  const jobs = run(0, 'dispatch', '--feature', 'personal-files');
  const owners = {
    qt: ['apps/home-desktop/', 'tools/home-runtime/home.test.cjs'],
    react: ['apps/home-web/', 'tools/home-runtime/browser.test.cjs', 'tools/parity/probes/files/browser.cjs'],
    ios: ['apps/home-ios/', 'tools/parity/ios-trial.py', 'tools/parity/probes/files/main.swift'],
    android: ['apps/home-android/', 'tools/parity/android-trial.py', 'tools/parity/probes/files/Files.kt'],
  };
  for (const [role, paths] of Object.entries(owners)) {
    const job = jobs.find(j => j.role === role);
    const shared = job.criteria.filter(c => c.level === 'logic');
    assert.deepEqual(shared.map(c => c.test), ['find','placement','recovery','atlas','tags']);
    const actions = job.criteria.filter(c => c.level === 'ui');
    assert.deepEqual(actions.map(c => [c.test, c.require]), [['local-trail', ['web']], ['local-copy', ['web']], ['local-playback', ['web']], ['local-preview', ['web']], ['local-history', ['web']]]);
    for (const path of paths) {
      assert.deepEqual(jobs.filter(j => j.writeOnly.includes(path)).map(j => j.role), [role]);
    }
  }
  const contract = jobs.find(j => j.role === 'contract');
  assert.ok(contract.writeOnly.includes('tools/parity/files.cjs'));
  assert.ok(contract.writeOnly.includes('tools/parity/files.py'));
});

test('Home scene source and lighting stay in step across client builds', async () => {
  const {createHash} = await import('node:crypto');
  const source = readFileSync('apps/home-scene/plasma.frag');
  const digest = createHash('sha256').update(source).digest('hex');
  const metal = readFileSync('apps/home-ios/trial/Plasma.msl', 'utf8');
  assert.ok(metal.includes('plasma.frag SHA256 ' + digest),
    'Regenerate the Metal shader with apps/home-scene/metal');
  const styles = JSON.parse(readFileSync('apps/home-scene/lighting.json', 'utf8'));
  assert.deepEqual(Object.keys(styles), ['dawn', 'day', 'twilight', 'evening', 'night', 'midnight']);
  const luminance = hex => {
    assert.match(hex, /^[a-f0-9]{6}$/);
    const linear = hex.match(/../g).map(v => parseInt(v, 16) / 255)
      .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  };
  for (const style of Object.values(styles)) {
    assert.equal(style.light.length, 6);
    assert.ok(style.light.every(Number.isFinite));
    assert.deepEqual(Object.keys(style.weather), ['rain', 'storm', 'snow']);
    for (const [weather, tones] of Object.entries({clear: style, ...style.weather})) {
      if (style.name === 'Midnight') {
        for (const value of Object.values(tones).filter(v => typeof v === 'string' && v !== 'Midnight'))
          assert.equal(new Set(value.match(/../g)).size, 1, weather + ' ' + value);
      }
      function check(foreground, background, minimum = 4.5) {
        const a = luminance(tones[foreground]), b = luminance(tones[background]);
        const ratio = (Math.max(a,b)+0.05)/(Math.min(a,b)+0.05);
        assert.ok(ratio >= minimum, [style.name, weather, foreground, background, ratio].join(' '));
      }
      for (const token of ['action', 'panel', 'rest', 'field', 'hover', 'pressed']) {
        check('ink', token);
        check('quiet', token, 3);
      }
      // Match ControlFrost's focus cue against surrounding, unpressed fills.
      for (const token of ['panel', 'field', 'rest', 'action', 'hover']) {
        check('active', token, 3);
      }
      check('quiet', 'panel');
      check('activeInk', 'active');
    }
  }
});

test('Plasma exports the same five natural layers to each client', async () => {
  const { channels, forestWave } = await import('../../apps/home-scene/forest.mjs');
  const lights = JSON.parse(readFileSync('apps/home-scene/lighting.json', 'utf8'));
  const balances = JSON.parse(readFileSync('tools/ambience/garden_mixes.json', 'utf8'));
  assert.deepEqual(channels, ['air', 'water', 'leaves', 'rain', 'wildlife']);
  for (const [id, preset] of Object.entries(lights)) {
    const mix = balances[id === 'day' ? 'daylight' : id];
    assert.deepEqual(preset.forest, channels.map(name => mix[name]));
  }
  assert.equal(lights.midnight.forest[4], 0);
  for (const name of channels) {
    const wave = forestWave(name);
    assert.equal(wave.toString('ascii', 8, 12), 'WAVE');
    const bytes = wave.readUInt32LE(40);
    assert.equal(bytes, wave.length - 44);
    assert.equal(bytes, 24 * wave.readUInt32LE(24) * 2);
    assert.ok(bytes < 1024 * 1024);
    assert.equal(wave.readInt16LE(44), 0);
    assert.equal(wave.readInt16LE(wave.length-2), 0);
    let peak = 0;
    for (let offset=44; offset<wave.length; offset+=2)
      peak = Math.max(peak, Math.abs(wave.readInt16LE(offset)));
    assert.equal(peak, 5800);
  }
});
