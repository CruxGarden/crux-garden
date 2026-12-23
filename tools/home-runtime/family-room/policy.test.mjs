import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseHost } from './policy.mjs';

const none = { primary: null, backup: null };
const first = { primary: 'Birch', backup: 'Willow' };
const second = { primary: 'Willow', backup: 'Birch' };

function room(size = 4, video = true) {
  const ids = [
    'Birch',
    'Willow',
    'Fern',
    'Pine',
    'Reed',
    'Alder',
    'Oak',
    'Ash',
  ].slice(0, size);
  const members = ids.map((id) => ({
    id,
    video,
    allowed: ['Birch', 'Willow'],
  }));
  const hosts = ['Birch', 'Willow'].map((id) => ({
    id,
    online: true,
    willing: true,
    uploadMbps: 200,
    load: 0.3,
    links: Object.fromEntries(
      ids
        .filter((peer) => peer !== id)
        .map((peer) => [peer, { rttMs: 20, loss: 0.002 }]),
    ),
  }));
  return { members, hosts };
}

test('a stable selection is independent of input order at all trial sizes', () => {
  for (const n of [1, 2, 3, 4, 8]) {
    const data = room(n);
    const before = structuredClone(data);
    assert.deepEqual(chooseHost(data), first);
    assert.deepEqual(data, before);
    data.members.reverse();
    data.hosts.reverse();
    assert.deepEqual(chooseHost(data), first);
  }
});

test('a manual move needs every member and an online, willing host', () => {
  const data = room();
  assert.deepEqual(chooseHost({ ...data, requested: 'Willow' }), second);
  assert.deepEqual(chooseHost({ ...data, requested: 'unknown' }), none);
  for (const deny of [
    (d) => d.members.at(-1).allowed.pop(),
    (d) => (d.hosts[1].willing = false),
    (d) => (d.hosts[1].online = false),
    (d) => (d.hosts[1].links.Fern.loss = 0.06),
    (d) => (d.hosts[1].links.Fern.rttMs = 500),
    (d) => (d.hosts[1].load = 0.95),
    (d) => (d.hosts[1].uploadMbps = 1),
  ]) {
    const copy = structuredClone(data);
    deny(copy);
    assert.deepEqual(chooseHost({ ...copy, current: 'Willow' }), {
      primary: 'Birch',
      backup: null,
    });
    assert.deepEqual(chooseHost({ ...copy, requested: 'Willow' }), none);
  }
  data.members[0].allowed = [];
  assert.deepEqual(chooseHost(data), none);
});

test('a backup is rechecked when a participant joins or a host goes away', () => {
  const data = room();
  const spare = structuredClone(data.hosts[0]);
  spare.id = 'Cedar';
  spare.links.Birch = { rttMs: 50, loss: 0.01 };
  data.hosts.push(spare);
  for (const member of data.members) member.allowed.push(spare.id);
  assert.deepEqual(chooseHost(data), first);
  data.hosts[0].online = false;
  assert.deepEqual(chooseHost(data), { primary: 'Willow', backup: 'Cedar' });
  data.members.push({ id: 'Ash', video: false, allowed: ['Willow'] });
  data.hosts[1].links.Ash = { rttMs: 50, loss: 0.01 };
  assert.deepEqual(chooseHost(data), { primary: 'Willow', backup: null });
  data.hosts[1].online = false;
  assert.deepEqual(chooseHost(data), none);
});

test('invalid members, duplicate identities and missing remote metrics fail closed', () => {
  for (const mutate of [
    (d) => (d.members = []),
    (d) => delete d.members[1],
    (d) => delete d.hosts[0],
    (d) => d.members.push(d.members[0]),
    (d) => d.hosts.push(d.hosts[0]),
    (d) => delete d.members[0].allowed,
    (d) => delete d.members[0].video,
    (d) => d.hosts.forEach((h) => delete h.links.Fern),
    (d) => d.hosts.forEach((h) => (h.links.Fern.loss = NaN)),
    (d) => d.hosts.forEach((h) => (h.links.Fern.rttMs = -1)),
    (d) => d.hosts.forEach((h) => (h.uploadMbps = Infinity)),
    (d) => d.hosts.forEach((h) => delete h.load),
  ]) {
    const data = room();
    mutate(data);
    assert.deepEqual(chooseHost(data), none);
  }
});

test('protect speech and keep a healthy route through small changes', () => {
  const data = room();
  data.hosts[0].links.Fern.rttMs += 15;
  assert.deepEqual(chooseHost(data), second);
  data.current = 'Birch';
  assert.deepEqual(chooseHost(data), first);
  data.hosts[0].links.Pine.loss = 0.035;
  assert.deepEqual(chooseHost(data), second);
});

test('admission budgets the traffic actually forwarded to remote homes', () => {
  const data = room();
  data.hosts = data.hosts.slice(0, 1);
  const [host] = data.hosts;
  function fits(minMbps) {
    host.uploadMbps = minMbps;
    assert.deepEqual(chooseHost(data), { primary: 'Birch', backup: null });
    host.uploadMbps -= 0.01;
    assert.deepEqual(chooseHost(data), none);
  }
  fits(23.4); // 3 remote homes each receive three 2.08 Mbps streams.
  data.members.forEach((m) => (m.video = false));
  fits(0.9); // 9 audio streams plus headroom.
  data.members[0].video = true;
  fits(8.4); // Local camera forwarded three times.
  data.members[1].video = true;
  fits(13.4); // Remote camera forwarded to two remote peers.
  data.members.shift();
  fits(5.6); // Birch left, but its Garden can keep forwarding.
  host.willing = false;
  assert.deepEqual(chooseHost(data), none);
});
