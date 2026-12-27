const assert = require('node:assert/strict');
const { join } = require('node:path');
const { test } = require('node:test');
const { buildSync } = require('esbuild');
const { chromium } = require('playwright');

test(
  'Meet now setup keeps a pasted invitation until the owner chooses to clear it',
  { timeout: 20000 },
  async (t) => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.route('**/*', (route) => route.abort());
    await page.setContent('<div id="visit"></div>');
    await page.evaluate(() => {
      // Record operation names only. Neither file contents nor codes belong in a diagnostic.
      window.ops = [];
      window.fetch = async (url, { body }) => {
        const input = JSON.parse(body);
        ops.push(input.op);
        if (url !== '/api/visit-contacts') throw Error();
        if (input.op === 'list')
          return Response.json({ items: [{ id: 'fixture', name: 'Fixture' }] });
        if (
          input.op === 'attachMeeting' &&
          input.id === 'fixture' &&
          Object.keys(input).sort().join(',') === 'id,op,origin,token'
        )
          return Response.json({ meeting: input.origin, setup: 'saved' });
        throw Error();
      };
    });
    const { text } = buildSync({
      stdin: {
        contents: `
        import { createRoot } from 'react-dom/client';
        import { GardenVisit } from './GardenVisit';
        createRoot(document.getElementById('visit')).render(<GardenVisit initial token="owner"/>);
      `,
        resolveDir: join(__dirname, '../../apps/home-web/src'),
        loader: 'tsx',
      },
      bundle: true,
      jsx: 'automatic',
      write: false,
      define: { __TV_PROBE__: 'false' },
    }).outputFiles[0];
    await page.addScriptTag({ content: text });
    const button = (name) => page.getByRole('button', { name, exact: true });
    const input = page.getByPlaceholder('Paste invitation');
    const invitation = 'crux-return-1.synthetic';
    const token = 's'.repeat(43);
    const origin = 'https://family.invalid';
    const choose = (value) =>
      page.getByLabel('Family server file').setInputFiles({
        name: 'private.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(value)),
      });
    const actions = ['Meet now', 'Ask to visit', 'Allow one request'];
    await input.fill(invitation);
    await button('Saved contacts').click();
    await button('Fixture').click();
    await button('Set up Meet now').click();
    const privateReview = () =>
      page.evaluate(
        ([code, key]) =>
          [...document.querySelectorAll('[role=status],[role=alert]')].every(
            (el) =>
              !el.textContent.includes(code) && !el.textContent.includes(key),
          ),
        [invitation, token],
      );
    await choose({ format: 'crux-family-relay-1', credential: token });
    await page.getByText(/looks like a family relay pass/).waitFor();
    assert.equal(await button('Use this server').count(), 0);
    assert.ok(await privateReview());
    await choose({ origin, token });
    await button('Use this server').waitFor();
    assert.ok(
      await page.getByText(/without contacting the server/).isVisible(),
    );
    assert.ok(await privateReview());
    assert.deepEqual(await page.evaluate(() => ops), ['list']);
    await button('Use this server').click();
    await button('Remove Meet now').waitFor();
    assert.ok((await input.inputValue()) === invitation);
    assert.ok(await button('Join visit').isEnabled());
    for (const name of actions) assert.equal(await button(name).count(), 0);
    const clear = button('Clear invitation to show Meet now');
    assert.ok(await clear.isVisible());
    assert.ok(await page.getByText(origin, { exact: true }).isVisible());
    assert.ok(await privateReview());
    await clear.focus();
    await page.keyboard.press('Enter');
    // A repeated key must not fall through to a connection button.
    await page.keyboard.press('Enter');
    assert.ok(!(await input.inputValue()));
    for (const name of actions) assert.ok(await button(name).isVisible());
    assert.deepEqual(await page.evaluate(() => ops), ['list', 'attachMeeting']);
    assert.equal(page.context().pages().length, 1);
    assert.ok(await privateReview());
  },
);
