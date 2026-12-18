// Integration contract for the installed CLI. The standalone project's
// own tests run in CruxGarden/parity across macOS, Windows and Linux.
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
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

test('planned messaging cannot be mistaken for a passing check', () => {
  const plan = run(0, 'plan', '--feature', 'messages', '--level', 'pair');
  const directions = new Set(plan.rows.map(r => r.target));
  assert.equal(directions.size, 12);
  assert.ok(directions.has('ios->android') && directions.has('android->ios'));
  const report = run(1, 'check', '--feature', 'messages', '--strict');
  assert.equal(report.gate, false);
  assert.equal(report.selectedComplete, false);
  assert.ok(report.rows.every(r => r.status === 'planned'));
});

test('the Qt weather task carries its own strict test command', () => {
  const [task] = run(0, 'dispatch', '--feature', 'weather', '--role', 'qt');
  assert.deepEqual(task.verify, ['parity', 'check', '--feature', 'weather', '--target', 'desktop', '--strict']);
  assert.ok(task.writeOnly.includes('tools/parity/probes/home.h'));
});
