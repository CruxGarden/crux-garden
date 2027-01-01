const { chromium } = require('playwright');
const test = require('node:test');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { startHome } = require(process.env.HOME_RUNTIME + '/home.cjs');
const fs = require('node:fs'),
  assert = require('node:assert/strict');

// Keep each test’s motion setting and full CSS viewport for interaction checks.
// Software WebGL on headless runners can spend an action timeout drawing
// full-resolution Plasma. The separate scene test retains native resolution.
const interactive = { deviceScaleFactor: 0.35 };

async function openFiles(page, home) {
  await page.goto(home.url);
  await waitForFiles(page);
}

async function waitForFiles(page) {
  // A full reload starts a new scene too. Keep the normal action timeout.
  await page.getByRole('button', { name: 'New folder', exact: true }).waitFor({ timeout: 30000 });
}

// Opening or restoring a file should change the active heading. A closed
// conversation must not keep a second, hidden copy of its title.
async function expectOpenFile(page, title) {
  await page.getByRole('heading', { level: 1, name: title, exact: true }).waitFor();
  assert.equal(await page.locator('dialog.gyro-drawer:not([open])')
    .getByText(title, { exact: true }).count(), 0);
}

test('browser keeps the local edit across conflicts and refreshes desktop updates', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-browser-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = await startHome(process.env.HOME_RUNTIME, dir);
  t.after(() => home.close());
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({
      ...interactive,
      viewport: { width: 1240, height: 800 },
    });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.setDefaultTimeout(6500);
    await openFiles(page, home);
    const button = (name) =>
      page.getByRole('button', { name, exact: true }).click();
    await button('New folder');
    await page.getByLabel('Name').fill('Understory');
    await button('Save');
    await button('New note');
    await page.getByLabel('Name').fill('First light');
    await page
      .getByLabel('Note')
      .fill(
        'The flowers open just before sunrise. Gyro follows the light through the canopy.',
      );
    await button('Save');
    await page.getByText('The flowers', { exact: false }).waitFor();
    assert(!page.url().includes('#'));
    const state = await home.request({ op: 'read' });
    assert.equal(state.rows[2].description.startsWith('The flowers'), true);
    const saved = await home.request({
      op: 'edit',
      id: state.rows[2].id,
      value:
        'The sky turns rose above the canopy. A single flower opens, and Gyro slows to watch.',
      revision: state.revision,
    });
    await page.getByText('The sky turns', { exact: false }).waitFor();
    await page.getByLabel('Lighting').selectOption('Night');
    await page.waitForSelector('main[data-light=night]');
    await button('Edit note');
    await page.getByLabel('Note').fill('My draft');
    await home.request({
      op: 'edit',
      id: state.rows[2].id,
      value: 'Desktop second edit',
      revision: saved.revision,
    });
    for (let attempt = 0; attempt < 2; attempt++) {
      const conflict = page.waitForResponse(
        (r) =>
          r.url().endsWith('/api/shelf') && r.request().method() === 'POST',
      );
      await button('Save');
      assert.equal((await conflict).status(), 409);
      await page.getByRole('alert').waitFor();
      assert.equal(await page.getByLabel('Note').inputValue(), 'My draft');
    }
    await button('Cancel');
    await page.getByText('Desktop second edit').waitFor();
    await page.setViewportSize({ width: 375, height: 735 });
    await page.reload();
    await page.getByText('Desktop second edit').waitFor();
    await page.goBack();
    await page.getByRole('heading', { name: 'Understory' }).waitFor();
    await page.goBack();
    await page
      .getByRole('region', { name: 'Files' })
      .getByRole('button', { name: 'Understory' })
      .click();
    await button('First light');
    await page.getByText('Desktop second edit').waitFor();
    assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('Devices explains a profile mismatch without displaying old names', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-repair-ui-'));
  let home;
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    await home?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const open = () =>
    startHome(process.env.HOME_RUNTIME, dir, { loopbackPairing: true });
  home = await open();
  await home.close();
  fs.writeFileSync(
    join(dir, 'paired-devices.json'),
    JSON.stringify({ devices: [{ name: 'Other owner phone' }] }),
    { mode: 0o600 },
  );
  home = await open();
  const page = await browser.newPage(interactive);
  page.setDefaultTimeout(8000);
  await openFiles(page, home);
  await page.getByRole('button', { name: 'Devices' }).click();
  await page.getByText(/Pair each phone again/).waitFor();
  assert.equal(await page.getByText('Other owner phone').count(), 0);
  await page.getByText('Create pairing code').click();
  await page.getByLabel('Pairing code').waitFor();
  await page.getByText('Cancel invitation').click();
  await page.getByText(/Pair each phone again/).waitFor();
});

test('mixed drops stop before conflicts and verify a retry even if Home loses the reply', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-drop-retry-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const owner = join(dir, 'owner');
  const folder = join(dir, 'Photos');
  const loose = join(dir, 'Blue.txt');
  fs.mkdirSync(owner);
  fs.mkdirSync(folder);
  fs.writeFileSync(loose, 'sky');
  fs.writeFileSync(join(folder, 'Blue.txt'), 'water');
  const hidden = join(folder, '.private');
  fs.writeFileSync(hidden, 'skip');
  const home = await startHome(process.env.HOME_RUNTIME, owner);
  t.after(() => home.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({
    ...interactive,
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(8000);
  await openFiles(page, home);
  const session = await page.context().newCDPSession(page);
  let posts = 0;
  const prompts = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/api/drop')) posts++;
  });
  page.on('dialog', (dialog) => {
    prompts.push(dialog.message());
    return dialog.accept();
  });
  const drop = async () => {
    for (const type of ['dragEnter', 'dragOver', 'drop'])
      await session.send('Input.dispatchDragEvent', {
        type,
        x: 60,
        y: 150,
        data: { items: [], files: [loose, folder], dragOperationsMask: 1 },
      });
  };
  const dismiss = page.getByRole('button', { name: 'Dismiss' });
  // Chromium renames duplicate roots on OS drops. Supply unchanged names
  // directly to exercise browsers that pass conflicts through.
  for (const names of [
    ['Blue.txt', 'Blue.txt'],
    ['Photos/Blue.txt', 'Photos'],
    ['Photos', 'Photos/Blue.txt'],
  ]) {
    const dataTransfer = await page.evaluateHandle((names) => {
      const data = new DataTransfer();
      for (const name of names) data.items.add(new File(['test'], name));
      return data;
    }, names);
    await page.dispatchEvent('main', 'drop', { dataTransfer });
    await page.getByText(/Two items share a name/).waitFor();
    await dismiss.click();
  }
  await drop();
  await page.getByText(/Nothing imported.*hidden items/).waitFor();
  await dismiss.click();
  assert.equal(posts, 0);
  assert.deepEqual(prompts, []);
  assert.equal((await home.request({ op: 'read' })).rows.length, 1);
  // Remove the blocker and let the owner commit, but interrupt just the reply.
  fs.unlinkSync(hidden);
  await session.send('Fetch.enable', {
    patterns: [{ urlPattern: '*/api/drop', requestStage: 'Response' }],
  });
  const statuses = [];
  session.on('Fetch.requestPaused', ({ requestId, responseStatusCode }) => {
    statuses.push(responseStatusCode);
    return session.send('Fetch.failRequest', {
      requestId,
      errorReason: 'Failed',
    });
  });
  await drop();
  await page.getByText(/Check Files before importing/).waitFor();
  await dismiss.click();
  await page.getByRole('button', { name: 'Photos', exact: true }).waitFor();
  assert.deepEqual(statuses, [201]);
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /Import 2 files into Library/);
  assert.equal(posts, 1);
  const { rows } = await home.request({ op: 'read' });
  const copied = rows.filter((row) => row.title === 'Blue.txt');
  assert.deepEqual(
    copied.map((row) => [rows[row.parent].title, row.size]).sort(),
    [
      ['Library', 3],
      ['Photos', 5],
    ],
  );
});

test('served Home can import a browser drop and manage a phone invitation', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-drop-ui-'));
  const home = await startHome(process.env.HOME_RUNTIME, dir, {
    loopbackPairing: true,
  });
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    await home.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const page = await browser.newPage(interactive);
  page.setDefaultTimeout(8000);
  await openFiles(page, home);
  page.on('dialog', (dialog) => dialog.accept());
  const dataTransfer = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(new File(['garden'], 'Sunlight.txt'));
    return data;
  });
  await page.dispatchEvent('main', 'drop', { dataTransfer });
  await page.getByText('Sunlight.txt', { exact: true }).first().waitFor();
  const snapshot = await home.request({ op: 'read' });
  const history = await home.request({
    op: 'transferHistory',
    id: snapshot.rows[0].id,
    revision: snapshot.revision,
    value: { index: 0 },
  });
  assert.ifError(history.error);
  assert.equal(history.total, 1);
  assert.equal(history.receipt.source, 'Web import');
  assert.equal(history.receipt.verified, 1);
  assert.equal(history.receipt.verifiedBytes, 6);
  assert.doesNotMatch(JSON.stringify(history), /Sunlight|txt/);
  await page.getByRole('button', { name: 'Devices' }).click();
  await page.getByLabel('Allow new notes', { exact: false }).check();
  await page.getByLabel('Allow rename', { exact: false }).check();
  await page.getByText('Create pairing code').click();
  await page.getByLabel('Pairing code').waitFor();
  // Even if a different invitation replaces this one between two reads,
  // the old code must disappear and the replacement must stay private.
  const owner = new URL(home.url);
  const replaced = await fetch(owner.origin + '/api/devices', {
    method: 'POST',
    headers: {
      Origin: owner.origin,
      Authorization: 'Bearer ' + owner.hash.slice(1),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ op: 'invite', host: '127.0.0.1', name: 'Other phone' }),
  });
  assert.equal(replaced.status, 200);
  await replaced.body.cancel();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.getByText('An invitation is pending.').waitFor();
  assert.equal(await page.getByLabel('Pairing code').count(), 0);
  await page.getByText('Cancel invitation').click();
  await page.getByText('Create pairing code').waitFor();
  assert.equal(
    await page.getByLabel('Allow new notes', { exact: false }).isChecked(),
    false,
  );
  const press = (name) =>
    page.getByRole('button', { name, exact: true }).click();
  await press('Done');
  await press('Sunlight.txt');
  await press('Tags');
  await page.getByLabel('Tags, separated by commas').fill('dawn');
  await press('Save');
  await press('#dawn');
  await press('Atlas');
  const sky = page.locator('.sky');
  const pearl = sky.locator('.pearl:not(.core)').first();
  await pearl.scrollIntoViewIfNeeded();
  const first = await pearl.boundingBox();
  const center = await sky.locator('.core').boundingBox();
  // Each translucent icon has clear space around it, in screen coordinates.
  const clear = sky.locator('mask circle');
  assert.equal(await clear.count(), await sky.locator('.pearl').count());
  for (const [index, icon] of [[0, sky.locator('.core')], [1, pearl]]) {
    const gap = await clear.nth(index).evaluate((circle) => {
      const { x, y } = circle.ownerSVGElement.getBoundingClientRect();
      return { x: x + circle.cx.baseVal.value, y: y + circle.cy.baseVal.value, r: circle.r.baseVal.value };
    });
    const mark = await icon.locator('.atlas-bloom').boundingBox();
    assert.ok(2 * gap.r > mark.width && 2 * gap.r > mark.height);
    assert.ok(Math.abs(gap.x - mark.x - mark.width / 2) < 1);
    assert.ok(Math.abs(gap.y - mark.y - mark.height / 2) < 1);
  }
  const x = first.x + first.width / 2,
    y = first.y + first.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 65, y + 25, { steps: 6 });
  await page.mouse.up();
  // A drag that starts on a pearl must never follow a link on release.
  assert.ok(Math.abs((await pearl.boundingBox()).x - first.x) > 15);
  // Drag as soon as the mode is selected, including during interpolation.
  // The graph must retain hit testing throughout the camera change.
  await press('2D');
  await page.getByRole('button', { name: '2D', pressed: true }).waitFor();
  await page.mouse.move(center.x + 20, center.y + 20);
  await page.mouse.down();
  await page.mouse.move(center.x + 55, center.y + 40, { steps: 4 });
  await page.mouse.up();
  assert.ok(
    Math.abs((await sky.locator('.core').boundingBox()).x - center.x - 35) < 2,
  );
  await press('3D');
  await page.getByRole('button', { name: '3D', pressed: true }).waitFor();
  await press('Reset');
  assert.ok(Math.abs((await pearl.boundingBox()).x - first.x) < 1);
  await press('Zoom in');
  assert.ok((await pearl.boundingBox()).y < first.y - 10);
  await press('Zoom out');
  const session = await page.context().newCDPSession(page);
  const touch = (type, radius) =>
    session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: radius
        ? [-1, 1].map((sign, i) => ({
            id: i + 1,
            x: center.x + 20 + sign * radius,
            y: center.y + 20,
          }))
        : [],
    });
  await touch('touchStart', 40);
  await touch('touchMove', 56);
  await touch('touchEnd', 0);
  await page.waitForFunction(
    (y) =>
      document.querySelector('.sky .pearl:not(.core)').getBoundingClientRect()
        .y <
      y - 10,
    first.y,
  );
  await press('Reset');
  await page
    .getByRole('group', { name: 'Connections' })
    .getByRole('button', { name: 'Sunlight.txt' })
    .click();
  await press('Open in Files');
  await press('Move to Trash');
  await press('Confirm trash');
  await page.getByText('Moved Sunlight.txt', { exact: false }).waitFor();
  await page.reload();
  await waitForFiles(page);
  await press('Trash');
  await press('Restore');
  await press('Confirm restore');
  await expectOpenFile(page, 'Sunlight.txt');
});

test('Weather follows the visible picker, route and lighting without resetting the scene', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-weather-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = await startHome(process.env.HOME_RUNTIME, dir);
  t.after(() => home.close());
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 360, height: 640 }, reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(10000);
  // Observe the uniforms submitted by the application, not a second model of the picker.
  await page.addInitScript(() => {
    const gl = WebGL2RenderingContext.prototype;
    const draw = gl.drawArrays;
    gl.drawArrays = function (...args) {
      draw.apply(this, args);
      const program = this.getParameter(this.CURRENT_PROGRAM);
      const climate = this.getUniformLocation(program, 'climate');
      if (!climate || !this.canvas.classList.contains('understory')) return;
      window.lastWeather = Array.from(this.getUniform(program, climate)).slice(0, 3);
      const pixel = new Uint8Array(4);
      this.readPixels(100, 485, 1, 1, this.RGBA, this.UNSIGNED_BYTE, pixel);
      window.sceneColor = Array.from(pixel);
    };
  });
  await page.goto(home.url);
  const picker = page.getByRole('combobox', { name: 'Weather' });
  await picker.waitFor();
  const observed = [];
  const colors = new Set();
  const check = async (label, vector) => {
    assert.equal(await picker.inputValue(), label);
    await page.waitForFunction(expected =>
      JSON.stringify(window.lastWeather) === JSON.stringify(expected), vector);
    const values = await page.evaluate(() => [window.lastWeather, window.sceneColor]);
    observed.push([await picker.inputValue(), ...values[0]]);
    colors.add(JSON.stringify(values[1]));
  };
  await check('Clear', [0, 0, 0]);
  for (const [label, vector] of [
    ['Rain', [1, 0, 0]], ['Storm', [0, 1, 0]], ['Snow', [0, 0, 1]], ['Clear', [0, 0, 0]],
  ]) {
    await picker.selectOption(label);
    await check(label, vector);
  }
  assert.equal(colors.size, 4);
  await picker.selectOption('Snow');
  await page.getByLabel('Lighting').selectOption('Midnight');
  await page.getByRole('button', { name: 'Atlas', exact: true }).click();
  await page.locator('.sky').waitFor();
  await page.waitForFunction(() => window.lastWeather?.[2] === 1);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.reload();
  await page.waitForFunction(() => window.lastWeather?.[2] === 1);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await picker.selectOption('Storm');
  await page.waitForFunction(() => window.lastWeather[1] > 0 && window.lastWeather[1] < 1);
  await picker.selectOption('Rain');
  await page.waitForFunction(() => window.lastWeather[0] === 1 && window.lastWeather[1] === 0);
  await picker.selectOption('Clear');
  await page.waitForFunction(() => window.lastWeather.every(value => value === 0));
  console.log('WEATHER_UI ' + JSON.stringify({ manual: observed }));
});

test('Home uses Qt surfaces for every light and weather, dialogs and control states', async (t) => {
  const palettes = require('../../apps/home-scene/lighting.json');
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-surfaces-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = await startHome(process.env.HOME_RUNTIME, dir);
  t.after(() => home.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({
    ...interactive,
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(10000);
  await page.goto(home.url);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const files = page.getByRole('region', { name: 'Files' });
  const light = page.getByLabel('Lighting');
  const weather = page.getByLabel('Weather');
  const rgb = (hex) =>
    'rgb(' +
    hex
      .match(/../g)
      .map((ch) => parseInt(ch, 16))
      .join(', ') +
    ')';
  const colors = (locator) =>
    locator.evaluate((el) => {
      const style = getComputedStyle(el);
      return [style.backgroundColor, style.color];
    });
  await files.waitFor();
  // Move the clock while a preset is selected. Returning to Local time
  // should submit only the new sky to Plasma, even before the next tick.
  await page.clock.setFixedTime(new Date(2026, 5, 2, 0, 0));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.locator('main[data-light="midnight"]').waitFor();
  await light.selectOption('Night');
  await page.locator('main[data-light="night"]').waitFor();
  await page.evaluate(() => {
    window.skyChanges = [];
    const observer = new MutationObserver((records) => {
      for (const record of records) window.skyChanges.push(record.oldValue);
    });
    observer.observe(document.querySelector('main'), {
      attributes: true,
      attributeOldValue: true,
      attributeFilter: ['data-light'],
    });
  });
  // Halfway from Qt's dawn stop (05:45) to daylight (08:30).
  await page.clock.setFixedTime(new Date(2026, 5, 2, 7, 7, 30));
  await light.selectOption('Local time');
  await page.waitForFunction(() =>
    getComputedStyle(document.querySelector('section[aria-label="Files"]'))
      .backgroundColor === 'rgb(73, 76, 70)',
  );
  assert.deepEqual(await page.evaluate(() => window.skyChanges), ['night']);
  const checkedSurfaces = new Set();
  for (const [period, mood] of Object.entries(palettes)) {
    await light.selectOption(mood.name);
    await page.locator('main[data-light="' + period + '"]').waitFor();
    for (const condition of ['Clear', 'Rain', 'Storm', 'Snow']) {
      await weather.selectOption(condition);
      await page.locator('main[data-weather="' + condition + '"]').waitFor();
      const expected =
        condition === 'Clear' ? mood : mood.weather[condition.toLowerCase()];
      const actual = await page.evaluate(() => {
        const style = (selector, pseudo) =>
          getComputedStyle(document.querySelector(selector), pseudo);
        return [
          style('section[aria-label="Files"]').backgroundColor,
          style('section[aria-label="Files"]').color,
          style('input[type=search]').backgroundColor,
          style('input[type=search]', '::placeholder').color,
          style('header .devices').backgroundColor,
          style('nav button:last-child').backgroundColor,
          style('.center h1').color,
          style('.empty-folder').color,
        ];
      });
      assert.deepEqual(
        actual,
        [
          expected.panel,
          expected.ink,
          expected.field,
          expected.quiet,
          expected.rest,
          expected.action,
          expected.ink,
          expected.quiet,
        ].map(rgb),
        mood.name + ' ' + condition,
      );
      // A modal is drawn in the browser's top layer. Check its actual
      // panel and selected tab for every combination, including Daylight.
      await button('Calendar').click();
      const sheet = page.getByRole('dialog', { name: 'Calendar' });
      await sheet.waitFor();
      await page.mouse.move(1, 1);
      assert.deepEqual(await colors(sheet), [
        rgb(expected.panel),
        rgb(expected.ink),
      ]);
      assert.deepEqual(await colors(button('Agenda')), [
        rgb(expected.action),
        rgb(expected.ink),
      ]);
      await page.keyboard.press('Escape');
      await sheet.waitFor({ state: 'hidden' });
      await button('Smart Home').click();
      const setup = page.getByRole('dialog', { name: 'Smart Home' });
      await setup.waitFor();
      await page.mouse.move(1, 1);
      const inspect = button('Check lights and thermostats');
      await setup.getByLabel('Access token').focus();
      assert.deepEqual(await colors(setup), [rgb(expected.panel), rgb(expected.ink)]);
      assert.deepEqual(await colors(inspect), [rgb(expected.rest), rgb(expected.ink)]);
      await page.keyboard.press('Tab');
      assert.deepEqual(await colors(inspect), [rgb(expected.active), rgb(expected.activeInk)]);
      await page.keyboard.press('Escape');
      await setup.waitFor({ state: 'hidden' });
      // Return the header to rest before the next weather condition.
      await weather.focus();
      checkedSurfaces.add(period + '-' + condition);
    }
  }
  t.diagnostic(
    'HOUSEHOLD_UI ' + JSON.stringify({
      'agenda-colors': checkedSurfaces.size,
      'smart-home-colors': checkedSurfaces.size,
    }),
  );
  const snow = palettes.midnight.weather.snow;
  const calendar = button('Calendar');
  await calendar.hover();
  assert.deepEqual(await colors(calendar), [rgb(snow.hover), rgb(snow.ink)]);
  await page.mouse.down();
  assert.deepEqual(await colors(calendar), [rgb(snow.pressed), rgb(snow.ink)]);
  await page.mouse.up();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  await page.mouse.move(1, 1);
  assert.deepEqual(await colors(dialog), [rgb(snow.panel), rgb(snow.ink)]);
  await button('Agenda').waitFor();
  assert.deepEqual(await colors(button('Agenda')), [
    rgb(snow.action),
    rgb(snow.ink),
  ]);
  await button('Month').focus();
  await page.keyboard.press('Shift+Tab');
  assert.deepEqual(await colors(button('Agenda')), [
    rgb(snow.active),
    rgb(snow.activeInk),
  ]);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  for (const name of ['Trash', 'Devices', 'Smart Home']) {
    await button(name).click();
    assert.deepEqual(await colors(dialog), [rgb(snow.panel), rgb(snow.ink)]);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
  }
  await button('New note').click();
  assert.deepEqual(await colors(page.locator('article')), [
    rgb(snow.panel),
    rgb(snow.ink),
  ]);
  assert.deepEqual(await colors(page.locator('article textarea')), [
    rgb(snow.field),
    rgb(snow.ink),
  ]);
  await button('Cancel').click();
  const duration = () =>
    files.evaluate((el) => parseFloat(getComputedStyle(el).transitionDuration));
  assert.equal(await duration(), 0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  assert.ok((await duration()) > 0);
  await weather.selectOption('Clear');
  await light.selectOption('Daylight');
  await page.waitForFunction(
    ([panel, ink]) => {
      const style = getComputedStyle(
        document.querySelector('section[aria-label="Files"]'),
      );
      return style.backgroundColor === panel && style.color === ink;
    },
    [rgb(palettes.day.panel), rgb(palettes.day.ink)],
  );
});

test('Home keeps one scene across Atlas, lighting changes and reduced motion', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-scene-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = await startHome(process.env.HOME_RUNTIME, dir);
  t.after(() => home.close());
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(8500);
  await page.goto(home.url);
  const canvas = page.locator('canvas.understory');
  await page.locator('.presence').waitFor();
  const available = await page.evaluate(() =>
    Boolean(document.createElement('canvas').getContext('webgl2')),
  );
  if (available) {
    await page.locator('canvas[data-ready]').waitFor();
    const mark = await canvas.evaluateHandle((el) => el);
    await page.getByLabel('Lighting').selectOption('Dawn');
    await page.locator('main[data-light=dawn]').waitFor();
    await page.getByRole('button', { name: 'Atlas', exact: true }).click();
    await page.locator('.sky').waitFor();
    assert.ok(
      await mark.evaluate(
        (el) => el === document.querySelector('canvas.understory'),
      ),
    );
    assert.equal(await canvas.count(), 1);
  } else {
    assert.equal(await canvas.getAttribute('data-ready'), null);
    assert.match(
      await page
        .locator('.presence')
        .evaluate((el) => getComputedStyle(el).backgroundImage),
      /mark\.png/,
    );
  }
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
});

test('Route controls label the active view and change both frames without replacing Plasma', async (t) => {
  const root = fs.mkdtempSync(join(tmpdir(), 'home-motion-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = await startHome(process.env.HOME_RUNTIME, root);
  t.after(() => home.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({
    ...interactive, reducedMotion: 'reduce', viewport: { width: 390, height: 844 },
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.name));
  await openFiles(page, home);
  const scene = await page.locator('canvas.understory').elementHandle();
  const button = name => page.getByRole('button', { name, exact: true });
  await button('New note').waitFor();
  assert.equal(await page.locator('input[type=file]:visible').count(), 0);
  assert.doesNotMatch(await page.locator('main').innerText(), /\b(Crux(?:es)?|Gardens?)\b/i);
  await page.evaluate(() => {
    window.framesSeen = [];
    const start = document.startViewTransition.bind(document);
    document.startViewTransition = update => {
      const transition = start(update);
      transition.ready.then(() => {
        window.framesSeen.push(['old', 'new'].map(phase => getComputedStyle(
          document.documentElement, '::view-transition-' + phase + '(workspace)',
        ).animationName));
      });
      return transition;
    };
  });
  await button('Atlas').click();
  await button('Orbit').waitFor();
  assert.deepEqual(await page.evaluate(() => window.framesSeen), []);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await button('Orbit').click();
  await page.waitForFunction(() => window.framesSeen.length);
  assert.deepEqual(await page.evaluate(() => window.framesSeen[0]), ['depart', 'arrive']);
  await page.mouse.move(1, 1);
  const clipped = control => button(control).locator('.tool-label').evaluate(
    node => getComputedStyle(node).clipPath !== 'none',
  );
  assert.equal(await clipped('Orbit'), false);
  assert.equal(await clipped('Graph'), true);
  await button('Orbit').focus();
  await page.keyboard.press('Shift+Tab');
  assert.equal(await clipped('Graph'), false);
  assert.ok(await scene.evaluate(node => node === document.querySelector('canvas.understory')));
  for (const width of [320, 390, 768, 1024]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(width));
    const hit = await button('Orbit').boundingBox();
    assert.ok(hit.width >= 44 && hit.height >= 44);
  }
  await page.evaluate(() => {
    document.startViewTransition = undefined;
    const node = document.querySelector('[data-route-surface]');
    window.phases = [];
    new MutationObserver(() => window.phases.push(node.dataset.routeFrame ?? 'done'))
      .observe(node, { attributeFilter: ['data-route-frame'] });
  });
  await button('Graph').click();
  await page.waitForFunction(() => window.phases.includes('done'));
  assert.deepEqual(await page.evaluate(() => window.phases), ['out', 'in', 'done']);
  assert.equal(await button('Graph').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(errors, []);
});

test('Atlas Meta shows only owner media types, local dates and a bounded folder preview', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-atlas-meta-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const profile = join(dir, 'owner');
  fs.mkdirSync(profile);
  const home = await startHome(process.env.HOME_RUNTIME, profile);
  t.after(() => home.close());
  let state = await home.request({ op: 'read' });
  const send = async (op, id, value) => {
    state = await home.request({
      op,
      id,
      value,
      revision: state.revision,
      windowed: true,
    });
    assert.ifError(state.error);
    return state.focus;
  };
  const folder = await send('create', state.rows[0].id, {
    garden: true,
    title: 'Soundscapes',
  });
  const note = await send('create', folder, {
    title: 'Review.wav',
    description: 'Private note body',
  });
  for (let i = 1; i <= 5; i++)
    await send('create', folder, {
      title: 'Take ' + i,
      description: 'Private draft ' + i,
    });
  const wav = join(dir, 'Breeze.wav');
  fs.writeFileSync(wav, 'RIFF....WAVE' + ' '.repeat(32));
  const original = new Date('2022-01-01T06:07:00.000Z');
  fs.utimesSync(wav, original, original);
  await send('inspect', folder, {
    urls: [require('node:url').pathToFileURL(wav).href],
    folder: false,
  });
  await send('migrate', folder);
  await send('edit', note, 'Second private draft');
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({
    ...interactive,
    reducedMotion: 'reduce',
    locale: 'en-US',
    timezoneId: 'Pacific/Honolulu',
    viewport: { width: 375, height: 735 },
  });
  page.setDefaultTimeout(8000);
  await page.goto(home.url);
  const atlas = page.getByRole('region', { name: 'Atlas' });
  const files = page.getByRole('region', { name: 'Files' });
  const facts = atlas.locator('.facts');
  const row = (name) => files.getByRole('button', { name, exact: true });
  const inspect = async (button, title) => {
    const response = page.waitForResponse((r) =>
      r.url().includes('/api/atlas?'),
    );
    await button.click();
    const { detail } = await (await response).json();
    assert.equal(detail.title, title);
    await atlas.getByRole('heading', { name: title, exact: true }).waitFor();
    await atlas.getByRole('button', { name: 'Details', exact: true }).click();
    await facts.waitFor();
    return detail;
  };
  const time = (label) =>
    facts.locator('dt').filter({ hasText: label }).locator('+ dd time');
  await row('Soundscapes').click();
  const parent = await inspect(
    page.getByRole('button', { name: 'Atlas', exact: true }),
    'Soundscapes',
  );
  assert.equal(await time('Created').getAttribute('datetime'), parent.created);
  assert.equal(await time('Updated').count(), 0);
  assert.equal(await facts.getByRole('listitem').count(), 0);
  await facts.getByText('7 items').click();
  assert.deepEqual(await facts.getByRole('listitem').allTextContents(), [
    'Review.wav',
    'Take 1',
    'Take 2',
    'Take 3',
    'Take 4',
  ]);
  assert.equal(await facts.getByText('2 more', { exact: true }).count(), 1);
  assert.doesNotMatch(await facts.textContent(), /Private|Take 5|Breeze/);
  const audio = await inspect(row('Breeze.wav'), 'Breeze.wav');
  await facts.getByText('audio/wav', { exact: true }).waitFor();
  assert.equal(audio.modified, original.getTime());
  assert.equal(
    await time('Modified').getAttribute('datetime'),
    original.toISOString(),
  );
  assert.match(await time('Modified').innerText(), /Dec 31, 2021.*8:07/);
  assert.equal(await facts.locator('details').count(), 0);
  const edited = await inspect(row('Review.wav'), 'Review.wav');
  assert.notEqual(edited.created, edited.updated);
  assert.equal(await time('Updated').getAttribute('datetime'), edited.updated);
  assert.doesNotMatch(
    await facts.textContent(),
    /audio|Media type|private draft|Invalid Date/i,
  );
  assert.ok(await facts.evaluate((el) => el.scrollWidth <= el.clientWidth));
  // A failed inspection must not leave the previous note's details visible.
  await page.route('**/api/atlas*', (route) => route.fulfill({ status: 401 }));
  await row('Breeze.wav').click();
  await page
    .getByText('Reopen from Files on Home.')
    .waitFor();
  assert.equal(await page.locator('.facts').count(), 0);
});

test('Atlas restores filtered groups, current metadata and Files history without exposing searches', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-trail-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = await startHome(process.env.HOME_RUNTIME, dir);
  t.after(() => home.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({
    reducedMotion: 'reduce',
    viewport: { width: 390, height: 790 },
  });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  let data = await home.request({ op: 'read' });
  const id = data.rows[0].id;
  for (let i = 1; i <= 7; i++) {
    data = await home.request({
      op: 'create',
      id,
      revision: data.revision,
      value: {
        garden: false,
        title: 'Trail ' + i,
        description: 'Moorland bloom ' + i,
      },
    });
    assert.ok(!data.error);
  }
  await page.goto(home.url);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const search = page.getByRole('searchbox', { name: 'Search Files' });
  await search.fill('moorland');
  await button('Atlas').click();
  const atlas = page.getByRole('region', { name: 'Atlas' });
  await atlas.getByRole('heading', { name: 'moorland' }).waitFor();
  await atlas.getByRole('button', { name: 'Next', exact: true }).click();
  const target = atlas
    .locator('.sky')
    .getByRole('button', { name: 'Trail 7', exact: true });
  await target.waitFor();
  await button('2D').click();
  await target.click();
  await atlas.getByRole('heading', { name: 'Trail 7' }).waitFor();
  await button('Details').click();
  await button('Open in Files').click();
  await page.getByText('Moorland bloom 7', { exact: true }).waitFor();
  assert.equal(await search.inputValue(), '');
  await page.goBack();
  await atlas.locator('.facts').waitFor();
  await atlas.getByRole('heading', { name: 'Trail 7' }).waitFor();
  await button('Back').click();
  await target.waitFor();
  assert.equal(await button('2D').getAttribute('aria-pressed'), 'true');
  assert.equal(await search.inputValue(), 'moorland');
  assert.ok(!page.url().includes('moorland'));
  assert.ok(
    !JSON.stringify(await page.evaluate(() => history.state)).includes(
      'moorland',
    ),
  );
  await page.goForward();
  await atlas.locator('.facts').waitFor();
  await page.goForward();
  await page.getByText('Moorland bloom 7', { exact: true }).waitFor();
  // Truncate that result group from the owner while the browser is in Files.
  const item = data.rows.find((row) => row.title === 'Trail 7');
  const result = await home.request({
    op: 'edit',
    id: item.id,
    revision: data.revision,
    value: 'Moved on',
  });
  assert.ok(!result.error);
  await page.getByText('Moved on', { exact: true }).waitFor();
  await page.goBack();
  await atlas.locator('.facts').waitFor();
  await page.goBack();
  await atlas
    .locator('.sky')
    .getByRole('button', { name: 'Trail 1', exact: true })
    .waitFor();
  assert.equal(await target.count(), 0);
  assert.deepEqual(errors, []);
});

test('Files and Atlas follow the right parent of same-name matches and restore the search', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-trails-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = await startHome(process.env.HOME_RUNTIME, dir);
  t.after(() => home.close());
  let state = await home.request({ op: 'read' });
  const root = state.rows[0].id;
  const create = async (id, title, description = '') => {
    state = await home.request({
      op: 'create',
      revision: state.revision,
      id,
      value: { garden: !description, title, description },
    });
    assert.ifError(state.error);
    return state.focus;
  };
  const parents = [];
  for (const name of ['East', 'West']) {
    const parent = await create(await create(root, name), 'Field recordings');
    parents.push(parent);
    await create(parent, 'Estuary', name + ' bank');
  }
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({
    ...interactive,
    reducedMotion: 'reduce',
    viewport: { width: 375, height: 735 },
  });
  page.setDefaultTimeout(7000);
  await openFiles(page, home);
  const files = page.getByRole('region', { name: 'Files' });
  const search = page.getByRole('searchbox');
  await search.fill('Estuary');
  const match = (name) => files.locator('.row').filter({ hasText: name });
  await match('West')
    .getByRole('button', { name: 'Field recordings', exact: true })
    .click();
  await page.getByRole('heading', { name: 'Field recordings' }).waitFor();
  assert.equal(await page.evaluate(() => history.state.item), parents[1]);
  assert.equal(await search.inputValue(), '');
  const travel = (region, name) => region.getByRole('button', { name, exact: true }).click();
  await travel(files, 'Back');
  await match('West').waitFor();
  await travel(files, 'Forward');
  await page.getByRole('heading', { name: 'Field recordings' }).waitFor();
  const returned = await page.evaluate(() => history.state.item);
  assert.equal(returned, parents[1]);
  await page.goBack();
  await match('East')
    .getByRole('button', { name: /Estuary/ })
    .click();
  await page.getByText('East bank', { exact: true }).waitFor();
  const button = (name) => page.getByRole('button', { name, exact: true });
  const branches = await files.getByRole('button', { name: 'Forward', exact: true }).count();
  assert.equal(branches, 0);
  await button('Atlas').click();
  await button('Details').click();
  const atlas = page.getByRole('region', { name: 'Atlas' });
  await atlas.getByRole('button', { name: 'East', exact: true }).click();
  await atlas.getByRole('heading', { name: 'East', exact: true }).waitFor();
  await atlas.getByRole('button', { name: 'Back' }).click();
  await atlas.getByRole('heading', { name: 'Estuary' }).waitFor();
  assert.equal(await button('Details').getAttribute('aria-pressed'), 'true');
  await travel(atlas, 'Forward');
  await atlas.getByRole('heading', { name: 'East', exact: true }).waitFor();
  await travel(atlas, 'Back');
  await atlas.getByRole('heading', { name: 'Estuary' }).waitFor();
  const meta = await button('Details').getAttribute('aria-pressed');
  await page.goBack();
  await match('West').waitFor();
  t.diagnostic('FILES_UI ' + JSON.stringify({ 'local-trail': [returned === parents[1], branches, meta, await search.inputValue()] }));
  assert.equal(await search.inputValue(), 'Estuary');
  assert.ok(
    !JSON.stringify(await page.evaluate(() => history.state)).includes(
      'Estuary',
    ),
  );
  assert.ok(await files.evaluate((el) => el.scrollWidth <= el.clientWidth));
});

test('interrupted Home reads retry in place without replaying writes or showing expired content', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-reconnect-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = await startHome(process.env.HOME_RUNTIME, dir, {
    loopbackPairing: true,
  });
  t.after(() => home.close());
  // Force the real paged picker. Small libraries have a local select.
  const source = fs.mkdtempSync(join(tmpdir(), 'home-destination-'));
  t.after(() => fs.rmSync(source, { recursive: true, force: true }));
  for (let i = 0; i < 108; i++)
    fs.writeFileSync(join(source, 'Entry ' + i + '.txt'), 'Entry ' + i);
  const initial = await home.request({ op: 'read' });
  const id = initial.rows[0].id;
  const plan = await home.request({
    op: 'inspect',
    id,
    windowed: true,
    revision: initial.revision,
    value: {
      folder: true,
      urls: [require('node:url').pathToFileURL(source).href],
    },
  });
  assert.ifError(plan.error);
  const copy = await home.request({
    op: 'migrate',
    windowed: true,
    id,
    revision: plan.revision,
  });
  assert.ifError(copy.error);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  // Reduced motion still paints Plasma before the first click and on scroll.
  const page = await browser.newPage({
    ...interactive,
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(7000);
  const writes = [];
  page.on('request', (r) => {
    if (r.method() !== 'POST') return;
    const path = new URL(r.url()).pathname;
    // The Calendar clock uses POST to check deadlines while Files is open.
    // Ignore only this exact poll. Count every mutation, including replays.
    if (path === '/api/agenda' && r.postDataJSON()?.op === 'tick') return;
    writes.push(path);
  });
  const press = (name) =>
    page.getByRole('button', { name, exact: true }).click();
  await page.goto(home.url);
  await press('New note');
  await page.getByLabel('Name').fill('Evening');
  await page.getByLabel('Note').fill('Still water');
  await press('Save');
  await page.getByText('Still water', { exact: true }).waitFor();
  // Put a real read-only Calendar check inside this journey even when the
  // runner finishes before the normal 15-second poll.
  const tick = page.waitForResponse((r) =>
    r.url().endsWith('/api/agenda') && r.request().postDataJSON().op === 'tick',
  );
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  assert.equal((await tick).status(), 200);
  async function interrupt(path, button) {
    await page.route('**/api/' + path + '*', (r) => r.abort(), { times: 1 });
    await press(button);
    await press('Retry connection');
  }
  await interrupt('atlas', 'Atlas');
  await page.getByRole('heading', { name: 'Evening' }).waitFor();
  await press('Open in Files');
  // First the network fails, then the owner refuses the read.
  await page.route(
    '**/api/destinations*',
    (r) => r.fulfill({ json: { error: 'busy' } }),
    { times: 1 },
  );
  await interrupt('destinations', 'Move');
  await press('Retry connection');
  await page.getByRole('group', { name: 'Destination' }).waitFor();
  await press('Cancel');
  await interrupt('devices', 'Devices');
  await page.getByText('Create pairing code').waitFor();
  await press('Done');
  await page.route('**/api/trash*', (r) => r.abort(), { times: 1 });
  await press('Trash');
  await page.getByRole('button', { name: 'Retry connection' }).waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.getByText('Trash is empty.').waitFor();
  await press('Done');
  // Enough search results for two Files pages. Atlas should count all
  // matches and let the next group cross the 96-item API boundary.
  const find = page.getByRole('searchbox', { name: 'Search Files' });
  await find.fill('Entry');
  await page.getByText('1–96 of 108', { exact: true }).waitFor();
  await press('Atlas');
  const graph = page.getByRole('region', { name: 'Atlas', exact: true });
  await graph.getByText('1–6 of 108', { exact: true }).waitFor();
  const skip = async (name, range) => {
    await graph.getByRole('button', { name, exact: true }).click();
    await graph.getByText(range, { exact: true }).waitFor();
  };
  for (let i = 6; i <= 96; i += 6)
    await skip('Next', i + 1 + '–' + (i + 6) + ' of 108');
  const member = graph.locator('.sky button[title]').first();
  const identity = await member.getAttribute('title');
  const jump = async (name, range) => {
    await graph.getByRole('button', { name: 'Jump to group' }).click();
    await skip(name, range);
  };
  const trigger = graph.getByRole('button', { name: 'Jump to group' });
  await trigger.click();
  await graph.getByRole('button', { name: 'Last group' }).press('Escape');
  assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
  assert.ok(
    await trigger.evaluate((button) => button === document.activeElement),
  );
  await jump('Last group', '103–108 of 108');
  await jump('Back 96', '7–12 of 108');
  await jump('First group', '1–6 of 108');
  await jump('Forward 96', '97–102 of 108');
  assert.equal(await member.getAttribute('title'), identity);
  // Follow the containing folder. Branch windows use 24 neighbors, unlike
  // the 96-item search shelf. Returning should restore both group and page.
  const folder = page
    .getByRole('region', { name: 'Files' })
    .locator('.row')
    .first()
    .locator('.folder-trail button')
    .last();
  const title = await folder.innerText();
  await folder.click();
  await graph.getByRole('heading', { name: title, exact: true }).waitFor();
  await jump('Forward 24', '25–30 of 108');
  await jump('Last group', '103–108 of 108');
  await jump('Back 24', '79–84 of 108');
  await graph.getByRole('button', { name: 'Back', exact: true }).click();
  await graph.getByText('97–102 of 108', { exact: true }).waitFor();
  assert.equal(await find.inputValue(), 'Entry');
  assert.equal(await member.getAttribute('title'), identity);
  await skip('Previous', '91–96 of 108');
  await skip('Next', '97–102 of 108');
  assert.equal(await member.getAttribute('title'), identity);
  await member.click();
  await graph.getByRole('heading', { name: identity, exact: true }).waitFor();
  await page.goBack();
  await graph.getByText('97–102 of 108', { exact: true }).waitFor();
  assert.equal(await member.getAttribute('title'), identity);
  await press('Atlas');
  await find.fill('');
  await page.getByText('Still water', { exact: true }).waitFor();
  assert.deepEqual(writes, ['/api/shelf']);
  await page.route('**/api/shelf*', (r) => r.fulfill({ status: 401 }));
  await page
    .getByText('Reopen from Files on Home.')
    .waitFor();
  assert.equal(await page.getByText('Still water', { exact: true }).count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Devices' }).count(), 0);
});

test('served Home keeps its scene and shows only confirmed Dropbox files on desktop and narrow screens', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-cloud-ui-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const {
    config,
    callback,
    file,
    page: batch,
    reads,
  } = require('./dropbox-fixture.cjs').signInFixture();
  batch('private-cursor', [
    { ...file('native', 'Private.paper', 'cloud'), is_downloadable: false },
    file('d', 'Dawn.txt', 'First light'),
    file('r', 'Rain.txt', 'Water on the leaves'),
    { '.tag': 'deleted', path_lower: '/private-deletion.txt' },
  ]);
  const home = await startHome(process.env.HOME_RUNTIME, dir, {
    dropboxSignIn: config,
  });
  t.after(() => home.close());
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openFiles(page, home);
  await page.getByLabel('Lighting').selectOption('Night');
  await page.locator('main[data-light=night]').waitFor();
  const scene = await page
    .locator('canvas.understory')
    .evaluateHandle((el) => el);
  const initial = await home.request({ op: 'read' });
  const id = initial.rows[0].id;
  const waiting = await home.request({
    op: 'connectDropbox',
    id,
    revision: initial.revision,
  });
  assert.equal(waiting.dropboxState, 'waiting');
  assert.equal(await page.getByText(/Dropbox/i).count(), 0);
  const login = await browser.newPage();
  await login.goto(callback().href);
  await login.getByText('Dropbox connected.', { exact: false }).waitFor();
  await login.close();
  const plan = await home.request({
    op: 'inspect',
    id,
    windowed: true,
    revision: initial.revision,
    value: { folder: 'dropbox' },
  });
  assert.ifError(plan.error);
  assert.equal(plan.migration.cloud.issue.path, 'Private.paper');
  assert.equal(plan.migration.cloud.blocked, 1);
  const files = page.getByRole('region', { name: 'Files' });
  const open = (name) => files.getByRole('button', { name }).first().click();
  assert.equal(
    await page
      .getByText(
        /Dropbox|Dawn[.]txt|Rain[.]txt|private-deletion|Private[.]paper/,
      )
      .count(),
    0,
  );
  assert.deepEqual(reads, []);
  const copied = await home.request({
    op: 'migrate',
    id,
    windowed: true,
    revision: plan.revision,
    value: {
      approve: plan.migration.cloud.review,
      downloadBytes: plan.migration.bytes,
      keepLocal: true,
      deferExports: 1,
    },
  });
  assert.ifError(copied.error);
  const request = {
    op: 'dropboxExports',
    id,
    revision: copied.revision,
    value: { index: 0 },
  };
  const outstanding = await home.request(request);
  assert.equal(outstanding.issue.path, 'Private.paper');
  assert.deepEqual(reads, ['id:d', 'id:r']);
  const disconnected = await home.request({
    op: 'disconnectDropbox',
    id,
    revision: copied.revision,
  });
  assert.equal(disconnected.dropboxState, 'available');
  const refused = await home.request(request);
  assert.ok(refused.error);
  assert.doesNotMatch(JSON.stringify(refused), /Private[.]paper/);
  await open('Dropbox');
  await page.getByText('Dawn.txt', { exact: true }).first().waitFor();
  assert.equal(await page.getByText(/Private[.]paper/).count(), 0);
  await page.setViewportSize({ width: 390, height: 844 });
  await open('Rain.txt');
  await expectOpenFile(page, 'Rain.txt');
  assert.equal(
    await scene.evaluate(
      (el) => el === document.querySelector('canvas.understory'),
    ),
    true,
  );
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  assert.equal(page.url().includes('#'), false);
  assert.deepEqual(errors, []);
});

test('Drive exports appear in Files on the bundled web app after owner approval, with the Plasma scene intact', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-drive-ui-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { config, callback, pages, file, reads, client, delta } =
    require('./drive-fixture.cjs').driveLogin();
  const read = client.read;
  client.read = async (path, query) => {
    const result = await read(path, query);
    return path === '/files/c/export' ? { ...result, size: 10000001 } : result;
  };
  pages.push({
    files: [
      file('a', 'Moonlight', 'words', 'document'),
      file('b', 'Private alias', 'none', 'shortcut'),
      file('c', 'Private slides', 'none', 'presentation'),
    ],
  });
  const home = await startHome(process.env.HOME_RUNTIME, dir, {
    driveSignIn: config,
  });
  t.after(() => home.close());
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openFiles(page, home);
  await page.getByLabel('Lighting').selectOption('Midnight');
  await page.locator('main[data-light=midnight]').waitFor();
  const scene = await page.locator('canvas.understory').elementHandle();
  const initial = await home.request({ op: 'read' });
  const id = initial.rows[0].id;
  const waiting = await home.request({
    op: 'connectDrive',
    id,
    revision: initial.revision,
  });
  assert.equal(waiting.driveState, 'waiting');
  const login = await browser.newPage();
  await login.goto(callback().href);
  await login.getByText('Google Drive connected.').waitFor({ timeout: 5000 });
  await login.close();
  const review = await home.request({
    op: 'inspect',
    id,
    revision: waiting.revision,
    value: { folder: 'drive' },
  });
  assert.ifError(review.error);
  assert.deepEqual(reads, []);
  assert.equal(
    await page.getByText(/Google Drive|Private alias|Moonlight/).count(),
    0,
  );
  const { cloud, bytes } = review.migration;
  const paused = await home.request({
    op: 'migrate',
    id,
    revision: review.revision,
    value: {
      approve: cloud.review,
      downloadBytes: bytes,
      formats: cloud.formats,
      deferExports: 1,
    },
  });
  assert.ifError(paused.error);
  const limit = paused.migration.cloud;
  assert.equal(limit.oversized, 1);
  assert.match(limit.issue.path, /Private slides/);
  assert.equal(
    await page.getByText(/Google Drive|Private slides|Moonlight/).count(),
    0,
  );
  const copied = await home.request({
    op: 'migrate',
    id,
    revision: paused.revision,
    value: { approve: limit.review, deferExports: limit.oversized },
  });
  assert.ifError(copied.error);
  const files = page.getByRole('region', { name: 'Files' });
  await files.getByRole('button', { name: 'Google Drive' }).first().click();
  const exported = files
    .getByRole('button', { name: /Moonlight.*[.]docx/ })
    .first();
  await exported.waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await exported.click();
  const trail = page.getByRole('navigation', { name: 'Location' });
  assert.ok(
    await trail.evaluate((el) => el.scrollWidth <= el.clientWidth),
    'Drive breadcrumb fits the narrow layout',
  );
  assert.equal(
    await page
      .getByText(/Private alias|Private slides|Pending Drive exports/)
      .count(),
    0,
  );
  assert.ok(
    await scene.evaluate(
      (el) => el === document.querySelector('canvas.understory'),
    ),
  );
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  // Follow the same source across a rename while the phone-width
  // browser is looking at the first committed document.
  pages.push(
    delta(
      file(
        'a',
        'Moonlight revised',
        'edited words',
        'document',
        undefined,
        '2',
      ),
    ),
  );
  const update = await home.request({
    op: 'inspect',
    id,
    revision: copied.revision,
    value: { folder: 'drive' },
  });
  assert.ifError(update.error);
  const next = update.migration.cloud;
  assert.equal(next.issue.local.bytes, 5);
  const find = page.getByRole('searchbox', { name: 'Search Files' });
  await find.fill('Moonlight');
  const matches = files.getByRole('button', { name: /Moonlight.*[.]docx/ });
  await matches.first().waitFor();
  assert.equal(
    await page.getByText(/Moonlight revised|Keep both versions/).count(),
    0,
  );
  const saved = await home.request({
    op: 'migrate',
    id,
    revision: update.revision,
    value: {
      approve: next.review,
      downloadBytes: update.migration.bytes,
      formats: next.formats,
    },
  });
  assert.ifError(saved.error);
  await files
    .getByRole('button', { name: /Moonlight revised.*[.]docx/ })
    .first()
    .waitFor();
  await files
    .getByRole('button', { name: /Moonlight(?! revised).*[.]docx/ })
    .first()
    .waitFor();
  assert.ok((await matches.count()) >= 2);
  const receipt = await home.request({
    op: 'transferHistory',
    id,
    revision: saved.revision,
    value: { index: 0 },
  });
  const { copies, checkId } = await home.request({
    op: 'checkCopies',
    id,
    revision: saved.revision,
    value: { index: 0, stamp: receipt.stamp },
  });
  assert.equal(copies.verified, 2);
  assert.equal(copies.pending, 2);
  assert.equal(copies.objects, 1);
  const ids = new Set();
  for (const index of [0, 1]) {
    const { copy } = await home.request({
      op: 'checkedCopy',
      id,
      revision: saved.revision,
      value: { checkId, state: 'verified', index },
    });
    assert.equal(copy.total, 2);
    ids.add(copy.id);
    await files.getByRole('button', { name: copy.title }).first().waitFor();
  }
  assert.equal(ids.size, 2);
  assert.equal(
    await page
      .getByText(
        /Local copies|Pending exports|Check local copies|View matching copies|Show in Library/,
      )
      .count(),
    0,
  );
  const pairVisible = () =>
    files.evaluate((panel) => {
      const rows = [...panel.querySelectorAll('.row')];
      const { top, bottom } = panel.getBoundingClientRect();
      return (
        rows.length === 2 &&
        rows.every((row) => {
          const rect = row.getBoundingClientRect();
          return rect.top >= top && rect.bottom <= bottom;
        })
      );
    });
  assert.ok(
    await pairVisible(),
    'Show both versions and their locations without scrolling',
  );
  assert.ok(
    await scene.evaluate(
      (el) => el === document.querySelector('canvas.understory'),
    ),
  );
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.setViewportSize({ width: 320, height: 568 });
  assert.ok(await pairVisible(), 'Keep the last location readable at 320px');
  const failure = await home.request({
    op: 'inspect',
    id,
    revision: saved.revision,
    value: { folder: 'drive' },
  });
  assert.ok(failure.error);
  assert.equal(failure.sourceReviews[0].outcome, 'failed');
  assert.equal(
    failure.sourceReviews[0].success,
    saved.sourceReviews[0].success,
  );
  assert.ok(await pairVisible());
  assert.equal(
    await page.getByText(/Source checks|Last successful review/).count(),
    0,
  );
  assert.ok(await trail.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await page.setViewportSize({ width: 390, height: 844 });
  assert.deepEqual(errors, []);
});

function householdRows() {
  return [
    {
      entity_id: 'light.study',
      state: 'off',
      attributes: { friendly_name: 'Lamp' },
    },
    {
      entity_id: 'light.den',
      state: 'off',
      attributes: { friendly_name: 'Lamp' },
    },
    {
      entity_id: 'climate.hall',
      state: 'heat',
      attributes: {
        friendly_name: 'Hall',
        temperature_unit: '°C',
        current_temperature: 19,
        temperature: 20,
        min_temp: 16,
        max_temp: 28,
        target_temp_step: 0.5,
        supported_features: 1,
      },
    },
    {
      entity_id: 'climate.bedroom',
      state: 'off',
      attributes: { friendly_name: 'Bedroom' },
    },
  ];
}

test('Smart Home checks the reviewed units, target and Evening set before reporting success', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-appliance-receipts-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = await startHome(process.env.HOME_RUNTIME, dir);
  t.after(() => home.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({
    ...interactive,
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(5000);
  // The lamp's friendly name happens to be the thermostat's entity ID.
  const lamp = {
    id: 'light.den',
    name: 'climate.hall',
    state: 'off',
    failed: false,
  };
  const zone = {
    id: 'climate.hall',
    name: 'Hall',
    state: 'heat',
    failed: false,
    min: 16,
    max: 28,
    current: 20,
    target: 21,
    step: 1,
    adjustable: true,
    unit: '°C',
  };
  const snapshot = {
    connected: true,
    revision: 1,
    applied: 0,
    failedIds: [],
    lights: [lamp],
    thermostats: [zone],
  };
  const requests = [];
  const replies = [
    snapshot,
    { ...snapshot, applied: 1 }, // Same target as before the request.
    {
      ...snapshot,
      applied: 1,
      thermostats: [{ ...zone, target: 22, unit: '°F' }],
    },
    { ...snapshot, applied: 1 }, // Lamp stayed off despite the success count.
    {
      ...snapshot,
      failedIds: ['light.den', 'light.den'],
      lights: [{ ...lamp, failed: true }],
    },
  ];
  await page.route('**/api/lights', (route) => {
    requests.push(route.request().postDataJSON().op);
    // Use fresh observations so these cases exercise unit and state checks.
    return route.fulfill({ json: { ...replies.shift(), revision: requests.length } });
  });
  await page.goto(home.url);
  await page.getByRole('button', { name: 'Smart Home' }).click();
  const dialog = page.getByRole('dialog');
  const hall = dialog.getByRole('region', { name: 'Hall' });
  for (const reading of ['Target 21°C', 'Target 22°F']) {
    await hall.getByRole('spinbutton').fill('22');
    await hall.getByRole('button', { name: 'Set' }).click();
    await hall.getByText(reading, { exact: false }).waitFor();
    await hall.getByText(/Change unconfirmed/).waitFor();
  }
  await dialog
    .getByLabel('Include climate.hall (light.den) in Evening')
    .check();
  await dialog.getByRole('button', { name: 'Run Evening (1)' }).click();
  await dialog.getByText(/Change unconfirmed/).waitFor();
  assert.equal(await hall.count(), 0);
  assert.equal(await dialog.getByRole('switch').count(), 0);
  await dialog.getByRole('button', { name: 'Refresh' }).click();
  await hall.getByText(/Target 21°C/).waitFor();
  await dialog
    .getByText(/Refresh Smart Home to check unavailable lights/)
    .waitFor();
  assert.equal(await dialog.getByText('Retry failed lights').count(), 0);
  assert.deepEqual(requests, [
    'status',
    'temperature',
    'temperature',
    'evening',
    'refresh',
  ]);
});

test('Calendar and Smart Home keep reminders and verify device changes in served Home', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-household-ui-'));
  const rows = householdRows();
  const writes = [];
  // Ignore the first lamp switch. Later ignore only one Evening change.
  let applySwitches = false,
    ignoreDen = true;
  const service = require('node:http').createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer fixture-only')
      return res.writeHead(401).end();
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const data = JSON.parse(body);
      writes.push([req.url, data]);
      if (req.url === '/api/services/climate/set_temperature')
        rows[2].attributes.temperature = data.temperature;
      else if (applySwitches && !(ignoreDen && data.entity_id === 'light.den'))
        rows.find((r) => r.entity_id === data.entity_id).state =
          req.url.endsWith('/turn_on') ? 'on' : 'off';
      return res.end('[]');
    }
    const state =
      req.url === '/api/states'
        ? rows
        : rows.find((row) => req.url === '/api/states/' + row.entity_id);
    res.end(JSON.stringify(state));
  });
  let home, browser;
  t.after(async () => {
    await browser?.close();
    await home?.close();
    service.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await new Promise((resolve) => service.listen(0, '127.0.0.1', resolve));
  home = await startHome(process.env.HOME_RUNTIME, dir, {
    loopbackPairing: true,
  });
  browser = await chromium.launch();
  const page = await browser.newPage({
    ...interactive,
    timezoneId: 'UTC',
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const dialog = page.getByRole('dialog');
  const click = (name) =>
    page.getByRole('button', { name, exact: true }).click();
  await page.goto(home.url);
  await click('Calendar');
  await dialog.getByText('No upcoming items.').waitFor();
  await dialog.getByText('New reminder, task or event').click();
  await dialog.getByLabel('Title').fill('Water the orchids');
  await dialog
    .getByLabel('When')
    .fill(new Date(Date.now() - 60000).toISOString().slice(0, 16));
  // Lose the first response after the owner commits, then save the same
  // form again. A single due reminder must survive, without a second alert.
  const lostSave = async (route) => {
    if (route.request().postDataJSON().op !== 'add') return route.continue();
    const first = await route.fetch();
    assert.equal(first.status(), 200);
    await route.abort();
  };
  await page.route('**/api/agenda', lostSave);
  await click('Save');
  await dialog.getByText('Reconnect to Home', { exact: false }).waitFor();
  await page.unroute('**/api/agenda', lostSave);
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/api/agenda') && r.request().postDataJSON().op === 'add',
  );
  await click('Save');
  const retriedSave = await (await saved).json();
  const receipt = [retriedSave.items.length, retriedSave.due.length, retriedSave.history.length];
  assert.deepEqual(receipt, [1, 1, 1]);
  console.log('HOUSEHOLD_UI ' + JSON.stringify({ 'retry-save': receipt }));
  const snoozed = page.waitForResponse(
    (r) => r.url().endsWith('/api/agenda') && r.request().postDataJSON().op === 'snooze',
  );
  await click('Snooze 10 min');
  const reply = await snoozed;
  const packet = reply.request().postDataJSON();
  assert.equal(packet.seconds, 600);
  assert.equal(Object.hasOwn(packet, 'at'), false);
  const updated = await reply.json();
  assert.equal(updated.items[0].at - updated.history[0].at, 600_000);
  await dialog.getByText('Snooze 10 min').waitFor({ state: 'hidden' });
  async function addSchedule(kind, title, when, repeat, days, missed) {
    await dialog.getByText('New reminder, task or event').click();
    await dialog.getByLabel('Title').fill(title);
    await dialog.getByRole('combobox', { name: 'Type' }).selectOption(kind);
    await dialog.getByLabel('When').fill(when.toISOString().slice(0, 16));
    await dialog.getByLabel('Repeat').selectOption(repeat);
    await dialog.getByRole('combobox', { name: 'Days' }).selectOption(days);
    await dialog.getByLabel('If Home was off').selectOption(missed);
    const reply = page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/agenda') &&
        r.request().postDataJSON().op === 'add',
    );
    await click('Save');
    const result = await (await reply).json();
    await dialog.getByLabel('Title').waitFor({ state: 'hidden' });
    return result;
  }
  const tomorrow = new Date(Date.now() + 86400000);
  await addSchedule(
    'task',
    'Check seedlings',
    tomorrow,
    'daily',
    'weekdays',
    'latest',
  );
  const originalEvent = await addSchedule(
    'event',
    'Garden club',
    tomorrow,
    'weekly',
    'always',
    'latest',
  );
  await dialog.getByText('Ask Gyro to set a timer').click();
  await dialog.getByLabel('Timer request').fill('Gyro, set a one-hour timer');
  await click('Review');
  assert.equal(await dialog.getByRole('timer').count(), 0);
  await click('Start timer · 1 hour');
  await dialog.getByRole('timer').waitFor();
  await click('Edit Garden club');
  await dialog.getByLabel('Title').fill('Discard this');
  await click('Discard changes');
  await click('Edit Garden club');
  assert.equal(await dialog.getByLabel('Title').inputValue(), 'Garden club');
  await dialog.getByLabel('Title').fill('Garden club meeting');
  await dialog.getByLabel('Repeat').selectOption('daily');
  await click('Save changes');
  await dialog.getByText('Garden club meeting', { exact: true }).waitFor();
  const stored = await addSchedule(
    'reminder',
    'Old reminder',
    new Date(Date.now() - 300000),
    'none',
    'always',
    'skip',
  );
  await page.goto('about:blank');
  await home.close();
  home = await startHome(process.env.HOME_RUNTIME, dir, {
    loopbackPairing: true,
  });
  await page.goto(home.url);
  await click('Calendar');
  await dialog.getByText('Water the orchids').waitFor();
  await dialog.getByText('Check seedlings').waitFor();
  await dialog.getByText('Garden club meeting', { exact: true }).waitFor();
  await dialog.getByText('1-hour timer', { exact: true }).waitFor();
  assert.match(
    await dialog.getByRole('timer').innerText(),
    /^(01:00:00|00:59:\d\d)$/,
  );
  await click('Edit Garden club meeting');
  t.diagnostic(
    'HOUSEHOLD_UI ' +
      JSON.stringify({
        'calendar-edit': [
          await dialog.getByLabel('Title').inputValue(),
          await dialog.getByLabel('Repeat').inputValue(),
          (await dialog.getByLabel('When').inputValue()) ===
            tomorrow.toISOString().slice(0, 16),
        ],
      }),
  );
  await click('Discard changes');
  await click('Activity');
  await dialog.getByText(/snoozed/).waitFor();
  await dialog.getByText(/· skipped$/).waitFor();
  t.diagnostic(
    'HOUSEHOLD_UI ' +
      JSON.stringify({
        schedule: [
          stored.items.find((item) => item.kind === 'task').condition,
          originalEvent.items.find((item) => item.kind === 'event').repeat,
          stored.history.map((item) => item.state),
        ],
      }),
  );
  await click('Back');
  await click('Smart Home');
  await dialog
    .getByLabel('Local address')
    .fill('http://127.0.0.1:' + service.address().port);
  await dialog.getByLabel('Access token').fill('fixture-only');
  await click('Check lights and thermostats');
  await dialog.getByText(/Current 19°C · Target 20°C/).waitFor();
  assert.equal(await dialog.getByRole('spinbutton').count(), 1);
  const target = dialog.getByRole('spinbutton', {
    name: /New target for Hall/,
  });
  await target.fill('22.25');
  await click('Set');
  assert.ok(await target.evaluate((input) => input.validity.stepMismatch));
  await target.fill('22.5');
  assert.equal(writes.length, 0);
  await click('Set');
  await dialog.getByText('Target verified at 22.5°C.').waitFor();
  await dialog.getByRole('switch', { name: 'Lamp (light.study)' }).click();
  await dialog.getByText(/Change unconfirmed/).waitFor();
  assert.deepEqual(writes, [
    [
      '/api/services/climate/set_temperature',
      { entity_id: 'climate.hall', temperature: 22.5 },
    ],
    ['/api/services/light/turn_on', { entity_id: 'light.study' }],
  ]);
  applySwitches = true;
  for (const lamp of ['study', 'den'])
    await dialog
      .getByLabel('Include Lamp (light.' + lamp + ') in Evening')
      .check();
  await click('Run Evening (2)');
  await dialog.getByText('1 verified. 1 unconfirmed.').waitFor();
  const retrySummary = dialog.getByText(
    'Retry applies Evening to Lamp (light.den).',
  );
  await retrySummary.waitFor();
  const retried = writes.length;
  // Refresh can leave a missing lamp in the failure set. Do not offer
  // another write until the owner observes that lamp again.
  const [missing] = rows.splice(1, 1);
  await click('Refresh');
  await dialog
    .getByText(/Refresh Smart Home to check unavailable lights/)
    .waitFor();
  assert.equal(await dialog.getByText('Retry failed lights').count(), 0);
  assert.equal(await retrySummary.count(), 0);
  rows.splice(1, 0, missing);
  await click('Refresh');
  await retrySummary.waitFor();
  assert.equal(writes.length, retried);
  ignoreDen = false;
  await click('Retry failed lights');
  await dialog.getByText('1 verified.', { exact: true }).waitFor();
  const retryIds = writes
    .slice(retried)
    .map(([, payload]) => payload.entity_id);
  assert.deepEqual(retryIds, ['light.den']);
  await dialog.getByRole('switch', { name: 'Lamp (light.study)' }).click();
  await dialog.getByText('Light verified off.').waitFor();
  t.diagnostic(
    'HOUSEHOLD_UI ' +
      JSON.stringify({
        controls: [
          rows[2].attributes.temperature,
          retryIds,
          rows[0].state,
          rows[1].state,
          await dialog.getByRole('spinbutton').count(),
        ],
      }),
  );
  rows[2].attributes.current_temperature = 20.5;
  await click('Refresh');
  await dialog.getByText(/Current 20.5°C/).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await click('Disconnect');
  await dialog.getByLabel('Access token').waitFor();
  assert.equal(await dialog.getByLabel('Access token').inputValue(), '');
  assert.deepEqual(errors, []);
});

async function pairPhone(page) {
  await page.getByRole('button', { name: 'Create pairing code' }).click();
  const [, host, port, pin, code] = (
    await page.getByLabel('Pairing code').inputValue()
  ).split(':');
  assert.equal(host, '127.0.0.1');
  // Only the simulated phone has the pairing token, never the owner session.
  const phone = (path, token, data) =>
    new Promise((resolve, reject) => {
      const req = require('node:https').request(
        {
          host,
          port,
          path,
          method: data ? 'POST' : 'GET',
          agent: false,
          rejectUnauthorized: false,
          headers: {
            Authorization: 'Bearer ' + token,
            'Content-Type': 'application/json',
          },
        },
        (res) => {
          let body = '';
          res.on('data', (part) => (body += part));
          res.on('end', () => resolve({ status: res.statusCode, body }));
        },
      );
      req.on('error', reject);
      req.on('socket', (s) =>
        s.once('secureConnect', () => {
          if (
            require('node:crypto')
              .createHash('sha256')
              .update(s.getPeerCertificate().raw)
              .digest('hex') !== pin
          )
            return req.destroy(Error('Unexpected phone fixture certificate'));
          req.end(data ? JSON.stringify(data) : undefined);
        }),
      );
    });
  const pair = await phone('/api/pair', code, {});
  assert.equal(pair.status, 200);
  const { token } = JSON.parse(pair.body);
  return { phone, token };
}

test('Month view follows the saved weekday after editing or creating a Sunday entry', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-month-edit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = await startHome(process.env.HOME_RUNTIME, dir);
  t.after(() => home.close());
  const browser = await chromium.launch({ headless: true, args: ['--mute-audio'] });
  t.after(() => browser.close());
  const page = await browser.newPage({
    ...interactive,
    timezoneId: Intl.DateTimeFormat().resolvedOptions().timeZone,
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(10000);
  await page.clock.setFixedTime(new Date(2094, 1, 1, 9));
  // Home advances this Sunday into March when the user chooses Weekdays.
  const at = new Date(2094, 1, 28, 9).getTime();
  await home.navigate({
    v: 1,
    id: 'household-1',
    op: 'household',
    area: 'agenda',
    value: { op: 'add', kind: 'task', title: 'Tea', at, repeat: 'daily' },
  });
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  const dialog = page.getByRole('dialog');
  const month = dialog.getByRole('group', { name: 'Month view' });
  await page.goto(home.url);
  await click('Calendar');
  await click('Month');
  await month.getByRole('button', { name: /February 28, 2094/ }).click();
  await click('Edit Tea');
  await dialog.locator('select[name="condition"]').selectOption('weekdays');
  await click('Save changes');
  await month.waitFor();
  assert.equal(await month.getByRole('heading').innerText(), 'March 2094');
  await dialog.getByRole('button', { name: 'Edit Tea' }).waitFor();
  assert.match(await page.locator(':focus').getAttribute('aria-label'), /March 1, 2094/);

  await click('Previous month');
  await month.getByRole('button', { name: /February 28, 2094/ }).click();
  await dialog.getByText('New reminder, task or event').click();
  await dialog.getByLabel('Title').fill('Breakfast');
  await dialog.getByLabel('When').fill('2094-02-28T08:00');
  await dialog.locator('select[name="repeat"]').selectOption('daily');
  await dialog.locator('select[name="condition"]').selectOption('weekdays');
  await click('Save');
  await dialog.getByLabel('Title').waitFor({ state: 'hidden' });
  assert.equal(await month.getByRole('heading').innerText(), 'March 2094');
  await dialog.getByRole('button', { name: 'Edit Breakfast' }).waitFor();
  assert.match(await page.locator(':focus').getAttribute('aria-label'), /March 1, 2094/);
});

test('Month view preserves both occurrences of a repeated hour', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-repeat-month-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = await startHome(process.env.HOME_RUNTIME, dir);
  t.after(() => home.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({
    ...interactive,
    timezoneId: 'America/Los_Angeles',
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(10000);
  const writes = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/api/agenda') && request.postDataJSON()?.op === 'add')
      writes.push(new Date(request.postDataJSON().at).toISOString());
  });
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  for (const hour of [7, 8]) {
    // A draft an hour out should reach each of the two local 01:30s.
    await page.clock.setFixedTime(new Date(Date.UTC(2024, 10, 3, hour, 30, 45)));
    if (hour === 7) await page.goto(home.url);
    else await click('Back');
    await page.getByRole('button', { name: /^Calendar/ }).click();
    await click('Month');
    const dialog = page.getByRole('dialog');
    await dialog.getByText('New reminder, task or event').click();
    assert.equal(await dialog.getByLabel('When').inputValue(), '2024-11-03T01:30');
    await dialog.getByLabel('Title').fill('Hour ' + hour);
    await click('Save');
    await dialog.getByLabel('Title').waitFor({ state: 'hidden' });
  }
  assert.deepEqual(writes, ['2024-11-03T08:30:00.000Z', '2024-11-03T09:30:00.000Z']);
  t.diagnostic('HOUSEHOLD_UI ' + JSON.stringify({ 'repeated-hour': writes }));
});

test('Month view keeps a late draft on Today and refuses a past minute', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-late-month-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = await startHome(process.env.HOME_RUNTIME, dir);
  t.after(() => home.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({
    ...interactive,
    timezoneId: 'America/Los_Angeles',
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(10000);
  await page.clock.setFixedTime(new Date('2024-03-11T06:55:00Z'));
  const writes = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/api/agenda') && request.postDataJSON()?.op === 'add')
      writes.push(request.postDataJSON().creationId);
  });
  await page.goto(home.url);
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  await click('Calendar');
  await click('Month');
  const dialog = page.getByRole('dialog');
  await dialog.getByText('New reminder, task or event').click();
  const input = dialog.getByLabel('When');
  assert.equal(await input.inputValue(), '2024-03-10T23:59');
  await dialog.getByLabel('Title').fill('Lantern');
  await input.fill('2024-03-10T23:54');
  await click('Save');
  await dialog.getByText('Choose a future time.').waitFor();
  assert.equal(await dialog.getByLabel('Title').inputValue(), 'Lantern');
  assert.deepEqual(writes, []);

  // Home saved the original before the reply was lost. After midnight
  // the client must be able to recover it, but only as the same draft.
  const lose = async (route) => {
    if (route.request().postDataJSON().op !== 'add') return route.continue();
    assert.equal((await route.fetch()).status(), 200);
    await route.abort();
  };
  await page.route('**/api/agenda', lose);
  await input.fill('2024-03-10T23:59');
  await click('Save');
  await dialog.getByText('Reconnect to Home', { exact: false }).waitFor();
  await page.unroute('**/api/agenda', lose);
  await page.clock.setFixedTime(new Date('2024-03-11T07:01:00Z'));
  await dialog.getByLabel('Title').fill('Another');
  await click('Save');
  await dialog.getByText('Choose a future time.').waitFor();
  assert.equal(writes.length, 1);
  await dialog.getByLabel('Title').fill('Lantern');
  await click('Save');
  await dialog.getByLabel('Title').waitFor({ state: 'hidden' });
  assert.ok(writes[0]);
  assert.deepEqual(writes, [writes[0], writes[0]]);
  assert.equal(await dialog.locator('section strong').count(), 1);
});

test('Month view groups local days, crosses years and opens the selected schedule', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-month-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = await startHome(process.env.HOME_RUNTIME, dir);
  t.after(() => home.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({
    ...interactive,
    timezoneId: 'Pacific/Honolulu',
    reducedMotion: 'reduce',
    viewport: { width: 375, height: 735 },
  });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // Both entries fall on Dec 31 in Honolulu, but on different UTC dates.
  await page.clock.setFixedTime(new Date('2095-12-15T19:00:00Z'));
  for (const [index, title, when] of [
    [1, 'Prepare lanterns', '2095-12-31T20:00:00Z'],
    [2, 'Light lanterns', '2096-01-01T09:30:00Z'],
  ]) {
    await home.navigate({
      v: 1,
      id: 'household-' + index,
      op: 'household',
      area: 'agenda',
      value: { op: 'add', kind: 'task', title, at: Date.parse(when) },
    });
  }
  const dialog = page.getByRole('dialog');
  const click = (name) =>
    page.getByRole('button', { name, exact: true }).click();
  const month = dialog.getByRole('group', { name: 'Month view' });
  const entries = dialog.locator('section');
  await page.goto(home.url);
  await click('Calendar');
  await click('Month');
  await month
    .getByRole('button', { name: /December 31, 2095, 2 items/ })
    .click();
  const first = await entries.count();
  assert.deepEqual(await entries.locator('strong').allTextContents(), [
    'Prepare lanterns',
    'Light lanterns',
  ]);
  await click('Edit Light lanterns');
  assert.equal(
    await dialog.getByLabel('When').inputValue(),
    '2095-12-31T23:30',
  );
  await dialog.getByLabel('Title').fill('Light lanterns outside');
  await click('Save changes');
  await entries.getByText('Light lanterns outside').waitFor();
  await click('Next month');
  await month.getByRole('heading', { name: 'January 2096' }).waitFor();
  const secondDay = month.getByRole('button', {
    name: /January 2, 2096, 0 items/,
  });
  await secondDay.click();
  await dialog.getByText('New reminder, task or event').click();
  assert.equal(
    (await dialog.getByLabel('When').inputValue()).slice(0, 10),
    '2096-01-02',
  );
  await dialog.getByLabel('Title').fill('Collect lanterns');
  await dialog.getByLabel('When').fill('2096-01-02T15:45');
  await click('Agenda');
  await click('Month');
  assert.equal(
    await dialog.getByLabel('When').inputValue(),
    '2096-01-02T15:45',
  );
  await secondDay.press('ArrowRight');
  assert.equal(
    await dialog.getByLabel('When').inputValue(),
    '2096-01-03T15:45',
  );
  await secondDay.click();
  assert.equal(
    await dialog.getByLabel('When').inputValue(),
    '2096-01-02T15:45',
  );
  await click('Save');
  await entries.getByText('Collect lanterns').waitFor();
  const second = await entries.count();
  await month
    .getByRole('button', { name: /January 2, 2096, 1 item/ })
    .press('ArrowRight');
  await dialog.getByText('No items on this day.').waitFor();
  const empty = await entries.count();
  assert.match(
    await page.locator(':focus').getAttribute('aria-label'),
    /January 3, 2096/,
  );
  await page.keyboard.press('PageDown');
  await page.keyboard.press('End');
  assert.match(
    await page.locator(':focus').getAttribute('aria-label'),
    /February 29, 2096/,
  );
  await click('Previous month');
  await month.getByRole('heading', { name: 'January 2096' }).waitFor();
  await click('Today');
  const today = month.locator('[aria-current="date"][aria-pressed="true"]');
  const restored = (await today.getAttribute('aria-label')).includes(
    'December 15, 2095',
  );
  assert.ok(
    await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth),
  );
  await click('Agenda');
  await entries.getByText('Light lanterns outside').waitFor();
  assert.equal(await entries.count(), 3);
  assert.deepEqual(errors, []);
  const observed = [first, second, empty, restored];
  assert.deepEqual(observed, [2, 1, 0, true]);
  t.diagnostic(
    'HOUSEHOLD_UI ' + JSON.stringify({ 'calendar-month': observed }),
  );
});

// In desktop Parity runs these journeys start from the private Qt owner.
// The standalone web checks use the ordinary in-process Home fixture.
function householdOwner(t, dir) {
  return process.env.GARDEN_QT_OWNER_PROBE
    ? require('../parity/probes/owner/handoff.cjs')(t)
    : startHome(process.env.HOME_RUNTIME, dir, { loopbackPairing: true });
}

test('Share Builder requires review and removing access immediately blocks the phone', async t => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-builder-pair-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = await startHome(process.env.HOME_RUNTIME, dir, { loopbackPairing: true });
  t.after(() => home.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ ...interactive, reducedMotion: 'reduce' });
  page.setDefaultTimeout(10000);
  const press = name => page.getByRole('button', { name, exact: true }).click();
  await page.goto(home.url);
  await press('Devices');
  await page.getByLabel('Allow new notes and folders, edits and tags').check();
  const { phone, token } = await pairPhone(page);
  const { revision } = JSON.parse((await phone('/api/shelf', token)).body);
  const preview = async () => (await phone('/api/atlas-app', token, {
    action: 'preview', body: '# Watch\n= Stars', revision,
  })).status;
  await press('Share Builder');
  await press('Cancel');
  assert.equal(await preview(), 403);
  await press('Share Builder');
  await press('Allow Builder');
  await page.getByText(/Builder · Allowed/).waitFor();
  assert.equal(await preview(), 200);
  await press('Turn off Builder');
  await page.getByText(/Builder · Off/).waitFor();
  assert.equal(await preview(), 403);
  assert.equal((await phone('/api/shelf', token)).status, 200);
});

test('Calendar permission is separate from Files, revocable and confirmed by Home', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-calendar-pair-'));
  let home, browser;
  t.after(async () => {
    await browser?.close();
    await home?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  home = await householdOwner(t, dir);
  browser = await chromium.launch();
  const page = await browser.newPage({
    ...interactive,
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(10000);
  const press = (name) =>
    page.getByRole('button', { name, exact: true }).click();
  await page.goto(home.url);
  await press('Devices');
  assert.equal(await page.getByText('Share Calendar').count(), 0);
  const { phone, token } = await pairPhone(page);
  const calendar = (data = { op: 'list' }) => phone('/api/agenda', token, data);
  const denied = { status: 403, body: '' };
  const device = page.getByRole('region', { name: 'My phone' });
  await press('Share note versions');
  await press('Cancel');
  await device.getByText(/Note versions · Private/).waitFor();
  await press('Share note versions');
  await press('Allow note versions');
  await device.getByText(/Note versions · Shared/).waitFor();
  assert.deepEqual(await calendar(), denied);
  await press('Stop sharing note versions');
  await device.getByText(/Note versions · Private/).waitFor();
  await press('Share previews');
  await press('Cancel');
  await device.getByText(/Previews · Private/).waitFor();
  await press('Share previews');
  await press('Allow previews');
  await device.getByText(/Previews · Shared/).waitFor();
  assert.deepEqual(await calendar(),denied);
  await device.getByText(/Originals · Private/).waitFor();
  await press('Share originals');
  await press('Cancel');
  await device.getByText(/Originals · Private/).waitFor();
  await press('Share originals');
  await press('Allow originals');
  await device.getByText(/Originals · Shared/).waitFor();
  await press('Stop sharing originals');
  await device.getByText(/Originals · Private/).waitFor();
  await device.getByText(/Previews · Shared/).waitFor();
  await press('Stop sharing previews');
  await device.getByText(/Previews · Private/).waitFor();
  await device.getByText(/Calendar · Private/).waitFor();
  await press('Share Calendar');
  await device
    .getByText(/all Calendar entries.*history.*no control over appliances/)
    .waitFor();
  await press('Cancel');
  const refused = await calendar();
  assert.deepEqual(refused, denied);
  await press('Share Calendar');
  await press('Allow Calendar');
  await device.getByText(/Calendar · Shared/).waitFor();
  assert.equal(
    (
      await calendar({
        op: 'add',
        kind: 'event',
        title: 'Dinner',
        at: Date.now() + 3600000,
      })
    ).status,
    200,
  );
  const title = JSON.parse((await calendar()).body).items[0].title;
  assert.equal(title, 'Dinner');
  const appliances = await phone('/api/lights', token, { op: 'status' });
  assert.deepEqual(appliances, denied);
  await press('Done');
  await page.setViewportSize({ width: 390, height: 844 });
  await press('Devices');
  await device.getByText(/Calendar · Shared/).waitFor();
  assert.ok(
    await page
      .getByRole('dialog')
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  );

  // A second local owner tab can stay open while another revokes access.
  const other = await browser.newPage({
    ...interactive,
    reducedMotion: 'reduce',
  });
  other.setDefaultTimeout(10000);
  const calls = [];
  other.on('request', (r) => {
    if (new URL(r.url()).pathname === '/api/devices') calls.push(r.method());
  });
  await other.goto(home.devicesUrl ?? home.url.replace('#', '#devices:'));
  const devices = other.getByRole('dialog', { name: 'Devices' });
  await devices.getByText(/Calendar · Shared/).waitFor();
  assert.ok(other.url() === new URL(home.url).origin + '/');
  assert.deepEqual(calls, ['GET']);

  // Lose only the reply. Recovery must read the grant instead of replaying a write.
  const methods = [];
  await page.route('**/api/devices', async (route) => {
    methods.push(route.request().method());
    if (methods.length !== 1) return route.continue();
    await route.fetch();
    await route.abort();
  });
  await press('Stop sharing Calendar');
  await press('Retry connection');
  await device.getByText(/Calendar · Private/).waitFor();
  assert.deepEqual(methods, ['POST', 'GET']);
  await other.bringToFront();
  await other.evaluate(() => window.dispatchEvent(new Event('focus')));
  await devices.getByText(/Calendar · Private/).waitFor();
  assert.ok(calls.length > 1 && calls.every((method) => method === 'GET'));
  await devices.getByRole('button', { name: 'Done' }).click();
  await other.reload();
  await other.getByRole('button', { name: 'Devices', exact: true }).waitFor();
  assert.equal(await devices.isVisible(), false);
  await other.close();
  const revoked = await calendar();
  const files = await phone('/api/shelf', token);
  assert.deepEqual(revoked, denied);
  assert.equal(files.status, 200);
  t.diagnostic(
    'HOUSEHOLD_UI ' +
      JSON.stringify({
        'calendar-access': [
          refused.status,
          title,
          appliances.status,
          revoked.status,
          files.status,
          methods,
        ],
      }),
  );
});

test('Gyro speech requires on-device recognition, a local review and a separate confirmation', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-voice-ui-'));
  const rows = ['Office', 'Hall'].map((name) => ({
    entity_id: 'climate.' + name.toLowerCase(),
    state: 'heat',
    attributes: {
      friendly_name: name,
      temperature_unit: '°F',
      current_temperature: 66,
      temperature: 68,
      min_temp: 55,
      max_temp: 80,
      target_temp_step: 1,
      supported_features: 1,
    },
  }));
  const study = {
    entity_id: 'light.study',
    state: 'off',
    attributes: { friendly_name: 'Study' },
  };
  rows.push(study);
  const writes = [];
  const server = require('node:http').createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer fixture-only')
      return res.writeHead(401).end();
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const data = JSON.parse(body);
      writes.push([req.url, data]);
      if (data.entity_id === study.entity_id)
        study.state = req.url.endsWith('turn_on') ? 'on' : 'off';
      else
        rows.find(
          (d) => d.entity_id === data.entity_id,
        ).attributes.temperature = data.temperature;
      return res.end('[]');
    }
    res.end(
      JSON.stringify(
        req.url === '/api/states'
          ? rows
          : rows.find((d) => req.url === '/api/states/' + d.entity_id),
      ),
    );
  });
  let home, browser;
  t.after(async () => {
    await browser?.close();
    await home?.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  home = await startHome(process.env.HOME_RUNTIME, dir, {
    loopbackPairing: true,
  });
  browser = await chromium.launch();
  const page = await browser.newPage({
    ...interactive,
    reducedMotion: 'reduce',
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(10000);
  // No microphone, real recognition service or actual appliances.
  await page.addInitScript(() => {
    window.starts = [];
    window.SpeechRecognition = class {
      processLocally = false;
      static async available(options) {
        return options.processLocally &&
          options.langs[0] === 'en-US' &&
          window.ready
          ? 'available'
          : 'downloadable';
      }
      start() {
        window.starts.push(this.processLocally);
        window.recorder = this;
      }
      abort() {
        this.aborted = true;
      }
    };
    window.hear = (
      transcript = 'Gyro, set the temperature to seventy degrees.',
    ) =>
      window.recorder.onresult({
        results: [
          {
            isFinal: true,
            0: { transcript },
          },
        ],
      });
  });
  const dialog = page.getByRole('dialog');
  const click = (name) =>
    page.getByRole('button', { name, exact: true }).click();
  const expand = () => dialog.getByText('Ask Gyro about Smart Home').click();
  const field = dialog.getByLabel('Smart Home request');
  await page.goto(home.url);
  await click('Smart Home');
  await dialog
    .getByLabel('Local address')
    .fill('http://127.0.0.1:' + server.address().port);
  await dialog.getByLabel('Access token').fill('fixture-only');
  await click('Check lights and thermostats');
  await expand();
  await click('Speak');
  await dialog.getByText(/speech is unavailable/).waitFor();
  assert.deepEqual(await page.evaluate(() => window.starts), []);
  await field.fill('Set Hall thermostat to 70°C');
  await click('Review');
  await dialog.getByText(/Check the thermostat name/).waitFor();
  await page.evaluate(() => {
    window.ready = true;
  });
  await click('Speak');
  await click('Stop listening');
  assert.ok(await page.evaluate(() => window.recorder.aborted));
  await page.evaluate(() => window.hear());
  assert.equal(await field.inputValue(), '');
  await click('Speak');
  await page.evaluate(() => window.recorder.onerror({ error: 'not-allowed' }));
  await dialog.getByText(/Check microphone access/).waitFor();
  await click('Speak');
  await page.evaluate(() => window.hear());
  await click('Review');
  await dialog.getByText('Set Office to 70°F').waitFor();
  await click('Cancel');
  assert.equal(writes.length, 0);
  await click('Speak');
  await click('Back');
  await page.waitForFunction(() => window.recorder.aborted);
  await page.evaluate(() => window.hear());
  await click('Smart Home');
  await expand();
  assert.equal(await field.inputValue(), '');
  await click('Speak');
  await page.evaluate(() => window.hear());
  await click('Review');
  const before = writes.length;
  assert.equal(before, 0);
  await click('Set Hall to 70°F');
  await dialog.getByText('Target verified at 70°F.').waitFor();
  assert.deepEqual(await page.evaluate(() => window.starts), [
    true,
    true,
    true,
    true,
    true,
  ]);
  assert.deepEqual(writes, [
    [
      '/api/services/climate/set_temperature',
      { entity_id: 'climate.hall', temperature: 70 },
    ],
  ]);
  t.diagnostic(
    'HOUSEHOLD_UI ' +
      JSON.stringify({
        dictation: [
          await page.evaluate(() => window.starts.every(Boolean)),
          before,
          writes[0][1].entity_id,
          writes[0][1].temperature,
          writes.length,
        ],
      }),
  );
  // Exercise the same UI when Home has only lights. Cancel a transcript,
  // then confirm a fresh one and check the actual fixture state.
  rows.splice(0, 2);
  await click('Refresh');
  await dialog
    .getByText('Thermostats', { exact: true })
    .waitFor({ state: 'hidden' });
  await expand();
  await field.fill('Turn on all the lights');
  await click('Review');
  await dialog.getByText(/Name one available light/).waitFor();
  const askStudy = async () => {
    await click('Speak');
    await page.evaluate(() => window.hear('Gyro, turn on the Study light.'));
    await click('Review');
    await dialog.getByRole('button', { name: 'Turn on Study' }).waitFor();
  };
  await askStudy();
  await click('Cancel');
  const beforeLight = study.state;
  await askStudy();
  assert.equal(writes.length, 1);
  await click('Turn on Study');
  await dialog.getByText('Light verified on.').waitFor();
  const switchControl = dialog.getByRole('switch', { name: 'Study' });
  assert.equal(await switchControl.getAttribute('aria-checked'), 'true');
  assert.deepEqual(writes.slice(1), [
    ['/api/services/light/turn_on', { entity_id: 'light.study' }],
  ]);
  t.diagnostic(
    'HOUSEHOLD_UI ' +
      JSON.stringify({
        'light-request': [
          beforeLight,
          study.state,
          writes.length - 1,
          writes.at(-1)[1].entity_id,
        ],
      }),
  );
  assert.deepEqual(errors, []);
});

test('Appliance access requires one-hour owner approval and keeps Files on revocation', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-appliance-pair-'));
  const rows = householdRows();
  for (let i = 1; i <= 16; i++)
    rows.push({
      entity_id: 'light.garden_' + i,
      state: 'off',
      attributes: { friendly_name: 'Garden ' + i },
    });
  const writes = [];
  const service = require('node:http').createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer fixture-only')
      return res.writeHead(401).end();
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const data = JSON.parse(body);
      writes.push([req.url, data]);
      if (
        req.url === '/api/services/light/turn_on' &&
        data.entity_id === 'light.study'
      )
        rows[0].state = 'on';
      return res.end('[]');
    }
    res.end(
      JSON.stringify(
        req.url === '/api/states'
          ? rows
          : rows.find((row) => req.url === '/api/states/' + row.entity_id),
      ),
    );
  });
  let home, browser;
  t.after(async () => {
    await browser?.close();
    await home?.close();
    service.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await new Promise((resolve) => service.listen(0, '127.0.0.1', resolve));
  home = await householdOwner(t, dir);
  browser = await chromium.launch();
  const page = await browser.newPage({
    ...interactive,
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(10000);
  const press = (name) =>
    page.getByRole('button', { name, exact: true }).click();
  const dialog = page.getByRole('dialog');
  await page.goto(home.url);
  await press('Smart Home');
  await dialog
    .getByLabel('Local address')
    .fill('http://127.0.0.1:' + service.address().port);
  await dialog.getByLabel('Access token').fill('fixture-only');
  await press('Check lights and thermostats');
  await dialog.getByText('Hall', { exact: true }).waitFor();
  await press('Back');
  if (home.devicesUrl) {
    // Simulate a fresh window from the personal desktop's Manage devices.
    await page.goto('about:blank');
    await page.goto(home.devicesUrl);
  } else await press('Devices');
  const { phone, token } = await pairPhone(page);
  const lights = (data = { op: 'status' }) => phone('/api/lights', token, data);
  const denied = { status: 403, body: '' };
  await press('Share appliances');
  const review = page.getByRole('button', { name: 'Review (0)' });
  await review.waitFor();
  assert.ok(await review.isDisabled());
  await dialog.getByLabel('light.study').check();
  await press('Next');
  await dialog.getByLabel('Find an appliance').fill('hall');
  await dialog.getByLabel('climate.hall').check();
  await press('Review (2)');
  await dialog.getByText(/control these appliances for one hour/).waitFor();
  await dialog.getByText('Lamp · light.study').waitFor();
  await dialog.getByText('Hall · climate.hall').waitFor();
  const refused = await lights();
  assert.deepEqual(refused, denied);
  const before = Date.now();
  await press('Allow for 1 hour');
  await dialog.getByText(/Appliances · Shared until/).waitFor();
  const reply = await lights();
  assert.equal(reply.status, 200);
  const {
    lights: lamps,
    thermostats,
    revision,
    until,
  } = JSON.parse(reply.body);
  assert.equal(typeof revision, 'string');
  assert.ok(until >= before + 3600000 && until <= Date.now() + 3600000);
  assert.deepEqual(
    lamps.map((row) => row.id),
    ['light.study'],
  );
  assert.deepEqual(
    thermostats.map((row) => row.id),
    ['climate.hall'],
  );
  const forbidden = await lights({
    op: 'setLight',
    id: 'light.den',
    on: true,
    revision,
  });
  assert.deepEqual(forbidden, denied);
  const accepted = await lights({
    op: 'setLight',
    id: 'light.study',
    on: true,
    revision,
  });
  assert.equal(accepted.status, 200);
  const { applied } = JSON.parse(accepted.body);
  assert.equal(applied, 1);
  assert.deepEqual(writes, [
    ['/api/services/light/turn_on', { entity_id: 'light.study' }],
  ]);
  await page.setViewportSize({ width: 390, height: 844 });
  await dialog.getByText('Shared appliances (2)').click();
  await dialog.getByText('light.study', { exact: true }).waitFor();
  assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await press('Stop sharing appliances');
  await dialog.getByText(/Appliances · Private/).waitFor();
  const revoked = await lights();
  const files = await phone('/api/shelf', token);
  assert.deepEqual(revoked, denied);
  assert.equal(files.status, 200);
  t.diagnostic(
    'HOUSEHOLD_UI ' +
      JSON.stringify({
        'appliance-access': [
          refused.status,
          lamps.map((row) => row.id),
          thermostats.map((row) => row.id),
          forbidden.status,
          applied,
          revoked.status,
          files.status,
        ],
      }),
  );
});

test('Calendar timer sound is opt-in, fires once outside Calendar and stays quiet on reopen', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-bell-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = await startHome(process.env.HOME_RUNTIME, dir);
  t.after(() => home.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({
    ...interactive,
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // Inspect samples without opening any output device.
  await page.addInitScript(() => {
    window.alertsPlayed = [];
    window.AudioContext = class {
      sampleRate = 48000;
      state = 'running';
      async resume() {}
      async close() {
        this.state = 'closed';
      }
      createBuffer(numberOfChannels, length, sampleRate) {
        return new AudioBuffer({ numberOfChannels, length, sampleRate });
      }
      createBufferSource() {
        return {
          connect() {},
          start() {
            const pcm = this.buffer.getChannelData(0);
            const peak = pcm.reduce((p, s) => Math.max(p, Math.abs(s)), 0);
            window.alertsPlayed.push([
              pcm.length,
              Math.abs(pcm[0]),
              Math.abs(pcm.at(-1)),
              peak > 0.1 && peak < 0.2,
            ]);
          },
        };
      }
    };
  });
  const click = (name) =>
    page.getByRole('button', { name, exact: true }).click();
  const open = () => page.getByRole('button', { name: /^Calendar/ }).click();
  const start = async () => {
    await page.getByText('Ask Gyro to set a timer').click();
    await page.getByLabel('Timer request').fill('Set a 3-second timer');
    await click('Review');
    await click('Start timer · 3 seconds');
    await page.getByRole('timer').waitFor();
    await click('Back');
    await page.getByRole('button', { name: /Calendar.*1 due/ }).waitFor();
  };
  await page.goto(home.url);
  await open();
  const sound = page.getByRole('button', { name: 'Alert sound' });
  assert.equal(await sound.getAttribute('aria-pressed'), 'false');
  await click('Alert sound');
  await start();
  await page.waitForFunction(() => window.alertsPlayed.length === 1);
  await open();
  await page.getByText('Time’s up').waitFor();
  await click('Dismiss');
  await page.getByText('No upcoming items.').waitFor();
  await click('Alert sound');
  await start();
  await open();
  await page.getByText('Time’s up').waitFor();
  const observed = await page.evaluate(() => window.alertsPlayed);
  assert.deepEqual(observed, [[72000, 0, 0, true]]);
  assert.deepEqual(errors, []);
  t.diagnostic(
    'HOUSEHOLD_UI ' + JSON.stringify({ 'timer-sound': observed[0] }),
  );
});

async function audibleCalendar(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-background-bell-'));
  let home, browser;
  // A rejected Qt command can also make close() report an error. Always
  // release Chromium and the fixture directory before leaving the test.
  t.after(async () => {
    try {
      await browser?.close();
    } finally {
      try {
        await home?.close();
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });
  home = await householdOwner(t, dir);
  browser = await chromium.launch();
  const context = await browser.newContext({
    ...interactive,
    reducedMotion: 'reduce',
  });
  await context.addInitScript(() => {
    window.chimes = 0;
    window.AudioContext = class {
      sampleRate = 48000;
      state = 'running';
      async resume() {}
      async close() {
        this.state = 'closed';
      }
      createBuffer(numberOfChannels, length, sampleRate) {
        return new AudioBuffer({ numberOfChannels, length, sampleRate });
      }
      createBufferSource() {
        return {
          connect() {},
          start() {
            window.chimes++;
          },
        };
      }
    };
  });
  async function calendar() {
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    await openFiles(page, home);
    await page.getByRole('button', { name: /^Calendar/ }).click();
    await page.getByText('No upcoming items.').waitFor();
    return page;
  }
  const sound = (page) => page.getByRole('button', { name: 'Alert sound' });
  const first = await calendar();
  const subscribed = first.waitForResponse(
    (r) => r.url().endsWith('/api/agenda/changes') && r.ok(),
  );
  await sound(first).click();
  await subscribed;
  await first
    .locator('button[aria-pressed="true"]')
    .filter({ hasText: 'Alert sound' })
    .waitFor();
  return { first, home, calendar, sound };
}

async function hideCalendar(first) {
  const hidden = first.waitForResponse((r) =>
    r.url().endsWith('/api/agenda') && r.request().postDataJSON().op === 'tick',
  );
  await first.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await hidden;
}

test('Calendar sound recovers a lost change read before a hidden timer expires', async (t) => {
  const { first, home } = await audibleCalendar(t);
  await hideCalendar(first);

  // No deadline is armed yet. The phone's anonymous change signal
  // prompts a read, but its reply never reaches this tab.
  const requests = [];
  const snapshots = [];
  await first.route('**/api/agenda', async (route) => {
    const body = route.request().postDataJSON();
    requests.push(body);
    if (body.op !== 'tick') return route.continue();
    if (requests.length === 1) return route.abort();
    const response = await route.fetch();
    snapshots.push(await response.json());
    await route.fulfill({ response });
  });
  const { result: { items: [timer] } } = await home.navigate({
    v: 1, op: 'household', id: 'household-502', area: 'agenda',
    value: { op: 'timer', seconds: 3, nonce: '123-9' },
  });
  await first.waitForFunction(() => window.chimes === 1, null, { timeout: 6500 });
  const delivery = { id: timer.id, at: timer.at };
  const read = { op: 'tick', alerts: true };
  assert.deepEqual(requests, [read, read, read, { op: 'chime', deadlines: [delivery] }]);
  assert.deepEqual(snapshots.map((row) => row.timers), [
    [{ ...delivery, due: false }],
    [{ ...delivery, due: true }],
  ]);
  assert.equal(await first.evaluate(() => window.chimes), 1);
});

test('Calendar sound stops discovery after a second loss, refusal or mute', async (t) => {
  const { first, home, sound } = await audibleCalendar(t);
  await hideCalendar(first);
  const reads = [];
  let mode;
  await first.route('**/api/agenda', async (route) => {
    reads.push(route.request().postDataJSON());
    if (mode === 'denied') return route.fulfill({ status: 403, json: {} });
    return route.abort();
  });
  for (const [i, outcome] of ['lost', 'denied', 'muted'].entries()) {
    mode = outcome;
    reads.length = 0;
    const received = first.waitForRequest((r) => r.url().endsWith('/api/agenda'));
    await home.navigate({
      v: 1, op: 'household', id: 'household-' + (510 + i), area: 'agenda',
      value: { op: 'timer', seconds: 60, nonce: '123-' + i },
    });
    await received;
    if (mode === 'muted') await sound(first).click();
    // Leave time for an unwanted extra attempt after the last failure.
    await first.waitForTimeout(mode === 'lost' ? 2500 : 1500);
    const read = { op: 'tick', alerts: true };
    assert.deepEqual(reads, mode === 'lost' ? [read, read] : [read], mode);
  }
  assert.equal(await first.evaluate(() => window.chimes), 0);
});

test('Calendar sound follows a short remote timer when its pending reply arrives late', async (t) => {
  const { first, home } = await audibleCalendar(t);
  await hideCalendar(first);
  const claims = [];
  const reads = [];
  let earlyClaims;
  await first.route('**/api/agenda', async (route) => {
    const { op, deadlines } = route.request().postDataJSON();
    if (op === 'chime') claims.push(deadlines);
    if (op !== 'tick') return route.continue();
    const response = await route.fetch();
    const timer = (await response.json()).timers?.[0];
    if (timer) {
      if (timer.due) earlyClaims = claims.length;
      reads.push(timer.due);
      if (!timer.due)
        await new Promise((resolve) => setTimeout(resolve, timer.at - Date.now() + 100));
    }
    await route.fulfill({ response });
  });
  const { result: { items: [timer] } } = await home.navigate({
    v: 1, op: 'household', id: 'household-501', area: 'agenda',
    value: { op: 'timer', seconds: 2, nonce: '103-9' },
  });
  await first.waitForFunction(() => window.chimes === 1, null, { timeout: 5500 });
  assert.deepEqual(reads, [false, true]);
  assert.deepEqual(claims, [[{ id: timer.id, at: timer.at }]]);
  const chimes = await first.evaluate(() => window.chimes);
  t.diagnostic('HOUSEHOLD_UI ' + JSON.stringify({
    'late-pending-timer': [earlyClaims, claims.length, chimes],
  }));
});

test('Calendar sound stays quiet when desktop claims the same alert first', async (t) => {
  const { first, home } = await audibleCalendar(t);
  const owner = async (id, value) => (await home.navigate({
    v: 1, op: 'household', id: 'household-' + id, area: 'agenda', value,
  })).result;
  let claimed;
  await first.route('**/api/agenda', async (route) => {
    const body = route.request().postDataJSON();
    if (body.op !== 'chime') return route.continue();
    // The desktop read the same due timer while the browser was sending.
    assert.deepEqual(Object.keys(body.deadlines[0]).sort(), ['at', 'id']);
    claimed = await owner(502, body);
    await route.continue();
  });
  const decision = first.waitForResponse((res) =>
    res.url().endsWith('/api/agenda') && res.request().postDataJSON().op === 'chime',
  );
  await owner(501, { op:'timer', seconds:3, nonce:'1710100100111-5' });
  const response = await decision;
  assert.deepEqual(claimed, { play:true });
  assert.deepEqual(await response.json(), { play:false });
  await first.getByText('Time’s up').waitFor();
  const played = await first.evaluate(() => window.chimes);
  assert.equal(played, 0);
  t.diagnostic('HOUSEHOLD_UI ' + JSON.stringify({ 'claimed-elsewhere': [claimed.play, played] }));
});

test('Calendar sound follows an opted-in tab through a lost reminder read without replay', async (t) => {
  const { first, home, calendar, sound } = await audibleCalendar(t);
  const second = await calendar();
  await sound(second).click();
  await second.getByText('Alert sound is already on in another tab.').waitFor();
  assert.equal(await sound(second).getAttribute('aria-pressed'), 'false');

  const at = Date.now() + 3500;
  const reply = await home.navigate({
    v: 1,
    op: 'household',
    id: 'household-501',
    area: 'agenda',
    value: {
      op: 'add',
      kind: 'reminder',
      title: 'Private reminder',
      at,
      creationId: '1709000000000-5',
    },
  });
  assert.equal(reply.result.items[0].at, at);
  let lost = 0;
  let reads = 0;
  const quiet = [];
  await first.route('**/api/agenda', async (route) => {
    const body = route.request().postDataJSON();
    if (body.op !== 'tick') return route.continue();
    if (Date.now() >= at && ++reads === 1) {
      lost++;
      return route.abort();
    }
    const response = await route.fetch();
    quiet.push(await response.json());
    return route.fulfill({ response });
  });
  // Headless Chromium keeps both pages visible. Drive just the Page Visibility
  // signal, keeping the real server clock and Calendar deadlines.
  const hide = async (hidden) =>
    first.evaluate((value) => {
      Object.defineProperty(document, 'hidden', { configurable: true, value });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  await hide(true);
  await first.waitForFunction(() => window.chimes === 1, null, {
    timeout: 8500,
  });
  assert.equal(lost, 1);
  assert.ok(quiet.length >= 2);
  for (const snapshot of quiet) {
    assert.deepEqual(Object.keys(snapshot).sort(), ['count', 'reminders']);
    assert.deepEqual(Object.keys(snapshot.reminders[0]).sort(), [
      'at',
      'due',
      'id',
    ]);
  }
  await hide(false);
  await first.getByText('Private reminder', { exact: true }).waitFor();
  await sound(first).click();
  await sound(second).click();
  await second
    .locator('button[aria-pressed="true"]')
    .filter({ hasText: 'Alert sound' })
    .waitFor();
  await second.getByText('Private reminder', { exact: true }).waitFor();
  const observations = [
    lost,
    await first.evaluate(() => window.chimes),
    await second.evaluate(() => window.chimes),
  ];
  assert.deepEqual(observations, [1, 1, 0]);
  t.diagnostic(
    'HOUSEHOLD_UI ' +
      JSON.stringify({
        'background-reminder': observations,
        'deadline-retry': [reads, observations[1]],
      }),
  );
});

test(
  'Calendar sound disarms a cancelled remote timer during a stale background poll',
  { timeout: 25000 },
  async (t) => {
    const { home, first } = await audibleCalendar(t);
    const hiddenPoll = Promise.withResolvers();
    const release = Promise.withResolvers();
    const replies = [];
    await first.route('**/api/agenda', async (route) => {
      if (route.request().postDataJSON().op !== 'tick') return route.continue();
      const response = await route.fetch();
      const snapshot = await response.json();
      replies.push(snapshot);
      if (replies.length === 1) {
        hiddenPoll.resolve();
        await release.promise;
      }
      return route.fulfill({ response });
    });
    const nextRead = () =>
      first.waitForResponse(
        (response) =>
          response.url().endsWith('/api/agenda') &&
          response.request().postDataJSON().op === 'tick',
        { timeout: 3500 },
      );
    await first.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await hiddenPoll.promise;
    let id = 0;
    const change = async (value) =>
      (
        await home.navigate({
          v: 1,
          op: 'household',
          id: 'household-' + ++id,
          area: 'agenda',
          value,
        })
      ).result;
    const armed = nextRead();
    const {
      items: [timer],
    } = await change({ op: 'timer', seconds: 3, nonce: '102-7' });
    let observed;
    try {
      observed = (await (await armed).json()).timers?.[0]?.at === timer.at;
    } finally {
      release.resolve();
    }
    const cancelled = nextRead();
    await change({
      op: 'cancel',
      id: timer.id,
      occurrence: timer.occurrence,
      revision: timer.revision,
    });
    const cleared = await (await cancelled).json();
    // No deadline fetch or chime may follow once the timer has been removed.
    await first.waitForTimeout(Math.max(0, timer.at + 500 - Date.now()));
    const result = [
      observed,
      replies.length,
      cleared.timerAt ?? 0,
      await first.evaluate(() => window.chimes),
    ];
    assert.deepEqual(result, [true, 3, 0, 0]);
    t.diagnostic('HOUSEHOLD_UI ' + JSON.stringify({ 'external-save': result }));
  },
);

test('Files preview plays verified local audio and video only on request', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-playback-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = await startHome(process.env.HOME_RUNTIME, dir);
  t.after(() => home.close());
  const browser = await chromium.launch({
    headless: true,
    args: ['--mute-audio'],
  });
  t.after(() => browser.close());
  const page = await browser.newPage({
    ...interactive,
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(15000);
  const errors = [],
    reads = [];
  page.on('pageerror', (e) => errors.push(e.name));
  page.on('dialog', (d) => d.accept());
  page.on('request', (req) => {
    if (req.url().endsWith('/api/visit-file'))
      reads.push(req.postDataJSON().name);
  });
  await openFiles(page, home);
  const doc = fs.readFileSync(
    join(
      process.env.HOME_RUNTIME,
      '../apps/home-desktop/tests/reader-samples/Field.docx',
    ),
  );
  const dataTransfer = await page.evaluateHandle(async (content) => {
    const files = new DataTransfer();
    const wav = new Uint8Array(8044);
    const header = new DataView(wav.buffer);
    const write = (i, s) => wav.set(new TextEncoder().encode(s), i);
    write(0, 'RIFF');
    header.setUint32(4, wav.length - 8, true);
    write(8, 'WAVEfmt ');
    header.setUint32(16, 16, true);
    header.setUint16(20, 1, true);
    header.setUint16(22, 1, true);
    header.setUint32(24, 8000, true);
    header.setUint32(28, 8000, true);
    header.setUint16(32, 1, true);
    header.setUint16(34, 8, true);
    write(36, 'data');
    header.setUint32(40, 8000, true);
    wav.fill(128, 44);
    files.items.add(
      new File(
        [Uint8Array.from(atob(content), (c) => c.charCodeAt(0))],
        'Field.docx',
      ),
    );
    files.items.add(new File([wav], 'Silence.wav'));
    const total = 17 * 1024 ** 2;
    header.setUint32(4, total + 36, true);
    header.setUint32(40, total, true);
    files.items.add(new File([wav.slice(0, 44), new Uint8Array(total).fill(128)], 'Stream.wav'));
    files.items.add(
      new File(['<script>throw Error()</script>'], 'Invalid.mp4'),
    );
    // Record only a synthetic canvas. No microphone or camera.
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 48;
    const ctx = canvas.getContext('2d');
    const stream = canvas.captureStream(10);
    const recorder = new MediaRecorder(stream, {
      mimeType: 'video/webm;codecs=vp8',
    });
    const chunks = [];
    recorder.ondataavailable = (event) => chunks.push(event.data);
    const done = new Promise((resolve) => (recorder.onstop = resolve));
    recorder.start();
    for (let i = 1; i <= 6; i++) {
      ctx.fillRect(0, 0, i * 10, 48);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    recorder.stop();
    await done;
    stream.getTracks().forEach((track) => track.stop());
    files.items.add(new File(chunks, 'Frame.webm'));
    return files;
  }, doc.toString('base64'));
  await page.dispatchEvent('main', 'drop', { dataTransfer });
  const press = (name) =>
    page.getByRole('button', { name, exact: true }).click();
  await press('Field.docx');
  await press('Read document text');
  const text = page.getByLabel('Document text', { exact: true });
  assert.match(await text.textContent(), /Fern & <b>leaf<\/b>/);
  assert.equal(await text.locator('*').count(), 0);
  await press('Close document');
  assert.equal(await text.count(), 0);
  await press('Invalid.mp4');
  await page.getByText('Open this file in the desktop app.').waitFor();
  await press('Silence.wav');
  await page.getByText('Load audio', { exact: true }).waitFor();
  assert.deepEqual(reads, []);
  await page.evaluate(() => {
    window.revokedPlayers = new Set();
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL = (url) => {
      window.revokedPlayers.add(url);
      revoke(url);
    };
  });
  await press('Load audio');
  const audio = page.locator('article audio');
  await page.waitForFunction(
    () => document.querySelector('article audio')?.readyState >= 2,
  );
  const seconds = await audio.evaluate((node) => {
    if (!node.paused || !node.controls) throw Error('Expected user control');
    window.previousMedia = node.src;
    return node.duration;
  });
  assert.equal(seconds, 1);
  await press('Stream.wav');
  await press('Load audio');
  await page.waitForFunction(
    () => document.querySelector('article audio')?.readyState >= 2,
  );
  const streamPath = await audio.evaluate((node) => {
    node.currentTime = node.duration - 1;
    return new URL(node.src).pathname;
  });
  assert.match(streamPath, /^\/api\/playing\/[a-f0-9]{48}$/);
  await page.waitForFunction(() => {
    const player = document.querySelector('article audio');
    return !player.seeking && player.currentTime > 2000;
  });
  const closing = page.waitForResponse(
    response => new URL(response.url()).pathname === streamPath &&
      response.request().method() === 'DELETE',
  );
  await press('Close player');
  assert.equal((await closing).status(), 204);
  await press('Invalid.mp4');
  await page.getByText('Open this file in the desktop app.').waitFor();
  await press('Stream.wav');
  await press('Load audio');
  const reset = page.getByRole('button', { name: 'Start over', exact: true });
  await reset.waitFor();
  const resumed = await audio.evaluate((node, previous) =>
    node.paused && Math.abs(node.duration - 1 - node.currentTime) < 0.1 &&
      new URL(node.src).pathname !== previous, streamPath);
  assert.equal(resumed, true);
  await press('Start over');
  await page.waitForFunction(() => document.querySelector('article audio')?.currentTime === 0);
  await press('Close player');
  await press('Load audio');
  await page.waitForFunction(() => document.querySelector('article audio')?.readyState >= 2);
  assert.equal(await audio.evaluate(node => node.currentTime), 0);
  assert.equal(await reset.count(), 0);
  await audio.evaluate(node => { node.currentTime = node.duration - 0.2; return node.play(); });
  await page.waitForFunction(() => document.querySelector('article audio')?.ended);
  await press('Close player');
  await press('Load audio');
  await page.waitForFunction(() => document.querySelector('article audio')?.readyState >= 2);
  assert.equal(await audio.evaluate(node => node.currentTime), 0);
  await press('Close player');
  await press('Frame.webm');
  await press('Atlas');
  await press('Details');
  await press('Load video');
  await page.waitForFunction(
    () => document.querySelector('.atlas video')?.readyState >= 2,
  );
  const width = await page.locator('.atlas video').evaluate((node) => {
    window.previousVideo = node.src;
    return node.videoWidth;
  });
  assert.equal(width, 64);
  await press('Close player');
  const revoked = await page.evaluate(() =>
    [window.previousMedia, window.previousVideo].every(
      (url) => url.startsWith('blob:') && window.revokedPlayers.has(url),
    ),
  );

  assert.equal(revoked, true);
  assert.equal(await page.locator('audio,video').count(), 0);
  assert.deepEqual(reads, ['Silence.wav', 'Frame.webm']);
  assert.deepEqual(errors, []);
  t.diagnostic(
    'FILES_UI ' +
      JSON.stringify({
        'local-playback': [seconds, width, revoked, reads.length, resumed],
      }),
  );
});

test('Files preview shows inert code and small images in Files and Atlas Meta', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-preview-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = await startHome(process.env.HOME_RUNTIME, dir);
  t.after(() => home.close());
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({
    ...interactive,
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  await openFiles(page, home);
  const code = '<img src="/should-never-load"><script>throw Error()</script>';
  const dataTransfer = await page.evaluateHandle((html) => {
    const data = new DataTransfer();
    const image = Uint8Array.from(
      atob(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      ),
      (c) => c.charCodeAt(0),
    );
    data.items.add(new File([html], 'Draft.html'));
    data.items.add(new File([image], 'Leaf.png'));
    data.items.add(new File(['a'.repeat(8192)], 'Path.md'));
    data.items.add(new File(['<svg/>'], 'Plant.svg'));
    data.items.add(new File(['%PDF-1.7\nexample'], 'Book.pdf'));
    return data;
  }, code);
  await page.dispatchEvent('main', 'drop', { dataTransfer });
  const press = (name) =>
    page.getByRole('button', { name, exact: true }).click();
  await press('Draft.html');
  const preview = page.locator('article pre');
  assert.equal(await preview.textContent(), code);
  assert.equal(await preview.locator('*').count(), 0);
  await press('Atlas');
  await press('Details');
  const inert = (await page.locator('.atlas pre').textContent()) === code;
  assert.equal(inert, true);
  await press('Open in Files');
  await press('Path.md');
  await page.getByText('Preview only.', { exact: false }).waitFor();
  const length = (await preview.textContent()).length;
  assert.equal(length, 4096);
  await press('Leaf.png');
  const photo = page.getByRole('img', { name: 'Leaf.png' });
  await photo.evaluate((node) => node.decode());
  const width = await photo.evaluate((node) => node.naturalWidth);
  assert.equal(width, 1);
  assert.equal(await preview.count(), 0);
  await press('View full photo');
  await page.getByText('Zoom in a new tab').waitFor();
  await photo.evaluate((node) => node.decode());
  await press('Close original');
  await press('Book.pdf');
  await press('Load PDF');
  const pdf = await page.getByRole('link', { name: 'Open PDF' }).getAttribute('href');
  assert.match(pdf, /^blob:/);
  await press('Close original');
  await press('Plant.svg');
  await page.getByText('Open this file in the desktop app.').waitFor();
  assert.equal(await photo.count(), 0);
  assert.deepEqual(errors, []);
  const unsupported =
    (await page.locator('article img, article pre').count()) === 0;
  assert.equal(unsupported, true);
  t.diagnostic(
    'FILES_UI ' +
      JSON.stringify({ 'local-preview': [inert, length, width, unsupported] }),
  );
});

test('Files history reverses saved changes, preserves typing undo and stops at a desktop edit', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-history-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = await startHome(process.env.HOME_RUNTIME, dir);
  t.after(() => home.close());
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({
    ...interactive,
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(8500);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const replay = [];
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().endsWith('/api/shelf')) {
      const { op } = req.postDataJSON();
      if (['undo', 'redo'].includes(op)) replay.push(op);
    }
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  await openFiles(page, home);
  await button('New note').click();
  await page.getByLabel('Name').fill('Leaf');
  await page.getByLabel('Note').fill('First verse');
  await button('Save').click();
  await button('Undo creation').waitFor();
  const initial = await home.request({ op: 'read' });
  const id = initial.rows.find((x) => x.title === 'Leaf').id;
  await button('Undo creation').click();
  await button('Redo creation').click();
  await button('Edit note').click();
  const note = page.getByLabel('Note');
  await note.fill('Second verse');
  await note.press('End');
  await note.press('x');
  await note.press('ControlOrMeta+z');
  assert.equal(await note.inputValue(), 'Second verse');
  await button('Save').click();
  await button('Undo note edit').waitFor();
  await page.locator('article .note').click();
  await page.keyboard.press('Control+z');
  await button('Redo note edit').waitFor();
  const first = await page.locator('article .note').innerText();
  await page.keyboard.press('Control+Shift+z');
  await button('Undo note edit').waitFor();
  const second = await page.locator('article .note').innerText();
  const saved = await home.request({ op: 'read' });
  const same = saved.rows.some((x) => x.id === id && x.description === second);
  await home.request({
    op: 'edit',
    id,
    value: 'Desktop verse',
    revision: saved.revision,
  });
  await page.getByText('Desktop verse', { exact: true }).waitFor();
  const count = await page
    .getByRole('button', { name: /^(Undo|Redo) / })
    .count();
  const result = [first, second, same, count];
  assert.deepEqual(result, ['First verse', 'Second verse', true, 0]);
  assert.deepEqual(replay, ['undo', 'redo', 'undo', 'redo']);
  assert.deepEqual(errors, []);
  t.diagnostic('FILES_UI ' + JSON.stringify({ 'local-history': result }));
});

async function activityCalendar(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-activity-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = await startHome(process.env.HOME_RUNTIME, dir);
  t.after(() => home.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({
    ...interactive,
    timezoneId: 'Pacific/Honolulu',
    reducedMotion: 'reduce',
    viewport: { width: 375, height: 735 },
  });
  page.setDefaultTimeout(5500);
  let serial = 0;
  const agenda = async (value) =>
    (
      await home.navigate({
        v: 1,
        id: 'household-' + ++serial,
        op: 'household',
        area: 'agenda',
        value,
      })
    ).result;
  return { home, agenda, page };
}

test('Calendar retries an uncertain Gyro timer only after review, preserving the original countdown', async (t) => {
  const { home, agenda, page } = await activityCalendar(t);
  await openFiles(page, home);
  const button = (name) => page.getByRole('button', { name, exact: true });
  await button('Calendar').click();
  const writes = [];
  await page.route('**/api/agenda', async (route) => {
    const packet = route.request().postDataJSON();
    if (packet.op !== 'timer') return route.continue();
    writes.push(packet);
    if (writes.length === 1) {
      await route.fetch(); // The first timer reached Home. Only the reply was lost.
      return route.abort();
    }
    if (writes.length === 3) return route.abort(); // The second never reached Home.
    return route.continue();
  });
  for (const attempt of [0, 1]) {
    await page.getByText('Ask Gyro to set a timer').click();
    await page.getByLabel('Timer request').fill('Set a one-hour timer');
    await button('Review').click();
    await button('Start timer · 1 hour').click();
    await button('Refresh Calendar').waitFor();
    assert.equal(await button('Retry timer').count(), 0);
    const before = await agenda({ op: 'list' });
    assert.equal(before.items.length, 1);
    await button('Refresh Calendar').click();
    await button('Retry timer').waitFor();
    assert.equal(writes.length, attempt * 2 + 1);
    await button('Retry timer').click();
    await page.getByText('Ask Gyro to set a timer').waitFor();
    assert.deepEqual(writes.at(-1), writes.at(-2));
    assert.equal(writes.at(-1).seconds, 3600);
    const after = await agenda({ op: 'list' });
    assert.equal(after.items.length, attempt + 1);
    assert.deepEqual(after.items[0], before.items[0]);
    assert.equal(await page.getByRole('timer').count(), attempt + 1);
  }
  assert.notEqual(writes[0].nonce, writes[2].nonce);
});

test('Month view follows active and finished deliveries from Activity', async (t) => {
  const { home, agenda, page } = await activityCalendar(t);
  const late = Date.now() - 3600000;
  async function add(title, kind, repeat, at = late) {
    const result = await agenda({ op: 'add', title, kind, repeat, at });
    return result.items.find((item) => item.title === title);
  }
  async function act({ id, occurrence, revision }, op, extra = {}) {
    return agenda({ op, id, occurrence, revision, ...extra });
  }
  await act(await add('Water', 'task', 'daily'), 'complete');
  await act(await add('Feed', 'reminder', 'weekly'), 'dismiss');
  await act(await add('One off', 'reminder', 'none'), 'dismiss');
  await add('Due today', 'reminder', 'none');
  const tea = await add('Tea', 'reminder', 'none', late - 86400000);
  const saved = await act(tea, 'snooze', { seconds: 600 });
  await act(
    saved.items.find((item) => item.id === tea.id),
    'edit',
    { title: 'Afternoon tea' },
  );
  const before = await agenda({ op: 'list' });
  await openFiles(page, home);
  await page.getByRole('button', { name: /^Calendar/ }).click();
  const dialog = page.getByRole('dialog');
  const button = (name) => dialog.getByRole('button', { name, exact: true });
  const row = (name) => dialog.locator('section').filter({
    has: page.getByText(name, { exact: true }),
  });
  await button('Activity').click();
  await row('One off').waitFor();
  assert.equal(await button('View in Month').count(), 4);
  assert.equal(await row('One off').getByRole('button').count(), 0);
  for (const title of ['Water', 'Feed', 'Due today', 'Tea']) {
    const target = title === 'Tea' ? 'Afternoon tea' : title;
    const link = row(title).getByRole('button', { name: 'View in Month' });
    const item = before.items.find((entry) => entry.title === target);
    const date = await page.evaluate((at) => new Date(at).toLocaleString(), item.at);
    assert.equal(await link.getAttribute('aria-description'), target + ' · ' + date);
    await link.press('Enter');
    await dialog
      .locator('.calendar-month button[aria-pressed="true"]:focus')
      .waitFor();
    await row(target).waitFor();
    await button('Activity').click();
  }
  assert.deepEqual(await agenda({ op: 'list' }), before);
});

test('Month view opens the next date from skipped activity without changing the agenda', async (t) => {
  const { home, agenda, page } = await activityCalendar(t);
  const late = Date.now() - 3600000;
  await agenda({
    op: 'add',
    kind: 'reminder',
    title: 'Return maps',
    at: late,
    missed: 'skip',
  });
  const {
    items: [walk],
  } = await agenda({
    op: 'add',
    kind: 'event',
    title: 'Weekend walk',
    at: late,
    repeat: 'weekly',
    missed: 'skip',
  });
  await agenda({
    op: 'edit',
    id: walk.id,
    occurrence: walk.occurrence,
    revision: walk.revision,
    title: 'Forest walk',
  });
  const before = await agenda({
    op: 'add',
    kind: 'event',
    title: 'Weekend walk',
    at: Date.now() + 2 * 86400000,
  });
  await openFiles(page, home);
  const button = (name) => page.getByRole('button', { name, exact: true });
  await button('Calendar').click();
  await button('Activity').click();
  await button('Show skipped (2)').click();
  const dialog = page.getByRole('dialog'),
    rows = dialog.locator('section');
  const skipped = await rows.count();
  const links = await button('View in Month').count();
  await button('View in Month').press('Enter');
  await dialog.getByText('Forest walk', { exact: true }).waitFor();
  const selected = await rows.count();
  assert.deepEqual(await rows.locator('strong').allTextContents(), [
    'Forest walk',
  ]);
  assert.equal(
    await dialog
      .locator('.calendar-month button[aria-pressed="true"]:focus')
      .count(),
    1,
  );
  assert.deepEqual(await agenda({ op: 'list' }), before);
  t.diagnostic(
    'HOUSEHOLD_UI ' +
      JSON.stringify({ 'skipped-month': [skipped, links, selected] }),
  );
  assert.deepEqual([skipped, links, selected], [2, 1, 1]);
});

test('Calendar sound survives hiding a stalled foreground Calendar read', async (t) => {
  const { first, home } = await audibleCalendar(t);
  const at = Date.now() + 5000;
  await home.navigate({
    v: 1,
    op: 'household',
    id: 'household-789',
    area: 'agenda',
    value: {
      op: 'add',
      kind: 'reminder',
      title: 'Wake test',
      at,
      creationId: '1709000000000-7',
    },
  });
  await first.getByText('Wake test', { exact: true }).waitFor();
  const back = first.getByRole('button', { name: 'Back', exact: true });
  await back.click();
  const gate = Promise.withResolvers();
  let held = false,
    reads = 0,
    writes = 0;
  await first.route('**/api/agenda', async (route) => {
    const { op } = route.request().postDataJSON();
    if (op === 'list' && !held) {
      held = true;
      const response = await route.fetch();
      await gate.promise;
      return route.fulfill({ response }).catch(() => {});
    }
    if (op === 'tick' && Date.now() >= at) ++reads;
    if (!['list', 'tick', 'chime'].includes(op)) ++writes;
    return route.continue();
  });
  try {
    const opening = first.waitForRequest(
      (r) => r.url().endsWith('/api/agenda') && r.postDataJSON().op === 'list',
    );
    await first.getByRole('button', { name: /^Calendar/ }).click();
    await opening;
    await first.evaluate(() => {
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        value: true,
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await first.waitForFunction(() => window.chimes === 1, null, {
      timeout: 8500,
    });
  } finally {
    gate.resolve();
  }
  await back.click();
  const due = first.getByRole('button', { name: /Calendar.*1 due/ });
  await due.waitFor();
  await first.waitForFunction(
    () => !document.querySelector('button.devices').disabled,
  );
  assert.equal(await due.count(), 1);
  const result = [reads, await first.evaluate(() => window.chimes), writes];
  t.diagnostic('HOUSEHOLD_UI ' + JSON.stringify({ 'minimize-read': result }));
  assert.deepEqual(result, [1, 1, 0]);
});

test('Month view and Agenda filter by Home’s due state without changing deliveries', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-due-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = await startHome(process.env.HOME_RUNTIME, dir);
  t.after(() => home.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({
    ...interactive,
    timezoneId: 'Pacific/Honolulu',
    reducedMotion: 'reduce',
    viewport: { width: 375, height: 735 },
  });
  page.setDefaultTimeout(5500);
  let serial = 0;
  const agenda = async (value) =>
    (
      await home.navigate({
        v: 1,
        id: 'household-' + ++serial,
        op: 'household',
        area: 'agenda',
        value,
      })
    ).result;
  const base = Date.now();
  for (const [kind, title, minutes] of [
    ['reminder', 'Due fern', -30],
    ['task', 'Due moss', -10],
    ['event', 'Later seed', 90],
  ])
    await agenda({ op: 'add', kind, title, at: base + minutes * 60000 });
  const before = await agenda({ op: 'list' });
  await openFiles(page, home);
  await page.getByRole('button', { name: /^Calendar/ }).click();
  const dialog = page.getByRole('dialog');
  const button = (name) => dialog.getByRole('button', { name, exact: true });
  const titles = dialog.locator('section strong');
  await button('Show due (2)').press('Enter');
  await button('Show all').waitFor();
  const filtered = await titles.allTextContents();
  await button('Show all').press('Enter');
  await button('Show due (2)').waitFor();
  const restored = await titles.allTextContents();
  const result = [
    filtered.filter((t) => ['Due fern', 'Due moss'].includes(t)).length,
    filtered.filter((t) => t === 'Later seed').length,
    restored.filter((t) => t === 'Later seed').length,
  ];
  assert.deepEqual(result, [2, 0, 1]);
  assert.deepEqual(await agenda({ op: 'list' }), before);
  await button('Show due (2)').click();
  await button('Dismiss').click();
  await button('Dismiss').waitFor({ state: 'hidden' });
  await button('Snooze 10 min').press('Enter');
  await dialog.getByText('Nothing due right now.').waitFor();
  assert.equal(
    await button('Show all').evaluate((el) => el === document.activeElement),
    true,
  );
  await page.keyboard.press('Enter');
  await dialog.getByText('Later seed').waitFor();
  assert.equal(await titles.count(), 2);
  assert.equal(await button('Show all').count(), 0);
  assert.equal(
    await button('Agenda').evaluate((el) => el === document.activeElement),
    true,
  );
  assert.equal((await agenda({ op: 'list' })).due.length, 0);
  // Revisit yesterday's due task. Home sets the delivery and the selected
  // date follows it, even if the browser's clock is twenty minutes slow.
  await button('Back').click();
  await agenda({ op: 'add', title: 'Move me', kind: 'task', at: Date.now() - 86400000 });
  await page.getByRole('button', { name: /^Calendar/ }).click();
  await button('Month').click();
  await dialog.locator('button[aria-current="date"]').press('ArrowLeft');
  await dialog.getByText('Move me', { exact: true }).waitFor();
  await page.evaluate(() => {
    const localClock = Date.now;
    Date.now = () => localClock() - 20 * 60000;
  });
  await button('Snooze 10 min').press('Enter');
  const saved = dialog.locator('section').filter({ hasText: 'Move me' });
  await saved.getByText(/Originally scheduled for/).waitFor();
  const after = await agenda({ op: 'list' });
  const moved = after.items.find((item) => item.title === 'Move me');
  assert.equal(moved.at - after.history.find((h) => h.id === moved.id).at, 600_000);
  const date = new Date(moved.at).toLocaleDateString('en-US', {
    dateStyle: 'full',
    timeZone: 'Pacific/Honolulu',
  });
  const selected = dialog.locator('.calendar-month button[aria-pressed=true]');
  assert.ok((await selected.getAttribute('aria-label')).startsWith(date + ','));
  assert.equal(await selected.evaluate((el) => el === document.activeElement), true);
  t.diagnostic('HOUSEHOLD_UI ' + JSON.stringify({ 'due-filter': result }));
});

for (const pending of ['a stalled list', 'a stalled cancellation', 'a stale cancellation reply']) {
  test(`Calendar sound discovers a remote timer despite ${pending}`, async (t) => {
    const { first, home } = await audibleCalendar(t);
    let serial = 800;
    const change = async (value) => (await home.navigate({
      v: 1, op: 'household', id: 'household-' + ++serial, area: 'agenda', value,
    })).result;
    const list = pending === 'a stalled list';
    const earlyReply = pending === 'a stale cancellation reply';
    if (list) await first.getByRole('button', { name: 'Back', exact: true }).click();
    else {
      await change({ op: 'add', kind: 'reminder', title: 'Cancel me', at: Date.now() + 60000 });
      await first.getByText('Cancel me', { exact: true }).waitFor();
    }
    const held = Promise.withResolvers();
    const release = Promise.withResolvers();
    const claims = [];
    let writes = 0;
    let holdRefresh = false;
    let pendingAtChime;
    let timer;
    await first.route('**/api/agenda', async (route) => {
      const { op, deadlines } = route.request().postDataJSON();
      if (op === 'chime') claims.push(deadlines);
      if (op === 'cancel') ++writes;
      // Lose the follow-up read so it cannot hide a stale save reply
      // disarming a timer that the tab has already observed.
      if (holdRefresh && op === 'tick') {
        holdRefresh = false;
        return route.abort();
      }
      if (op !== (list ? 'list' : 'cancel')) return route.continue();
      const response = await route.fetch();
      held.resolve();
      await release.promise;
      return route.fulfill({ response }).catch(() => {});
    });
    try {
      if (list) await first.getByRole('button', { name: /^Calendar/ }).click();
      else await first.getByRole('button', { name: 'Cancel', exact: true }).click();
      await Promise.race([
        held.promise,
        new Promise((_, reject) => AbortSignal.timeout(5000).addEventListener(
          'abort', () => reject(new Error('Calendar reply was not held')),
        )),
      ]);
      await first.evaluate(() => {
        Object.defineProperty(document, 'hidden', { value: true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      const armed = first.waitForResponse(async (response) => {
        if (!response.url().endsWith('/api/agenda')) return false;
        const body = response.request().postDataJSON();
        return body.op === 'tick' && body.alerts && (await response.json()).timers?.[0]?.due === false;
      }, { timeout: 2500 });
      ({ items: [timer] } = await change({ op: 'timer', seconds: 3, nonce: '103-9' }));
      const snapshot = await (await armed).json();
      assert.deepEqual(snapshot.timers, [{ id: timer.id, at: timer.at, due: false }]);
      if (earlyReply) {
        holdRefresh = true;
        release.resolve();
        await first.getByText('Checking…', { exact: true }).waitFor({ state: 'hidden' });
      }
      await first.waitForFunction(() => window.chimes === 1, null, { timeout: 5500 });
      pendingAtChime = await first.getByRole('button', { name: /^Calendar/ }).isDisabled();
      assert.equal(pendingAtChime, !earlyReply);
    } finally {
      release.resolve();
    }
    await first.getByText('Checking…', { exact: true }).waitFor({ state: 'hidden' });
    assert.equal(holdRefresh, false);
    assert.equal(writes, list ? 0 : 1);
    assert.deepEqual(claims, [[{ id: timer.id, at: timer.at }]]);
    const chimes = await first.evaluate(() => window.chimes);
    assert.equal(chimes, 1);
    if (!list && !earlyReply) t.diagnostic('HOUSEHOLD_UI ' + JSON.stringify({
      'remote-timer-during-cancel': [pendingAtChime, writes, claims.length, chimes],
    }));
  });
}

test('Calendar sound checks an unrelated deadline through a stalled Calendar save', async (t) => {
  const result = await stalledCalendarSave(t, false);
  t.diagnostic('HOUSEHOLD_UI ' + JSON.stringify({ 'pending-save': result }));
});

test('Calendar sound preserves a later reminder after two lost deadline reads during a save', async (t) => {
  await stalledCalendarSave(t, true);
});

async function stalledCalendarSave(t, loseFirstDeadline) {
  const { first, home } = await audibleCalendar(t);
  const at = Date.now() + 5500;
  let keep;
  for (const [i, title] of ['Keep this reminder', 'Cancel this reminder'].entries()) {
    const reply = await home.navigate({
      v: 1,
      op: 'household',
      id: 'household-' + (760 + i),
      area: 'agenda',
      value: {
        op: 'add', kind: 'reminder', title,
        at: loseFirstDeadline && i === 0 ? at + 3000 : at,
        creationId: '1709000000000-' + (i + 1),
      },
    });
    if (i === 0) keep = reply.result.items[0];
  }
  const row = first.getByText('Cancel this reminder', { exact: true }).locator('..');
  await first.getByText('Keep this reminder', { exact: true }).waitFor();
  const held = Promise.withResolvers();
  const release = Promise.withResolvers();
  let writes = 0, lost = 0;
  const claims = [];
  await first.route('**/api/agenda', async (route) => {
    const { op, deadlines } = route.request().postDataJSON();
    if (op === 'chime') claims.push(deadlines);
    // Lose the cancellation signal's early read as well, so the first
    // deadline stays armed. Count only the deadline check and its retry.
    if (loseFirstDeadline && op === 'tick' && writes && lost < 2) {
      if (Date.now() >= at - 100) ++lost;
      return route.abort();
    }
    if (op !== 'cancel') return route.continue();
    ++writes;
    const response = await route.fetch();
    held.resolve();
    await release.promise;
    return route.fulfill({ response }).catch(() => {});
  });
  try {
    await row.getByRole('button', { name: 'Cancel', exact: true }).click();
    await Promise.race([
      held.promise,
      new Promise((_, reject) => AbortSignal.timeout(8000).addEventListener(
        'abort', () => reject(new Error('No Calendar cancellation reply')),
      )),
    ]);
    await first.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await first.waitForFunction(() => window.chimes === 1, null, { timeout: 10500 });
    assert.equal(await first.getByRole('button', { name: /^Calendar/ }).isDisabled(), true);
  } finally {
    release.resolve();
    await first.evaluate(() => {
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    });
  }
  await first.getByText('Cancel this reminder', { exact: true }).waitFor({ state: 'hidden' });
  await first.getByText(/reminder · .* · Due$/).waitFor();
  assert.equal(lost, loseFirstDeadline ? 2 : 0);
  assert.deepEqual(claims, [[{ id: keep.id, at: keep.at }]]);
  const result = [writes, claims.length, await first.evaluate(() => window.chimes)];
  assert.deepEqual(result, [1, 1, 1]);
  return result;
}
test('Home vault browser backs up and restores to a separate drive, then shows usage and forgets secrets', async (t) => {
  const { Readable } = require('node:stream');
  const { homeAccount } = require(join(process.env.HOME_RUNTIME, 'home.cjs'));
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-vault-ui-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const [profile, drive, restore] = ['owner', 'drive', 'restored'].map(
    (name) => {
      const path = join(dir, name);
      fs.mkdirSync(path);
      return path;
    },
  );
  let full = false, unavailable = false, switched = false;
  const account = homeAccount(async ({ path }) => {
    if (unavailable && path === '/home-backups/usage')
      return Object.assign(Readable.from([]), { statusCode: 503 });
    const data = {
      '/auth/code': {},
      '/auth/login': {
        accessToken: 'token-in-owner',
        refreshToken: 'refresh-in-owner',
        expiresIn: 3600,
      },
      '/inference/usage': {
        planId: 'gardener',
        eligible: true,
        available: true,
        windows: [
          {
            durationHours: 5,
            limitMicrodollars: 100,
            remainingMicrodollars: full ? 0 : 82,
            nextReleaseAt: '2026-12-29T15:00:00Z',
          },
          {
            durationHours: 720,
            limitMicrodollars: 300,
            remainingMicrodollars: 90,
          },
        ],
      },
      '/billing/me': {
        plan: { id: switched ? 'free' : 'gardener' },
        status: 'active',
        cancelAtPeriodEnd: full,
        endsAt: full ? '2027-02-10T12:00:00Z' : null,
        renewsAt: '2027-02-10T12:00:00Z',
      },
      '/home-backups/usage': {
        planId: 'gardener',
        planName: 'Gardener',
        storageBytes: 2048,
        limitBytes: 8192,
        usedBytes: full ? 16385 : 4096,
        hardLimitBytes: 16384,
        publishedBytes: 1024,
        publishedTransferBytes: 512,
        transferBytes: 8192,
        transferLimitBytes: 65536,
      },
    }[path];
    assert.ok(data);
    return Object.assign(Readable.from([Buffer.from(JSON.stringify(data))]), {
      statusCode: 200,
    });
  });
  const home = await startHome(process.env.HOME_RUNTIME, profile, {
    account,
    personalOpenAI: true,
  });
  t.after(() => home.close());
  for (const [op, id, path] of [
    ['backupFolder', 'backup-folder', drive],
    ['restoreFolder', 'restore-folder', restore],
  ]) {
    assert.equal((await home.navigate({ op, id, path, v: 1 })).result.ok, true);
  }
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({
    ...interactive,
    viewport: { width: 390, height: 750 },
  });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(home.url.replace('#', '#account:'));
  const dialog = page.getByRole('dialog', { name: 'Account and backups' });
  const click = (name) =>
    dialog.getByRole('button', { name, exact: true }).click();
  const phrase = 'rehearsal recovery phrase';
  const secret = () =>
    dialog.getByLabel('Recovery phrase', { exact: true }).fill(phrase);
  await secret();
  await dialog.getByLabel('Repeat phrase').fill('another phrase for test');
  await click('Back up to drive');
  await dialog.getByText('The recovery phrases do not match.').waitFor();
  assert.deepEqual(fs.readdirSync(drive), []);
  await dialog.getByLabel('Repeat phrase').fill(phrase);
  await dialog.getByLabel(/Repeat daily/).check();
  await click('Back up to drive');
  await dialog.getByText(/Next backup to/).waitFor();
  await click('Stop daily backups');

  // An empty drive, unreadable records and a still-recoverable copy must
  // lead to distinct choices, including at phone width.
  const receipts = join(drive, 'Crux Garden Backups', 'snapshots');
  const [id] = fs.readdirSync(receipts);
  const warning = dialog.getByRole('alert');
  const empty = dialog.getByText(/No saved copies found/);
  const copies = dialog.getByLabel('Saved copy');
  fs.renameSync(join(receipts, id), join(dir, id));
  await click('Restore');
  await empty.waitFor();
  assert.equal(await warning.count(), 0);

  const torn = join(receipts, '1'.repeat(64));
  fs.writeFileSync(torn, '2026-12');
  fs.writeFileSync(join(receipts, '2'.repeat(64)), '');
  await click('Restore');
  await warning.filter({ hasText: /2 backup records on this drive/ }).waitFor();
  assert.match(await warning.innerText(), /Keep the backup folder intact/);
  assert.equal(await empty.count(), 0);
  assert.equal(await copies.count(), 0);
  assert.equal(
    await dialog.getByRole('button', { name: 'Restore a copy' }).count(),
    0,
  );

  await click('Back up');
  assert.equal(await warning.count(), 0);
  fs.renameSync(join(dir, id), join(receipts, id));
  fs.unlinkSync(torn);
  await click('Restore');
  await copies.waitFor();
  assert.equal(await copies.inputValue(), id);
  assert.equal(await copies.locator('option').count(), 1);
  assert.match(
    await warning.innerText(),
    /1 backup record on this drive.*still try restoring/,
  );
  assert.equal(await empty.count(), 0);
  assert.ok(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth + 1));
  await dialog.getByLabel(/Recover into a new folder/).waitFor();
  await secret();
  await click('Restore a copy');
  await dialog.getByText(/Recovered a separate copy/).waitFor();
  assert.equal(fs.readdirSync(restore).length, 1);
  await click('Sign in');
  await dialog.getByLabel('Email', { exact: true }).fill('owner@example.test');
  await click('Send code');
  await dialog.getByLabel(/Code sent to/).fill('mock-email-code');
  await click('Verify code');
  await click('Usage');
  await dialog.getByText(/2 KiB in Home/).waitFor();
  await dialog.getByText(/82% left/).waitFor();
  await dialog.getByText(/30% left/).waitFor();
  await dialog.getByText('Gardener storage').waitFor();
  await dialog.getByText(/^Renews /).waitFor();
  await dialog.getByText('1 KiB in published sites').waitFor();
  await dialog.getByText('8 KiB of 64 KiB used').waitFor();
  await dialog.getByText(/More available/).waitFor();
  const homeCount = await dialog.getByText(/2 KiB in Home/).count();
  const windows = await dialog.getByText(/% left/).count();
  const published = await dialog.getByText('1 KiB in published sites').count();
  full = true;
  await click('Refresh usage');
  await dialog.getByText(/still restore a saved copy/).waitFor();
  await dialog.getByText(/too low for another reply/).waitFor();
  await dialog.getByText(/^Plan ends /).waitFor();
  assert.equal(await dialog.getByText(/^Renews /).count(), 0);
  const recovery = await dialog.getByText(/still restore a saved copy/).isVisible();
  const depleted = await dialog.getByText(/too low for another reply/).isVisible();
  full = false;
  unavailable = true;
  await click('Refresh usage');
  await dialog.getByText('Storage usage unavailable.').waitFor();
  const independent = await dialog.getByText(/82% left/).isVisible();
  assert.equal(await dialog.getByText(/2 KiB in Home/).count(), 0);
  switched = true;
  unavailable = false;
  await click('Refresh usage');
  await dialog.getByText(/Your plan changed/).waitFor();
  assert.equal(await dialog.getByText(/82% left/).count(), 0);
  assert.equal(await dialog.getByText(/2 KiB in Home/).count(), 0);
  t.diagnostic('ACCOUNT_UI ' + JSON.stringify({
    allowances: [homeCount, windows, published, recovery, depleted, independent],
  }));
  assert.ok(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth + 1));
  assert.doesNotMatch(
    await page.evaluate(() =>
      JSON.stringify([sessionStorage, localStorage, location.href]),
    ),
    /rehearsal|mock-email-code|token-in-owner|refresh-in-owner|owner@example/,
  );
  await click('Sign out');
  await click('Close');
  assert.deepEqual(errors, []);
});

test('Home vault browser reviews a plan and manages billing only after an explicit owner action', async (t) => {
  const { Readable } = require('node:stream');
  const { homeAccount } = require(join(process.env.HOME_RUNTIME, 'home.cjs'));
  const directory = fs.mkdtempSync(join(tmpdir(), 'home-plan-ui-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const posts = [], flows = [];
  let subscribed = false,
    pending = false;
  const account = homeAccount(async ({ path, method, body }) => {
    if (method === 'POST' && path.startsWith('/billing/')) posts.push(path);
    if (path === '/billing/portal') flows.push(JSON.parse(body).flow ?? 'manage');
    if (path === '/billing/checkout') {
      assert.deepEqual(JSON.parse(body), {
        planId: 'gardener',
        interval: 'year',
      });
      pending = true;
    }
    if (path === '/billing/sync') {
      subscribed = true;
      pending = false;
    }
    if (path === '/home-backups/usage')
      return Object.assign(Readable.from([]), { statusCode: 404 });
    const data = {
      '/inference/usage': {
        planId: subscribed ? 'gardener' : 'free',
        available: true,
        eligible: subscribed,
        windows: [],
      },

      '/auth/code': {},
      '/auth/login': {
        accessToken: 'private-access',
        refreshToken: 'private-refresh',
        expiresIn: 3600,
      },
      '/billing/me': {
        provider: 'stripe',
        status: subscribed ? 'active' : 'none',
        plan: { id: subscribed ? 'gardener' : 'free' },
        trialEligible: !subscribed,
        canManage: subscribed,
        pendingCheckout: pending,
      },
      '/billing/plans': {
        provider: 'stripe',
        instant: false,
        trialDays: 7,
        taxBehavior: 'exclusive',
        plans: [
          {
            plan: { id: 'gardener', storageBytes: 10 * 1024 ** 3 },
            includedCollaboration: {
              effort: 'medium',
              fiveHourMicrodollars: 750000,
              thirtyDayMicrodollars: 4000000,
            },
            prices: [
              {
                amount: 7000,
                currency: 'usd',
                interval: 'year',
                priceId: 'private-price',
              },
            ],
          },
        ],
      },
      '/billing/invoices': [{ date:'2026-12-01T10:00:00Z', totalCents:7000, currency:'usd',
        status:'paid', id:'private-invoice', hostedInvoiceUrl:'https://example.invalid/private-invoice' }],
      '/billing/checkout': { url: 'https://checkout.stripe.com/c/pay/fixture' },
      '/billing/portal': {
        url: 'https://billing.stripe.com/p/session/fixture',
      },
      '/billing/sync': {},
    }[path];
    assert.ok(data);
    return Object.assign(Readable.from([Buffer.from(JSON.stringify(data))]), {
      statusCode: 200,
    });
  });
  const home = await startHome(process.env.HOME_RUNTIME, directory, {
    account,
    personalOpenAI: true,
  });
  t.after(() => home.close());
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const context = await browser.newContext({
    ...interactive,
    viewport: { width: 390, height: 750 },
  });
  // Never contact the payment provider. Both new tabs are served locally.
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === new URL(home.url).origin
      ? route.continue()
      : route.fulfill({
          contentType: 'text/plain',
          body: 'Simulated hosted page',
        }),
  );
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(home.url.replace('#', '#account:'));
  const dialog = page.getByRole('dialog', { name: 'Account and backups' });
  const click = (name) =>
    dialog.getByRole('button', { name, exact: true }).click();
  await click('Sign in');
  await dialog.getByLabel('Email', { exact: true }).fill('owner@example.test');
  await click('Send code');
  await dialog.getByLabel(/Code sent to/).fill('mock-email-code');
  await click('Verify code');
  await click('Plans');
  await dialog.getByText(/7-day trial/).waitFor();
  await dialog.getByText(/Cloud backups are unavailable/).waitFor();
  assert.ok(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth + 1));
  const price = /70\.00 per year/;
  await page.evaluate(() => {
    window.originalOpen = window.open;
    window.open = () => null;
  });
  await click(price);
  await dialog.getByText(/Allow a new tab/).waitFor();
  assert.equal(posts.length, 0);
  await page.evaluate(() => {
    window.open = window.originalOpen;
  });
  async function openBilling(button, host) {
    const next = context.waitForEvent('page', { timeout: 15000 });
    await click(button);
    const popup = await next;
    await popup.waitForURL('https://' + host + '/**', { timeout: 15000 });
    assert.equal(await popup.evaluate(() => window.opener), null);
    assert.equal(await popup.evaluate(() => document.referrer), '');
    await popup.close();
    return new URL(popup.url()).hostname;
  }
  const checkout = await openBilling(price, 'checkout.stripe.com');
  await click('Plans');
  await dialog.getByRole('button', { name: 'Resume checkout' }).waitFor();
  assert.equal(await dialog.getByRole('button', { name: price }).count(), 0);
  await click('Check for changes');
  await dialog.getByText('Current plan · Gardener').waitFor();
  await dialog.getByRole('button',{name:'Payment methods'}).waitFor();
  await click('Invoices');
  await dialog.getByText(/70\.00 · paid/).waitFor();
  assert.doesNotMatch(await dialog.innerHTML(),/private-invoice/);
  await click('Plans');
  const manage = await openBilling('Manage billing', 'billing.stripe.com');
  for (const action of ['Upgrade or change plan','Payment methods','Cancel subscription']) {
    await click('Plans');
    await openBilling(action,'billing.stripe.com');
  }
  assert.deepEqual(flows,['manage','update','payment','cancel']);
  assert.deepEqual(posts, [
    '/billing/checkout',
    '/billing/sync',
    ...Array(4).fill('/billing/portal'),
  ]);
  await click('Sign out');
  await dialog.getByRole('button', { name: 'Sign in' }).waitFor();
  assert.equal(await dialog.getByRole('button', { name: 'Plans' }).count(), 0);
  assert.doesNotMatch(
    await page.evaluate(() =>
      JSON.stringify([
        sessionStorage,
        localStorage,
        location.href,
        document.body.innerHTML,
      ]),
    ),
    /private-access|private-refresh|private-price|stripe\.com/,
  );
  t.diagnostic(
    'ACCOUNT_UI ' +
      JSON.stringify({ 'plan-actions': [checkout, manage, posts.length], subscription: flows }),
  );
});

test('Files saves a verified note copy from search and cancels stale downloads', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-note-copy-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = await startHome(process.env.HOME_RUNTIME, dir);
  t.after(() => home.close());
  const browser = await chromium.launch({
    headless: true,
    args: ['--mute-audio'],
  });
  t.after(() => browser.close());
  const page = await browser.newPage({
    ...interactive,
    reducedMotion: 'reduce',
    viewport: { width: 390, height: 810 },
  });
  const errors = [],
    downloads = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('download', (download) => downloads.push(download));
  page.setDefaultTimeout(10000);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const copy = button('Save a copy');
  const text =
    'First line\n🌱 A garden in 雨\n<script>throw Error()</script>\n';
  await openFiles(page, home);
  await button('New note').click();
  await page.getByLabel('Name').fill('Garden sketch.html');
  await page.getByLabel('Note').fill(text);
  await button('Save').click();
  await button('Edit note').waitFor();

  await button('New note').click();
  await page.getByLabel('Name').fill('Empty.txt');
  await button('Save').click();
  await page.getByText('Empty note').waitFor();
  await copy.waitFor();
  async function checkDownload(name, contents) {
    const waitForFile = page.waitForEvent('download');
    await copy.click();
    const download = await waitForFile;
    assert.equal(download.suggestedFilename(), name);
    assert.deepEqual(
      fs.readFileSync(await download.path()),
      Buffer.from(contents),
    );
  }
  await checkDownload('Empty.txt', '');
  const saved = await home.request({ op: 'read' });
  await page.getByRole('searchbox', { name: 'Search Files' }).fill('sketch');
  await page
    .locator('button.match-title')
    .filter({ hasText: 'Garden sketch' })
    .click();
  await page.getByRole('heading', { name: 'Garden sketch.html' }).waitFor();
  await checkDownload('Garden sketch html.txt', text);
  assert.equal((await home.request({ op: 'read' })).revision, saved.revision);
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));

  // Only intercept the explicit read. Polls must retain their normal behavior.
  const explicit = '**/api/shelf?view=files&*';
  let resolve;
  const read = new Promise((done, reject) => {
    const timer = setTimeout(() => reject(Error('No export read')), 10000);
    resolve = (release) => {
      clearTimeout(timer);
      done(release);
    };
  });
  await page.route(explicit, async (route) => {
    const response = await route.fetch();
    resolve(() => route.fulfill({ response }));
  });
  await copy.click();
  const release = await read;
  await button('Edit note').click();
  await page.getByLabel('Note').fill('Private unsaved changes');
  await release();
  assert.equal(await copy.count(), 0);
  assert.equal(
    await page.getByLabel('Note').inputValue(),
    'Private unsaved changes',
  );
  await button('Cancel').click();
  await page.unroute(explicit);

  // Reject different bytes even if a malformed response repeats the revision.
  await page.route(explicit, async (route) => {
    const response = await route.fetch();
    const snapshot = await response.json();
    snapshot.items.find((item) => item.id === snapshot.focus).text =
      'Unseen change';
    await route.fulfill({ response, json: snapshot });
  });
  await copy.click();
  await page.getByText(/Couldn’t verify this note/).waitFor();
  await page.unroute(explicit);
  const downloaded = downloads.at(-1).url();
  assert(downloaded.startsWith('blob:'));
  await page.waitForFunction(
    async (address) => {
      try {
        await fetch(address);
        return false;
      } catch {
        return true;
      }
    },
    downloaded,
    { polling: 150 },
  );
  await page.route(explicit, (route) => route.fulfill({ status: 401 }));
  await copy.click();
  await page
    .getByText('Reopen from Files on Home.')
    .waitFor();
  assert.equal(await copy.count(), 0);
  assert.equal(await page.locator('article .note').count(), 0);
  t.diagnostic('FILES_UI ' + JSON.stringify({ 'local-copy': [downloads.length, errors.length] }));
  assert.equal(downloads.length, 2);
  assert.deepEqual(errors, []);
});

test('Atlas saves, compares and restores a note through the local Home browser', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'atlas-note-history-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = await startHome(process.env.HOME_RUNTIME, dir);
  t.after(() => home.close());
  const state = await home.request({ op: 'read' });
  const note = await home.request({ op: 'create', id: state.rows[0].id, windowed: true,
    revision: state.revision, value: { title: 'Evening', description: 'Earlier' } });
  assert.ifError(note.error);
  assert.ok(note.focus);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ ...interactive, reducedMotion: 'reduce' });
  page.setDefaultTimeout(6000);
  await page.goto(home.url);
  const click = name => page.getByRole('button', { name, exact: true }).first().click();
  // Separate cold startup of the Home scene from the interaction budget,
  // just as in the other Atlas journeys. The note must still appear in 6s.
  await page.getByRole('button', { name: 'Atlas', exact: true }).waitFor({ timeout: 30000 });
  await click('Evening');
  await click('Atlas');
  await click('Details');
  await click('Save version');
  await page.getByLabel('Version name').fill('Before dinner');
  await click('Save version');
  await page.getByRole('heading', { name: 'Before dinner', exact: true }).waitFor();
  const latest = await home.request({ op: 'read' });
  const refreshed = page.waitForResponse(async response => response.url().includes('/api/atlas?') &&
    (await response.json()).revision !== latest.revision);
  const edited = await home.request({ op: 'edit', id: note.focus,
    revision: latest.revision, value: 'Later' });
  assert.ifError(edited.error);
  await refreshed;
  await click('Compare with current');
  await page.getByText('Earlier', { exact: true }).waitFor();
  await page.getByText('Later', { exact: true }).waitFor();
  page.once('dialog', dialog => dialog.dismiss());
  await click('Restore this version');
  page.once('dialog', dialog => dialog.accept());
  await click('Restore this version');
  await page.getByRole('heading', { name: 'Evening', exact: true }).waitFor();
  const after = await home.request({ op: 'read' });
  assert.equal(after.rows.find(row => row.id === note.focus).description, 'Earlier');
});

test('Home vault browser lets a member use one linked plan without billing access', async (t) => {
  const { Readable } = require('node:stream');
  const { homeAccount } = require(join(process.env.HOME_RUNTIME, 'home.cjs'));
  const { openPeople } = require('../../apps/home-desktop/garden-view/people.cjs');
  const root = fs.mkdtempSync(join(tmpdir(), 'home-member-plan-'));
  const index = openPeople(root);
  let owner, browser;
  t.after(async () => {
    await browser?.close();
    await owner?.close();
    index.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const admin = index.control({ op: 'create', name: 'Owner', pin: '357914' });
  const id = require('node:crypto').randomUUID();
  assert.ok(index.session(admin.directory, admin.ticket).bindAccount(id));
  const member = index.control({
    op: 'create', name: 'Aster', pin: '914872', authorizer: admin.id,
    role: 'member', pinForCurrent: '357914',
  });
  fs.mkdirSync(member.directory, { mode: 0o700 });
  const person = index.session(member.directory, member.ticket);
  const requests = [];
  const account = homeAccount(async ({ path }) => {
    requests.push(path);
    const data = {
      '/auth/code': {},
      '/auth/login': { accessToken: 'synthetic', refreshToken: 'local', expiresIn: 3600 },
      '/account': { id },
    }[path];
    assert.ok(data);
    return Object.assign(Readable.from([Buffer.from(JSON.stringify(data))]), { statusCode: 200 });
  }, Date.now, person.bindAccount);
  owner = await startHome(process.env.HOME_RUNTIME, member.directory, {
    account, person, personalOpenAI: true, access: () => 'drafts',
  });
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ ...interactive, viewport: { width: 390, height: 750 } });
  page.setDefaultTimeout(12000);
  await page.route('**/*', route => new URL(route.request().url()).origin === new URL(owner.url).origin
    ? route.continue() : route.abort());
  await page.goto(owner.url);
  await page.getByRole('button', { name: 'Backups', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Backups', exact: true });
  const click = name => dialog.getByRole('button', { name, exact: true }).click();
  await click('Use Home plan');
  await dialog.getByLabel('Email', { exact: true }).fill('owner@example.test');
  await click('Send code');
  await dialog.getByLabel(/Code sent to/).fill('fixture-code');
  await click('Verify code');
  await dialog.getByText('Disconnect Home plan').waitFor();
  assert.ok(account.identity());
  assert.doesNotMatch(await dialog.innerText(), /Invoices|Manage billing|Plans|owner@example/);
  await click('Disconnect Home plan');
  await dialog.getByText('Use Home plan').waitFor();
  assert.equal(account.identity(), undefined);
  assert.deepEqual(requests, ['/auth/code', '/auth/login', '/account']);
  t.diagnostic('ACCOUNT_UI ' + JSON.stringify({ 'linked-plan': true }));
});
