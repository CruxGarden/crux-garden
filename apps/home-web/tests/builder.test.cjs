const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');
const { join } = require('node:path');
const { chromium } = require(
  require.resolve('playwright', {
    paths: [join(__dirname, '../../../tools/home-runtime')],
  }),
);
const script = buildSync({
  stdin: {
    contents: `
    import {createRoot} from 'react-dom/client';
    import {Visit} from './GardenVisit';
    createRoot(document.querySelector('main')).render(<Visit token='builder-session-fixture' leave={()=>{}}/>);
  `,
    loader: 'tsx',
    resolveDir: join(__dirname, '../src'),
  },
  write: false,
  bundle: true,
  jsx: 'automatic',
  define: { __TV_PROBE__: 'false' },
}).outputFiles[0].text;

test(
  'Confirmed peers opt into Builder, play independent notes and chat after stopping',
  { timeout: 45000 },
  async (t) => {
    const browser = await chromium.launch({
      args: [
        '--disable-features=WebRtcHideLocalIpsWithMdns',
        '--use-fake-device-for-media-stream',
        '--mute-audio',
        '--use-fake-ui-for-media-stream',
      ],
    });
    t.after(() => browser.close());
    const errors = [];
    const saves = [];
    async function player() {
      const page = await browser.newPage({
        permissions: ['local-network-access', 'microphone', 'camera'],
      });
      page.setDefaultTimeout(7000);
      page.on('pageerror', (error) => errors.push(error.message));
      await page.route('**/*', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<main></main>' }),
      );
      await page.route('**/api/builder-project', async (route) => {
        const req = route.request();
        assert.equal(
          req.headers().authorization,
          'Bearer builder-session-fixture',
        );
        saves.push(req.postDataJSON());
        return route.fulfill({ json: { id: 'copy', parentId: 'library' } });
      });
      await page.route('**/api/jam', (route) => {
        const req = route.request();
        const input = req.postDataJSON();
        assert.equal(
          req.headers().authorization,
          'Bearer builder-session-fixture',
        );
        assert.match(input.bridgeId, /^[a-f0-9-]{36}$/);
        if (input.action !== 'leave') {
          assert.equal(input.voice, 'bell');
          assert.equal(input.body.split('\n')[2][1], '1');
          assert.ok(Math.abs(Date.now() - input.beatEpoch) < 20000);
        }
        return route.fulfill({
          json: { active: true, peerBody: input.body, peerVoice: 'pluck' },
        });
      });
      await page.goto('http://localhost/');
      await page.evaluate((mood) => {
        for (const [key, value] of Object.entries(mood)) {
          if (typeof value === 'string' && value.length === 6)
            document
              .querySelector('main')
              .style.setProperty(
                '--' + (key === 'activeInk' ? 'active-ink' : key),
                '#' + value,
              );
        }
      }, require('../../home-scene/lighting.json').midnight);
      await page.addStyleTag({ path: join(__dirname, '../src/home.css') });
      await page.addStyleTag({
        path: join(__dirname, '../src/builderTogether.css'),
      });
      await page.evaluate(() => {
        window.RTCPeerConnection = class extends RTCPeerConnection {
          createDataChannel(name, options) {
            const wire = super.createDataChannel(name, options);
            if (name === 'jam-v1') {
              window.wire = wire;
              const send = wire.send.bind(wire);
              wire.send = (data) => {
                if (data.startsWith('[') && JSON.parse(data)[0] === 'invite')
                  window.round = JSON.parse(data)[1];
                send(data);
              };
            }
            return wire;
          }
        };
        window.tones = 0;
        window.active = 0;
        window.AudioContext = class extends AudioContext {
          constructor() {
            super();
            window.active++;
          }
          close() {
            window.active--;
            return super.close();
          }
          createOscillator() {
            window.tones++;
            return super.createOscillator();
          }
        };
      });
      await page.addScriptTag({ content: script });
      return page;
    }
    const [a, b] = await Promise.all([player(), player()]);
    const button = (p, name) => p.getByRole('button', { name, exact: true });
    const click = (p, name) => button(p, name).click();
    await click(a, 'Create invitation');
    await b
      .getByPlaceholder('Paste invitation')
      .fill(await a.getByLabel('Your invitation').inputValue());
    await click(b, 'Join visit');
    await a
      .getByPlaceholder('Paste reply')
      .fill(await b.getByLabel('Your reply').inputValue());
    await click(a, 'Connect');
    await click(a, 'Numbers match');
    assert.equal(await button(a, 'Music').count(), 0);
    await click(b, 'Numbers match');
    await click(a, 'Build together');
    await click(a, 'Music');
    await button(b, 'Join music').waitFor();
    assert.equal(await b.evaluate(() => window.active), 0);
    await click(b, 'Join music');
    await click(a, 'Row 1, step 2');
    await button(b, 'Row 1, step 2, friend playing').waitFor();
    await click(b, 'Row 3, step 2');
    await click(b, 'Bell');
    await a.getByText('Friend · bell', { exact: true }).waitFor();
    await button(a, 'Row 3, step 2, friend playing').waitFor();
    for (const page of [a, b])
      await page.waitForFunction(() => window.tones >= 3);
    await a.evaluate(() => {
      window.wire.send(
        JSON.stringify(['lane', window.round, '0'.repeat(16), 'bell']),
      );
      window.wire.send(
        JSON.stringify([
          'lane',
          window.round,
          Array(8).fill('1'.repeat(16)).join('\n'),
          'bell',
        ]),
      );
      window.wire.send(
        JSON.stringify([
          'lane',
          window.round,
          Array(8).fill('0'.repeat(16)).join('\n'),
          'bad',
        ]),
      );
    });
    // A subsequent valid change must arrive. None of the three invalid
    // replacements can erase the original note or change the selected voice.
    await click(a, 'Pluck');
    await b.getByText('Friend · pluck', { exact: true }).waitFor();
    await button(b, 'Row 1, step 2, friend playing').waitFor();
    await click(a, 'Soft');
    await b.getByText('Friend · soft', { exact: true }).waitFor();
    assert.equal(saves.length, 0);
    await click(a, 'Save my part');
    await click(a, 'Save copy');
    await a.getByText(/Saved .* to your Library/).waitFor();
    assert.equal(saves[0].voice, 'soft');
    assert.equal(saves[0].kind, 'music');
    assert.equal(saves[0].body.split('\n')[0][1], '1');
    assert.equal(saves[0].body.split('\n')[2][1], '0');
    await click(a, 'Use desktop project');
    await b.getByText('Friend · pluck', { exact: true }).waitFor();
    await click(a, 'Disconnect project');
    await b.getByText('Friend · soft', { exact: true }).waitFor();
    await click(a, 'Video call');
    await click(b, 'Answer with video');
    for (const page of [a, b]) {
      await page.waitForFunction(
        () =>
          document.querySelector('.peer-call video[aria-label="Remote participant"]')
            ?.videoWidth > 0,
      );
      assert.equal(await button(page, 'End music').isVisible(), true);
    }
    assert.ok(
      (await a.locator('.builder-session-keys').boundingBox()).width > 800,
    );
    await click(a, 'Show chat');
    await a.getByRole('log').waitFor();
    await click(a, 'Expand');
    await click(a, 'End music');
    await b.getByText('Music session ended.', { exact: true }).waitFor();
    for (const page of [a, b]) {
      assert.equal(await page.evaluate(() => window.active), 0);
      assert.equal(await page.locator('[role=log] small').count(), 0);
    }
    await a.getByLabel('Visit message', { exact: true }).fill('Still here');
    await click(a, 'Send');
    await b.getByText('Still here', { exact: true }).waitFor();
    await a.getByText('You · Delivered', { exact: true }).waitFor();
    // The same visit can move from conversation to any Builder tool.
    // Peer video stays up while both people edit the same draft.
    await click(a, 'Write');
    await click(b, 'Decline');
    await b.getByText('Visit safety', { exact: true }).click();
    await button(b, 'Turn off Builder for this visit').waitFor();
    await b.getByText('Visit safety', { exact: true }).click();
    await click(a, 'Write');
    await b.getByText(/Never enter passwords/).waitFor();
    await click(b, 'Join Builder');
    for (const page of [a, b]) {
      assert.equal(await button(page, 'Leave visit').isVisible(), true);
      assert.equal(
        await page.locator('.visit-identity').innerText(),
        'This visit · Guest',
      );
    }
    const viewport = b.viewportSize();
    await b.setViewportSize({ width: 360, height: 640 });
    const exit = await button(b, 'Leave visit').boundingBox();
    assert.ok(
      exit &&
        exit.x >= 0 &&
        exit.x + exit.width <= 360 &&
        exit.y >= 0 &&
        exit.y + exit.height <= 640,
    );
    await b.setViewportSize(viewport);
    const text = (p) => p.getByLabel('Project content', { exact: true });
    await a.getByLabel('Project title').fill('Family journal');
    await text(a).fill('One');
    const waitForText = (page, expected) =>
      page.waitForFunction(
        (value) =>
          document.querySelector('[aria-label="Project content"]')?.value ===
          value,
        expected,
      );
    await waitForText(b, 'One');
    assert.equal(await text(a).isEditable(), true);
    assert.equal(await text(b).isEditable(), true);
    await text(a).focus();
    await text(a).evaluate((field) => field.setSelectionRange(1, 2));
    await text(b).fill('New One');
    await waitForText(a, 'New One');
    assert.deepEqual(
      await text(a).evaluate((field) => [
        field.selectionStart,
        field.selectionEnd,
      ]),
      [5, 6],
    );
    await text(b).fill('One');
    await waitForText(a, 'One');
    await text(a).evaluate((field) => field.setSelectionRange(0, 0));
    await text(b).evaluate((field) => field.setSelectionRange(3, 3));
    await Promise.all([
      a.keyboard.insertText('Start '),
      b.keyboard.insertText(' and two'),
    ]);
    for (const page of [a, b]) await waitForText(page, 'Start One and two');
    await text(b).fill('One and two');
    await a.waitForFunction(
      () =>
        document.querySelector('[aria-label="Project content"]')?.value ===
        'One and two',
    );
    // A real Chromium composition stays private while the other person
    // edits. Committing must retain both insertions without jumping focus.
    await text(a).focus();
    await text(a).evaluate((field) =>
      field.setSelectionRange(field.value.length, field.value.length),
    );
    const ime = await a.context().newCDPSession(a);
    await ime.send('Input.imeSetComposition', {
      text: 'draft',
      selectionStart: 5,
      selectionEnd: 5,
    });
    await text(b).fill('New One and two');
    await b.getByText('Write · Editing together').waitFor();
    assert.equal(await text(a).inputValue(), 'One and twodraft');
    assert.equal(await text(b).inputValue(), 'New One and two');
    await ime.send('Input.insertText', { text: '花' });
    for (const page of [a, b]) await waitForText(page, 'New One and two花');
    await ime.detach();
    await text(a).fill('One and two');
    await waitForText(b, 'One and two');
    await click(a, 'Keep in Library');
    await text(b).fill('Later draft');
    await a.locator('.builder-copy summary').click();
    assert.equal(
      await a.locator('.builder-copy pre').innerText(),
      'One and two',
    );
    // Losing the receipt must not replace this frozen review with a later
    // peer edit or replay an operation that may already have committed.
    const privateName = 'My journal copy';
    await a.getByLabel('Name in Library').fill(privateName);
    let unconfirmed;
    await a.route('**/api/builder-project', (route) => {
      unconfirmed = route.request().postDataJSON();
      return route.abort();
    }, { times: 1 });
    await click(a, 'Save copy');
    await a.getByText(/Save unconfirmed/).waitFor();
    await text(b).fill('Another later draft');
    await waitForText(a, 'Another later draft');
    assert.equal(await a.locator('.builder-copy pre').count(), 1);
    assert.equal(await a.locator('.builder-copy pre').innerText(), 'One and two');
    assert.equal(await a.getByLabel('Name in Library').inputValue(), privateName);
    assert.equal(await b.getByLabel('Project title').inputValue(), 'Family journal');
    assert.equal(saves.length, 1);
    await click(a, 'Save copy');
    await a.getByText(/Saved .* to your Library/).waitFor();
    assert.deepEqual(saves[1], unconfirmed);
    assert.deepEqual(saves[1], {
      action: 'save',
      kind: 'file',
      title: privateName,
      body: 'One and two',
      confirm: true,
    });
    await click(b, 'End session');
    await click(a, 'Pixel art');
    await click(b, 'Join Builder');
    await Promise.all([
      click(a, 'Pixel row 1, column 1'),
      click(b, 'Pixel row 2, column 2'),
    ]);
    await a.waitForFunction(
      () =>
        document.querySelector('[aria-label="Pixel row 2, column 2"]')?.dataset
          .color === '1',
    );
    await b.waitForFunction(
      () =>
        document.querySelector('[aria-label="Pixel row 1, column 1"]')?.dataset
          .color === '1',
    );
    await click(a, 'End session');
    for (const [tool, source, preview] of [
      ['Quiz', 'Day after Friday? | Saturday | Sunday', 'Play quiz'],
      ['Website', '# Welcome\n<script>throw 1</script>', 'Preview'],
    ]) {
      await click(a, tool);
      await click(b, 'Join Builder');
      await text(a).fill(source);
      await b.waitForFunction(
        (value) =>
          document.querySelector('[aria-label="Project content"]')?.value ===
          value,
        source,
      );
      await click(b, preview);
      if (tool === 'Quiz') {
        await click(b, 'Saturday');
        await click(b, 'See score');
        await b.getByText('1 of 1 correct').waitFor();
      } else await b.getByText('<script>throw 1</script>').waitFor();
      await click(a, 'End session');
    }
    assert.equal(saves.length, 2);
    await click(a, 'End call');
    await button(b, 'Video call').waitFor();
    await click(b, 'Build together');
    await click(b, 'Music');
    await click(a, 'Join music');
    await button(b, 'End music').waitFor();
    await b.evaluate(() => {
      for (let i = 0; i < 55; i++) window.wire.send('malformed');
    });
    await button(a, 'Music').waitFor();
    await button(b, 'Music').waitFor();
    for (const page of [a, b])
      assert.equal(await page.evaluate(() => window.active), 0);
    await click(a, 'Quiz');
    await click(b, 'Block Builder for this visit');
    await b.getByText(/Builder is off for this visit/).waitFor();
    assert.equal(
      await b.evaluate(() => document.activeElement.textContent),
      'Visit safety',
    );
    for (const page of [a, b]) {
      await button(page, 'Build together').waitFor({ state: 'hidden' });
      assert.equal(await button(page, 'Join Builder').count(), 0);
    }
    await a.getByLabel('Visit message', { exact: true }).fill('Just chatting');
    await click(a, 'Send');
    await b.getByText('Just chatting', { exact: true }).waitFor();
    assert.equal(saves.length, 2);
    assert.deepEqual(errors, []);
  },
);
