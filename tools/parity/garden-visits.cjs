// A visit between two web clients is a UI check. Parity pair targets describe
// *different* platforms, so they stay planned until native clients join.
const { spawnSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { deepStrictEqual } = require('node:assert');
const request = JSON.parse(readFileSync(0, 'utf8'));
deepStrictEqual(request, {
  feature: 'garden-visits',
  level: 'ui',
  target: 'web',
  tests: ['direct'],
});
const env = { ...process.env };
delete env.CG_TEST_RELAY;
const result = spawnSync(
  process.execPath,
  ['--test', '--test-reporter=tap', 'tools/home-runtime/peer-visit.test.cjs'],
  { env, encoding: 'utf8' },
);
if (result.status !== 0)
  throw Error(
    result.error?.message || result.stderr || result.stdout.slice(-1200),
  );
const samples = [...result.stdout.matchAll(/^# VISIT_RESULT (.+)$/gm)];
if (samples.length !== 1) throw Error('Missing visit result');
process.stdout.write(JSON.stringify({ direct: JSON.parse(samples[0][1]) }));
