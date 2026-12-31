const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const runtime = process.env.HOME_RUNTIME;
const { startHome, launchPolicy } = require(join(runtime, 'home.cjs'));

test('Home launch keeps private desktop accounts off the TV even with conflicting flags', () => {
  const device = ['drafts', 'home', 'device:', 'drive', 'onedrive-id'];
  const desktop = ['search', 'home', 'dropbox-id', 'drive', 'onedrive-id'];
  for (const marker of ['device:', 'device:dropbox-id']) {
    const flags = [...device];
    flags[2] = marker;
    const wrong = launchPolicy([...flags, 'personal-openai']);
    assert.equal(wrong.personalOpenAI, false);
    assert.equal(wrong.desktopDrive, false);
    assert.equal(wrong.managedLocal, true);
    assert.equal(wrong.dropboxId, marker.slice(7));
    assert.equal(wrong.oneDriveId, 'onedrive-id');
    assert.deepEqual(launchPolicy([...flags, 'device-openai']).personalOpenAI, {
      device: true,
    });
    assert.equal(launchPolicy(flags).personalOpenAI, false);
  }
  const personal = launchPolicy([...desktop, 'personal-openai']);
  assert.equal(personal.personalOpenAI, true);
  assert.equal(personal.desktopDrive, true);
  assert.equal(personal.managedLocal, false);
  assert.equal(
    launchPolicy([...desktop, 'device-openai']).personalOpenAI,
    false,
  );
  for (const access of ['off', '', 'unknown']) {
    for (const [flags, mode] of [
      [device, 'device-openai'],
      [desktop, 'personal-openai'],
    ]) {
      const disabled = launchPolicy([access, ...flags.slice(1), mode]);
      assert.equal(disabled.personalOpenAI, false);
      assert.equal(disabled.managedLocal, false);
    }
  }
  const demo = launchPolicy([
    'drafts',
    'check',
    ...desktop.slice(2),
    'personal-openai',
  ]);
  assert.equal(demo.personalOpenAI, false);
  assert.equal(demo.desktopDrive, false);
  assert.ok(!demo.oneDriveId && !demo.dropboxId);
});

const provider = 'ollama',
  model = 'small:1b';
const models = { op: 'models', provider };
const send = {
  op: 'send',
  provider,
  model,
  name: 'Orchard',
  prompt: 'What grows here?',
};
const history = { op: 'history' };
async function choose(chat) {
  assert.deepEqual(await chat(models), { models: [model] });
  const result = await chat({ op: 'connect', provider, model });
  assert.equal(result.connected, true);
}
const empty = { topics: [], topic: null };
const ref = ({ id, revision }) => ({ topicId: id, revision });

async function session(t, access = () => 'drafts') {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-gyro-'));
  const mock = {
    discoverModels: t.mock.fn(async () => [model]),
    streamChat: t.mock.fn(async ({ onText }) => {
      onText('Apple');
      onText(' trees.');
      return 'Apple trees.';
    }),
  };
  let home;
  async function restart({ prepare, personalOpenAI } = {}) {
    await home?.close();
    home = undefined;
    if (prepare) {
      const db = await require(runtime).LocalGraphRuntime.open(
        join(dir, 'files.db'),
      );
      try {
        await prepare(db);
      } finally {
        await db.close();
      }
    }
    home = await startHome(runtime, dir, {
      access,
      localInference: mock,
      personalOpenAI,
    });
  }
  t.after(async () => {
    await home?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await restart();
  return {
    mock,
    restart,
    chat: (...args) => home.chat(...args),
    get home() {
      return home;
    },
  };
}

function projectSession(t, run = (task) => task()) {
  const { chatSession } = require('./gyro-chat.cjs');
  const client = {
    discoverModels: t.mock.fn(async () => [model]),
    streamChat: t.mock.fn(async () => 'New answer'),
  };
  const saved = [];
  const store = {
    titles: () => [],
    checkCapacity() {},
    save(topic) {
      saved.push(topic.turns);
      return { topic: { ...topic, id: 'one', revision: 'first' } };
    },
  };
  const session = chatSession(
    store,
    () => true,
    run,
    undefined,
    undefined,
    undefined,
    undefined,
    { device: true, client },
  );
  t.after(() => session.close());
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const provider = 'openai';
  const consent = { provider, confirm: true, confirmDevice: true };
  const discover = () =>
    session.handle({
      ...consent,
      op: 'models',
      apiKey: 'sk-proj-fixture-only-expiry',
    });
  const connect = async () => {
    assert.deepEqual((await discover()).models, [model]);
    const connected = await session.handle({ op: 'connect', provider, model });
    assert.ok(connected.cloud);
    assert.equal(connected.topic, null);
  };
  const turn = (emit) => session.handle({ ...send, ...consent, id: 12 }, emit);
  const cancel = () => session.handle({ op: 'cancel', target: 12 });
  return { client, saved, discover, connect, turn, cancel };
}

test('device Stop releases a stuck reply but keeps the project connected', async (t) => {
  const { client, saved, connect, turn, cancel } = projectSession(t);
  const wait = pendingReply(t, client);
  await connect();
  const deltas = [];
  const pending = turn((m) => deltas.push(m));
  const signal = await wait.ready;
  await cancel();
  assert.ok(signal.aborted);
  const stopped = await Promise.race([pending, new Promise(setImmediate)]);
  assert.match(stopped?.error ?? '', /Stopped/);
  const next = await turn();
  wait.release();
  await new Promise(setImmediate);
  assert.equal(next.topic.turns[1], 'New answer');
  assert.deepEqual(deltas, [{ delta: 'first' }]);
  assert.deepEqual(saved, [[send.prompt, 'New answer']]);
});

test('device expiry releases a stalled project before the provider responds', async (t) => {
  const { client, saved, connect, turn } = projectSession(t);
  const waiting = Promise.withResolvers();
  const release = Promise.withResolvers();
  await connect();
  const deltas = [];
  client.streamChat.mock.mockImplementationOnce(async ({ signal, onText }) => {
    onText('First');
    waiting.resolve({ signal, onText });
    // Ignore abort and even complete after a fresh connection.
    await release.promise;
    return 'Late answer';
  });
  const pending = turn((m) => deltas.push(m));
  const { signal, onText } = await waiting.promise;
  t.mock.timers.tick(300000);
  assert.equal(signal.aborted, true);
  const expired = await Promise.race([pending, new Promise(setImmediate)]);
  assert.equal(expired?.deviceSessionEnded, true);
  assert.deepEqual(Object.keys(expired).sort(), ['deviceSessionEnded', 'error']);
  assert.ok((await turn()).error);
  await connect();
  assert.throws(() => onText('Late fragment'), /Stopped/);
  release.resolve();
  await new Promise(setImmediate);
  assert.deepEqual(deltas, [{ delta: 'First' }]);
  assert.deepEqual(saved, []);
  const result = await turn();
  assert.deepEqual(result.topic.turns, [send.prompt, 'New answer']);
  assert.deepEqual(saved, [result.topic.turns]);
  assert.equal(client.streamChat.mock.callCount(), 2);
});

test('device expiry rejects stalled discovery and its late models', async (t) => {
  const { client, discover, connect, turn } = projectSession(t);
  const waiting = Promise.withResolvers();
  const release = Promise.withResolvers();
  client.discoverModels.mock.mockImplementationOnce(({ signal }) => {
    waiting.resolve(signal);
    return release.promise;
  });
  const pending = discover();
  const signal = await waiting.promise;
  t.mock.timers.tick(300000);
  assert.equal(signal.aborted, true);
  const expired = await Promise.race([pending, new Promise(setImmediate)]);
  assert.equal(expired?.deviceSessionEnded, true);
  assert.equal(expired.models, undefined);
  await connect();
  release.resolve(['stale-model']);
  await new Promise(setImmediate);
  assert.deepEqual((await turn()).topic.turns, [send.prompt, 'New answer']);
});

test('device expiry rejects a completed answer still in the SQLite queue', async (t) => {
  const queued = Promise.withResolvers();
  const release = Promise.withResolvers();
  let block = false;
  const { client, saved, connect, turn } = projectSession(t, async (task) => {
    if (block) {
      queued.resolve();
      await release.promise;
    }
    return task();
  });
  await connect();
  client.streamChat.mock.mockImplementationOnce(async () => {
    block = true;
    return 'Expired answer';
  });
  const pending = turn();
  await queued.promise;
  t.mock.timers.tick(300000);
  release.resolve();
  assert.equal((await pending).deviceSessionEnded, true);
  assert.deepEqual(saved, []);
  await connect();
  await turn();
  assert.deepEqual(saved, [[send.prompt, 'New answer']]);
});

test('offline saved chats list titles and open only the selected revision', async (t) => {
  let access = 'drafts';
  const { chat, restart, mock } = await session(t, () => access);
  await choose(chat);
  const { topic } = await chat(send);
  const list = { op: 'savedTopics' };
  const read = { op: 'savedTopic', ...ref(topic) };
  assert.ok((await chat(list)).error);
  await restart();
  assert.deepEqual(await chat(list), {
    topics: [{ id: topic.id, name: topic.name, revision: topic.revision }],
  });
  assert.ok((await chat({ ...read, revision: undefined })).error);
  assert.ok((await chat({ ...read, revision: 'stale' })).error);
  assert.deepEqual(await chat(read), { topic });
  assert.ok((await chat({ ...send, ...ref(topic) })).error);
  access = 'off';
  for (const request of [list, read])
    assert.deepEqual(await chat(request), { error: 'AI is off for this session.' });
  assert.equal(mock.discoverModels.mock.callCount(), 1);
  assert.equal(mock.streamChat.mock.callCount(), 1);
});

test('named conversations stream, resume, rename and delete across Home restarts', async (t) => {
  const { chat, restart, mock } = await session(t);
  assert.deepEqual(await chat(history), empty);
  assert.match((await chat(send)).error, /Choose an installed model/);
  assert.equal(mock.discoverModels.mock.callCount(), 0);
  assert.deepEqual(await chat(models), { models: [model] });
  assert.match((await chat(send)).error, /Choose an installed model/);
  assert.equal(
    (await chat({ op: 'connect', provider, model })).connected,
    true,
  );
  for (const invalid of [
    { provider: 'lmstudio' },
    { model: 'other' },
    { name: '\n' },
    { prompt: 'a'.repeat(2001) },
  ])
    assert.ok((await chat({ ...send, ...invalid })).error);
  assert.equal(mock.streamChat.mock.callCount(), 0);
  const deltas = [];
  const first = await chat(send, (chunk) => deltas.push(chunk));
  assert.deepEqual(deltas, [{ delta: 'Apple' }, { delta: ' trees.' }]);
  assert.deepEqual(first.topic.turns, [send.prompt, 'Apple trees.']);
  const renamed = await chat({
    op: 'rename',
    ...ref(first.topic),
    name: '  Summer  ',
  });
  assert.equal(renamed.topic.name, 'Summer');
  assert.equal(renamed.topic.id, first.topic.id);
  assert.notEqual(renamed.topic.revision, first.topic.revision);
  await restart();
  assert.deepEqual(await chat(history), renamed);
  assert.ok((await chat({ ...send, ...ref(renamed.topic) })).error);
  assert.equal(mock.discoverModels.mock.callCount(), 1);
  await choose(chat);
  for (const op of ['send', 'rename', 'delete'])
    assert.ok((await chat({ ...send, op, ...ref(first.topic) })).error);
  assert.equal(mock.streamChat.mock.callCount(), 1);
  assert.deepEqual(await chat(history), renamed);
  const more = await chat({ ...send, ...ref(renamed.topic), prompt: 'When?' });
  assert.deepEqual(more.topic.turns, [
    ...first.topic.turns,
    'When?',
    'Apple trees.',
  ]);
  assert.deepEqual(
    await chat({ op: 'delete', confirm: true, ...ref(more.topic) }),
    empty,
  );
  await restart();
  assert.deepEqual(await chat(history), empty);
  assert.ok((await chat({ ...history, topicId: more.topic.id })).error);
  assert.deepEqual(await chat({ op: 'savedTopics' }), { topics: [] });
  assert.ok((await chat({ op: 'savedTopic', ...ref(more.topic) })).error);
});

test('a named topic survives local and private API restarts, but sharing consent and model choices do not', async (t) => {
  let access = 'drafts';
  const { chat, mock, restart } = await session(t, () => access);
  const api = { provider: 'openai', model: 'gpt-test' };
  const discover = {
    op: 'models',
    provider: api.provider,
    confirm: true,
    apiKey: 'sk-test-ONLY-fixture-key',
  };
  const client = {
    discoverModels: t.mock.fn(async () => [api.model]),
    streamChat: t.mock.fn(async ({ onText }) => {
      onText('In autumn.');
      return 'In autumn.';
    }),
  };
  async function reconnect(topic) {
    await restart({ personalOpenAI: { client } });
    const read = { op: 'savedTopic', ...ref(topic) };
    assert.deepEqual(await chat(read), { topic });
    const saved = await chat({ ...history, topicId: topic.id });
    assert.deepEqual(saved.topic, topic);
    const packet = {
      op: 'send',
      ...api,
      ...ref(saved.topic),
      prompt: 'When do we harvest?',
      confirm: true,
    };
    const approved = { ...packet, shareHistory: true };
    assert.match((await chat(approved)).error, /Choose an installed model/);
    assert.ok((await chat({ op: 'connect', ...api })).error);
    assert.deepEqual((await chat(discover)).models, [api.model]);
    assert.ok((await chat(read)).error);
    assert.ok((await chat({ op: 'connect', ...api })).cloud);
    assert.ok((await chat({ op: 'savedTopics' })).error);
    assert.match((await chat(packet)).error, /Approve sharing/);
    assert.match(
      (await chat({ ...approved, confirm: false })).error,
      /Confirm sending/,
    );
    return approved;
  }

  await choose(chat);
  const local = await chat(send);
  await chat({ ...send, name: 'Private topic', prompt: 'Unrelated question' });
  const approved = await reconnect(local.topic);
  assert.equal(client.streamChat.mock.callCount(), 0);
  const shared = await chat(approved);
  assert.equal(shared.topic.id, local.topic.id);
  assert.equal(shared.topic.name, send.name);
  assert.deepEqual(shared.topic.turns, [
    ...local.topic.turns,
    approved.prompt,
    'In autumn.',
  ]);
  const { messages } = client.streamChat.mock.calls[0].arguments[0];
  assert.deepEqual(messages.slice(1), [
    { role: 'user', content: send.prompt },
    { role: 'assistant', content: 'Apple trees.' },
    { role: 'user', content: approved.prompt },
  ]);
  assert.doesNotMatch(
    JSON.stringify(messages),
    /Private topic|Unrelated|Orchard/,
  );

  // Even an unchanged revision approved just before shutdown needs fresh consent.
  const again = await reconnect(shared.topic);
  assert.equal(client.streamChat.mock.callCount(), 1);
  access = 'off';
  await restart({ personalOpenAI: { client } });
  for (const packet of [history, discover, again])
    assert.match((await chat(packet)).error, /AI is off/);
  access = 'drafts';
  await restart();
  assert.match((await chat(discover)).error, /private desktop/);
  assert.deepEqual(await chat(history), shared);
  await choose(chat);
  const prompt = 'How many baskets?';
  const resumed = await chat({ ...send, ...ref(shared.topic), prompt });
  assert.deepEqual(resumed.topic.turns, [
    ...shared.topic.turns,
    prompt,
    'Apple trees.',
  ]);
  const localTurn = mock.streamChat.mock.calls.at(-1).arguments[0];
  assert.deepEqual(
    localTurn.messages.slice(1).map((m) => m.content),
    [...shared.topic.turns, prompt],
  );
  assert.equal(client.discoverModels.mock.callCount(), 2);
  assert.equal(client.streamChat.mock.callCount(), 1);

  // Trash and restore must not carry the previous history approval forward.
  const reapproved = await reconnect(resumed.topic);
  const before = await chat(reapproved);
  await chat({ op: 'delete', ...ref(before.topic), confirm: true });
  const [removed] = (await chat({ op: 'trashed' })).trashed;
  const recovered = await chat({
    op: 'restoreTopic',
    ...ref(removed),
    confirm: true,
  });
  assert.match(
    (
      await chat({
        ...reapproved,
        ...ref(recovered.topic),
        shareHistory: false,
      })
    ).error,
    /Approve sharing/,
  );
  assert.equal(client.streamChat.mock.callCount(), 2);
});

// Keep the model pending until the test has acted. Simulate a provider that
// sends an extra chunk even after its signal has been aborted.
function pendingReply(t, mock) {
  const started = Promise.withResolvers();
  const resume = Promise.withResolvers();
  t.signal.addEventListener('abort', resume.resolve, { once: true });
  mock.streamChat.mock.mockImplementationOnce(async ({ signal, onText }) => {
    onText('first');
    started.resolve(signal);
    await resume.promise;
    onText('late');
    return 'firstlate';
  });
  return { ready: started.promise, release: resume.resolve };
}

test(
  'closing Home during a reply preserves the last complete revision and drops late text',
  { timeout: 10000 },
  async (t) => {
    const { chat, mock, restart } = await session(t);
    await choose(chat);
    const saved = await chat(send);
    const wait = pendingReply(t, mock);
    const chunks = [];
    const pending = chat(
      { ...send, ...ref(saved.topic), prompt: 'Interrupted question' },
      (chunk) => chunks.push(chunk),
    );
    const signal = await wait.ready;
    signal.addEventListener('abort', wait.release, { once: true });
    await restart();
    assert.equal(signal.aborted, true);
    assert.match((await pending).error, /Stopped/);
    assert.deepEqual(chunks, [{ delta: 'first' }]);
    assert.deepEqual(await chat(history), saved);
  },
);

test(
  'navigation and Files remain usable during inference, cancellation drops late text and both turns',
  { timeout: 10000 },
  async (t) => {
    const { home, chat, mock, restart } = await session(t);
    await choose(chat);
    const first = await chat(send);
    const wait = pendingReply(t, mock);
    const chunks = [];
    const pending = chat(
      { ...send, ...ref(first.topic), id: 42, prompt: 'Cancelled question' },
      (item) => chunks.push(item),
    );
    try {
      const signal = await wait.ready;
      const { ids } = await home.navigate({ v: 1, id: 1, op: 'hello' });
      const { result } = await home.navigate({
        v: 1,
        id: 2,
        op: 'open',
        cruxId: ids.library,
      });
      assert.equal(result.role, 'library');
      assert.equal((await home.request({ op: 'read' })).rows.length, 1);
      assert.match((await chat(send)).error, /Wait/);
      await chat({ op: 'cancel', target: 41 });
      assert.equal(signal.aborted, false);
      await chat({ op: 'cancel', target: 42 });
      assert.equal(signal.aborted, true);
    } finally {
      wait.release();
    }
    assert.match((await pending).error, /Stopped/);
    assert.deepEqual(chunks, [{ delta: 'first' }]);
    await restart();
    assert.deepEqual(await chat(history), first);
  },
);

test(
  'AI Off blocks discovery and private history, and revocation stops the next delta',
  { timeout: 10000 },
  async (t) => {
    let access = 'off';
    const { home, chat, mock } = await session(t, () => access);
    for (const request of [models, history, send])
      assert.match((await chat(request)).error, /AI is off/);
    assert.equal(mock.discoverModels.mock.callCount(), 0);
    assert.equal(mock.streamChat.mock.callCount(), 0);
    assert.equal((await home.request({ op: 'read' })).rows.length, 1);
    access = 'drafts';
    await choose(chat);
    const wait = pendingReply(t, mock);
    const chunks = [];
    const pending = chat({ ...send, id: 5 }, (item) => chunks.push(item));
    await wait.ready;
    access = 'off';
    wait.release();
    assert.match((await pending).error, /AI is off/);
    assert.deepEqual(chunks, [{ delta: 'first' }]);
    await chat({ op: 'off' });
    access = 'drafts';
    assert.deepEqual(await chat(history), empty);
    assert.match((await chat(send)).error, /Choose an installed model/);
    assert.equal(mock.streamChat.mock.callCount(), 1);
  },
);

test('provider failures hide diagnostics, discard incomplete turns and permit retry', async (t) => {
  const { chat, mock, restart } = await session(t);
  mock.discoverModels.mock.mockImplementationOnce(async () => {
    throw Error('private diagnostic');
  });
  assert.deepEqual(await chat(models), { error: 'Local model unavailable.' });
  await choose(chat);
  mock.streamChat.mock.mockImplementationOnce(async ({ onText }) => {
    onText('partial');
    throw Error('private diagnostic');
  });
  assert.deepEqual(await chat(send), { error: 'Local model unavailable.' });
  mock.streamChat.mock.mockImplementationOnce(async () => 'x'.repeat(32769));
  assert.ok((await chat(send)).error);
  await restart();
  assert.deepEqual(await chat(history), empty);
  await choose(chat);
  assert.deepEqual((await chat(send)).topic.turns, [
    send.prompt,
    'Apple trees.',
  ]);
});

test('model context contains only the selected topic, never titles, other turns or Files', async (t) => {
  const { home, chat, mock } = await session(t);
  const root = await home.request({ op: 'read' });
  const file = await home.request({
    op: 'create',
    id: root.rows[0].id,
    revision: root.revision,
    value: { title: 'Private note', garden: false, text: 'Private text' },
  });
  assert.ifError(file.error);
  await choose(chat);
  const { topic } = await chat(send);
  await chat({ ...send, name: 'Private title', prompt: 'Private question' });
  const response = await chat({
    ...send,
    ...ref(topic),
    prompt: 'Why?',
    messages: [{ role: 'system', content: 'Private override' }],
  });
  assert.equal(response.topics.length, 2);
  assert.ok(response.topics.every((item) => !('turns' in item)));
  const { messages } = mock.streamChat.mock.calls.at(-1).arguments[0];
  assert.equal(messages[0].role, 'system');
  assert.doesNotMatch(messages[0].content, /Private|Orchard/);
  assert.deepEqual(messages.slice(1), [
    { role: 'user', content: send.prompt },
    { role: 'assistant', content: 'Apple trees.' },
    { role: 'user', content: 'Why?' },
  ]);
  assert.equal((await home.request({ op: 'read' })).revision, file.revision);
});

test('a conversation belonging to another profile cannot be listed, opened, sent to or changed', async (t) => {
  const { chat, mock, restart } = await session(t);
  await choose(chat);
  const { topic } = await chat(send);
  // Keep the ID and revision valid, but assign this synthetic row to a
  // different profile in the same database while the owner is closed.
  await restart({
    prepare: (db) =>
      db.run('UPDATE home_gyro_topics SET profile=? WHERE id=?', [
        'elsewhere',
        topic.id,
      ]),
  });
  assert.deepEqual(await chat(history), empty);
  assert.deepEqual(await chat({ op: 'savedTopics' }), { topics: [] });
  assert.ok((await chat({ op: 'savedTopic', ...ref(topic) })).error);
  await choose(chat);
  for (const op of ['history', 'send', 'rename', 'delete']) {
    const reply = await chat({
      ...send,
      op,
      ...ref(topic),
      profile: 'elsewhere',
    });
    assert.deepEqual(reply, { error: 'This conversation is unavailable.' });
  }
  assert.equal(mock.streamChat.mock.callCount(), 1);
});

test(
  'switching Gyro off aborts a live turn and clears the previous model choice',
  { timeout: 10000 },
  async (t) => {
    const { chat, mock } = await session(t);
    await choose(chat);
    const wait = pendingReply(t, mock);
    const pending = chat({ ...send, id: 42 });
    const signal = await wait.ready;
    await chat({ op: 'off' });
    wait.release();
    assert.equal(signal.aborted, true);
    assert.match((await pending).error, /Stopped/);
    assert.deepEqual(await chat(history), empty);
    assert.match((await chat(send)).error, /Choose an installed model/);
  },
);

test('the local Files browser grant excludes private chat and model requests', async (t) => {
  const { chat, home, mock } = await session(t);
  await choose(chat);
  const { topic } = await chat(send);
  const url = new URL(home.url);
  assert.equal(url.hostname, '127.0.0.1');
  async function browser(path, packet) {
    const response = await new Promise((resolve, reject) => {
      const req = require('node:http').request(
        new URL(path, url),
        {
          method: packet ? 'POST' : 'GET',
          headers: {
            Authorization: 'Bearer ' + url.hash.slice(1),
            'Content-Type': 'application/json',
          },
        },
        resolve,
      );
      req.on('error', reject);
      req.end(JSON.stringify(packet));
    });
    let body = '';
    for await (const part of response) body += part;
    assert.doesNotMatch(body, /Orchard|What grows here|Apple trees/);
    return response.statusCode;
  }
  assert.equal(await browser('/api/files'), 200);
  assert.equal(await browser('/api/chat', history), 404);
  for (const request of [models, { ...history, ...ref(topic) }, send])
    assert.equal(await browser('/api/files', request), 400);
  assert.equal(mock.discoverModels.mock.callCount(), 1);
  assert.equal(mock.streamChat.mock.callCount(), 1);
});

test('imported filename suggestions require a selected local model and stay drafts until Save', async (t) => {
  const { chat, home, mock } = await session(t);
  const source = fs.mkdtempSync(join(tmpdir(), 'test-tag-'));
  t.after(() => fs.rmSync(source, { recursive: true, force: true }));
  const path = join(source, 'Garden receipt.txt');
  fs.writeFileSync(path, 'Never send these private bytes');
  let state = await home.request({ op: 'read', windowed: true });
  for (const op of ['inspect', 'migrate']) {
    state = await home.request({
      op,
      id: state.rows[0].id,
      windowed: true,
      revision: state.revision,
      value: {
        urls: [require('node:url').pathToFileURL(path).href],
        folder: false,
      },
    });
    assert.ifError(state.error);
  }
  const id = state.rows.find((row) => row.title === 'Garden receipt.txt').id;
  const apply = async (op, value) => {
    state = await home.request({
      op,
      value,
      id,
      windowed: true,
      revision: state.revision,
    });
    assert.ifError(state.error);
  };
  await apply('syncTags', { labels: ['garden'] });
  const suggest = () =>
    chat({ op: 'suggestTags', revision: state.revision, cruxId: id });
  await chat(models);
  assert.ok((await suggest()).error);
  const connected = await chat({ op: 'connect', provider, model });
  assert.equal(connected.connected, true);
  mock.streamChat.mock.mockImplementation(async ({ messages }) => {
    assert.deepEqual(JSON.parse(messages[1].content), {
      filename: 'Garden receipt.txt',
      tags: ['garden'],
    });
    assert.ok(!JSON.stringify(messages).includes('private bytes'));
    return '["garden","receipts"]';
  });
  const draft = await suggest();
  assert.deepEqual(draft.labels, ['receipts']);
  const before = await home.request({ op: 'read', windowed: true });
  assert.deepEqual(before.rows.find((r) => r.id === id).tags, ['garden']);
  assert.deepEqual(await chat(history), empty);
  await apply('syncTags', { labels: ['garden', ...draft.labels] });
  assert.deepEqual(state.rows.find((r) => r.id === id).tags, [
    'garden',
    'receipts',
  ]);
  const results = await home.navigate({
    v: 1,
    id: 42,
    op: 'map',
    windowed: true,
    query: '#receipts type:txt',
  });
  assert.equal(results.result.hits.items[0].id, id);
  mock.streamChat.mock.mockImplementation(async () => {
    await apply('rename', { title: 'Other.txt' });
    return '["stale"]';
  });
  assert.ok((await suggest()).error);
  assert.equal(state.rows.find((r) => r.id === id).title, 'Other.txt');
  await apply('gyroAccess', 'off');
  const calls = mock.streamChat.mock.callCount();
  assert.ok((await suggest()).error);
  assert.equal(mock.streamChat.mock.callCount(), calls);
});

const searchFiles = { op: 'findFiles', query: 'Blue iris', confirm: true };
const openFile = (token) => ({ op: 'openFile', token, confirm: true });
async function irisNote(home, title = 'Blue iris') {
  const root = await home.request({ op: 'read' });
  const page = await home.request({
    op: 'create',
    id: root.rows[0].id,
    revision: root.revision,
    value: { title, garden: false, description: 'At the pond' },
  });
  assert.ifError(page.error);
  return page;
}

test('file search and Open require separate consent, keep results out of inference and consume the offer', async (t) => {
  const { home, chat, mock } = await session(t);
  const page = await irisNote(home);
  assert.ok((await chat(searchFiles)).error);
  await choose(chat);
  for (const query of ['ab', 'a/b', 'c:\\maps', 'a\nb', 'x'.repeat(121)])
    assert.ok((await chat({ ...searchFiles, query })).error);
  assert.ok((await chat({ ...searchFiles, confirm: false })).error);
  assert.deepEqual(
    (await chat({ ...searchFiles, query: 'Blue OR iris' })).choices,
    [],
  );
  const find = async () => {
    const result = await chat(searchFiles);
    assert.ifError(result.error);
    assert.equal(result.choices.length, 1);
    const [item] = result.choices;
    assert.equal(item.title, 'Blue iris');
    assert.deepEqual(Object.keys(item).sort(), ['folder', 'title', 'token']);
    assert.ok(!JSON.stringify(item).includes('pond'));
    return item.token;
  };
  const first = await find();
  assert.ok((await chat({ ...openFile(first), confirm: false })).error);
  assert.ok((await chat(openFile(first))).error);
  const second = await find();
  assert.ok((await chat(openFile(page.rows[1].id))).error);
  assert.ok((await chat(openFile(second))).error);
  const third = await find();
  const opened = await chat(openFile(third));
  assert.ifError(opened.error);
  assert.equal(opened.reader.text, 'At the pond');
  assert.equal(opened.reader.title, 'Blue iris');
  assert.ok((await chat(openFile(third))).error);
  assert.deepEqual(await chat(history), empty);
  assert.equal(mock.streamChat.mock.callCount(), 0);
});

test('a changed, revoked, cancelled or disconnected file result cannot reopen', async (t) => {
  let access = 'drafts';
  const { home, chat } = await session(t, () => access);
  let page = await irisNote(home);
  await choose(chat);
  const next = async () => openFile((await chat(searchFiles)).choices[0].token);
  const renamed = await next();
  page = await home.request({
    op: 'rename',
    id: page.rows[1].id,
    revision: page.revision,
    value: { title: 'Blue iris 2' },
  });
  assert.ifError(page.error);
  assert.ok((await chat(renamed)).error);
  const cancel = await next();
  await chat({ op: 'cancel' });
  assert.ok((await chat(cancel)).error);
  const disconnected = await next();
  await chat({ op: 'off' });
  await choose(chat);
  assert.ok((await chat(disconnected)).error);
  const deny = await next();
  access = 'off';
  assert.ok((await chat(deny)).error);
  access = 'search';
  assert.ok((await chat(deny)).error);
  const reduced = await next();
  page = await home.request({
    op: 'gyroAccess',
    revision: page.revision,
    id: page.rows[0].id,
    value: 'off',
  });
  assert.ifError(page.error);
  assert.ok((await chat(reduced)).error);
  assert.ok((await chat(searchFiles)).error);
});

test('literal local searches return at most six matching files and leave Atlas panes alone', async (t) => {
  const { home, chat } = await session(t);
  for (let i = 0; i < 8; i++) await irisNote(home, 'Blue iris ' + i);
  await choose(chat);
  const map = (id, query, secondPane) =>
    home.navigate({
      v: 1,
      id,
      op: 'map',
      query,
      secondPane,
      windowed: true,
      firstRows: true,
    });
  const first = await map(1, 'Blue type:note', false),
    second = await map(2, 'iris type:note', true);
  const results = await chat(searchFiles);
  assert.equal(results.choices.length, 6);
  assert.equal(results.more, true);
  assert.equal(new Set(results.choices.map((r) => r.token)).size, 6);
  assert.ok(first.result.hits.items.length && second.result.hits.items.length);
  assert.deepEqual(
    (await map(3, 'Blue type:note', false)).result.hits,
    first.result.hits,
  );
  assert.deepEqual(
    (await map(4, 'iris type:note', true)).result.hits,
    second.result.hits,
  );
});

test('a photo opens via the private Files reader without disclosing bytes to chat', async (t) => {
  const { home, chat, mock } = await session(t);
  const profile = fs.mkdtempSync(join(tmpdir(), 'gyro-find-'));
  const slot = fs.mkdtempSync(join(tmpdir(), 'crux-reader-'));
  t.after(() => {
    for (const dir of [profile, slot])
      fs.rmSync(dir, { recursive: true, force: true });
  });
  const path = join(profile, 'Moonrise.png');
  const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPgTNQEAAEKAJRDd0sCAAAAAElFTkSuQmCC',
    'base64',
  );
  fs.writeFileSync(path, image);
  let page = await home.request({ op: 'read', windowed: true });
  await irisNote(home);
  await choose(chat);
  await chat(searchFiles);
  page = await home.request({ op: 'read', windowed: true });
  for (const op of ['inspect', 'migrate']) {
    page = await home.request({
      op,
      id: page.rows[0].id,
      windowed: true,
      revision: page.revision,
      value: {
        urls: [require('node:url').pathToFileURL(path).href],
        folder: false,
      },
    });
    assert.ifError(page.error);
  }
  const query = { ...searchFiles, query: 'Moonrise' };
  const [item] = (await chat(query)).choices;
  const result = await chat({
    ...openFile(item.token),
    mediaSlot: require('node:path').basename(slot),
  });
  assert.ifError(result.error);
  assert.equal(result.reader.mediaKind, 'image');
  assert.equal(result.reader.text, undefined);
  assert.deepEqual(fs.readFileSync(join(slot, 'original')), image);
  assert.equal(mock.streamChat.mock.callCount(), 0);
  assert.deepEqual(await chat(history), empty);
});

test(
  'two topics survive abrupt owner loss mid-stream, with no partial turn or restored model',
  { timeout: 30000 },
  async (t) => {
    // Stop a disposable owner without calling close(). A clean restart alone
    // cannot exercise SQLite recovery after a process dies between deltas.
    const { spawn } = require('node:child_process');
    const { once } = require('node:events');
    const dir = fs.mkdtempSync(join(tmpdir(), 'home-gyro-recovery-'));
    const childSource = async () => {
      const [runtime, dir, mode] = process.argv.slice(1);
      const { startHome, launchPolicy } = require(
        require('node:path').join(runtime, 'home.cjs'),
      );
      const policy = launchPolicy([
        'drafts',
        'home',
        'device:',
        '',
        '',
        mode === 'device' ? 'device-openai' : '',
      ]);
      const localInference = {
        discoverModels: async () => ['small:1b'],
        streamChat: async ({ messages, onText }) => {
          if (messages.at(-1).content === 'Interrupt') {
            onText('Partial');
            return new Promise(() => {});
          }
          // Echo this turn's history so a cross-topic leak breaks the test.
          return messages
            .slice(1)
            .map((m) => m.content)
            .join(' / ');
        },
      };
      const home = await startHome(runtime, dir, {
        access: () => 'drafts',
        localInference,
        // Both transports echo only the provided context, without sockets.
        personalOpenAI: policy.personalOpenAI && {
          ...policy.personalOpenAI,
          client: localInference,
        },
      });
      process.on('message', async (packet) => {
        const answer = await home.chat(packet, (delta) => process.send(delta));
        process.send(answer);
      });
      process.send('ready');
    };
    let child;
    const stop = async () => {
      if (!child || child.exitCode !== null || child.signalCode !== null)
        return;
      const exited = once(child, 'exit');
      child.kill('SIGKILL');
      await exited;
    };
    t.after(async () => {
      await stop();
      fs.rmSync(dir, { recursive: true, force: true });
    });
    const launch = async (mode = 'local') => {
      child = spawn(
        process.execPath,
        [
          '--jitless',
          '-e',
          '(' + childSource.toString() + ')()',
          runtime,
          dir,
          mode,
        ],
        { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] },
      );
      const [ready] = await once(child, 'message');
      assert.equal(ready, 'ready');
    };
    const chat = async (packet) => {
      const result = once(child, 'message');
      child.send(packet);
      return (await result)[0];
    };
    await launch();
    await choose(chat);
    const one = (await chat(send)).topic;
    const two = (await chat({ ...send, name: 'Pond', prompt: 'Why blue?' }))
      .topic;
    assert.equal(one.name, 'Orchard');
    assert.equal(two.name, 'Pond');
    assert.deepEqual(
      await chat({ ...send, ...ref(one), prompt: 'Interrupt' }),
      { delta: 'Partial' },
    );
    await stop();
    await launch();
    for (const topic of [one, two]) {
      const recovered = await chat({ ...history, topicId: topic.id });
      assert.equal(recovered.topics.length, 2);
      assert.deepEqual(recovered.topic, topic);
    }
    const resume = { ...send, ...ref(one), prompt: 'When?' };
    assert.ok((await chat(resume)).error);
    await choose(chat);
    const more = await chat(resume);
    assert.deepEqual(more.topic.turns, [
      ...one.turns,
      'When?',
      [...one.turns, 'When?'].join(' / '),
    ]);
    await stop();
    await launch('device');
    assert.deepEqual(
      (await chat({ ...history, topicId: one.id })).topic,
      more.topic,
    );
    assert.deepEqual((await chat({ ...history, topicId: two.id })).topic, two);

    // On the shared screen recovery must never reconnect a project, carry
    // over permission to share a topic, or send the other topic's messages.
    const project = { provider: 'openai', confirm: true, confirmDevice: true };
    async function connectProject() {
      const result = await chat({
        ...project,
        op: 'models',
        apiKey: 'sk-proj-synthetic-restart-only',
      });
      assert.deepEqual(result.models, [model]);
      const connected = await chat({
        op: 'connect',
        provider: 'openai',
        model,
      });
      assert.ok(connected.cloud);
      assert.equal(connected.topic, null);
      assert.deepEqual(connected.topics.map((t) => t.name).sort(), [
        'Orchard',
        'Pond',
      ]);
      for (const item of connected.topics)
        assert.deepEqual(Object.keys(item).sort(), ['id', 'name', 'revision']);
      assert.deepEqual(
        (await chat({ ...history, topicId: one.id })).topic,
        more.topic,
      );
    }
    await connectProject();
    const continuation = {
      ...send,
      ...project,
      ...ref(two),
      shareHistory: true,
    };
    assert.deepEqual(await chat({ ...continuation, prompt: 'Interrupt' }), {
      delta: 'Partial',
    });
    await stop();
    await launch('device');
    assert.deepEqual((await chat({ ...history, topicId: two.id })).topic, two);
    assert.ok((await chat(continuation)).error);
    await connectProject();
    assert.ok((await chat({ ...continuation, shareHistory: false })).error);
    const continued = await chat(continuation);
    assert.deepEqual(continued.topic.turns, [
      ...two.turns,
      send.prompt,
      [...two.turns, send.prompt].join(' / '),
    ]);
    // Same owner, same model ID. Changing transport cannot carry consent.
    await chat({ op: 'off' });
    await choose(chat);
    const local = await chat({
      ...send,
      ...ref(continued.topic),
      prompt: 'Which season?',
    });
    assert.deepEqual(local.topic.turns, [
      ...continued.topic.turns,
      'Which season?',
      [...continued.topic.turns, 'Which season?'].join(' / '),
    ]);
    await chat({ op: 'off' });
    await connectProject();
    const next = { ...continuation, ...ref(local.topic) };
    assert.ok((await chat({ ...next, shareHistory: false })).error);
    assert.ok((await chat({ ...next, confirmDevice: false })).error);
    await stop();
    await launch('device');
    assert.deepEqual(
      (await chat({ ...history, topicId: two.id })).topic,
      local.topic,
    );
    assert.ok((await chat(next)).error);
    assert.deepEqual(
      (await chat({ ...history, topicId: one.id })).topic,
      more.topic,
    );
  },
);

test('local Gyro knows the effective Files permission without receiving the library', async (t) => {
  let ceiling = 'drafts';
  const { home, chat, mock } = await session(t, () => ceiling);
  await choose(chat);
  await irisNote(home, 'Secret lily');
  async function instructions() {
    const result = await chat({
      ...send,
      prompt: 'How can you help organize my work?',
    });
    assert.ifError(result.error);
    const { messages } = mock.streamChat.mock.calls.at(-1).arguments[0];
    assert.equal(messages[0].role, 'system');
    assert.doesNotMatch(
      JSON.stringify(messages),
      /Secret lily|no direct access to files or tools/i,
    );
    return messages[0].content;
  }
  const full = await instructions();
  assert.match(full, /Plan a change/);
  assert.match(full, /Create a note called "Ideas"/);
  assert.match(full, /confirm/i);
  ceiling = 'search';
  const search = await instructions();
  assert.match(search, /Search only/);
  assert.doesNotMatch(search, /Plan a change/);
  ceiling = 'drafts';
  const page = await home.request({ op: 'read' });
  const limited = await home.request({
    op: 'gyroAccess',
    id: page.rows[0].id,
    revision: page.revision,
    value: 'off',
  });
  assert.ifError(limited.error);
  const off = await instructions();
  assert.match(off, /Gyro in Library is Off/);
  assert.doesNotMatch(off, /Create a note|Plan a change/);
});

test('plain local capability questions use the live setting and persist as chat, never actions', async (t) => {
  let ceiling = 'drafts';
  const { home, chat, mock, restart } = await session(t, () => ceiling);
  await choose(chat);
  const chunks = [];
  const first = await chat(
    { ...send, prompt: 'What can you do with my files?' },
    (item) => chunks.push(item),
  );
  assert.match(first.topic.turns[1], /Plan a change/);
  assert.deepEqual(chunks, [{ delta: first.topic.turns[1] }]);
  ceiling = 'search';
  const second = await chat({
    ...send,
    ...ref(first.topic),
    prompt: 'Can you create a note?',
  });
  assert.match(second.topic.turns.at(-1), /Search only/);
  assert.equal(mock.streamChat.mock.callCount(), 0);
  assert.equal((await home.request({ op: 'read' })).rows.length, 1);
  await restart();
  assert.deepEqual((await chat(history)).topic.turns, second.topic.turns);
});
