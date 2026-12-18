import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const slug = x => typeof x === 'string' && /^[a-z][a-z0-9-]*$/.test(x);
const text = x => typeof x === 'string' && x.trim() !== '';
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const unique = xs => Array.isArray(xs) && new Set(xs).size === xs.length;
const read = file => JSON.parse(readFileSync(file, 'utf8'));
function requireThat(ok, message) {
  if (!ok) throw new Error(message);
}
function fields(obj, keys, where) {
  requireThat(object(obj) && Object.keys(obj).every(k => keys.includes(k)), 'Invalid fields in ' + where);
}

export function revision(cwd) {
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    return { base: git('rev-parse', 'HEAD'), dirty: Boolean(git('status', '--porcelain')) };
  } catch {
    return { base: null, dirty: null };
  }
}

export function load(root) {
  const config = read(join(root, 'parity.json'));
  fields(config, ['version', 'owners', 'integration', 'contract', 'runners'], 'parity.json');
  requireThat(config.version === 1 && object(config.owners) && Array.isArray(config.runners), 'Expected version 1, owners and runners');
  const targets = [], paths = [];
  const scope = (list, role) => {
    requireThat(Array.isArray(list) && list.length, 'Missing write scope for ' + role);
    for (const raw of list) {
      requireThat(text(raw) && !/[\\:\x00-\x1f]/.test(raw), 'Invalid scope for ' + role);
      const path = raw.toLowerCase().replace(/\/$/, '');
      requireThat(!path.split('/').some(s => ['', '.', '..', '.git'].includes(s)), 'Unsafe scope ' + raw);
      requireThat(!paths.some(p => p === path || p.startsWith(path + '/') || path.startsWith(p + '/')), 'Overlapping scope ' + raw);
      paths.push(path);
    }
  };
  requireThat(config.contract === undefined || Array.isArray(config.contract), 'Invalid contract paths');
  scope(['parity.json', 'parity/features/', ...(config.contract ?? [])], 'contract');
  scope(config.integration, 'integration');
  for (const [role, owner] of Object.entries(config.owners)) {
    requireThat(slug(role) && !['contract', 'integration'].includes(role), 'Invalid role ' + role);
    fields(owner, ['targets', 'paths'], role);
    requireThat(Array.isArray(owner.targets) && owner.targets.length && owner.targets.every(slug), 'Invalid targets for ' + role);
    targets.push(...owner.targets);
    scope(owner.paths, role);
  }
  requireThat(targets.length && unique(targets), 'Each target needs one owner');
  const pairs = targets.flatMap(a => targets.filter(b => b !== a).map(b => a + '->' + b));
  const folder = join(root, 'parity/features');
  const specs = new Map(), rows = [];
  for (const file of readdirSync(folder).sort().filter(f => f.endsWith('.json'))) {
    const name = file.slice(0, -5), spec = read(join(folder, file));
    fields(spec, ['title', 'goal', 'criteria'], file);
    requireThat(slug(name) && text(spec.title) && text(spec.goal) && Array.isArray(spec.criteria) && spec.criteria.length, 'Invalid feature ' + file);
    specs.set(name, spec);
    const ids = new Set(), tests = new Set();
    for (const c of spec.criteria) {
      fields(c, ['id', 'level', 'require', 'test', 'expect', 'expected'], file);
      const key = c.level + '/' + c.test;
      requireThat(typeof c.id === 'string' && new RegExp('^AC-' + name + '-[1-9][0-9]*$').test(c.id) && !ids.has(c.id) &&
        ['logic', 'ui', 'device', 'pair'].includes(c.level) && slug(c.test) && !tests.has(key) && text(c.expect),
        'Invalid or duplicate criterion in ' + file + ' (' + c.id + ')');
      ids.add(c.id);
      tests.add(key);
      const clients = c.level === 'pair' ? pairs : targets;
      requireThat(clients.length && (c.require === 'all' || (unique(c.require) && c.require.every(t => clients.includes(t)))), 'Invalid requirements for ' + c.id);
      for (const target of clients) {
        const required = c.require === 'all' || c.require.includes(target);
        rows.push({ feature: name, criterion: c.id, level: c.level, test: c.test, target, required, expected: c.expected });
      }
    }
  }
  requireThat(specs.size, 'No feature specifications');
  const runners = new Map();
  for (const runner of config.runners) {
    fields(runner, ['feature', 'level', 'target', 'environment', 'command'], 'runner');
    const { feature, level, target, environment, command } = runner;
    const key = suite(runner);
    requireThat([feature, level, target].every(text) && rows.some(r => suite(r) === key) &&
      !runners.has(key) && text(environment) && Array.isArray(command) && command.length && command.every(text),
      'Invalid or repeated runner ' + key);
    runners.set(key, runner);
  }
  return { root, config, targets, pairs, specs, rows, runners };
}

export const suite = row => [row.feature, row.level, row.target].join('/');

export function select(project, { feature, target = [], level }) {
  if (feature !== undefined) requireThat(project.specs.has(feature), 'Unknown feature ' + feature);
  for (const t of target) requireThat([...project.targets, ...project.pairs].includes(t), 'Unknown target ' + t);
  const rows = project.rows.filter(r => (feature === undefined || r.feature === feature) &&
    (!target.length || target.includes(r.target)) && (level === undefined || r.level === level));
  requireThat(rows.length, 'No matching criteria');
  return rows;
}
