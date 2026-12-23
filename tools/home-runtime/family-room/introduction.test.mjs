import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { introduce } from './pairing.mjs';
import { startTrial } from './server.mjs';

const ids = ['Rowan', 'Fern'];
function profile(t) {
  const path = mkdtempSync(join(tmpdir(), 'cg-trial-'));
  t.after(() => rmSync(path, { force: true, recursive: true }));
  return path;
}
// Use the same private local action channel as the two test windows.
async function review(t, profiles, gate) {
  const server = await startTrial({ secure: true });
  t.after(() => server.close());
  const authorize = server.authorize;
  if (gate)
    server.authorize = async (roster) => {
      await gate();
      authorize(roster);
    };
  let intro;
  try {
    intro = await introduce(ids, server, { profiles });
  } catch (error) {
    await server.close();
    throw error;
  }
  t.after(() => intro.close());
  const actions = [];
  for (const id of ids) {
    const frame = { url: () => server.origin };
    const page = Object.assign(new EventEmitter(), {
      mainFrame: () => frame,
      exposeBinding: (_, fn) =>
        actions.push((...args) => fn({ frame }, ...args)),
    });
    await intro.attach(id, page, () => server.invite(id));
  }
  const [a, b] = actions;
  const code = (await a('review')).code;
  assert.equal((await b('review')).code, code);
  assert.equal(await a('confirm', code), true);
  return { server, intro, a, b, code, finish: () => b('confirm', code) };
}

test('withdrawing during gateway registration prevents delayed grants and storing new contacts', async (t) => {
  const profiles = { Rowan: profile(t), Fern: profile(t) };
  const entered = Promise.withResolvers(),
    resume = Promise.withResolvers();
  const setup = await review(t, profiles, () => {
    entered.resolve();
    return resume.promise;
  });
  const pending = setup.finish();
  await entered.promise;
  await setup.a('cancel');
  resume.resolve();
  assert.equal(await pending, false);
  for (const id of ids) assert.throws(() => setup.server.invite(id));
  await setup.server.close();
  const retry = await review(t, { ...profiles, Fern: profile(t) });
  assert.equal(await retry.finish(), true);
});

test('a fresh Home process refuses a changed identity until that Home explicitly forgets the group', async (t) => {
  const profiles = { Rowan: profile(t), Fern: profile(t) };
  const first = await review(t, profiles);
  assert.equal(await first.finish(), true);
  const before = await first.a('wait');
  await first.intro.close();
  await first.server.close();
  const replacement = { ...profiles, Fern: profile(t) };
  await assert.rejects(review(t, replacement), /Contact setup failed/);
  const next = await review(t, profiles);
  assert.throws(() => next.server.invite('Rowan'));
  assert.equal(await next.finish(), true);
  assert.ok((await next.a('wait')).invitation !== before.invitation);
  assert.equal(await next.a('forget'), true);
  await next.server.close();
  const newPair = await review(t, replacement);
  assert.equal(await newPair.finish(), true);
  // Fern kept her own contact even though Rowan chose Forget.
  await assert.rejects(
    review(t, { ...profiles, Rowan: profile(t) }),
    /Contact setup failed/,
  );
});
