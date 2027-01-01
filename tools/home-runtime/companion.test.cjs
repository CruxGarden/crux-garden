const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./paired-fixture.cjs');
const { kiwix, shores } = require('./kiwix-fixture.cjs');

test('A locked profile ends browser access and cannot grant a pending invitation', async (t) => {
  let active = true;
  const { home, pair } = await fixture(t, {
    person: {
      active: () => active,
      me: { name: 'Lee' },
      profile: () => active ? { role: 'member', ai: false, homeName: 'Home', mood: {} } : undefined,
      confirm() {},
    },
    access: () => 'off',
  });
  const root = new URL(home.url);
  const check = () => fetch(root.origin + '/api/session', {
    method: 'HEAD',
    headers: { Authorization: 'Bearer ' + root.hash.slice(1) },
  });
  const phone = await pair('Phone', false);
  await phone.send('/api/shelf');
  const before = await check();
  await pair('Late phone', false, false, () => { active = false; });
  assert.equal(before.status, 204);
  assert.equal((await check()).status, 403);
  await phone.send('/api/shelf', undefined, 403);
});

test('A paired phone continues owner chat and approves only its own Library changes', async (t) => {
  const instruction = 'Create a folder called News';
  let turn = 0;
  const { home, pair } = await fixture(t, {
    access: () => 'drafts',
    localInference: {
      discoverModels: async () => ['fixture'],
      streamChat: async ({ onText }) => {
        const answer = ++turn === 3 ? instruction : 'The garden.';
        onText(answer);
        return answer;
      },
    },
  });
  const a = await pair('Phone', true, true);
  const b = await pair('Reader', false);
  const other = await pair('Second', true, true);
  await other.allow('gyroChat', true);
  const endpoint = '/api/gyro';
  const ask = async (input) => {
    const reply = await a.send(endpoint, input);
    assert.ifError(reply.error);
    return reply;
  };
  await a.send(endpoint, { op: 'list' }, 403);
  await a.send('/api/offline', { op: 'search', text: 'Sky' }, 403);
  await a.allow('gyroChat', true);
  await b.allow('gyroChat', true);
  const provider = 'lmstudio',
    model = 'fixture';
  await home.chat({ op: 'models', provider });
  assert.equal(
    (await home.chat({ op: 'connect', provider, model })).connected,
    true,
  );
  const { session } = await ask({ op: 'list' });
  assert.ok(session);
  const send = {
    op: 'send',
    session,
    share: false,
    topicId: '',
    revision: '',
    text: 'Where?',
  };
  const { topic } = await ask(send);
  assert.deepEqual(topic.turns, ['Where?', 'The garden.']);
  const ref = { topicId: topic.id, revision: topic.revision };
  assert.deepEqual(
    (await b.send(endpoint, { op: 'topic', ...ref })).topic,
    topic,
  );
  const next = await ask({ ...send, ...ref, text: 'Tell me more.' });
  assert.equal(next.topic.turns.length, 4);
  assert.ok((await a.send(endpoint, { ...send, ...ref })).error);
  const saveReply = {
    op: 'saveReply',
    session,
    topicId: next.topic.id,
    revision: next.topic.revision,
  };
  assert.ok((await b.send(endpoint, saveReply)).error);
  assert.ok((await a.send(endpoint, { ...saveReply, ...ref })).error);
  assert.ok(
    (await a.send(endpoint, { ...saveReply, text: 'Replace answer' })).error,
  );
  const preview = await ask(saveReply);
  assert.match(preview.review.summary, /The garden\./);
  assert.doesNotMatch(preview.review.summary, /Where\?|Tell me more/);
  const storeReply = { op: 'confirm', session, token: preview.review.token };
  assert.ok((await other.send(endpoint, storeReply)).error);
  assert.ok(
    (
      await other.send(endpoint, {
        ...send,
        topicId: next.topic.id,
        revision: next.topic.revision,
        text: 'Next?',
      })
    ).topic,
  );
  assert.ok((await a.send(endpoint, storeReply)).error);
  const current = (await ask({ op: 'list' })).topics[0];
  const draft = await ask({ ...saveReply, revision: current.revision });
  assert.match(draft.review.summary, /Create a folder called News/);
  const accept = { ...storeReply, token: draft.review.token };
  const receipt = await ask(accept);
  assert.ok(receipt.message);
  assert.ok(receipt.createdId);
  assert.ok((await a.send(endpoint, accept)).error);
  const { destination } = await ask({
    op: 'plan',
    session,
    text: 'Show "Gyro reply" in Atlas',
  });
  assert.equal(destination, receipt.createdId);
  const saved = await a.send('/api/shelf?id=' + destination);
  assert.equal(
    saved.items.find((item) => item.id === destination).text,
    instruction,
  );
  // Two saved replies can have identical titles. Open the new item by ID.
  const another = await ask({ ...saveReply, revision: current.revision });
  const copy = await ask({ ...storeReply, token: another.review.token });
  assert.ok(copy.createdId);
  assert.notEqual(copy.createdId, receipt.createdId);
  const duplicate = await a.send('/api/shelf?id=' + copy.createdId);
  assert.equal(
    duplicate.items.find((item) => item.id === copy.createdId).text,
    instruction,
  );
  const plan = {
    op: 'plan',
    session,
    text: 'Create a note called Picnic: Bring apples.',
  };
  assert.ok((await b.send(endpoint, plan)).error);
  const { review } = await ask(plan);
  assert.match(review.summary, /Picnic/);
  const confirm = { op: 'confirm', session, token: review.token };
  assert.ok((await b.send(endpoint, confirm)).error);
  assert.ok((await other.send(endpoint, confirm)).error);
  assert.equal((await home.chat({ op: 'history' })).topic.turns.length, 6);
  assert.ok((await ask(confirm)).message);
  assert.ok((await a.send(endpoint, confirm)).error);
  assert.ok((await ask({ ...plan, text: 'Open Library' })).destination);
  const second = await ask({ ...plan, text: 'Create a folder called Hiking' });
  await a.allow('gyroChat', false);
  await a.send(endpoint, { op: 'topic', ...ref }, 403);
  await a.allow('gyroChat', true);
  assert.ok(
    (await a.send(endpoint, { ...confirm, token: second.review.token })).error,
  );
  await home.chat({ op: 'off' });
  assert.ok((await b.send(endpoint, send)).error);
});

test(
  'Web Gyro continues a conversation, reviews a note and navigates there',
  { timeout: 45000 },
  async (t) => {
    const { visitBrowser, closeVisitBrowser } = require('./visit-fixtures.cjs');
    const { home } = await fixture(t, {
      access: () => 'drafts',
      localInference: {
        discoverModels: async () => ['fixture'],
        streamChat: async ({ onText }) => {
          onText('A sunny day.');
          return 'A sunny day.';
        },
      },
    });
    await home.chat({ op: 'models', provider: 'lmstudio' });
    await home.chat({ op: 'connect', provider: 'lmstudio', model: 'fixture' });
    const browser = await visitBrowser(t);
    t.after(() => closeVisitBrowser(browser));
    const page = await browser.newPage({
      reducedMotion: 'reduce',
      deviceScaleFactor: 0.35,
    });
    page.setDefaultTimeout(8500);
    const click = async (name) =>
      page.getByRole('button', { name, exact: true }).first().click();
    await page.goto(home.url);
    const atlas = page.getByRole('button', { name: 'Atlas', exact: true });
    await atlas.waitFor({ state: 'visible', timeout: 20000 });
    await atlas.click();
    await page
      .getByRole('group', { name: 'Places' })
      .getByRole('button', { name: 'Home', exact: true })
      .click();
    await click('Gyro');
    await click('Talk to Gyro');
    const input = page.getByLabel('Message or Library command');
    await input.fill('How is it outside?');
    await click('Send');
    await page.getByText('A sunny day.', { exact: false }).first().waitFor();
    await click('History');
    await click('How is it outside?');
    await click('Save reply as note');
    const review = page
      .locator('.companion-turn')
      .filter({ hasText: 'Create note' });
    assert.match(await review.innerText(), /A sunny day\./);
    await click('Cancel');
    await click('Save reply as note');
    await click('Confirm change');
    await page.getByText('Library updated.').waitFor();
    await click('Open in Atlas');
    await page
      .getByRole('heading', { name: 'Gyro reply', exact: true })
      .first()
      .waitFor();
    await page
      .getByRole('region', { name: 'Atlas' })
      .getByRole('button', { name: 'Back', exact: true })
      .click();
    await click('Talk to Gyro');
    await input.fill('Create a note called Picnic: Bring apples.');
    await click('Files & navigation');
    await page
      .locator('.companion-turn')
      .filter({ hasText: 'Bring apples.' })
      .first()
      .waitFor();
    await click('Confirm change');
    await page.getByText('Library updated.').waitFor();
    await input.fill('Show Picnic in Atlas');
    await click('Files & navigation');
    await page
      .getByRole('heading', { name: 'Picnic', exact: true })
      .first()
      .waitFor();
  },
);

test('Offline Wikipedia binds selections to one client and shows inert text from the local edition', async () => {
  const {
    reader,
  } = require('../../apps/home-desktop/garden-view/offline-reader.cjs');
  let edition = '01234567-89ab-cdef-0123-456789abcdef';
  const seen = [];
  const read = reader(async (path) => {
    seen.push(path);
    if (path.startsWith('/catalog/'))
      return (
        '<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>urn:uuid:' +
        edition +
        '</id><title>English</title><language>eng</language><category>wikipedia</category><tags>_ftindex:yes</tags><link type="text/html" href="/content/encyclopedia" /></entry></feed>'
      );
    if (path.startsWith('/search?'))
      return '<rss><channel><item><title>Lake</title><link>/content/encyclopedia/Lake</link></item><item><title>Wrong</title><link>/content/encyclopedia/%2E%2E/escape</link></item></channel></rss>';
    if (path === '/raw/encyclopedia/content/Lake')
      return '<p>Sky &amp; water</p><script>ignored()</script>';
    throw Error();
  });
  const active = () => true;
  const result = await read({ op: 'search', text: 'Lake' }, 'phone', active);
  assert.equal(result.hits.length, 1);
  assert.equal(
    result.hits[0].address,
    '/garden/01234567-89ab-cdef-0123-456789abcdef/crux/a4dac01f-91cc-8eab-86bf-2cdf3f2d9cce',
  );
  const { address, token } = result.hits[0];
  const article = { op: 'article', address, token };
  assert.ok((await read({ ...article, address: address + 'x' }, 'phone', active)).error);
  assert.ok((await read({ op: 'article', address }, 'phone', active)).error);
  assert.ok((await read(article, 'other', active)).error);
  assert.deepEqual((await read(article, 'phone', active)).article, {
    title: 'Lake',
    address: result.hits[0].address,
    text: 'Sky & water',
  });
  const previous = edition;
  edition = '12345678-89ab-cdef-0123-456789abcdef';
  const stale = { op: 'search', text: 'Lake', edition: previous };
  assert.equal((await read(article, 'other', active)).editionChanged, undefined);
  assert.equal((await read(article, 'phone', active)).editionChanged, true);
  assert.equal((await read(stale, 'phone', active)).editionChanged, true);
  // Bringing back an old catalog must not revive the discarded selection.
  edition = previous;
  assert.ok((await read(article, 'phone', active)).error);
  assert.equal(seen.filter((p) => p.startsWith('/raw/')).length, 1);
});

test('Cloud consent only applies to the active model and cannot forward owner commands', async () => {
  const {
    companion,
  } = require('../../apps/home-desktop/garden-view/gyro-companion.cjs');
  const requests = [];
  const chat = {
    companion: () => ({
      provider: 'openai',
      model: 'fixture',
      session: 'active',
      cloud: true,
    }),
    handle: async (packet) => {
      requests.push(packet);
      return { topic: { turns: ['Sky', 'Day'] } };
    },
  };
  const ask = companion({ chat, owner: {} });
  const send = {
    op: 'send',
    session: 'active',
    text: 'Sky',
    share: true,
    topicId: 'past',
    revision: 'one',
  };
  for (const input of [
    { ...send, share: false },
    { ...send, session: 'old' },
    { ...send, text: '' },
    { ...send, provider: 'other' },
    { ...send, createFiles: true },
    { op: 'models' },
    { op: 'off' },
  ]) {
    assert.ok((await ask(input, null, () => true)).error);
  }
  assert.equal(requests.length, 0);
  assert.ok((await ask(send, null, () => true)).topic);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].provider, 'openai');
  assert.equal(requests[0].shareHistory, true);
  assert.equal(requests[0].confirm, true);
});

test('Revoking Gyro mid-answer prevents saving a late response or granting access again by mistake', async (t) => {
  const entered = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const { home, pair } = await fixture(t, {
    access: () => 'drafts',
    localInference: {
      discoverModels: async () => ['fixture'],
      streamChat: async ({ onText }) => {
        entered.resolve();
        await resume.promise;
        onText('Late');
        return 'Late';
      },
    },
  });
  const phone = await pair('Phone', true, true);
  await phone.allow('gyroChat', true);
  const provider = 'lmstudio';
  await home.chat({ op: 'models', provider });
  await home.chat({ op: 'connect', provider, model: 'fixture' });
  const { session } = await phone.send('/api/gyro', { op: 'list' });
  const result = phone.send(
    '/api/gyro',
    {
      op: 'send',
      session,
      text: 'Hello',
      share: false,
      topicId: '',
      revision: '',
    },
    403,
  );
  await entered.promise;
  try {
    await phone.allow('gyroChat', false);
    await phone.allow('gyroChat', true);
  } finally {
    resume.resolve();
  }
  await result;
  assert.deepEqual((await phone.send('/api/gyro', { op: 'list' })).topics, []);
});

function encyclopedia(content) {
  const {
    reader,
  } = require('../../apps/home-desktop/garden-view/offline-reader.cjs');
  return reader(kiwix(content));
}

test('Offline Wikipedia on a read-only phone needs its own grant and rejects old selections after sharing again', async (t) => {
  let reads = 0;
  const { home, pair } = await fixture(t, {
    readKiwix: kiwix(() => {
      reads++;
      return shores();
    }),
  });
  await home.chat({ op: 'off' });
  const phone = await pair('Reader', false);
  const read = (packet, status) => phone.send('/api/offline', packet, status);
  const search = { op: 'search', text: 'Lake' };
  await read(search, 403);
  await phone.allow('offlineBooks', true);
  await phone.send('/api/gyro', { op: 'list' }, 403);
  const { hits } = await read(search);
  const request = { op: 'article', token: hits[0].token };
  assert.match((await read(request)).article.text, /^First shore/);
  const next = { ...request, page: 2 };
  assert.match((await read(next)).article.text, /^Second shore/);
  await phone.allow('offlineBooks', false);
  await read(next, 403);
  await phone.allow('offlineBooks', true);
  assert.ok((await read(next)).error);
  assert.equal(reads, 2);
  const fresh = await read(search);
  assert.notEqual(fresh.hits[0].token, request.token);
  assert.equal(
    (await read({ ...next, token: fresh.hits[0].token })).article.page,
    2,
  );
});

test('Offline Wikipedia pages past the excerpt, validates every turn and keeps Unicode intact', async () => {
  const body = 'x'.repeat(11999) + '🌊'.repeat(90000) + ' the end';
  let allowed = true;
  let revokeOnRead = false;
  const lookup = encyclopedia(() => {
    if (revokeOnRead) allowed = false;
    return '<p>' + body + '</p>';
  });
  const read = (packet, client = 'phone') =>
    lookup(packet, client, () => allowed);
  const { hits } = await read({ op: 'search', text: 'Lake' });
  const request = { op: 'article', token: hits[0].token };
  const { article } = await read(request);
  assert.equal(article.page, 1);
  assert.ok(article.pages > 1);
  assert.equal(article.token, request.token);
  let text = '';
  for (let page = 1; page <= article.pages; page++) {
    const part = (await read({ ...request, page })).article;
    assert.equal(part.page, page);
    assert.ok(part.text.length > 0 && part.text.length <= 12000);
    assert.ok(part.text.isWellFormed());
    text += part.text;
  }
  assert.equal(text, body);
  for (const page of [null, 0, -1, 1.5, '1', article.pages + 1])
    assert.ok((await read({ ...request, page })).error);
  assert.ok((await read({ ...request, page: 2 }, 'second')).error);
  revokeOnRead = true;
  assert.ok((await read({ ...request, page: 2 })).error);
});

test(
  'Web Wikipedia turns pages in both directions and returns to the same results',
  { timeout: 45000 },
  async (t) => {
    const { visitBrowser, closeVisitBrowser } = require('./visit-fixtures.cjs');
    let replaced = false;
    const original = kiwix();
    const replacement = kiwix(shores, 'New lake', '12345678-89ab-cdef-0123-456789abcdef');
    const { home } = await fixture(t, {
      access: () => 'drafts',
      readKiwix: (path) => (replaced ? replacement : original)(path),
    });
    const browser = await visitBrowser(t);
    t.after(() => closeVisitBrowser(browser));
    const page = await browser.newPage({
      reducedMotion: 'reduce',
      deviceScaleFactor: 0.35,
    });
    page.setDefaultTimeout(8500);
    const button = (name) =>
      page.getByRole('button', { name, exact: true }).first();
    await page.goto(home.url);
    await button('Atlas').click({ timeout: 20000 });
    await page
      .getByRole('group', { name: 'Places' })
      .getByRole('button', { name: 'Home', exact: true })
      .click();
    await button('Gyro').click();
    await button('Offline Wikipedia').click();
    await page.getByLabel('Search Wikipedia').fill('Lake');
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Search', exact: true })
      .click();
    const addresses = [];
    page.on('request', (request) => {
      if (!request.url().endsWith('/api/offline') || request.method() !== 'POST') return;
      const packet = request.postDataJSON();
      if (packet.op === 'article') addresses.push(packet.address);
    });
    await button('Lake').click();
    await page.getByText('First shore', { exact: true }).waitFor();
    // An interrupted turn should let readers retry from the same place.
    await page.route('**/api/offline', (route) => route.abort(), { times: 1 });
    await button('Next page').click();
    const notice = page.getByText('Check your connection to Home.');
    await notice.waitFor();
    for (const control of [notice, button('Next page')]) {
      assert.ok(await control.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const dialog = element.closest('dialog').getBoundingClientRect();
        return rect.top >= dialog.top && rect.bottom <= dialog.bottom;
      }), 'The failed turn and retry should be visible together');
    }
    await button('Next page').click();
    await page.getByText('Page 2 of 2', { exact: true }).waitFor();
    await page.getByText('Second shore', { exact: true }).waitFor();
    await button('Previous page').click();
    await page.getByText('Page 1 of 2', { exact: true }).waitFor();
    assert.ok(addresses.length >= 3);
    assert.match(addresses[0], /^\/garden\/[0-9a-f-]{36}\/crux\/[0-9a-f-]{36}$/);
    assert.equal(new Set(addresses).size, 1, 'Page turns keep the article address');
    await button('Back to results').click();
    await button('Lake').waitFor();
    assert.equal(
      await page.getByLabel('Search Wikipedia').inputValue(),
      'Lake',
    );
    await button('Lake').click();
    await page.getByText('First shore', { exact: true }).waitFor();
    replaced = true;
    await button('Next page').click();
    await page.getByText('That edition changed. Search again to use an available edition.').waitFor();
    assert.equal(await button('Back to results').count(), 0);
    assert.equal(await button('Lake').count(), 0);
    assert.equal(await page.getByLabel('Search Wikipedia').inputValue(), 'Lake');
    const search = page.getByRole('dialog').getByRole('button', { name: 'Search', exact: true });
    await search.click();
    await button('New lake').waitFor();
    await page.getByLabel('Search Wikipedia').fill('River');
    assert.equal(await button('New lake').count(), 0);
    await page.getByLabel('Search Wikipedia').fill('Lake');
    await search.click();
    await button('New lake').click();
    await page.getByText('First shore', { exact: true }).waitFor();
    await page.route('**/api/offline', (route) =>
      route.fulfill({ status: 403 }),
    );
    await button('Next page').click();
    await page
      .getByText('Ask the owner to share Wikipedia in Devices on Home.')
      .waitFor();
    assert.equal(
      await page.getByText('First shore', { exact: true }).count(),
      0,
    );
    assert.equal(await button('New lake').count(), 0);
    assert.equal(await page.getByLabel('Search Wikipedia').inputValue(), '');
  },
);
