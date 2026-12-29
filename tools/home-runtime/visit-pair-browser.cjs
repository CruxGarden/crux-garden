'use strict';

const assert = require('node:assert/strict');

const button = (page, name) => page.getByRole('button', { name, exact: true });
const text = (page, value) => page.getByText(value, { exact: true });

async function prepareContact(home, name, id, card) {
  const { origin, token } = home.meeting;
  await home.api({ op: 'save', id, card });
  await home.api({ op: 'attachMeeting', id, origin, token });
  await button(home.page, 'Saved contacts').click();
  await button(home.page, name).click();
}

async function openRequest(home, stage) {
  const { page } = home;
  if (stage === 'waiting') await button(page, 'Allow one request').click();
  await text(
    page,
    stage === 'waiting' ? 'Visit on a TV' : 'Use another screen',
  ).click();
  await button(page, 'Use Home app').click();
  await text(page, 'Open Apps → Visit family in Home.').waitFor();
  assert.equal(await page.getByLabel('One-time TV link').count(), 0);
  await home.remote('open', stage);
}

async function closePanel(home) {
  const state = await home.remote('state', 'closed');
  assert.equal(state.stage, 'closed');
  if (state.opened) await home.remote('back');
}

async function chat(from, to, message) {
  await from.page.getByLabel('Visit message', { exact: true }).fill(message);
  await button(from.page, 'Send').click();
  await to.page.getByRole('log').getByText(message, { exact: true }).waitFor();
}

// Observe the tracks attached to the peer. The buttons alone cannot prove
// that the camera was detached or that a muted mic stayed muted.
async function tracks(home, kind, muted = false) {
  const expected = [];
  if (kind) expected.push(['audio', !muted]);
  if (kind === 'video') expected.push(['video', true]);
  await home.page.waitForFunction(
    (wanted) => {
      const sent = window.pc
        .getSenders()
        .map((s) => s.track)
        .filter(Boolean);
      return (
        sent.length === wanted.length &&
        wanted.every(([kind, enabled]) =>
          sent.some(
            (t) =>
              t.kind === kind &&
              t.readyState === 'live' &&
              t.enabled === enabled,
          ),
        )
      );
    },
    expected,
    { timeout: 10000 },
  );
}

async function suggestCall(home, other, video) {
  const { page } = home;
  const allow = button(page, 'Allow one call request');
  if (!(await allow.isVisible())) await text(page, 'Call from Home').click();
  await allow.click();
  await text(
    page,
    'Open Apps → Visit family in Home to choose audio or video.',
  ).waitFor();
  await home.remote('open', 'chooseCall');
  await home.remote(video ? 'requestVideo' : 'requestAudio', 'chooseCall');
  await home.remote('state', video ? 'reviewVideo' : 'reviewAudio');
  const approve = button(page, video ? 'Start video call' : 'Start audio call');
  await approve.waitFor();
  // Until the private owner consents, the other side must still be idle.
  await button(other.page, 'Audio call').waitFor();
  await Promise.all([tracks(home), tracks(other)]);
  return approve;
}

async function incoming(home, stage) {
  const { page } = home;
  const allow = button(page, 'Allow Home to review');
  if (!(await allow.isVisible())) await text(page, 'Review in Home').click();
  await allow.click();
  await text(
    page,
    'Open Apps → Visit family in Home to review the call.',
  ).waitFor();
  await home.remote('open', stage);
}

async function callReady(home, video) {
  const { page } = home;
  await text(
    page,
    video ? 'Video call connected' : 'Audio call connected',
  ).waitFor();
  await tracks(home, video ? 'video' : 'audio');
  // Reusing the same peer after hang-up can leave old inbound stats.
  // Require fresh samples on both ends of each call, including the second.
  const first = await page.evaluate(async () =>
    [...(await window.pc.getStats()).values()]
      .filter((row) => row.type === 'inbound-rtp')
      .map(({ id, totalSamplesReceived, framesDecoded }) => [
        id,
        totalSamplesReceived || framesDecoded || 0,
      ]),
  );
  await page.waitForFunction(
    async ({ first, video }) => {
      const before = new Map(first);
      const received = [...(await window.pc.getStats()).values()].filter(
        (row) => row.type === 'inbound-rtp',
      );
      return (
        received.some(
          (row) =>
            row.kind === 'audio' &&
            row.totalSamplesReceived > (before.get(row.id) || 0),
        ) &&
        (!video ||
          received.some(
            (row) =>
              row.kind === 'video' &&
              row.framesDecoded > (before.get(row.id) || 0),
          ))
      );
    },
    { first, video },
    { timeout: 15000 },
  );
  await text(page, 'Home app controls').waitFor();
  assert.equal((await home.remote('state')).stage, 'closed');
}

async function grant(home, stage) {
  const { page } = home;
  const allow = button(page, 'Allow Home controls');
  if (!(await allow.isVisible())) await text(page, 'Home app controls').click();
  await allow.click();
  await text(
    page,
    'Open Apps → Visit family in Home. Your call stays here.',
  ).waitFor();
  await home.remote('open', stage);
}

async function ended(home) {
  await button(home.page, 'Audio call').waitFor();
  await tracks(home);
  await home.page.waitForFunction(() =>
    window.tracks.every((track) => track.readyState === 'ended'),
  );
  await home.page.getByLabel('Visit message', { exact: true }).waitFor();
}

async function shareDocument(sender, receiver) {
  const file = {
    name: 'garden-notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(
      'Garden notes\nWater the ferns at 08:30.\nSeeds · 3 trays\n',
    ),
  };
  const input = sender.getByLabel('Send file', { exact: true });
  const link = receiver.getByRole('link', { name: 'Download file' });
  await input.setInputFiles(file);
  await sender.getByRole('button', { name: 'Offer 1 file', exact: true }).click();
  await button(receiver, 'Decline file').click();
  await text(sender, 'File declined.').waitFor();
  assert.equal(await link.count(), 0);
  assert.equal(await button(receiver, 'Save to Files').count(), 0);

  await input.setInputFiles(file);
  await sender.getByRole('button', { name: 'Offer 1 file', exact: true }).click();
  await button(receiver, 'Accept file').click();
  await text(sender, 'File delivered.').waitFor();
  const [download] = await Promise.all([
    receiver.waitForEvent('download'),
    link.click(),
  ]);
  let fileBytes;
  try {
    assert.equal(download.suggestedFilename(), file.name);
    const chunks = [];
    for await (const chunk of await download.createReadStream())
      chunks.push(chunk);
    const received = Buffer.concat(chunks);
    assert.ok(received.equals(file.buffer), 'Received document bytes differ');
    fileBytes = received.length;
  } finally {
    await download.delete();
  }

  // A browser download and an import into the recipient's Library are
  // separate choices. Inspect the saved original without offering it back.
  await button(receiver, 'Save to Files').click();
  await text(receiver.locator('dialog.visit'), 'Library').waitFor();
  await button(receiver, 'Save file').click();
  await text(receiver, 'Saved to Files.').waitFor();
  await button(receiver, 'Dismiss').click();
  await button(receiver, 'Choose from Files').click();
  const picker = receiver.getByRole('region', { name: 'Choose from Files' });
  await picker.getByLabel('Find a file').fill(file.name);
  await button(picker, 'Find').click();
  await button(picker, file.name).click();
  await text(picker, 'Library').waitFor();
  await button(picker, 'Cancel offer').click();
  await button(picker, 'Close Files').click();
  assert.equal(await button(sender, 'Accept file').count(), 0);
  return fileBytes;
}

async function historyCount(page) {
  await button(page, 'Saved conversations').click();
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === '/api/visits' &&
        r.request().postDataJSON().op === 'list',
    ),
    button(page, 'Show saved conversations').click(),
  ]);
  assert.equal(response.status(), 200);
  return (await response.json()).items.length;
}

async function visitPair(a, b) {
  const homes = [a, b];
  const names = ['Fern', 'Rowan'];
  const cards = await Promise.all(
    homes.map((home, i) => home.api({ op: 'offer', name: names[i] })),
  );
  await Promise.all(
    homes.map((home, i) =>
      prepareContact(home, names[i], cards[i].id, cards[1 - i].card),
    ),
  );

  for (const { page } of homes) {
    await text(page, 'Connection health').click();
    await page.getByLabel('Direct only for this visit').check();
  }

  async function compare() {
    await openRequest(b, 'waiting');
    await openRequest(a, 'prepared');
    await a.remote('ring', 'prepared');
    await b.remote('ask', 'request');
    await text(
      b.page,
      'Someone on the TV wants to accept this visit.',
    ).waitFor();
    for (const { page } of homes) {
      assert.ok(
        await page.evaluate(
          () => !window.pc || window.pc.signalingState === 'closed',
        ),
      );
      assert.equal(await page.getByRole('log').count(), 0);
    }

    await button(b.page, 'Accept visit').click();
    await Promise.all(homes.map(closePanel));
    const numbers = await Promise.all(
      homes.map(async ({ page }) => {
        await button(page, 'Numbers match').waitFor({ timeout: 32000 });
        return page.locator('dialog.visit .visit-number').innerText();
      }),
    );
    // Keep comparison digits out of assertion diagnostics.
    assert.ok(
      numbers[0].trim() && numbers[0] === numbers[1],
      'Visit comparison failed',
    );
    for (const { page } of homes)
      assert.equal(
        await page.evaluate(
          () => window.pc.getConfiguration().iceServers.length,
        ),
        0,
      );
  }

  // Losing a route or cancelling while the other Home is still deciding
  // must never turn a fresh ring into permission to call.
  const recovered = [];
  for (const reason of ['cancel', 'route']) {
    await compare();
    if (reason === 'cancel') {
      await button(a.page, 'Numbers match').click();
      await text(a.page, 'Waiting for the other person…').waitFor();
      await button(a.page, 'Cancel visit').click({ timeout: 2500 });
      await text(a.page, 'Visit cancelled.').waitFor();
    } else {
      await b.page.evaluate(() => {
        Object.defineProperty(window.pc, 'connectionState', {
          value: 'failed',
        });
        window.pc.dispatchEvent(new Event('connectionstatechange'));
      });
      await b.page.getByText(/No direct connection this time/).waitFor();
    }
    for (const home of homes) {
      const { page } = home;
      await button(page, 'Review a new visit').click();
      await button(page, 'Use normal settings').waitFor();
      assert.equal(await page.locator('.visit-number').count(), 0);
      assert.equal(
        await page.evaluate(() => window.pc.signalingState),
        'closed',
      );
      assert.deepEqual(await page.evaluate(() => window.captures), []);
      assert.equal((await home.remote('state')).stage, 'closed');
    }
    recovered.push(reason);
  }
  await compare();
  for (const { page } of homes) await button(page, 'Numbers match').click();
  for (const home of homes) {
    await button(home.page, 'Video call').waitFor();
    await tracks(home);
  }
  let calls = 0;
  await chat(a, b, 'Ready for a video call');

  const cancelled = await suggestCall(a, b, true);
  await a.remote('back', 'reviewVideo');
  await text(a.page, 'Request closed. No call was placed.').waitFor();
  assert.equal(await cancelled.count(), 0);
  await suggestCall(a, b, false);
  await button(a.page, 'Cancel request').click();
  await closePanel(a);
  await button(b.page, 'Audio call').waitFor();
  // Withdrawing the controls leaves the caller waiting. Decline ends
  // this attempt without capture and grants nothing on the next call.
  await button(a.page, 'Audio call').click();
  await incoming(b, 'incomingAudio');
  await b.remote('back', 'incomingAudio');
  await text(
    b.page,
    'Home controls disconnected. You can still answer here.',
  ).waitFor();
  await button(b.page, 'Accept').waitFor();
  await incoming(b, 'incomingAudio');
  await b.remote('declineCall', 'incomingAudio');
  await closePanel(b);
  await Promise.all(homes.map(ended));

  const videoChoice = await suggestCall(a, b, true);
  await videoChoice.click();
  await closePanel(a);
  await button(b.page, 'Answer with video').waitFor();
  for (const home of homes) await tracks(home);
  await incoming(b, 'incomingBoth');
  await b.remote('requestVideo', 'incomingBoth');
  await button(b.page, 'Approve video answer').waitFor();
  await Promise.all(homes.map((home) => tracks(home)));
  for (const home of homes)
    assert.deepEqual(await home.page.evaluate(() => window.captures), []);
  await button(b.page, 'Approve video answer').click();
  await closePanel(b);
  await Promise.all(homes.map((home) => callReady(home, true)));
  for (const home of homes) await grant(home, 'liveVideo');

  await a.remote('mute', 'liveVideo');
  await button(a.page, 'Unmute').waitFor();
  await tracks(a, 'video', true);
  await tracks(b, 'video');
  await a.remote('audio', 'mutedVideo');
  for (const home of homes) {
    await text(home.page, 'Audio call connected').waitFor();
    await tracks(home, 'audio', home === a);
    await home.remote('state', home === a ? 'muted' : 'live');
  }

  // Revoke one grant in the browser and leave the other with Back.
  await button(b.page, 'Disconnect Home controls').click();
  await closePanel(b);
  await a.remote('back', 'muted');
  await text(
    a.page,
    'Home controls disconnected. Your call continues here.',
  ).waitFor();
  for (const home of homes) {
    await button(home.page, 'End call').waitFor();
    await tracks(home, 'audio', home === a);
    assert.equal((await home.remote('state')).stage, 'closed');
  }
  await grant(b, 'live');
  await b.remote('end', 'live');
  await closePanel(b);
  await Promise.all(homes.map(ended));
  calls++;
  await chat(b, a, 'Still here after the call');

  // Stay in the same visit. The next call needs fresh consent on both Homes.
  // Ask for audio on its own, then answer a video invitation with
  // audio only. Neither computer should request its camera a second time.
  for (const askVideo of [false, true]) {
    const choice = await suggestCall(b, a, askVideo);
    await choice.click();
    await closePanel(b);
    const stage = askVideo ? 'incomingBoth' : 'incomingAudio';
    await incoming(a, stage);
    await a.remote('requestAudio', stage);
    await button(a.page, 'Approve audio answer').waitFor();
    await Promise.all(homes.map((home) => tracks(home)));
    for (const home of homes)
      assert.equal(
        await home.page.evaluate(() => window.captures.length),
        calls,
      );
    await button(a.page, 'Approve audio answer').click();
    await closePanel(a);
    await Promise.all(homes.map((home) => callReady(home, false)));
    await button(a.page, 'End call').click();
    await Promise.all(homes.map(ended));
    calls++;
  }
  const cameraRequests = await Promise.all(
    homes.map(async ({ page }) => {
      const captures = await page.evaluate(() => window.captures);
      assert.deepEqual(captures, [
        [true, true],
        [true, false],
        [true, false],
      ]);
      return captures.filter(([, video]) => video).length;
    }),
  );
  const fileBytes = await shareDocument(a.page, b.page);
  const title = 'Garden call notes';
  await text(a.page, 'Save conversation').click();
  await a.page.getByLabel('Conversation name').fill(title);
  await button(a.page, 'Save on this Home').click();
  await text(a.page, 'Conversation saved.').waitFor();
  await button(a.page, 'Leave visit').click();

  await button(a.page, 'Visit').click();
  await button(b.page, 'Start over').click();
  const savedHistories = await Promise.all(
    homes.map(({ page }) => historyCount(page)),
  );
  assert.deepEqual(savedHistories, [1, 0]);
  await text(b.page, 'No saved conversations.').waitFor();
  await button(a.page, title).click();
  const saved = a.page.getByRole('log', { name: 'Saved messages' });
  await saved.waitFor();
  assert.deepEqual(await saved.locator('[dir=auto]').allTextContents(), [
    'Ready for a video call',
    'Still here after the call',
  ]);
  return { calls, cameraRequests, fileBytes, savedHistories, recovered };
}

module.exports = { visitPair };
