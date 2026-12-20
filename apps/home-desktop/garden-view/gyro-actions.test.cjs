// Exercise the bundled Home owner and its real file journal. Only model
// discovery and inference are simulated, and each test owns its profile.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const runtime = process.env.HOME_RUNTIME;
const { startHome } = require(join(runtime, 'home.cjs'));
const provider = 'ollama',
  model = 'small:1b';
const secret = 'Private note contents';

async function session(t, personalOpenAI) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-actions-'));
  let home,
    access = 'drafts';
  const streamChat = t.mock.fn(async () => 'Trash "Sunrise"');
  const localInference = { discoverModels: async () => [model], streamChat };
  async function restart() {
    await home?.close();
    home = undefined;
    home = await startHome(runtime, dir, {
      access: () => access,
      localInference,
      personalOpenAI,
    });
  }
  t.after(async () => {
    await home?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await restart();
  const chat = (packet) => home.chat(packet);
  async function choose() {
    assert.deepEqual((await chat({ op: 'models', provider })).models, [model]);
    assert.equal(
      (await chat({ op: 'connect', provider, model })).connected,
      true,
    );
  }
  const read = () => home.request({ op: 'read' });
  async function saved() {
    const { revision } = await read();
    const { result } = await home.navigate({
      v: 1,
      id: 1,
      op: 'atlasSaved',
      revision,
    });
    return result;
  }
  async function request(op, value, item) {
    const { revision, rows } = await read();
    const result = await home.request({
      op,
      revision,
      id: item?.id ?? rows[0].id,
      value,
    });
    assert.ifError(result.error);
    return result;
  }
  const create = (title, garden = false, item) =>
    request(
      'create',
      { title, garden, description: garden ? '' : secret },
      item,
    );
  const find = async (title) =>
    (await read()).rows.find((row) => row.title === title);
  const propose = (text) => chat({ op: 'proposeAction', text });
  async function review(text, expected) {
    const before = await read();
    const result = await propose(text);
    assert.ifError(result.error);
    const { proposal } = result;
    assert.ok(proposal?.token, text);
    assert.equal(typeof proposal.token, 'string');
    assert.equal(result.fileChanged, undefined);
    for (const [key, value] of Object.entries(expected ?? {}))
      assert.equal(proposal[key], value, text);
    assert.equal((await read()).revision, before.revision);
    const wire = JSON.stringify(result);
    assert.ok(!wire.includes(secret));
    assert.ok(!wire.includes(before.revision));
    for (const row of before.rows) assert.ok(!wire.includes(row.id));
    return proposal.token;
  }
  const confirm = (token, extra) =>
    chat({ op: 'confirmAction', token, confirm: true, ...extra });
  async function apply(text, expected) {
    const token = await review(text, expected);
    const change = await confirm(token);
    assert.ifError(change.error);
    assert.equal(change.fileChanged, true);
    assert.ok((await confirm(token)).error);
    return read();
  }
  return {
    chat,
    streamChat,
    choose,
    restart,
    request,
    saved,
    create,
    read,
    find,
    propose,
    review,
    confirm,
    apply,
    setAccess: (value) => {
      access = value;
    },
  };
}

test('navigation requires a chosen model, stays local and cannot act on a generated reply', async (t) => {
  const s = await session(t);
  await s.create('Sunrise');
  assert.ok((await s.propose('Go home')).error);
  assert.ok((await s.propose('Trash Sunrise')).error);
  await s.choose();
  const before = await s.read();
  for (const target of [
    'home',
    'atlas',
    'settings',
    'apps',
    'files',
    'library',
    'migrate',
    'photos',
    'music',
    'films',
    'books',
    'calendar',
  ]) {
    const result = await s.propose(
      target === 'home' ? 'Go home' : 'Open ' + target,
    );
    assert.equal(result.destination, target);
    assert.equal(result.proposal, undefined);
  }
  assert.equal(s.streamChat.mock.callCount(), 0);
  assert.deepEqual(await s.chat({ op: 'history' }), {
    topics: [],
    topic: null,
  });
  const response = await s.chat({
    op: 'send',
    provider,
    model,
    name: 'Morning',
    prompt: 'What does the sign say?',
  });
  assert.equal(response.topic.turns.at(-1), 'Trash "Sunrise"');
  assert.equal(response.proposal, undefined);
  assert.equal(s.streamChat.mock.callCount(), 1);
  assert.equal((await s.read()).revision, before.revision);
  assert.equal((await s.find('Sunrise')).trashed, false);
});

test('confirmed drafts, rename, tag, move and restore use the same identities and Files undo', async (t) => {
  const s = await session(t);
  await s.choose();
  await s.apply('Make a folder called Outings', {
    action: 'newFolder',
    name: 'Outings',
  });
  const folder = await s.find('Outings');
  assert.equal(folder.garden, true);
  await s.apply('Create a note called Picnic: Bring apples.', {
    action: 'newNote',
    name: 'Picnic',
    value: 'Bring apples.',
  });
  const note = await s.find('Picnic');
  assert.equal(note.garden, false);
  assert.equal(note.description, 'Bring apples.');
  await s.apply('Rename Picnic to Lunch plan', {
    action: 'rename',
    name: 'Picnic',
    value: 'Lunch plan',
  });
  assert.equal((await s.find('Lunch plan')).id, note.id);
  await s.request('syncTags', { labels: ['manual'] }, note);
  await s.apply('Tag "Lunch plan" with #Summer', {
    action: 'tag',
    name: 'Lunch plan',
    value: 'summer',
  });
  assert.deepEqual((await s.find('Lunch plan')).tags.sort(), [
    'manual',
    'summer',
  ]);
  const moved = await s.apply('Move "Lunch plan" to Outings', {
    action: 'move',
    name: 'Lunch plan',
    value: 'Outings',
  });
  assert.equal(
    moved.rows[moved.rows.find((r) => r.id === note.id).parent].id,
    folder.id,
  );
  assert.ok(moved.canUndo);
  await s.request('undo');
  assert.equal((await s.find('Lunch plan')).parent, note.parent);
  await s.request('redo');
  await s.apply('Move "Lunch plan" to Trash', {
    action: 'trash',
    name: 'Lunch plan',
  });
  assert.ok((await s.find('Lunch plan')).trashed);
  assert.ok((await s.propose('Rename "Lunch plan" to Hidden')).error);
  await s.apply('Restore "Lunch plan" from Trash', {
    action: 'restore',
    name: 'Lunch plan',
  });
  assert.equal((await s.find('Lunch plan')).trashed, false);
  await s.request('undo');
  assert.ok((await s.find('Lunch plan')).trashed);
  await s.request('redo');
  assert.equal(s.streamChat.mock.callCount(), 0);
  assert.deepEqual(await s.chat({ op: 'history' }), {
    topics: [],
    topic: null,
  });
  await s.restart();
  const saved = await s.find('Lunch plan');
  assert.equal(saved.id, note.id);
  assert.equal(saved.description, 'Bring apples.');
  assert.equal(saved.trashed, false);
  assert.equal((await s.read()).rows[saved.parent].id, folder.id);
  assert.deepEqual(saved.tags.sort(), ['manual', 'summer']);
});

test('ambiguous, partial, managed, hidden and missing titles cannot authorize a change', async (t) => {
  const s = await session(t);
  await s.choose();
  await s.create('Twin');
  await s.create('Twin');
  await s.create('Trips', true);
  await s.create('Trips', true);
  await s.create('Sunrise');
  await s.create('Hidden folder', true);
  const folder = await s.find('Hidden folder');
  await s.create('Dawn', false, folder);
  await s.request('trash', undefined, folder);
  const before = await s.read();
  for (const text of [
    'Trash Twin',
    'Rename Twin to Trees',
    'Move Sunrise to Trips',
    'Trash Sun',
    'Trash Missing',
    'Rename Library to Another',
    'Trash Library',
    'Restore Sunrise',
    'Tag Dawn with #sun',
    'Move Sunrise to Twin',
  ]) {
    const result = await s.propose(text);
    assert.ok(result.error, text);
    assert.equal(result.proposal, undefined);
    assert.ok(!JSON.stringify(result).includes(secret));
  }
  for (const text of [
    'Delete Sunrise permanently',
    'Trash Sunrise and rename Twin',
    'Open Files then trash Sunrise',
  ]) {
    const result = await s.propose(text);
    assert.equal(result.proposal, undefined);
    assert.equal(result.destination, undefined);
  }
  assert.equal((await s.read()).revision, before.revision);
  assert.equal(s.streamChat.mock.callCount(), 0);
});

test('confirmation requires a matching one-use token, current Files revision and uninterrupted consent', async (t) => {
  const s = await session(t);
  await s.create('Sunrise');
  await s.choose();
  const note = await s.find('Sunrise');
  const review = () => s.review('Trash Sunrise');
  for (const extra of [
    { confirm: false },
    { token: note.id },
    { token: undefined },
  ]) {
    const token = await review();
    assert.ok((await s.confirm(token, extra)).error);
    assert.ok((await s.confirm(token)).error);
  }
  const unrelated = await review();
  await s.create('Another note');
  assert.ok((await s.confirm(unrelated)).error);
  const stale = await review();
  await s.request('rename', { title: 'Daybreak' }, note);
  assert.ok((await s.confirm(stale)).error);
  assert.equal((await s.find('Daybreak')).trashed, false);
  await s.request('undo');
  for (const op of ['history', 'cancel', 'off']) {
    const token = await review();
    await s.chat({ op });
    if (op === 'off') await s.choose();
    assert.ok((await s.confirm(token)).error, op);
  }
  const old = await review();
  const current = await s.review('Rename Sunrise to Dawn');
  assert.notEqual(current, old);
  assert.ok((await s.confirm(old)).error);
  assert.ok((await s.confirm(current)).error);
  const expired = await review();
  const later = performance.now() + 61000;
  const clock = t.mock.method(performance, 'now', () => later);
  try {
    assert.ok((await s.confirm(expired)).error);
  } finally {
    clock.mock.restore();
  }
  const lost = await review();
  await s.restart();
  await s.choose();
  assert.ok((await s.confirm(lost)).error);
  assert.equal((await s.find('Sunrise')).trashed, false);
  assert.equal(s.streamChat.mock.callCount(), 0);
});

test('permission loss at either step prevents the change, even if access returns', async (t) => {
  const s = await session(t);
  await s.create('Sunrise');
  await s.choose();
  const before = await s.read();
  for (const denied of ['search', 'off']) {
    const token = await s.review('Trash Sunrise');
    s.setAccess(denied);
    assert.ok((await s.confirm(token)).error);
    s.setAccess('drafts');
    assert.ok((await s.confirm(token)).error);
    s.setAccess(denied);
    assert.ok((await s.propose('Trash Sunrise')).error);
    if (denied === 'off') assert.ok((await s.propose('Go home')).error);
    s.setAccess('drafts');
  }
  assert.equal((await s.read()).revision, before.revision);
  assert.equal((await s.find('Sunrise')).trashed, false);
  assert.equal(s.streamChat.mock.callCount(), 0);
});

test('a copy has independent content and identity with undo in Files', async (t) => {
  const s = await session(t);
  await s.choose();
  await s.create('Sunrise');
  await s.create('Outings', true);
  const note = await s.find('Sunrise');
  const dest = await s.find('Outings');
  await s.create('Walks', true, dest);
  for (const text of [
    'Duplicate Outings to Walks',
    'Copy Outings to Sunrise',
    'Copy Library to Outings',
  ])
    assert.ok((await s.propose(text)).error, text);

  const page = await s.apply('Copy Sunrise into folder Outings', {
    action: 'duplicate',
    name: 'Sunrise',
    value: 'Outings',
    destinationParent: 'Library',
  });
  const copy = await s.find('Sunrise copy');
  assert.notEqual(copy.id, note.id);
  assert.equal(copy.description, secret);
  assert.equal(page.rows[copy.parent].id, dest.id);
  await s.request('undo');
  assert.ok((await s.find('Sunrise copy')).trashed);
  assert.equal((await s.find('Sunrise')).trashed, false);
  await s.request('redo');
  await s.apply('Edit note "Sunrise copy": Orange sky.', {
    action: 'editNote',
    name: 'Sunrise copy',
    value: 'Orange sky.',
  });
  await s.restart();
  assert.equal((await s.find('Sunrise')).description, secret);
  const saved = await s.find('Sunrise copy');
  assert.equal(saved.id, copy.id);
  assert.equal(saved.description, 'Orange sky.');
  assert.equal(s.streamChat.mock.callCount(), 0);
});

test('note replacements show new text, retain manual edits on stale confirmation and reject other file types', async (t) => {
  const s = await session(t);
  await s.choose();
  await s.create('Packing');
  await s.create('Outings', true);
  const source = fs.mkdtempSync(join(tmpdir(), 'gyro-action-upload-'));
  t.after(() => fs.rmSync(source, { recursive: true, force: true }));
  const filename = join(source, 'Checklist.txt');
  fs.writeFileSync(filename, secret);
  await s.request('inspect', {
    urls: [require('node:url').pathToFileURL(filename).href],
    folder: false,
  });
  await s.request('migrate');
  assert.ok(await s.find('Checklist.txt'));
  for (const name of ['Checklist.txt', 'Outings']) {
    const result = await s.propose('Edit note ' + name + ': New text');
    assert.ok(result.error);
    assert.equal(result.proposal, undefined);
  }
  const note = await s.find('Packing');
  const stale = await s.review('Edit note Packing: Bring pears.', {
    action: 'editNote',
    name: 'Packing',
    value: 'Bring pears.',
  });
  assert.equal((await s.find('Packing')).description, secret);
  await s.request('edit', 'Manual changes', note);
  assert.ok((await s.confirm(stale)).error);
  assert.equal((await s.find('Packing')).description, 'Manual changes');
  await s.apply('Replace the contents of note Packing with “Bring pears.”', {
    action: 'editNote',
    name: 'Packing',
    value: 'Bring pears.',
  });
  assert.equal((await s.find('Packing')).description, 'Bring pears.');
  await s.request('undo');
  assert.equal((await s.find('Packing')).description, 'Manual changes');
  assert.equal(fs.readFileSync(filename, 'utf8'), secret);
  assert.equal(s.streamChat.mock.callCount(), 0);
});

test('star and unstar cannot toggle an already matching item or reverse a manual change', async (t) => {
  const s = await session(t);
  await s.choose();
  await s.create('Sunrise');
  const note = await s.find('Sunrise');
  assert.ok((await s.propose('Unstar Sunrise')).error);
  const token = await s.review('Star Sunrise');
  await s.request('star', undefined, note);
  assert.ok((await s.confirm(token)).error);
  assert.equal((await s.find('Sunrise')).star, true);
  assert.ok((await s.propose('Star Sunrise')).error);
  await s.apply('Unstar Sunrise', { action: 'unstar', name: 'Sunrise' });
  assert.ok(!(await s.find('Sunrise')).star);
  await s.request('undo');
  assert.equal((await s.find('Sunrise')).star, true);
  await s.request('redo');
  await s.apply('Star Sunrise', { action: 'star', name: 'Sunrise' });
  await s.restart();
  assert.equal((await s.find('Sunrise')).star, true);
  assert.equal(s.streamChat.mock.callCount(), 0);
});

test('a cloud model selection keeps local commands and the reviewed replacement entirely on Home', async (t) => {
  const client = {
    discoverModels: t.mock.fn(async () => ['gpt-test']),
    streamChat: t.mock.fn(async () => {
      throw Error('Private content sent to inference');
    }),
  };
  const s = await session(t, { client });
  await s.create('Packing');
  await s.create('Untouched');
  const other = await s.find('Untouched');
  const provider = 'openai';
  assert.deepEqual(
    (
      await s.chat({
        op: 'models',
        provider,
        confirm: true,
        apiKey: 'sk-test-ONLY-fixture-key',
      })
    ).models,
    ['gpt-test'],
  );
  assert.ok((await s.propose('Edit note Packing: Local text.')).error);
  assert.ok(
    (await s.chat({ op: 'connect', provider, model: 'gpt-test' })).cloud,
  );
  assert.equal((await s.propose('Go home')).destination, 'home');
  assert.deepEqual(await s.propose('Show Packing in Atlas'), {
    destination: 'atlas',
    focusId: (await s.find('Packing')).id,
  });
  const expected = {
    action: 'editNote',
    name: 'Packing',
    value: 'Local text.',
  };
  const token = await s.review('Edit note Packing: Local text.', expected);
  // Untrusted confirmation fields cannot replace the owner's reviewed command.
  const result = await s.confirm(token, {
    id: other.id,
    action: 'trash',
    name: other.title,
    value: 'Changed',
    text: 'Trash Untouched',
  });
  assert.equal(result.fileChanged, true);
  assert.equal((await s.find('Packing')).description, expected.value);
  assert.equal((await s.find('Untouched')).description, secret);
  assert.equal((await s.find('Untouched')).trashed, false);
  assert.equal(client.discoverModels.mock.callCount(), 1);
  assert.equal(client.streamChat.mock.callCount(), 0);
  assert.equal(s.streamChat.mock.callCount(), 0);
  assert.deepEqual(await s.chat({ op: 'history' }), {
    topics: [],
    topic: null,
  });
});

test('untag previews one label, rejects a stale review and keeps unrelated labels in order across undo and restart', async (t) => {
  const s = await session(t);
  await s.choose();
  await s.create('Lunch plan');
  const item = await s.find('Lunch plan');
  const labels = ['private-before', 'summer', 'summer-trip', 'private-after'];
  await s.request('syncTags', { labels }, item);
  const tags = async () => (await s.find(item.title)).tags;
  const text = 'Remove tag #Summer from "Lunch plan"';
  const expected = {
    action: 'untag',
    name: item.title,
    value: 'summer',
    folder: 'Library',
  };
  assert.ok((await s.propose('Untag "Lunch plan" #missing')).error);
  const preview = await s.propose(text);
  assert.ifError(preview.error);
  assert.equal(preview.proposal.value, 'summer');
  assert.doesNotMatch(
    JSON.stringify(preview),
    /private-before|private-after|summer-trip/,
  );
  assert.deepEqual(await tags(), labels);
  const updated = [...labels, 'hand-added'];
  await s.request('syncTags', { labels: updated }, item);
  assert.ok((await s.confirm(preview.proposal.token)).error);
  assert.deepEqual(await tags(), updated);
  await s.apply(text, expected);
  const kept = ['private-before', 'summer-trip', 'private-after', 'hand-added'];
  assert.deepEqual(await tags(), kept);
  assert.ok((await s.propose(text)).error);
  await s.request('undo');
  assert.deepEqual(await tags(), updated);
  await s.request('redo');
  await s.restart();
  assert.deepEqual(await tags(), kept);
  assert.equal(s.streamChat.mock.callCount(), 0);
});

test('removing the last label leaves the item intact and can be undone', async (t) => {
  const s = await session(t);
  await s.choose();
  await s.create('Orchard');
  const note = await s.find('Orchard');
  await s.request('syncTags', { labels: ['apples'] }, note);
  await s.apply('Untag Orchard #apples', {
    action: 'untag',
    name: note.title,
    value: 'apples',
  });
  const unchanged = await s.find(note.title);
  assert.equal(unchanged.id, note.id);
  assert.equal(unchanged.description, note.description);
  assert.equal(unchanged.trashed, false);
  assert.deepEqual(unchanged.tags ?? [], []);
  await s.request('undo');
  assert.deepEqual((await s.find(note.title)).tags, ['apples']);
  assert.equal(s.streamChat.mock.callCount(), 0);
});

test('search-only Atlas lookup returns one current focus without a saved visit, write or chat history', async (t) => {
  const s = await session(t);
  await s.create('Outings', true);
  const folder = await s.find('Outings');
  await s.create('Road to Rome', false, folder);
  const note = await s.find('Road to Rome');
  const text = 'Show “Road to Rome” in Atlas';
  assert.ok((await s.propose(text)).error);
  await s.choose();
  await s.request('gyroAccess', 'search');
  const before = await s.read();
  const saved = await s.saved();
  assert.equal(saved.total, 0);
  assert.deepEqual(await s.propose(text), {
    destination: 'atlas',
    focusId: note.id,
  });
  assert.deepEqual(await s.propose('Locate Outings in Atlas'), {
    destination: 'atlas',
    focusId: folder.id,
  });
  assert.deepEqual(
    await s.chat({ op: 'proposeAction', text, focusId: folder.id }),
    { destination: 'atlas', focusId: note.id },
  );
  assert.ok((await s.propose('Trash "Road to Rome"')).error);
  assert.deepEqual(await s.saved(), saved);
  assert.equal((await s.read()).revision, before.revision);
  await s.restart();
  s.setAccess('search');
  await s.choose();
  assert.deepEqual(await s.propose(text), {
    destination: 'atlas',
    focusId: note.id,
  });
  assert.equal((await s.saved()).total, 0);
  assert.deepEqual(await s.chat({ op: 'history' }), {
    topics: [],
    topic: null,
  });
  const pending = s.propose(text);
  s.setAccess('off');
  const revoked = await pending;
  assert.ok(revoked.error);
  assert.equal(revoked.focusId, undefined);
  s.setAccess('search');
  await s.request('gyroAccess', 'off');
  assert.ok((await s.propose(text)).error);
  assert.equal(s.streamChat.mock.callCount(), 0);
});

test('Atlas exact lookup refuses ambiguity, partial titles, revoked names and trashed ancestors', async (t) => {
  const s = await session(t);
  await s.choose();
  await s.create('Outings', true);
  const folder = await s.find('Outings');
  await s.create('Dawn', false, folder);
  await s.create('Twin');
  await s.create('Twin', false, folder);
  const note = await s.find('Dawn');
  async function denied(name) {
    const result = await s.propose('Locate "' + name + '" in Atlas');
    assert.ok(result.error, name);
    assert.equal(result.focusId, undefined);
    assert.equal(result.destination, undefined);
    assert.ok(!JSON.stringify(result).includes(secret));
  }
  for (const name of ['Twin', 'Daw', 'Missing', 'Settings', 'Files'])
    await denied(name);
  await s.request('rename', { title: 'Sunrise' }, note);
  await denied('Dawn');
  assert.deepEqual(await s.propose('Show Sunrise in Atlas'), {
    destination: 'atlas',
    focusId: note.id,
  });
  await s.request('trash', undefined, folder);
  await denied('Sunrise');
  await denied('Outings');
  await s.request('undo');
  await s.request('trash', undefined, note);
  await denied('Sunrise');
  assert.equal(s.streamChat.mock.callCount(), 0);
});
