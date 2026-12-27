// With tools/home-runtime's Playwright and Chromium installed, run node --test room.test.cjs.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { execFileSync } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const { chromium } = require("../home-runtime/node_modules/playwright");
test("No media inputs, six continuous mixes, independent room controls", async (t) => {
  const scratch = mkdtempSync(join(tmpdir(), "plasma-audio-"));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const file = join(scratch, "room.html");
  execFileSync(process.execPath, [join(__dirname, "build-room.mjs"), file]);
  const b = await chromium.launch();
  t.after(() => b.close());
  const p = await b.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(String(e)));
  p.on("request", (r) => {
    if (r.url() !== pathToFileURL(file).href) errors.push(r.url());
  });
  await p.goto(pathToFileURL(file).href);
  assert.equal(await p.evaluate(() => !!ctx), false);
  assert.equal(
    await p.evaluate(() => JSON.stringify(sky(0)) === JSON.stringify(sky(24))),
    true,
  );
  await p.click("#listen");
  await p.waitForFunction(
    () => playing && meters.every((m) => m.data.some((v) => v !== 0)),
  );
  await p.evaluate(() => (window.first = audio));
  const set = async (selector, value) =>
    p.locator(selector).evaluate((el, value) => {
      el.value = value;
      el.dispatchEvent(new Event("input"));
    }, value);
  await set("#width", 0);
  await p.waitForTimeout(1100);
  assert.ok(
    await p.evaluate(() => {
      const [l, r] = meters;
      return l.data.every((v, i) => Math.abs(v - r.data[i]) < 0.001);
    }),
    "Zero width should fold to mono",
  );
  await set("#width", 120);
  await p.waitForFunction(() =>
    meters[0].data.some((v, i) => Math.abs(v - meters[1].data[i]) > 0.015),
  );
  await p.selectOption("#speed", "3");
  for (const name of [
    "midnight",
    "dawn",
    "daylight",
    "twilight",
    "evening",
    "night",
    "auto",
  ]) {
    await p.click("[data-mode=" + name + "]");
    assert.equal(
      await p.evaluate(
        () =>
          first === audio &&
          Object.values(audio.balance()).every((v) => v >= 0 && v <= 1),
      ),
      true,
    );
  }
  await p.click("[data-mode=midnight]");
  await p.waitForTimeout(300);
  assert.equal(
    await p.evaluate(() => {
      const before = audio.balance();
      audio.shift(mixes.dawn, 3);
      return Math.abs(audio.balance().air - before.air) < 0.002;
    }),
    true,
  );
  const keys = await p.evaluate(() => layers);
  for (const [i, k] of keys.entries()) {
    await p.click("#row-" + k + " button:last-child");
    await set("#space", 40 + i);
    await set("#warmth", 35 + i);
    await set("#chorus", 11 + i);
    await set("#row-" + k + " input", 91 - i);
    await p.click("#row-" + k + " button:nth-last-child(2)");
    assert.equal(await p.evaluate(() => solo), k);
  }
  await p.click("#row-gyro button:nth-last-child(2)");
  await p.click("#row-air button:nth-last-child(3)");
  await p.waitForTimeout(650);
  assert.equal(
    await p.evaluate(
      () =>
        audio.track.air.trim.gain.value < 0.001 &&
        audio.track.water.trim.gain.value > 0.1,
    ),
    true,
  );
  await p.click("#tour");
  assert.equal(
    await p.evaluate(() => touring && current().name === "dawn"),
    true,
  );
  await p.click("#tour");
  await p.click("#listen");
  await p.waitForFunction(() => ctx.state === "suspended");
  await p.reload();
  assert.equal(
    await p.evaluate(
      () =>
        !ctx &&
        prefs.settings.air.mute &&
        !solo &&
        prefs.speed === 3 &&
        prefs.width === 120 &&
        layers.every((k, i) => {
          const s = prefs.settings[k];
          return (
            s.level === 91 - i &&
            s.space === 40 + i &&
            s.warmth === 35 + i &&
            s.chorus === 11 + i
          );
        }),
    ),
    true,
  );
  await p.setViewportSize({ width: 360, height: 760 });
  assert.equal(
    await p.evaluate(() => document.body.scrollWidth <= innerWidth),
    true,
  );
  await p.click("#reset");
  assert.equal(
    await p.evaluate(
      () => !prefs.settings.air.mute && prefs.settings.rain.level === 0,
    ),
    true,
  );
  // Capture the actual output of every generator and check stereo balance.
  const results = await p.evaluate(async () => {
    const c = new OfflineAudioContext(16, 48000 * 8, 48000);
    let seed = 5245;
    const g = instrument(
      c,
      mixes.dawn,
      () => (seed = Math.imul(16807, seed) >>> 0) / 4294967296,
    );
    const merger = c.createChannelMerger(16);
    merger.connect(c.destination);
    layers.forEach((k, i) => {
      const split = c.createChannelSplitter(2);
      g.track[k].input.connect(split);
      split.connect(merger, 0, i * 2);
      split.connect(merger, 1, i * 2 + 1);
    });
    g.visitor("dawn", 1);
    const y = await c.startRendering();
    return layers.map((name, i) => {
      const a = y.getChannelData(i * 2),
        b = y.getChannelData(i * 2 + 1);
      let l = 0,
        r = 0,
        x = 0,
        pk = 0;
      for (let j = 0; j < a.length; j++) {
        l += a[j] ** 2;
        r += b[j] ** 2;
        x += a[j] * b[j];
        pk = Math.max(pk, Math.abs(a[j]), Math.abs(b[j]));
      }
      return {
        name,
        left: 10 * Math.log10(l / a.length),
        right: 10 * Math.log10(r / a.length),
        correlation: x / Math.sqrt(l * r),
        pk,
      };
    });
  });
  for (const r of results) {
    const id = JSON.stringify(r);
    assert.ok(r.pk > 0 && r.pk < 1, id);
    if (r.name === "wildlife") continue; // A single positioned call before the stereo reverb.
    assert.ok(Math.abs(r.left + 24) < 3 && Math.abs(r.right + 24) < 3, id);
    assert.ok(r.correlation > 0 && r.correlation < 0.98, id);
  }
  assert.deepEqual(errors, []);
});
