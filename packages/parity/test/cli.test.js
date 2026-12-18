import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../bin/parity.js', import.meta.url));
const feature = 'parity/features/drafts.json';

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'parity-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const run = (status, ...args) => {
    const out = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' });
    assert.equal(out.status, status, out.stderr + out.stdout);
    return args.includes('--json') ? JSON.parse(out.stdout) : out.stdout;
  };
  const write = (file, data) => writeFileSync(join(cwd, file), data);
  const edit = (file, fn) => {
    const data = JSON.parse(readFileSync(join(cwd, file), 'utf8'));
    fn(data);
    write(file, JSON.stringify(data));
  };
  run(0, 'init');
  return { run, edit, write, git: (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim() };
}

test('fresh checks identify one drift and preserve the other client', t => {
  const { run, write } = fixture(t);
  assert.equal(run(0, 'check', '--strict', '--json').rows.length, 4);
  write('phone/probe.mjs', "console.log(JSON.stringify({ multiline: 'ab', blank: false }))");
  run(2, 'init');
  const { rows } = run(1, 'check', '--json');
  assert.deepEqual(rows.filter(r => r.status !== 'pass').map(r => [r.target, r.criterion]), [['phone', 'AC-drafts-1']]);
  assert.equal(run(0, 'check', '--target', 'desktop', '--json').filtered, true);
});

test('agent and human tasks share dependencies, scope and executable commands', t => {
  const { run } = fixture(t);
  const args = ['--feature', 'drafts', '--json'];
  const jobs = run(0, 'dispatch', ...args);
  assert.deepEqual(run(0, 'tasks', ...args), jobs);
  assert.deepEqual(jobs.at(-1).dependsOn, ['drafts-phone', 'drafts-desktop']);
  const [phone] = run(0, 'dispatch', ...args, '--role', 'phone');
  assert.deepEqual(phone.dependsOn, ['drafts-contract']);
  assert.deepEqual(phone.writeOnly, ['phone/']);
  assert.equal(phone.verify[0], 'parity');
  assert.match(run(0, 'tasks', '--feature', 'drafts', '--role', 'phone'), /parity check --feature drafts --target phone --strict/);
  run(0, ...phone.verify.slice(1));
});

test('logic cannot substitute for UI or inter-client delivery', t => {
  const { run, edit } = fixture(t);
  edit(feature, s => s.criteria.push(
    { id: 'AC-drafts-3', test: 'blank', expect: 'Observe picker', level: 'ui', require: [] },
    { id: 'AC-drafts-4', test: 'deliver', expect: 'Receive text', level: 'pair', require: [] },
  ));
  const result = run(0, 'check', '--json');
  assert.equal(result.selectedComplete, false);
  assert.equal(result.rows.filter(r => r.status === 'planned').length, 4);
  assert.deepEqual(run(1, 'check', '--level', 'pair', '--json').rows.map(r => r.target).sort(), ['desktop->phone', 'phone->desktop']);
  run(1, 'check', '--strict');
  run(2, 'check', '--level', 'pair', '--target', 'phone');
});

test('missing, incomplete and unsuccessful runners fail closed', t => {
  const { run, edit, write } = fixture(t);
  edit('parity.json', c => c.runners.pop());
  assert.equal(run(1, 'check', '--json').rows.filter(r => r.status === 'missing').length, 2);
  for (const code of ['process.exit(7)', 'console.log("bad")', 'console.log("{}")']) {
    write('desktop/probe.mjs', code);
    const result = run(1, 'check', '--target', 'desktop', '--json');
    assert.ok(result.rows.every(r => r.status === 'error'));
  }
});

test('reject ambiguous or invalid specs and filters', t => {
  const { run, edit } = fixture(t);
  run(2, 'plan', '--target', 'unknown');
  run(2, 'dispatch', '--feature', 'drafts', '--role', 'unknown');
  edit(feature, s => s.criteria.push(s.criteria[0]));
  run(2, 'plan');
  edit(feature, s => s.criteria.pop());
  edit('parity.json', s => s.owners.phone.paths.push('desktop/nested/'));
  run(2, 'plan');
});

test('review uses the original scope even if a worker edits the policy', t => {
  const { run, edit, git, write } = fixture(t);
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=Parity', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD');
  const args = ['review', '--feature', 'drafts', '--role', 'phone', '--base', base, '--json'];
  write('phone/new.txt', 'ok');
  assert.equal(run(0, ...args).inScope, true);
  edit('parity.json', c => c.owners.phone.paths.push('private/'));
  write('unassigned.txt', 'outside');
  git('add', 'parity.json');
  assert.deepEqual(run(1, ...args).outside, ['parity.json', 'unassigned.txt']);
});
