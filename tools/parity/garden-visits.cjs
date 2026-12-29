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
  tests: ['direct', 'saved-display', 'tv-link', 'groups', 'review', 'chat', 'calls', 'group-tv', 'group-meeting', 'group-files', 'private-review', 'review-route', 'early-packets', 'host-review', 'host-probe', 'host-upload', 'host-local', 'room-consent', 'regroup', 'inbox'],
});
const env = { ...process.env };
delete env.CG_TEST_RELAY;
delete env.CG_PASS_FIXTURE;
delete env.CG_SPLIT_VISIT;
delete env.CG_TEST_ROOM_SERVER;
delete env.CG_TEST_VISIT_FORWARDER;
const result = spawnSync(
  process.execPath,
  [
    '--test',
    // Keep the two Homes in each trial concurrent. Do not also start
    // an unrelated pair of camera/ICE trials on the same small runner.
    '--test-concurrency=1',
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
  // Async frames may omit parentheses. Restrict source locations to the
  // stack so a message or the top-level test declaration cannot replace it.
  const stack = failed.split(/^  stack: \|.*$/m)[1] || '';
  const site = stack.match(
    /(?:peer-(?:visit|contacts)\.test|visit-fixtures)\.cjs:\d+:\d+\)?(?=\s*$)/m,
  )?.[0]?.replace(/\)$/, '');
  const reason = failed.match(/^  name: '(TimeoutError|AssertionError|TypeError|AbortError)'$/m)?.[1]
    || failed.match(/^  code: '(ERR_[A-Z0-9_]+)'$/m)?.[1];
  // Only forward WebRTC state names and the browser's fixed failure categories.
  const phases = [
    '(?:stable|have-local-offer|have-remote-offer|closed)',
    '(?:new|gathering|complete)',
    '(?:new|checking|connected|completed|failed|disconnected|closed)',
    '(?:new|connecting|connected|disconnected|failed|closed)',
    '(?:none|connecting|connected|closed)',
  ];
  const peer = phases.join('/');
  const side = `(?:unavailable|${peer})`;
  const cause =
    '(?:route|invalid|media|interrupted|closed|timeout|mismatch|comparison)';
  const state = tap.match(
    new RegExp(`^# VISIT_STATE (${side} ${side} ${cause})$`, 'm'),
  )?.[1];
  const contactSide =
    '(?:unavailable|(?:meet|exchange|proof|route|invite|reply|left|direct|create|expired|unknown)/[01]/' +
    [phases[0], phases[2], phases[3]].join('/') +
    ')';
  const contact = tap.match(
    new RegExp(
      `^# CONTACT_STATE ((?:first|return|meet) [0-9]{1,2} ${contactSide} ${contactSide})$`,
      'm',
    ),
  )?.[1];
  // A whole-test timeout has no stack. Include only a known fixture step and
  // elapsed milliseconds, never arbitrary test output or browser messages.
  let step;
  if (test.endsWith('two personal Homes save names privately and recognize a fresh visit after restart'))
    step = [...tap.matchAll(/^# CONTACT_STEP (first|altered|invalid|return|meet|controller|link|alert|display|tv-mic-started|tv-mic-disconnected|tv-mic-focused|tv-mic-control|tv-mic|tv-camera|return-tv) (\d{1,6})$/gm)].at(-1);
  else if (test.endsWith('several saved contacts can ring, but only the first verified request reaches the owner'))
    step = [...tap.matchAll(/^# INBOX_STEP (listening|declined|replay-blocked|calling|comparing|matched|delivered) (\d{1,6})$/gm)].at(-1);
  const audio = tap.match(/^# TV_AUDIO (covered|moving|click|waiting) (\d{1,6})$/m);
  const playback = audio && audio[1] + ' max-audio-gap=' + audio[2] + 'ms';
  const progress = step && step[1] + '@' + step[2] + 'ms';
  const timeout = /^  failureType: 'testTimeoutFailure'$/m.test(failed)
    ? 'test timeout'
    : undefined;
  const closed = tap.match(
    /^# VISIT_CLOSE ((?:Enter|Escape) (?:closed|open) (?:timeout|input))$/m,
  )?.[1];
  throw Error(
    result.error?.message ||
      [test, timeout || reason, site, state, contact, closed, progress, playback]
        .filter(Boolean)
        .join(' ') ||
      'Visit runner exited ' + result.status,
  );
}
const samples = [...result.stdout.matchAll(/^# VISIT_RESULT (.+)$/gm)];
if (samples.length !== 1) throw Error('Missing visit result');
const screen = [...result.stdout.matchAll(/^# VISIT_SCREEN (.+)$/gm)];
if (screen.length !== 1) throw Error('Missing saved visit display result');
const link = [...result.stdout.matchAll(/^# VISIT_LINK (.+)$/gm)];
if (link.length !== 1) throw Error('Missing one-time TV link result');
const groups = [...result.stdout.matchAll(/^# VISIT_GROUPS (.+)$/gm)];
if (groups.length !== 1) throw Error('Missing private group result');
const review = [...result.stdout.matchAll(/^# VISIT_REVIEW (.+)$/gm)];
if (review.length !== 1) throw Error('Missing private group review result');
const chat = [...result.stdout.matchAll(/^# VISIT_CHAT (.+)$/gm)];
if (chat.length !== 1) throw Error('Missing group chat result');
const calls = [...result.stdout.matchAll(/^# VISIT_CALLS (.+)$/gm)];
if (calls.length !== 1) throw Error('Missing group call result');
const earlyPackets = [...result.stdout.matchAll(/^# VISIT_EARLY_PACKETS (.+)$/gm)];
const room = [...result.stdout.matchAll(/^# VISIT_ROOM_CONSENT (.+)$/gm)];
if (room.length !== 1) throw Error('Missing room consent check');
const local = [...result.stdout.matchAll(/^# VISIT_SERVICE_PRIVACY (.+)$/gm)];
if (local.length !== 1) throw Error('Missing volunteer service privacy check');
const upload = [...result.stdout.matchAll(/^# VISIT_HOST_UPLOAD (.+)$/gm)];
if (upload.length !== 1) throw Error('Missing group upload check');
const probe = [...result.stdout.matchAll(/^# VISIT_HOST_PROBE (.+)$/gm)];
if (probe.length !== 1) throw Error('Missing family host connection test');
const hosts = [...result.stdout.matchAll(/^# VISIT_HOST_REVIEW (.+)$/gm)];
if (hosts.length !== 1) throw Error('Missing common host check');
if (earlyPackets.length !== 1) throw Error('Missing early packet result');
const inbox = [...result.stdout.matchAll(/^# VISIT_INBOX (.+)$/gm)];
if (inbox.length !== 1) throw Error('Missing saved contacts inbox check');
const regroup = [...result.stdout.matchAll(/^# VISIT_REGROUP (.+)$/gm)];
if (regroup.length !== 1) throw Error('Missing four-Home recovery result');
const reviewRoute = [...result.stdout.matchAll(/^# VISIT_REVIEW_ROUTE (.+)$/gm)];
if (reviewRoute.length !== 1) throw Error('Missing group route and recovery result');
const privateReview = [...result.stdout.matchAll(/^# VISIT_PRIVATE_REVIEW (.+)$/gm)];
if (privateReview.length !== 1) throw Error('Missing private group introduction');
const guestFiles = [...result.stdout.matchAll(/^# VISIT_GUEST_FILES (.+)$/gm)];
if (guestFiles.length !== 1) throw Error('Missing guest files result');
const groupFiles = [...result.stdout.matchAll(/^# VISIT_GROUP_FILES (.+)$/gm)];
if (groupFiles.length !== 1) throw Error('Missing group files result');
const groupMeeting = [...result.stdout.matchAll(/^# VISIT_GROUP_MEETING (.+)$/gm)];
if (groupMeeting.length !== 1) throw Error('Missing group meeting result');
const groupTV = [...result.stdout.matchAll(/^# VISIT_GROUP_TV (.+)$/gm)];
if (groupTV.length !== 1) throw Error('Missing group TV result');
process.stdout.write(
  JSON.stringify({
    direct: JSON.parse(samples[0][1]),
    'saved-display': JSON.parse(screen[0][1]),
    'tv-link': JSON.parse(link[0][1]),
    groups: JSON.parse(groups[0][1]),
    review: JSON.parse(review[0][1]),
    chat: JSON.parse(chat[0][1]),
    calls: JSON.parse(calls[0][1]),
    'group-tv': JSON.parse(groupTV[0][1]),
    'group-meeting': JSON.parse(groupMeeting[0][1]),
    'group-files': {
      ...JSON.parse(groupFiles[0][1]),
      guests: JSON.parse(guestFiles[0][1]),
    },
    'private-review': JSON.parse(privateReview[0][1]),
    'review-route': JSON.parse(reviewRoute[0][1]),
    inbox: JSON.parse(inbox[0][1]),
    regroup: JSON.parse(regroup[0][1]),
    'early-packets': JSON.parse(earlyPackets[0][1]),
    'room-consent': JSON.parse(room[0][1]),
    'host-local': JSON.parse(local[0][1]),
    'host-upload': JSON.parse(upload[0][1]),
    'host-probe': JSON.parse(probe[0][1]),
    'host-review': JSON.parse(hosts[0][1]),
  }),
);
