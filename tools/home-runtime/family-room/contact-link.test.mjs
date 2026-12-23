import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { contactLink } from './contact-link.mjs';
import { verified } from './contacts.mjs';

const url = 'ws://127.0.0.1:12345/room';
const token = () => randomBytes(32).toString('base64url');
async function home(t, id, dir, gateways = [url]) {
  const service = await contactLink(id, gateways, dir);
  t.after(() => service.close());
  return service;
}
async function compare(...homes) {
  const directory = homes.map((h) => h.address);
  for (const h of homes) h.configure(directory);
  return Promise.all(homes.map((h) => h.review()));
}
test('every service must independently observe matching consent over authenticated links', async (t) => {
  const a = await home(t, 'Rowan'),
    b = await home(t, 'Fern'),
    c = await home(t, 'Ash');
  const [ra, rb, rc] = await compare(a, b, c);
  assert.deepEqual(ra, rb);
  assert.deepEqual(rb, rc);
  assert.equal(ra.roster.length, 3);
  assert.ok(a.confirm(ra.code));
  assert.ok(b.confirm(rb.code));
  const nonce = token(),
    request = { invitation: token() };
  await assert.rejects(a.seal());
  assert.equal(a.prove(url, nonce, request), null);
  assert.ok(c.confirm(rc.code));
  for (const h of [a, b, c]) await h.seal();
  const proof = a.prove(url, nonce, request);
  assert.ok(
    verified(ra.roster[0][1], url, nonce, 'Rowan', { ...request, proof }),
  );
  assert.equal(a.prove(url + '2', nonce, request), null);
});
test('a different service on the advertised port cannot supply the invited contact', async (t) => {
  const a = await home(t, 'Rowan'),
    b = await home(t, 'Fern'),
    wrong = await home(t, 'Fern');
  a.configure([a.address, { ...b.address, port: wrong.address.port }]);
  wrong.configure([a.address, wrong.address]);
  await assert.rejects(a.review());
});
test('different standby choices in the introduction and a missing peer both block admission', async (t) => {
  const a = await home(t, 'Rowan'),
    b = await home(t, 'Fern', undefined, [url, 'ws://127.0.0.1:12346/room']);
  const [ra, rb] = await compare(a, b);
  a.confirm(ra.code);
  b.confirm(rb.code);
  await assert.rejects(a.seal());
  await b.close();
  await assert.rejects(a.seal());
  assert.equal(a.prove(url, token(), { invitation: token() }), null);
});
test('fresh services remember an explicitly saved identity but no approvals or grants', async (t) => {
  const profile = () => {
    const dir = mkdtempSync(join(tmpdir(), 'cg-contact-'));
    t.after(() => rmSync(dir, { force: true, recursive: true }));
    return dir;
  };
  const one = profile(),
    two = profile();
  let a = await home(t, 'Rowan', one),
    b = await home(t, 'Fern', two);
  const [first] = await compare(a, b);
  a.confirm(first.code);
  b.confirm(first.code);
  await Promise.all([a.seal(), b.seal()]);
  a.remember();
  b.remember();
  assert.ok(await a.withdraw('Fern'));
  assert.equal(b.prove(url, token(), { invitation: token() }), null);
  await Promise.all([a.close(), b.close()]);
  const earlier = a.address;
  a = await home(t, 'Rowan', one);
  b = await home(t, 'Fern', two);
  assert.equal(a.address.cert, earlier.cert);
  const replacement = await home(t, 'Fern');
  assert.throws(() => a.configure([a.address, replacement.address]));
  const [fresh] = await compare(a, b);
  assert.notEqual(first.roster[0][1], fresh.roster[0][1]);
  assert.equal(a.prove(url, token(), { invitation: token() }), null);
  await assert.rejects(a.seal());
  await a.forget();
  await a.close();
  a = await home(t, 'Rowan', one);
  const [next] = await compare(a, replacement);
  assert.ok(next.code);
  assert.equal(a.prove(url, token(), { invitation: token() }), null);
});

test('an unlisted caller cannot read a public card even using the same display name', async (t) => {
  const a = await home(t, 'Rowan'),
    b = await home(t, 'Fern'),
    copy = await home(t, 'Fern');
  await compare(a, b);
  copy.configure([a.address, copy.address]);
  await assert.rejects(copy.review());
});

test('a smaller visit cannot silently erase trust in a missing household', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cg-contact-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  let a = await home(t, 'Rowan', dir);
  const b = await home(t, 'Fern'),
    c = await home(t, 'Ash');
  const [review] = await compare(a, b, c);
  for (const h of [a, b, c]) h.confirm(review.code);
  await a.seal();
  a.remember();
  await a.close();
  a = await home(t, 'Rowan', dir);
  const d = await home(t, 'Willow');
  const [pair] = await compare(a, d);
  a.confirm(pair.code);
  d.confirm(pair.code);
  await a.seal();
  a.remember();
  await a.close();
  a = await home(t, 'Rowan', dir);
  const impostor = await home(t, 'Fern');
  assert.throws(() => a.configure([a.address, impostor.address]));
});

test('only the reviewed organizer can withdraw a guest, once, for this visit', async (t) => {
  const a = await home(t, 'Rowan'),
    b = await home(t, 'Fern'),
    c = await home(t, 'Ash');
  const [review] = await compare(a, b, c);
  for (const h of [a, b, c]) h.confirm(review.code);
  assert.equal(await a.withdraw('Ash'), false);
  for (const h of [a, b, c]) await h.seal();
  assert.equal(await b.withdraw('Ash'), false);
  assert.equal(await a.withdraw('Rowan'), false);
  assert.equal(await a.withdraw('Willow'), false);
  const proof = (h) => h.prove(url, token(), { invitation: token() });
  assert.ok(proof(c));
  assert.ok(await a.withdraw('Ash'));
  assert.equal(proof(c), null);
  assert.equal(c.confirm(review.code), false);
  await assert.rejects(c.seal());
  assert.equal(await a.withdraw('Ash'), false);
  assert.ok(proof(a));
  assert.ok(proof(b));
});
