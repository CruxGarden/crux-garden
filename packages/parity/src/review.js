import { execFileSync } from 'node:child_process';

// Audit names only. Never execute test code from a returned branch during review.
export function review(root, base, job) {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(base))
    throw new Error('Use the full --base commit from a clean dispatch');
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  if (git('rev-parse', '--show-prefix').trim()) throw new Error('Review from the Git root');
  git('merge-base', '--is-ancestor', base, 'HEAD');
  const config = JSON.parse(git('show', base + ':parity.json'));
  const scope = job.role === 'contract' ? ['parity.json', job.spec, ...(config.contract ?? [])] :
    job.role === 'integration' ? config.integration : config.owners[job.role]?.paths;
  if (!scope) throw new Error('Role missing at base revision');
  const files = [
    git('diff', '--name-only', '--no-renames', '-z', base, '--'),
    git('diff', '--cached', '--name-only', '--no-renames', '-z', base, '--'),
    git('ls-files', '--others', '--exclude-standard', '-z'),
  ];
  const changed = [...new Set(files.flatMap(s => s.split('\0')).filter(Boolean))].sort();
  const outside = changed.filter(f => !scope.some(s => s.endsWith('/') ? f.startsWith(s) : f === s));
  return { task: job.id, base, changed, outside, inScope: !outside.length };
}
