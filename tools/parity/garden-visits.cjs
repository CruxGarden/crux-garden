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
  tests: ['direct', 'saved-display'],
});
const env = { ...process.env };
delete env.CG_TEST_RELAY;
delete env.CG_SPLIT_VISIT;
const result = spawnSync(
  process.execPath,
  [
    '--test',
    '--test-reporter=tap',
    'tools/home-runtime/peer-visit.test.cjs',
    'tools/home-runtime/peer-contacts.test.cjs',
  ],
  { env, encoding: 'utf8' },
);
if (result.status !== 0) {
  // A later passing test can bury the first failure under database logs.
  // Report the test and call site without dumping credentials or visit codes.
  const tap = result.stdout || '';
  const start = tap.search(/^not ok /m);
  const failed = start < 0 ? '' : tap.slice(start).split('\n  ...\n')[0];
  const test = failed.split('\n')[0];
  const site = failed.match(
    /peer-(?:visit|contacts)\.test\.cjs:\d+:\d+(?=\))/,
  )?.[0];
  const reason = failed.match(/^ +(?:name|code): '([A-Za-z0-9_]+)'/m)?.[1];
  // Only forward WebRTC state names and the browser's fixed failure categories.
  const peer = [
    '(?:stable|have-local-offer|have-remote-offer|closed)',
    '(?:new|gathering|complete)',
    '(?:new|checking|connected|completed|failed|disconnected|closed)',
    '(?:new|connecting|connected|disconnected|failed|closed)',
    '(?:none|connecting|connected|closed)',
  ].join('/');
  const side = `(?:unavailable|${peer})`;
  const cause =
    '(?:route|invalid|media|interrupted|closed|timeout|mismatch|comparison)';
  const state = tap.match(
    new RegExp(`^# VISIT_STATE (${side} ${side} ${cause})$`, 'm'),
  )?.[1];
  throw Error(
    result.error?.message ||
      [test, reason, site, state].filter(Boolean).join(' ') ||
      'Visit runner exited ' + result.status,
  );
}
const samples = [...result.stdout.matchAll(/^# VISIT_RESULT (.+)$/gm)];
if (samples.length !== 1) throw Error('Missing visit result');
const screen = [...result.stdout.matchAll(/^# VISIT_SCREEN (.+)$/gm)];
if (screen.length !== 1) throw Error('Missing saved visit display result');
process.stdout.write(
  JSON.stringify({
    direct: JSON.parse(samples[0][1]),
    'saved-display': JSON.parse(screen[0][1]),
  }),
);
