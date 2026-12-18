import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { suite } from './project.js';

function run(root, runner, tests) {
  const [cmd, ...args] = runner.command;
  const child = spawnSync(cmd, args, {
    cwd: root, encoding: 'utf8', timeout: 900000, killSignal: 'SIGKILL',
    input: JSON.stringify({ feature: runner.feature, level: runner.level, target: runner.target, tests }),
    maxBuffer: 4194304,
  });
  if (child.error) throw child.error;
  if (child.status !== 0) throw new Error('Runner exited ' + (child.signal ?? child.status) + ' ' + child.stderr.slice(-1600));
  const data = JSON.parse(child.stdout);
  if (!data || Array.isArray(data) || typeof data !== 'object' ||
      Object.keys(data).length !== tests.length || tests.some(t => !Object.hasOwn(data, t) || data[t] === null))
    throw new Error('Expected one observation for each of ' + tests.join(', '));
  return data;
}

// No on-disk test cache. Each suite gets one process per invocation.
export function check(project, rows, log) {
  const results = new Map();
  return rows.map(({ expected, ...row }) => {
    const key = suite(row), runner = project.runners.get(key);
    if (!runner || expected == null) return { ...row, status: row.required ? 'missing' : 'planned' };
    row.environment = runner.environment;
    if (!results.has(key)) {
      const tests = rows.filter(r => suite(r) === key && r.expected != null).map(r => r.test);
      log('Running ' + key + ' (' + runner.environment + ')');
      try { results.set(key, run(project.root, runner, tests)); }
      catch (error) { results.set(key, error); }
    }
    const result = results.get(key);
    if (result instanceof Error) return { ...row, status: 'error', reason: result.message };
    const actual = result[row.test];
    return isDeepStrictEqual(actual, expected) ? { ...row, status: 'pass', actual } :
      { ...row, status: 'fail', actual, expected };
  });
}

export function success(rows, strict) {
  return rows.some(r => r.status === 'pass') && rows.every(r => r.status === 'pass' ||
    (!strict && !r.required && r.status === 'planned'));
}
