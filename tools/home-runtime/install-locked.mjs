// Both source kits and their CI checks use the same runtime lock.
// A raw.githubusercontent.com outage need not prevent a build when GitHub
// can serve the same committed file through its repository contents API.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const runtime = 'tools/home-runtime';
const options = ['--prefix', runtime, '--ignore-scripts', '--no-bin-links'];
const ci = ['ci', ...options, '--fetch-retries=5', '--fetch-retry-factor=2'];

async function cachePinnedApi(error) {
  if (!/^E5\d\d$/.test(error?.code)) return false;
  const url = error.summary?.match(/ - GET (\S+)/)?.[1];
  const pin = /^https:\/\/raw\.githubusercontent\.com\/CruxGarden\/app\/([a-f0-9]{40})\/(electron\/vendor\/cruxgarden-local-api-[\w.-]+\.tgz)$/.exec(url);
  if (!pin) return false;

  const lock = JSON.parse(await readFile(join(runtime, 'package-lock.json'), 'utf8'));
  const api = lock.packages?.['node_modules/@cruxgarden/local-api'];
  if (url !== api?.resolved || !/^sha512-[a-zA-Z0-9+/]{86}==$/.test(api.integrity)) return false;

  const [, commit, path] = pin;
  console.warn(`Pinned local API fetch failed (${error.code}). Checking the same commit via GitHub Contents.`);
  const response = await fetch(`https://api.github.com/repos/CruxGarden/app/contents/${path}?ref=${commit}`, {
    headers: { Accept: 'application/vnd.github.raw+json', 'User-Agent': 'CruxGarden-Home' },
    signal: AbortSignal.timeout(30_000),
    redirect: 'error',
  });
  if (response.status !== 200) throw new Error(`GitHub Contents returned ${response.status}`);
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 16 * 1024 * 1024) throw new Error('Unexpectedly large local API tarball');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if ('sha512-' + createHash('sha512').update(bytes).digest('base64') !== api.integrity)
    throw new Error('Local API fallback failed package-lock.json integrity check');

  // npm looks up tarballs by integrity before fetching. Prime that cache
  // without changing the dependency URL, lockfile, or installed files.
  const dir = await mkdtemp(join(tmpdir(), 'home-runtime-'));
  try {
    const file = join(dir, 'local-api.tgz');
    await writeFile(file, bytes);
    const cached = spawnSync('npm', ['cache', 'add', file, '--offline', ...options], { stdio: 'inherit' });
    if (cached.status !== 0) throw cached.error ?? new Error('Cannot cache verified local API');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  return true;
}

// Use npm's structured error so unrelated fetch, lock and integrity errors
// stop the build normally. At most one retry runs after the cache is primed.
const result = spawnSync('npm', [...ci, '--json'], {
  encoding: 'utf8',
  env: { npm_config_fetch_retry_mintimeout: '1000', ...process.env },
});
if (result.error) throw result.error;
let error;
if (result.status !== 0) {
  try { error = JSON.parse(result.stdout).error; } catch { /* Keep npm's original diagnostic. */ }
}
if (await cachePinnedApi(error)) {
  const retry = spawnSync('npm', ci, { stdio: 'inherit' });
  if (retry.error) throw retry.error;
  process.exitCode = retry.status ?? 1;
} else {
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exitCode = result.status ?? 1;
}
