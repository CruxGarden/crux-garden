import { introduce } from './pairing.mjs';
import { createContact } from './contacts.mjs';
import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startTrial, names } from './server.mjs';

export async function openTrial(
  headless = true,
  { standby = false, pair, profiles, mode, ringLifetime } = {},
) {
  if (mode && !pair) throw Error('Select a group before ringing');
  if (
    pair &&
    (pair.length < 2 ||
      pair.length > names.length ||
      pair[0] !== names[0] ||
      new Set(pair).size !== pair.length ||
      pair.some((id) => !names.includes(id)))
  )
    throw Error(
      'Use --pair with two to eight distinct Homes starting with Rowan.',
    );
  const homes = new Map(
    (pair ? [] : names).map((id) => [id, createContact(id)]),
  );
  const contacts = Object.fromEntries(
    [...homes].map(([id, home]) => [id, home.pin]),
  );
  const server = standby
    ? await (await import('./gateways.mjs')).startGateways(contacts, !!pair)
    : await startTrial({ contacts, secure: !!pair });
  const primary = server.origin.replace('http:', 'ws:') + '/room';
  let browser, introduction;
  try {
    if (pair)
      introduction = await introduce(pair, server, {
        profiles,
        mode,
        ringLifetime,
      });
    browser = await chromium.launch({
      headless,
      args: [
        '--mute-audio',
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--disable-features=WebRtcHideLocalIpsWithMdns',
      ],
    });
  } catch (e) {
    await introduction?.close();
    await server.close();
    throw e;
  }
  const errors = [];
  // browser.newPage gives each screen its own disposable context. Neither
  // navigation nor any URL parameter can upgrade a TV into an owner.
  async function screen() {
    const page = await browser.newPage({
      viewport: { width: 1100, height: 680 },
      reducedMotion: 'reduce',
    });
    page.setDefaultTimeout(18000);
    page.on('pageerror', (e) => errors.push(e.name));
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.hostname === '127.0.0.1') return route.continue();
      errors.push('unexpected network request');
      return route.abort();
    });
    return page;
  }
  async function owner(id) {
    const page = await screen();
    await introduction.attachOwner(id, page);
    await page.goto(server.origin);
    return page;
  }
  async function participant(id, invitation = pair ? null : server.invite(id)) {
    const page = await screen();
    if (introduction)
      await introduction.attach(
        id,
        page,
        () => (invitation ??= server.invite(id)),
      );
    // Stand in for a separate local Home service. A page can only ask its
    // own service for a visit proof bound to a known gateway and seat.
    await page.exposeBinding('proveVisit', ({ frame }, url, nonce, request) => {
      if (
        frame !== page.mainFrame() ||
        new URL(frame.url()).origin !== server.origin ||
        typeof url !== 'string' ||
        (!introduction && url !== primary && url !== server.backupUrl) ||
        (request.invitation !== undefined && request.invitation !== invitation)
      )
        return null;
      if (introduction) return introduction.prove(id, url, nonce, request);
      return homes.get(id).prove(url, nonce, request);
    });
    await page.goto(server.origin + '/#' + (invitation ?? ''));
    return page;
  }
  async function close() {
    await browser.close();
    await introduction?.close();
    await server.close();
  }
  return {
    ...server,
    participant,
    owner,
    errors,
    close,
    browser,
    saved: introduction?.saved,
    crashOrganizer: introduction?.crashOrganizer,
  };
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const standby = process.argv.includes('--standby');
  const ring = process.argv.includes('--ring');
  const pair = ring || process.argv.includes('--pair');
  const size = Number(
    process.argv.slice(2).find((arg) => !arg.startsWith('--')) ||
      (pair ? 2 : 4),
  );
  if (!Number.isInteger(size) || size < 2 || size > 8)
    throw Error('Choose 2 through 8 homes.');
  const ids = names.slice(0, size);
  const directory = ring && mkdtempSync(join(tmpdir(), 'cg-ring-'));
  const stop = Promise.withResolvers();
  process.once('SIGINT', () => stop.resolve(false));
  process.once('SIGTERM', () => stop.resolve(false));
  async function run() {
    let profiles;
    if (ring) {
      profiles = {};
      for (const id of ids) {
        profiles[id] = join(directory, id);
        mkdirSync(profiles[id], { mode: 0o700 });
      }
      const setup = await openTrial(false, {
        pair: ids,
        profiles,
        mode: 'save',
      });
      try {
        console.log(
          'Compare the codes and choose Save group in each private owner window. The test Homes will reopen.',
        );
        await Promise.all(ids.map((id) => setup.owner(id)));
        if (!(await Promise.race([setup.saved, stop.promise]))) return;
      } finally {
        await setup.close();
      }
      console.log(
        'Choose Ring group on Rowan. Compare the new codes on all TVs. Each owner can stop ringing before everyone answers.',
      );
    }
    const trial = await openTrial(false, {
      standby,
      profiles,
      mode: ring ? 'ring' : undefined,
      pair: pair ? ids : undefined,
    });
    try {
      if (ring) await Promise.all(ids.map((id) => trial.owner(id)));
      for (const id of ids) await trial.participant(id);
      console.log(
        'Choose Audio only or Join with video in each window. Rowan can move the call. Close all windows or press Ctrl+C to finish.',
      );
      if (standby) {
        console.log(
          'After everyone sees Willow ready, press Enter here to stop Birch.',
        );
        process.stdin.once('data', () => {
          process.stdin.pause();
          void trial.crash();
        });
      }
      await new Promise((resolve) => {
        const pages = trial.browser.contexts().flatMap((c) => c.pages());
        let open = pages.length;
        for (const p of pages)
          p.once('close', () => {
            if (!--open) resolve();
          });
        stop.promise.then(resolve);
        trial.browser.once('disconnected', resolve);
      });
    } finally {
      if (standby) process.stdin.pause();
      await trial.close();
    }
  }
  try {
    await run();
  } finally {
    if (directory) rmSync(directory, { recursive: true, force: true });
  }
}
