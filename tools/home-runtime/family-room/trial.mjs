import { introduce } from './pairing.mjs';
import { createContact } from './contacts.mjs';
import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';
import { startTrial, names } from './server.mjs';

export async function openTrial(
  headless = true,
  { standby = false, pair, profiles } = {},
) {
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
    if (pair) introduction = await introduce(pair, server, { profiles });
    browser = await chromium.launch({
      headless,
      args: [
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
  async function participant(id, invitation = pair ? null : server.invite(id)) {
    const page = await browser.newPage({
      viewport: { width: 1100, height: 680 },
      reducedMotion: 'reduce',
    });
    page.setDefaultTimeout(18000);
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
    page.on('pageerror', (e) => errors.push(e.name));
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.hostname === '127.0.0.1') return route.continue();
      errors.push('unexpected network request');
      return route.abort();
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
    errors,
    close,
    browser,
    crashOrganizer: introduction?.crashOrganizer,
  };
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const standby = process.argv.includes('--standby');
  const pair = process.argv.includes('--pair');
  const size = Number(
    process.argv.slice(2).find((arg) => !arg.startsWith('--')) ||
      (pair ? 2 : 4),
  );
  if (!Number.isInteger(size) || size < 2 || size > 8)
    throw Error('Choose 2 through 8 homes.');
  const trial = await openTrial(false, {
    standby,
    pair: pair ? names.slice(0, size) : undefined,
  });
  try {
    for (const id of names.slice(0, size)) await trial.participant(id);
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
      process.once('SIGINT', resolve);
      trial.browser.once('disconnected', resolve);
    });
  } finally {
    if (standby) process.stdin.pause();
    await trial.close();
  }
}
