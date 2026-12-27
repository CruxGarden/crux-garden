import assert from 'node:assert/strict';
import test from 'node:test';
import { openTrial } from './trial.mjs';

const button = (p, name) => p.getByRole('button', { name, exact: true });
const pair = ['Rowan', 'Fern', 'Ash'];
const together = (page, count) =>
  page.waitForFunction(
    (n) =>
      document.querySelectorAll('video').length === n &&
      document
        .querySelector('[role=status]')
        .textContent.startsWith('Connected'),
    count,
  );

async function group(t, standby, policy = standby ? 'Hosted' : 'Direct') {
  const trial = await openTrial(true, { pair, standby });
  t.after(async () => {
    await trial.close();
    assert.deepEqual(trial.errors, []);
  });
  const pages = await Promise.all(pair.map((id) => trial.participant(id)));
  for (const p of pages) await button(p, 'Codes match').click();
  for (const p of pages) {
    if (standby) await button(p, 'Allow Willow to take over').click();
    await button(p, policy).click();
    if (p === pages[0]) {
      await button(p, 'Test mic off').click();
      await button(p, 'Join with video').click();
    } else await button(p, 'Audio only').click();
  }
  for (const p of pages) await together(p, 3);
  return pages;
}

test(
  'a paired organizer can ask to return while two guests continue on Birch',
  { timeout: 45000 },
  async (t) => {
    const [a, b, c] = await group(t, true);
    await a.getByText(/Willow ready/).waitFor();
    const stream = await a
      .locator('video')
      .first()
      .evaluateHandle((v) => v.srcObject);
    await button(a, 'Leave').click();

    assert.ok(
      await stream.evaluate((s) =>
        s.getTracks().every((track) => track.readyState === 'ended'),
      ),
    );
    assert.equal(await button(a, 'Ask to return').count(), 1);
    await a.keyboard.press('ArrowDown');
    assert.equal(await a.locator(':focus').innerText(), 'Ask to return');
    await a.keyboard.press('Enter');
    for (const p of [b, c]) {
      await button(p, 'Allow Rowan').waitFor();
      assert.equal(await button(p, 'Manage people').count(), 0);
      assert.equal(await p.locator('video').count(), 2);
    }
    await button(b, 'Allow Rowan').click();
    assert.equal(await button(a, 'Audio only').count(), 0);
    assert.equal(await a.locator('video').count(), 0);
    await button(c, 'Allow Rowan').click();
    await button(a, 'Audio only').waitFor();
    assert.equal(await a.locator(':focus').innerText(), 'Decline');
    for (const name of ['Test mic off', 'Allow Willow to take over'])
      assert.equal(await button(a, name).getAttribute('aria-pressed'), 'false');
    assert.equal(await a.locator('video').count(), 0);
    assert.equal(await button(a, 'Audio only').isDisabled(), true);
    await button(a, 'Hosted').click();
    await button(a, 'Audio only').click();
    for (const p of [a, b, c]) {
      await together(p, 3);
      assert.equal(await p.locator('main').getAttribute('data-host'), 'Birch');
      assert.equal(await p.getByText(/Willow ready/).count(), 0);
      assert.equal(await button(p, 'Unmute').count(), 1);
    }
    assert.equal(await button(a, 'Manage people').count(), 1);
    assert.equal(
      await a
        .locator('video')
        .first()
        .evaluate((v) => v.srcObject.getVideoTracks().length),
      0,
    );
  },
);

test(
  'a refusal keeps the direct call private and a removal has no return option',
  { timeout: 40000 },
  async (t) => {
    const [a, b, c] = await group(t, false);
    await button(c, 'Leave').click();
    await together(a, 2);
    await together(b, 2);
    await button(c, 'Ask to return').click();
    await button(a, 'Allow Ash').click();
    await button(b, 'Decline Ash').click();
    await c.getByText('Invitation closed').waitFor();
    assert.equal(await c.locator('video,button').count(), 0);
    for (const p of [a, b]) {
      await together(p, 2);
      assert.equal(await p.locator('main').getAttribute('data-host'), 'Direct');
      assert.equal(await button(p, 'Allow Ash').count(), 0);
    }
    await button(a, 'Manage people').click();
    await button(a, 'Remove Fern').click();
    await b.getByText('Invitation closed').waitFor();
    assert.equal(await b.locator('video,button').count(), 0);
  },
);

test(
  'leaving during a return review dismisses the join controls before capture',
  { timeout: 30000 },
  async (t) => {
    const [a, b, c] = await group(t, false);
    await button(c, 'Leave').click();
    await together(a, 2);
    await button(c, 'Ask to return').click();
    await button(a, 'Allow Ash').click();
    await button(b, 'Allow Ash').click();
    await button(c, 'Direct').click();
    assert.ok(await button(c, 'Join with video').isEnabled());
    await button(b, 'Leave').click();
    await c.getByText('Invitation closed').waitFor({ timeout: 4000 });
    assert.equal(await c.locator('video,button').count(), 0);
  },
);

for (const approved of [false, true]) {
  test(
    `loss of the reviewed route closes ${approved ? 'media choices' : 'return votes'} before recovery commits`,
    { timeout: 40000 },
    async (t) => {
      const [a, b, c] = await group(t, false);
      await button(c, 'Leave').click();
      await Promise.all([together(a, 2), together(b, 2)]);
      await button(c, 'Ask to return').click();
      await button(a, 'Allow Ash').click();
      await button(b, 'Allow Ash').waitFor();
      if (approved) {
        await button(b, 'Allow Ash').click();
        await button(c, 'Direct').click();
        assert.ok(await button(c, 'Join with video').isEnabled());
      }

      // Lose one incoming track and hold the replacement route's final
      // acknowledgment. Neither caller has left or lost control.
      await a.evaluate(() => {
        const send = WebSocket.prototype.send;
        WebSocket.prototype.send = function (data) {
          if (typeof data === 'string' && JSON.parse(data).type === 'ready') {
            WebSocket.prototype.send = send;
            window.finishMove = () => send.call(this, data);
            return;
          }
          return send.call(this, data);
        };
        const remote = document.querySelector('video[aria-label="Fern"]');
        remote.srcObject.getAudioTracks()[0].dispatchEvent(new Event('ended'));
      });
      await a.waitForFunction(() => !!window.finishMove);
      await c.getByText('Invitation closed').waitFor({ timeout: 3000 });
      assert.equal(await c.locator('video,button').count(), 0);
      await button(b, 'Allow Ash').waitFor({ state: 'detached' });
      await a.evaluate(() => window.finishMove());
      await Promise.all([together(a, 2), together(b, 2)]);
    },
  );
}

async function continuingCall(t) {
  const [a, b, c] = await group(t, false, 'Hosted');
  const epoch = await a.locator('main').getAttribute('data-epoch');
  await button(c, 'Leave').click();
  for (const p of [a, b]) {
    await p.waitForFunction(
      (prior) =>
        Number(document.querySelector('main').dataset.epoch) > Number(prior),
      epoch,
    );
    await together(p, 2);
  }
  return [a, b, c];
}

async function holdMove(owner) {
  await owner.evaluate(() => {
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      if (typeof data === 'string' && JSON.parse(data).type === 'ready') {
        WebSocket.prototype.send = send;
        const { epoch } = JSON.parse(data);
        window.failMove = () =>
          send.call(this, JSON.stringify({ type: 'failed', epoch }));
        return;
      }
      return send.call(this, data);
    };
  });
  const previous = await owner.locator('main').getAttribute('data-host');
  await button(owner, previous === 'Willow' ? 'Birch' : 'Willow').click();
  await owner.waitForFunction(() => !!window.failMove);
}

test('a host move withdraws approved camera choices while the replacement is still pending', async (t) => {
  const [a, b, c] = await continuingCall(t);
  await button(c, 'Ask to return').click();
  await button(a, 'Allow Ash').click();
  await button(b, 'Allow Ash').click();
  await button(c, 'Hosted').click();
  assert.ok(await button(c, 'Join with video').isEnabled());
  await holdMove(a);
  await c.getByText('Invitation closed').waitFor({ timeout: 4000 });
  assert.equal(await c.locator('video,button').count(), 0);
  await a.evaluate(() => window.failMove());
  await a.getByText(/Still on the previous connection/).waitFor();
  assert.equal(await c.locator('video,button').count(), 0);
});

test('a fresh return during a failed host move gets a vote on the retained route', async (t) => {
  const [a, b, c] = await continuingCall(t);
  await holdMove(a);
  await button(c, 'Ask to return').click();
  await c
    .getByText('Waiting for the call to reconnect')
    .waitFor({ timeout: 4000 });
  assert.ok(await button(c, 'Cancel').isEnabled());
  assert.equal(await button(a, 'Allow Ash').count(), 0);
  await a.evaluate(() => window.failMove());
  await a.getByText(/Still on the previous connection/).waitFor();
  await button(a, 'Allow Ash').waitFor({ timeout: 4000 });
  await c.getByText('Waiting for everyone').waitFor({ timeout: 4000 });
  await button(a, 'Allow Ash').click();
  assert.equal(await button(c, 'Audio only').count(), 0);
  await button(b, 'Allow Ash').click();
  await button(c, 'Hosted').click();
  await button(c, 'Audio only').click();
  for (const p of [a, b, c]) {
    await together(p, 3);
    assert.equal(await p.locator('main').getAttribute('data-host'), 'Birch');
  }
});

test(
  'a delayed press after the return approval expires cannot reopen devices',
  { timeout: 30000 },
  async (t) => {
    const [a, b, c] = await group(t, false);
    await button(c, 'Leave').click();
    await Promise.all([together(a, 2), together(b, 2)]);
    await button(c, 'Ask to return').click();
    await button(a, 'Allow Ash').click();
    await button(b, 'Allow Ash').click();
    await button(c, 'Direct').click();
    const attempts = await button(c, 'Join with video').evaluate((button) => {
      let attempts = 0;
      const capture = HTMLCanvasElement.prototype.captureStream;
      HTMLCanvasElement.prototype.captureStream = function (...args) {
        attempts++;
        return capture.apply(this, args);
      };
      const clock = Date.now;
      Date.now = () => clock() + 30001;
      button.click();
      Date.now = clock;
      HTMLCanvasElement.prototype.captureStream = capture;
      return attempts;
    });
    assert.equal(attempts, 0);
    await c.getByText('Invitation closed').waitFor({ timeout: 3000 });
    for (const p of [a, b]) await together(p, 2);
  },
);
