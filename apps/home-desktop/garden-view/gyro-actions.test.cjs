// Exercise the bundled Home owner and its real file journal. Only model
// discovery and inference are simulated, and each test owns its profile.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const runtime = process.env.HOME_RUNTIME;
const { startHome } = require(join(runtime, 'home.cjs'));
const provider = 'ollama',
  model = 'small:1b';
const secret = 'Private note contents';
const verifiedChange = { fileChanged: true, checkedCount: 1 };
const verifiedUndo = { ...verifiedChange, undone: true };

async function session(t, personalOpenAI) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-actions-'));
  let home,
    access = 'drafts';
  const streamChat = t.mock.fn(async () => 'Trash "Sunrise"');
  const localInference = { discoverModels: async () => [model], streamChat };
  async function restart(whenClosed) {
    await home?.close();
    home = undefined;
    if (whenClosed) whenClosed(join(dir, 'files.db'));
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
  const chat = (packet, emit) => home.chat(packet, emit);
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
    assert.deepEqual(change, verifiedChange);
    assert.ok((await confirm(token)).error);
    return read();
  }
  return {
    chat,
    map: (query, secondPane) =>
      home
        .navigate({
          op: 'map',
          v: 1,
          id: 1,
          query,
          secondPane,
          windowed: true,
          firstRows: true,
        })
        .then((r) => r.result.hits),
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
    'games',
  ]) {
    const result = await s.propose(
      target === 'home' ? 'Go home' : 'Open ' + target,
    );
    assert.equal(result.destination, target);
    assert.equal(result.proposal, undefined);
  }
  assert.equal((await s.propose('Open GOG')).destination, 'games');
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
  // Neither a matching cloud selection nor a forged local selection can
  // route an assisted Files request through this personal connection.
  assert.ok(
    (await s.chat({ ...assistPacket, provider, model: 'gpt-test' })).error,
  );
  assert.ok((await s.chat(assistPacket)).error);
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
  assert.deepEqual(result, verifiedChange);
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

test('Atlas exact lookup asks about distinct folders and refuses partial, revoked and hidden titles', async (t) => {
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
  for (const name of ['Daw', 'Missing', 'Settings', 'Files'])
    await denied(name);
  s.setAccess('search');
  const before = await s.read();
  const twin = childOf(before, 'Twin', 'Outings');
  const choice = checkChoice(
    await s.propose('Locate Twin in Atlas'),
    before,
    'source',
    'Twin',
    ['Library', 'Outings'],
  );
  assert.deepEqual(await selectFolder(s, choice, 'Outings'), {
    destination: 'atlas',
    focusId: twin.id,
  });
  refused(await selectFolder(s, choice, 'Outings'));
  assert.equal((await s.read()).revision, before.revision);
  assert.equal((await s.saved()).total, 0);
  s.setAccess('drafts');
  await s.request('rename', { title: 'Sunrise' }, note);
  await denied('Dawn');
  assert.deepEqual(await s.propose('Show Sunrise in Atlas'), {
    destination: 'atlas',
    focusId: note.id,
  });
  await s.request('trash', undefined, folder);
  await denied('Sunrise');
  await denied('Outings');
  // Hidden descendants must not appear as alternatives.
  assert.deepEqual(await s.propose('Locate Twin in Atlas'), {
    destination: 'atlas',
    focusId: childOf(before, 'Twin', 'Library').id,
  });
  await s.request('undo');
  await s.request('trash', undefined, note);
  await denied('Sunrise');
  assert.equal(s.streamChat.mock.callCount(), 0);
});

// An approved change can be reversed once, without exposing the Files
// journal or copying either version of the Note into the Undo proposal.
async function gyroEdit(s, value = 'Changed by Gyro') {
  const token = await s.review('Edit note Orchard: ' + JSON.stringify(value), {
    action: 'editNote',
    name: 'Orchard',
    value,
  });
  assert.deepEqual(await s.confirm(token), verifiedChange);
}

async function reviewUndo(s, text = 'Undo') {
  const before = await s.read();
  const result = await s.propose(text);
  assert.ifError(result.error);
  const { token, garden, ...review } = result.proposal;
  assert.ok(typeof token === 'string' && token.length > 0);
  if (garden !== undefined) assert.equal(garden, false);
  assert.deepEqual(review, {
    action: 'undo',
    previous: 'editNote',
    name: 'Orchard',
    folder: 'Library',
  });
  assert.equal(result.fileChanged, undefined);
  assert.equal((await s.read()).revision, before.revision);
  return token;
}

async function noUndo(s) {
  const before = await s.read();
  const denied = await s.propose('Undo last Gyro change');
  assert.ok(denied.error);
  assert.equal(denied.proposal, undefined);
  assert.equal((await s.read()).revision, before.revision);
}

test('Gyro verifies a single created item or copy and reverses only that identity', async (t) => {
  const s = await session(t);
  await s.choose();
  await s.create('Iris');
  await s.create('Pond', true);
  const source = await s.find('Iris');
  for (const [action, text, name, title, parent] of [
    [
      'newFolder',
      'Create a folder called Garden',
      'Garden',
      'Garden',
      'Library',
    ],
    [
      'newNote',
      'Create a note called Rose: New petals.',
      'Rose',
      'Rose',
      'Library',
    ],
    ['duplicate', 'Copy Iris to Pond', 'Iris', 'Iris copy', 'Pond'],
  ]) {
    const changed = await s.apply(text, { action, name });
    const created = childOf(changed, title, parent);
    assert.notEqual(created.id, source.id);
    assert.equal(created.trashed, false);
    assert.equal(created.garden, action === 'newFolder');
    if (action === 'newNote') assert.equal(created.description, 'New petals.');
    if (action === 'duplicate') assert.equal(created.description, secret);
    const token = await s.review('Undo', {
      action: 'undo',
      previous: action,
      name,
    });
    assert.deepEqual(await s.confirm(token), verifiedUndo, action);
    assert.equal(
      (await s.read()).rows.find((row) => row.id === created.id).trashed,
      true,
    );
    assert.equal((await s.find('Iris')).id, source.id);
    assert.equal((await s.find('Iris')).trashed, false);
    await noUndo(s);
  }
  assert.equal(s.streamChat.mock.callCount(), 0);
});

test('each single Gyro edit and Undo verifies the same item and restores its prior state', async (t) => {
  const s = await session(t);
  await s.choose();
  await s.create('Iris');
  await s.create('Pond', true);
  const note = await s.find('Iris');
  const pond = await s.find('Pond');
  await s.request('syncTags', { labels: ['manual', 'summer'] }, note);
  function state({ rows }) {
    const row = rows.find((row) => row.id === note.id);
    return {
      title: row.title,
      parent: rows[row.parent].id,
      description: row.description,
      tags: row.tags,
      star: !!row.star,
      trashed: row.trashed,
    };
  }
  async function check(action, text, effect) {
    const before = state(await s.read());
    const after = await s.apply(text, { action, name: note.title });
    assert.deepEqual(state(after), { ...before, ...effect }, action);
    const token = await s.review('Undo', {
      action: 'undo',
      previous: action,
      name: note.title,
    });
    assert.deepEqual(await s.confirm(token), verifiedUndo, action);
    assert.deepEqual(state(await s.read()), before, action);
    await noUndo(s);
  }
  await check('rename', 'Rename Iris to Tulip', { title: 'Tulip' });
  await check('editNote', 'Edit note Iris: New petals.', {
    description: 'New petals.',
  });
  await check('tag', 'Tag Iris with #pink', {
    tags: ['manual', 'summer', 'pink'],
  });
  await check('untag', 'Untag Iris #summer', { tags: ['manual'] });
  await check('star', 'Star Iris', { star: true });
  await s.request('star', undefined, note);
  await check('unstar', 'Unstar Iris', { star: false });
  await check('move', 'Move Iris to Pond', { parent: pond.id });
  await check('trash', 'Trash Iris', { trashed: true });
  await s.request('trash', undefined, note);
  await check('restore', 'Restore Iris from Trash', { trashed: false });
  assert.equal(s.streamChat.mock.callCount(), 0);
});

test('a reviewed Undo reverses one direct Gyro edit without reaching earlier Files or Gyro changes', async (t) => {
  const s = await session(t);
  await s.choose();
  await s.create('Orchard');
  assert.ok((await s.read()).canUndo);
  await noUndo(s);
  await gyroEdit(s, 'First edit');
  await gyroEdit(s, 'Second edit');
  const token = await reviewUndo(s, 'Undo last Gyro change');
  assert.equal((await s.find('Orchard')).description, 'Second edit');
  assert.deepEqual(await s.confirm(token), verifiedUndo);
  assert.equal((await s.find('Orchard')).description, 'First edit');
  assert.ok((await s.confirm(token)).error);
  assert.ok((await s.read()).canUndo);
  await noUndo(s);
  assert.equal((await s.find('Orchard')).description, 'First edit');
  assert.equal(s.streamChat.mock.callCount(), 0);
  assert.deepEqual(await s.chat({ op: 'history' }), {
    topics: [],
    topic: null,
  });
});

test('manual Files changes invalidate the Undo proposal even if the manual change is itself undone', async (t) => {
  const s = await session(t);
  await s.choose();
  await s.create('Orchard');
  await gyroEdit(s);
  const token = await reviewUndo(s, 'Undo that');
  await s.create('Another note');
  assert.ok((await s.confirm(token)).error);
  await noUndo(s);
  assert.equal((await s.find('Another note')).trashed, false);
  await s.request('undo');
  await noUndo(s);
  assert.equal((await s.find('Orchard')).description, 'Changed by Gyro');
});

test('cancelled, unconfirmed or replaced Undo tokens cannot reverse a newer edit', async (t) => {
  const s = await session(t);
  await s.choose();
  await s.create('Orchard');
  await gyroEdit(s);
  const cancelled = await reviewUndo(s, 'Undo last change');
  await s.chat({ op: 'cancel' });
  assert.ok((await s.confirm(cancelled)).error);
  assert.equal((await s.find('Orchard')).description, 'Changed by Gyro');
  await gyroEdit(s, 'Second edit');
  const declined = await reviewUndo(s);
  assert.ok((await s.confirm(declined, { confirm: false })).error);
  assert.ok((await s.confirm(declined)).error);
  await gyroEdit(s, 'Third edit');
  const stale = await reviewUndo(s);
  await gyroEdit(s, 'Fourth edit');
  const current = await reviewUndo(s);
  assert.notEqual(stale, current);
  assert.ok((await s.confirm(stale)).error);
  assert.equal((await s.find('Orchard')).description, 'Fourth edit');
});

test('Undo requires current draft permission and stays inside one connected Home session', async (t) => {
  const s = await session(t);
  await s.choose();
  await s.create('Orchard');
  for (const access of ['search', 'off']) {
    await gyroEdit(s, 'Edited before ' + access);
    const token = await reviewUndo(s);
    s.setAccess(access);
    assert.ok((await s.confirm(token)).error);
    await noUndo(s);
    s.setAccess('drafts');
    assert.ok((await s.confirm(token)).error);
    assert.equal(
      (await s.find('Orchard')).description,
      'Edited before ' + access,
    );
  }
  for (const mode of ['disconnect', 'restart', 'reconnect']) {
    await gyroEdit(s, 'Edited before ' + mode);
    const token = await reviewUndo(s);
    if (mode === 'disconnect') await s.chat({ op: 'off' });
    if (mode === 'restart') await s.restart();
    if (mode === 'reconnect') {
      assert.equal(
        (await s.chat({ op: 'connect', provider, model })).connected,
        true,
      );
    } else await s.choose();
    await noUndo(s);
    assert.ok((await s.confirm(token)).error);
    assert.equal(
      (await s.find('Orchard')).description,
      'Edited before ' + mode,
    );
  }
  assert.equal(s.streamChat.mock.callCount(), 0);
});

const assistPacket = {
  op: 'assistAction',
  provider,
  model,
  confirm: true,
  text: 'Could you put Iris inside Pond for me?',
};
const moveIntent = { action: 'move', name: 'Iris', value: 'Pond' };
const moveReply = JSON.stringify(moveIntent);

async function assistSession(t) {
  const s = await session(t);
  await s.create('Iris');
  await s.create('Pond', true);
  await s.choose();
  s.streamChat.mock.mockImplementation(async ({ onText }) => {
    onText(moveReply.slice(0, 12));
    onText(moveReply.slice(12));
    return moveReply;
  });
  return s;
}

test('one approved local request yields a private suggestion, separate move confirmation and one Gyro Undo', async (t) => {
  const s = await assistSession(t);
  await s.create('Unrelated private title');
  const before = await s.read();
  const note = await s.find('Iris');
  const pond = await s.find('Pond');
  const emitted = [];
  const reply = await s.chat(assistPacket, (chunk) => emitted.push(chunk));
  assert.ifError(reply.error);
  const { token } = reply.proposal;
  assert.ok(token);
  assert.deepEqual(reply, {
    proposal: {
      ...moveIntent,
      token,
      assisted: true,
      folder: 'Library',
      garden: false,
      destinationParent: 'Library',
    },
  });
  assert.deepEqual(emitted, []);
  assert.equal((await s.read()).revision, before.revision);
  assert.equal((await s.find('Iris')).parent, note.parent);
  const [input] = s.streamChat.mock.calls[0].arguments;
  assert.equal(input.provider, provider);
  assert.equal(input.model, model);
  assert.equal(input.messages[0].role, 'system');
  assert.deepEqual(input.messages.slice(1), [
    { role: 'user', content: assistPacket.text },
  ]);
  const sent = JSON.stringify(input.messages);
  assert.ok(!sent.includes(secret));
  for (const row of before.rows) assert.ok(!sent.includes(row.id));
  assert.doesNotMatch(sent, /Unrelated private title/);
  const change = await s.confirm(token);
  assert.ifError(change.error);
  assert.deepEqual(change, verifiedChange);
  const moved = await s.read();
  assert.equal(
    moved.rows[moved.rows.find((r) => r.id === note.id).parent].id,
    pond.id,
  );
  assert.ok((await s.confirm(token)).error);
  const undo = await s.review('Undo that', {
    action: 'undo',
    previous: 'move',
    name: 'Iris',
    value: 'Pond',
  });
  assert.deepEqual(await s.confirm(undo), verifiedUndo);
  assert.equal((await s.find('Iris')).parent, note.parent);
  await noUndo(s);
  assert.equal(s.streamChat.mock.callCount(), 1);
  assert.deepEqual(await s.chat({ op: 'history' }), {
    topics: [],
    topic: null,
  });
});

test('assistance requires a connected local model, exact selection, explicit consent and draft permission before inference', async (t) => {
  const s = await session(t);
  assert.ok((await s.chat(assistPacket)).error);
  await s.choose();
  for (const fields of [
    { confirm: false },
    { confirm: undefined },
    { provider: 'lmstudio' },
    { provider: 'openai' },
    { model: 'other' },
  ])
    assert.ok((await s.chat({ ...assistPacket, ...fields })).error);
  await s.request('gyroAccess', 'search');
  assert.ok((await s.chat(assistPacket)).error);
  await s.request('gyroAccess', 'off');
  assert.ok((await s.chat(assistPacket)).error);
  assert.equal(s.streamChat.mock.callCount(), 0);
});

test(
  'assistance rechecks Files while generating and again before committing the reviewed action',
  { timeout: 10000 },
  async (t) => {
    const s = await assistSession(t);
    const note = await s.find('Iris');
    s.streamChat.mock.mockImplementationOnce(async () => {
      await s.create('Concurrent change');
      return moveReply;
    });
    const changed = await s.chat(assistPacket);
    assert.ok(await s.find('Concurrent change'));
    assert.ok(changed.error);
    assert.equal(changed.proposal, undefined);
    s.streamChat.mock.mockImplementationOnce(async () => {
      s.setAccess('search');
      return moveReply;
    });
    const denied = await s.chat(assistPacket);
    assert.ok(denied.error);
    assert.equal(denied.proposal, undefined);
    s.setAccess('drafts');
    const stale = await s.chat(assistPacket);
    assert.ok(stale.proposal.assisted);
    await s.request('syncTags', { labels: ['manual'] }, note);
    assert.ok((await s.confirm(stale.proposal.token)).error);
    const current = await s.chat(assistPacket);
    assert.ok(current.proposal.assisted);
    s.setAccess('search');
    assert.ok((await s.confirm(current.proposal.token)).error);
    s.setAccess('drafts');
    assert.ok((await s.confirm(current.proposal.token)).error);
    const unchanged = await s.find('Iris');
    assert.equal(unchanged.parent, note.parent);
    assert.deepEqual(unchanged.tags, ['manual']);
    assert.equal(s.streamChat.mock.callCount(), 4);
  },
);

test('invalid generated output stays private and cannot reuse an earlier assisted approval', async (t) => {
  const s = await assistSession(t);
  const before = await s.read();
  const { proposal } = await s.chat(assistPacket);
  const emitted = [];
  const raw = 'PRIVATE-RAW-MODEL-TEXT';
  for (const answer of [
    raw,
    JSON.stringify({ ...moveIntent, name: 'Pond', value: 'Iris' }),
    JSON.stringify({ ...moveIntent, extra: raw }),
  ]) {
    s.streamChat.mock.mockImplementationOnce(async ({ onText }) => {
      onText(raw);
      return answer;
    });
    const result = await s.chat(assistPacket, (chunk) => emitted.push(chunk));
    assert.ok(result.error);
    assert.equal(result.proposal, undefined);
    assert.ok(!JSON.stringify(result).includes(raw));
  }
  assert.ok((await s.confirm(proposal.token)).error);
  assert.deepEqual(emitted, []);
  assert.equal((await s.read()).revision, before.revision);
  assert.deepEqual(await s.chat({ op: 'history' }), {
    topics: [],
    topic: null,
  });
});

test(
  'cancelling an assisted request discards late model output and leaves no transcript or proposal',
  { timeout: 10000 },
  async (t) => {
    const s = await assistSession(t);
    const before = await s.read();
    const started = Promise.withResolvers();
    const release = Promise.withResolvers();
    t.signal.addEventListener('abort', release.resolve, { once: true });
    s.streamChat.mock.mockImplementationOnce(async ({ signal, onText }) => {
      started.resolve(signal);
      await release.promise;
      onText(moveReply);
      return moveReply;
    });
    const emitted = [];
    const pending = s.chat({ ...assistPacket, id: 47 }, (part) =>
      emitted.push(part),
    );
    const signal = await started.promise;
    await s.chat({ op: 'cancel', target: 47 });
    release.resolve();
    const result = await pending;
    assert.ok(signal.aborted);
    assert.ok(result.error);
    assert.equal(result.proposal, undefined);
    assert.deepEqual(emitted, []);
    assert.equal((await s.read()).revision, before.revision);
    assert.deepEqual(await s.chat({ op: 'history' }), {
      topics: [],
      topic: null,
    });
  },
);

// Options expose human-readable context only. Use the returned order, never
// assume which identically named item the owner will present first.
function childOf({ rows }, title, folder) {
  const results = rows.filter(
    (row) => row.title === title && rows[row.parent]?.title === folder,
  );
  assert.equal(results.length, 1);
  return results[0];
}
function checkChoice(reply, state, role, title, parents, garden = false) {
  assert.ifError(reply.error);
  const choice = reply.choice;
  assert.ok(choice && typeof choice.token === 'string' && choice.token.length);
  const { token, options } = choice;
  assert.deepEqual(reply, { choice: { token, role, options } });
  assert.deepEqual(options.map((o) => o.folder).sort(), [...parents].sort());
  for (const option of options)
    assert.deepEqual(option, { title, folder: option.folder, garden });
  const wire = JSON.stringify(reply);
  assert.ok(!wire.includes(secret) && !wire.includes(state.revision));
  for (const row of state.rows) assert.ok(!wire.includes(row.id));
  return choice;
}
function selectFolder(s, choice, folder) {
  const index = choice.options.findIndex((item) => item.folder === folder);
  assert.notEqual(index, -1);
  return s.chat({ op: 'chooseAction', token: choice.token, index });
}
function refused(result) {
  assert.ok(result.error);
  for (const field of [
    'proposal',
    'destination',
    'focusId',
    'choice',
    'fileChanged',
  ])
    assert.equal(result[field], undefined);
}

async function twoBranches(t) {
  const s = await session(t);
  await s.choose();
  for (const folder of ['North', 'South']) {
    await s.create(folder, true);
    const branch = await s.find(folder);
    await s.create('Iris', false, branch);
    await s.create('Pond', true, branch);
  }
  return s;
}

test('two explicit choices bind the right item and destination before a separate approval', async (t) => {
  const s = await twoBranches(t);
  const before = await s.read();
  const iris = childOf(before, 'Iris', 'North');
  const other = childOf(before, 'Iris', 'South');
  const pond = childOf(before, 'Pond', 'South');
  const source = checkChoice(
    await s.propose('Move Iris to Pond'),
    before,
    'source',
    'Iris',
    ['North', 'South'],
  );
  const destination = checkChoice(
    await selectFolder(s, source, 'North'),
    before,
    'destination',
    'Pond',
    ['North', 'South'],
    true,
  );
  assert.notEqual(source.token, destination.token);
  const result = await selectFolder(s, destination, 'South');
  assert.ifError(result.error);
  assert.ok(result.proposal?.token);
  const { token } = result.proposal;
  assert.notEqual(token, destination.token);
  assert.deepEqual(result, {
    proposal: {
      ...moveIntent,
      token,
      folder: 'North',
      garden: false,
      destinationParent: 'South',
    },
  });
  assert.equal((await s.read()).revision, before.revision);
  assert.deepEqual(await s.confirm(token), verifiedChange);
  const { rows } = await s.read();
  const parentOf = (id) => rows[rows.find((row) => row.id === id).parent].id;
  assert.equal(parentOf(iris.id), pond.id);
  assert.equal(parentOf(other.id), before.rows[other.parent].id);
  refused(await selectFolder(s, source, 'South'));
  refused(await selectFolder(s, destination, 'North'));
  refused(await s.confirm(token));
  assert.equal(s.streamChat.mock.callCount(), 0);
  assert.deepEqual(await s.chat({ op: 'history' }), {
    topics: [],
    topic: null,
  });
});

test('an assisted request keeps choices local and does not infer again for either selection or approval', async (t) => {
  const s = await assistSession(t);
  const hidden = 'Private folder name';
  await s.create(hidden, true);
  const parent = await s.find(hidden);
  await s.create('Iris', false, parent);
  await s.create('Pond', true, parent);
  const before = await s.read();
  const source = checkChoice(
    await s.chat(assistPacket),
    before,
    'source',
    'Iris',
    ['Library', hidden],
  );
  const destination = checkChoice(
    await selectFolder(s, source, hidden),
    before,
    'destination',
    'Pond',
    ['Library', hidden],
    true,
  );
  const result = await selectFolder(s, destination, 'Library');
  assert.ifError(result.error);
  assert.equal(result.proposal.assisted, true);
  assert.equal(result.proposal.folder, hidden);
  assert.equal(result.proposal.destinationParent, 'Library');
  assert.equal((await s.read()).revision, before.revision);
  assert.deepEqual(await s.confirm(result.proposal.token), verifiedChange);
  assert.equal(s.streamChat.mock.callCount(), 1);
  const sent = JSON.stringify(s.streamChat.mock.calls[0].arguments[0].messages);
  for (const value of [
    hidden,
    secret,
    source.token,
    destination.token,
    ...before.rows.map((row) => row.id),
  ])
    assert.ok(!sent.includes(value));
  assert.deepEqual(await s.chat({ op: 'history' }), {
    topics: [],
    topic: null,
  });
});

test('offer two through six exact matches only when folder labels distinguish all options', async (t) => {
  const s = await session(t);
  await s.choose();
  const parents = [];
  for (let i = 1; i <= 7; i++) {
    const title = 'Garden ' + i;
    await s.create(title, true);
    parents.push(title);
    await s.create('Iris', false, await s.find(title));
    if (i < 2) continue;
    const before = await s.read();
    const reply = await s.propose('Star Iris');
    if (i <= 6) {
      const choice = checkChoice(reply, before, 'source', 'Iris', parents);
      if (i === 6) {
        const last = await s.chat({
          op: 'chooseAction',
          token: choice.token,
          index: 5,
        });
        assert.equal(last.proposal.folder, choice.options[5].folder);
      }
    } else {
      refused(reply);
      refused(await s.propose('Show Iris in Atlas'));
    }
    assert.equal((await s.read()).revision, before.revision);
  }
  // Two distinct folders with identical two-level labels are still unsafe.
  for (const title of parents.slice(0, 2)) {
    const branch = await s.create('Market', true, await s.find(title));
    const state = await s.create(
      'Orchard',
      true,
      childOf(branch, 'Market', title),
    );
    await s.create('Fern', false, state.rows.at(-1));
  }
  refused(await s.propose('Trash Fern'));
  refused(await s.propose('Show Fern in Atlas'));
  const lookup = await s.chat({
    op: 'findFiles',
    query: 'Fern',
    confirm: true,
  });
  assert.ok(lookup.error);
  assert.equal(lookup.choices, undefined);
  assert.equal(s.streamChat.mock.callCount(), 0);
});

test('two disconnected exports with identical filenames use the same local folders in Gyro and Atlas', async (t) => {
  const s = await session(t);
  const source = fs.mkdtempSync(join(tmpdir(), 'private-deliveries-'));
  t.after(() => fs.rmSync(source, { recursive: true, force: true }));
  const labels = ['East › Work', 'West › Work'];
  for (const [name, folder] of [
    ['East', 'dropbox-export'],
    ['West', 'onedrive-export'],
  ]) {
    const root = join(source, name);
    fs.mkdirSync(join(root, 'Work'), { recursive: true });
    fs.writeFileSync(join(root, 'Work', 'Brief.txt'), name + ' original');
    await s.request('inspect', { folder, urls: [pathToFileURL(root).href] });
    await s.request('migrate');
  }
  await s.restart(() => fs.rmSync(source, { recursive: true, force: true }));
  await s.choose();
  const state = await s.read();
  const map = await s.map('Brief type:txt');
  assert.deepEqual(map.items.map((r) => r.group).sort(), labels);
  const west = map.items.find((r) => r.group === labels[1]);
  const second = await s.map('Work type:folder', true);
  const search = () =>
    s.chat({ op: 'findFiles', query: 'Brief', confirm: true });
  const results = await search();
  assert.deepEqual(results.choices.map((r) => r.folder).sort(), labels);
  s.setAccess('off');
  const blocked = await s.chat({
    op: 'openFile',
    confirm: true,
    token: results.choices[0].token,
  });
  assert.ok(blocked.error);
  assert.equal(blocked.reader, undefined);
  s.setAccess('search');
  for (const label of labels) {
    const match = (await search()).choices.find((r) => r.folder === label);
    assert.deepEqual(Object.keys(match).sort(), ['folder', 'title', 'token']);
    const opened = await s.chat({
      op: 'openFile',
      confirm: true,
      token: match.token,
    });
    assert.equal(opened.reader.text, label.split(' ')[0] + ' original');
  }
  const pick = async (text) =>
    selectFolder(
      s,
      checkChoice(await s.propose(text), state, 'source', 'Brief.txt', labels),
      labels[1],
    );
  assert.deepEqual(await pick('Show Brief.txt in Atlas'), {
    destination: 'atlas',
    focusId: west.id,
  });
  refused(await s.propose('Trash Brief.txt'));
  assert.deepEqual(await s.map('Brief type:txt'), map);
  assert.deepEqual(await s.map('Work type:folder', true), second);
  s.setAccess('drafts');
  const { proposal } = await pick('Tag Brief.txt with #work');
  assert.equal(proposal.folder, labels[1]);
  assert.equal((await s.read()).revision, state.revision);
  assert.deepEqual(await s.confirm(proposal.token), verifiedChange);
  const tagged = (await s.read()).rows.filter((row) =>
    row.tags?.includes('work'),
  );
  assert.deepEqual(
    tagged.map((r) => r.id),
    [west.id],
  );
  const undo = await s.review('Undo that', { folder: labels[1] });
  assert.deepEqual(await s.confirm(undo), verifiedUndo);
  const stale = checkChoice(
    await s.propose('Trash Brief.txt'),
    await s.read(),
    'source',
    'Brief.txt',
    labels,
  );
  await s.request('rename', { title: 'North' }, await s.find('West'));
  refused(await selectFolder(s, stale, labels[1]));
  assert.deepEqual((await search()).choices.map((r) => r.folder).sort(), [
    labels[0],
    'North › Work',
  ]);
  assert.equal(s.streamChat.mock.callCount(), 0);
  assert.deepEqual(await s.chat({ op: 'history' }), {
    topics: [],
    topic: null,
  });
});

test('folder names cannot imitate another label or rely on character width to distinguish files', async (t) => {
  const s = await session(t);
  await s.choose();
  for (const title of ['East', 'Ｅast']) {
    const branch = await s.create(title, true);
    const state = await s.create('Work', true, branch.rows.at(-1));
    await s.create('Report', false, state.rows.at(-1));
  }
  const blocked = async () => {
    refused(await s.propose('Trash Report'));
    const search = await s.chat({
      op: 'findFiles',
      query: 'Report',
      confirm: true,
    });
    assert.ok(search.error);
    assert.equal(search.choices, undefined);
  };
  await blocked();
  await s.request('rename', { title: 'West' }, await s.find('Ｅast'));
  const other = await s.create('East › Work', true);
  await s.create('Report', false, other.rows.at(-1));
  await blocked();
  assert.equal(s.streamChat.mock.callCount(), 0);
});

test('an index must name a current choice and cannot authorize a write', async (t) => {
  const s = await twoBranches(t);
  const before = await s.read();
  const next = async () =>
    checkChoice(await s.propose('Trash Iris'), before, 'source', 'Iris', [
      'North',
      'South',
    ]);
  const item = childOf(before, 'Iris', 'North');
  for (const bad of [
    { index: -1 },
    { index: 2 },
    { index: 0.5 },
    { index: '0' },
    { index: null },
    { index: undefined },
    { token: item.id },
    { token: undefined },
    { index: item.id },
  ]) {
    const choice = await next();
    refused(
      await s.chat({
        op: 'chooseAction',
        token: choice.token,
        index: 0,
        ...bad,
      }),
    );
    refused(await selectFolder(s, choice, 'North'));
  }
  const confused = await next();
  refused(await s.confirm(confused.token));
  const stale = await next();
  const current = await next();
  assert.notEqual(stale.token, current.token);
  refused(await selectFolder(s, stale, 'North'));
  const valid = await next();
  const proposal = await selectFolder(s, valid, 'South');
  assert.equal(proposal.proposal.folder, 'South');
  refused(await selectFolder(s, valid, 'North'));
  refused(await s.confirm(proposal.proposal.token));
  assert.equal((await s.read()).revision, before.revision);
  assert.equal(s.streamChat.mock.callCount(), 0);
});

test('choices expire and fail closed after cancellation, access loss, restart or a change to either branch', async (t) => {
  const s = await twoBranches(t);
  const before = await s.read();
  const next = async () =>
    checkChoice(
      await s.propose('Move Iris to Pond'),
      before,
      'source',
      'Iris',
      ['North', 'South'],
    );
  const cancelled = await next();
  await s.chat({ op: 'cancel' });
  refused(await selectFolder(s, cancelled, 'North'));
  const expired = await next();
  const later = performance.now() + 61000;
  const clock = t.mock.method(performance, 'now', () => later);
  try {
    refused(await selectFolder(s, expired, 'North'));
  } finally {
    clock.mock.restore();
  }
  for (const access of ['search', 'off']) {
    const denied = await next();
    s.setAccess(access);
    refused(await selectFolder(s, denied, 'North'));
    s.setAccess('drafts');
    refused(await selectFolder(s, denied, 'North'));
  }
  const locate = checkChoice(
    await s.propose('Show Iris in Atlas'),
    before,
    'source',
    'Iris',
    ['North', 'South'],
  );
  s.setAccess('off');
  refused(await selectFolder(s, locate, 'South'));
  s.setAccess('drafts');
  const changed = await next();
  await s.create('Manual note');
  refused(await selectFolder(s, changed, 'North'));
  const destination = checkChoice(
    await selectFolder(s, await next(), 'North'),
    await s.read(),
    'destination',
    'Pond',
    ['North', 'South'],
    true,
  );
  const pond = childOf(before, 'Pond', 'South');
  await s.request('rename', { title: 'Changed Pond' }, pond);
  refused(await selectFolder(s, destination, 'South'));
  const restart = await next();
  await s.restart();
  await s.choose();
  refused(await selectFolder(s, restart, 'North'));
  for (const parent of ['North', 'South']) {
    const iris = childOf(await s.read(), 'Iris', parent);
    assert.equal(iris.id, childOf(before, 'Iris', parent).id);
  }
  assert.equal(s.streamChat.mock.callCount(), 0);
});

const pair = ['Iris', 'Rose'];
const batchCommands = {
  move: 'Move "Iris", "Rose" to "Pond"',
  duplicate: 'Copy "Iris", "Rose" to "Pond"',
  trash: 'Trash "Iris", "Rose"',
};

async function batchSession(t) {
  const s = await session(t);
  await s.choose();
  await s.create('Pond', true);
  // Input order and creation order differ. Each original has distinct bytes.
  for (const title of ['Rose', 'Iris', 'Fern'])
    await s.request('create', {
      title,
      garden: false,
      description: secret + ' ' + title,
    });
  return s;
}

async function batchReview(s, operation, undo = false) {
  const before = await s.read();
  const result = await s.propose(
    undo ? 'Undo last Gyro change' : batchCommands[operation],
  );
  assert.ifError(result.error);
  const token = result.proposal?.token;
  assert.ok(typeof token === 'string' && token.length);
  const wire = JSON.stringify(result);
  assert.deepEqual(JSON.parse(wire), {
    proposal: {
      token,
      ...(undo ? { action: 'undo', previous: 'batch' } : { action: 'batch' }),
      names: pair,
      operation,
      folder: 'Library',
      ...(operation !== 'trash' && {
        value: 'Pond',
        ...(!undo && { destinationParent: 'Library' }),
      }),
    },
  });
  assert.ok(!wire.includes(secret) && !wire.includes(before.revision));
  for (const row of before.rows) assert.ok(!wire.includes(row.id));
  assert.equal((await s.read()).revision, before.revision);
  return token;
}

// Compare identities and placements independently of the owner's row order.
function fileState({ rows }) {
  return rows
    .map(({ id, title, parent, trashed, description }) => ({
      id,
      title,
      parent: rows[parent]?.id,
      trashed,
      description,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

for (const operation of ['move', 'duplicate', 'trash']) {
  test(
    'one approval and one Undo cover the whole Gyro ' + operation + ' batch',
    async (t) => {
      const s = await batchSession(t);
      const before = await s.read();
      const token = await batchReview(s, operation);
      assert.deepEqual(await s.confirm(token), {
        fileChanged: true,
        checkedCount: pair.length,
      });
      refused(await s.confirm(token));
      const changed = await s.read();
      const pond = childOf(before, 'Pond', 'Library');
      const originals = fileState(before);
      const after = fileState(changed);
      assert.equal(
        after.length,
        originals.length + (operation === 'duplicate' ? pair.length : 0),
      );
      for (const original of originals) {
        const expected = { ...original };
        if (pair.includes(original.title)) {
          if (operation === 'move') expected.parent = pond.id;
          if (operation === 'trash') expected.trashed = true;
          if (operation === 'duplicate') {
            const copy = childOf(changed, original.title + ' copy', 'Pond');
            assert.notEqual(copy.id, original.id);
            assert.equal(copy.description, original.description);
            assert.equal(copy.trashed, false);
          }
        }
        assert.deepEqual(
          after.find((row) => row.id === original.id),
          expected,
        );
      }
      const reverse = await batchReview(s, operation, true);
      assert.notEqual(reverse, token);
      assert.deepEqual(await s.confirm(reverse), {
        fileChanged: true,
        undone: true,
        checkedCount: pair.length,
      });
      refused(await s.confirm(reverse));
      const restored = await s.read();
      assert.deepEqual(
        fileState(restored).filter((row) => !row.trashed),
        originals,
      );
      assert.equal(restored.canRedo, true);
      await noUndo(s);
      // One native Redo restores both changes. Restart loses the authorization
      // to undo them, while each original and copy keeps its exact placement.
      await s.request('redo');
      assert.deepEqual(fileState(await s.read()), after);
      await s.restart();
      assert.deepEqual(fileState(await s.read()), after);
      await s.choose();
      await noUndo(s);
      assert.equal(s.streamChat.mock.callCount(), 0);
      assert.deepEqual(await s.chat({ op: 'history' }), {
        topics: [],
        topic: null,
      });
    },
  );
}

test('six quoted siblings can move together, while seven or repeated entries cannot', async (t) => {
  const s = await session(t);
  await s.choose();
  await s.create('Beds', true);
  const beds = await s.find('Beds');
  await s.create('Pond', true);
  const names = ['Iris', 'Rose', 'Daisy', 'Fern', 'Mint', 'Tulip', 'Orchid'];
  for (const name of names) await s.create(name, false, beds);
  const before = await s.read();
  const move = (items) =>
    'Move ' +
    items.map((name) => JSON.stringify(name)).join(', ') +
    ' to "Pond"';
  for (const items of [
    names,
    ['Iris', 'Iris'],
    ['Iris', 'iris'],
    ['Rose', 'Fern', 'Rose'],
  ])
    refused(await s.propose(move(items)));
  const firstSix = names.slice(0, 6);
  const { proposal } = await s.propose(move(firstSix));
  assert.deepEqual(proposal.names, firstSix);
  assert.equal(proposal.folder, 'Beds');
  assert.equal(proposal.operation, 'move');
  assert.equal((await s.read()).revision, before.revision);
  assert.deepEqual(await s.confirm(proposal.token), {
    fileChanged: true,
    checkedCount: firstSix.length,
  });
  const after = await s.read();
  for (const name of names)
    assert.equal(
      childOf(after, name, name === 'Orchid' ? 'Beds' : 'Pond').id,
      childOf(before, name, 'Beds').id,
    );
  assert.equal(s.streamChat.mock.callCount(), 0);
});

test('one missing, mixed, protected or ambiguous member blocks the batch without a partial write or a choice', async (t) => {
  const s = await batchSession(t);
  await s.create('North', true);
  const north = await s.find('North');
  await s.create('Mint', false, north);
  await s.create('Twin');
  await s.create('Twin', false, north);
  await s.create('Lake', true);
  await s.create('Lake', true, north);
  await s.create('Hidden');
  await s.request('trash', undefined, await s.find('Hidden'));
  const before = await s.read();
  for (const text of [
    'Move "Iris", "Missing" to "Pond"',
    'Copy "Iris", "Mint" to "Pond"',
    'Trash "Iris", "Mint"',
    'Copy "Iris", "North" to "Pond"',
    'Trash "Iris", "Library"',
    'Trash "Iris", "Settings"',
    'Move "Iris", "Hidden" to "Pond"',
    'Trash "Iris", "Twin"',
    'Copy "Iris", "Twin" to "Pond"',
    'Move "Iris", "Rose" to "Lake"',
    'Copy "Iris", "Rose" to "Fern"',
    'Move "Iris", "Rose" to "Missing"',
    'Trash "Iris", Rose',
    'Move "Iris", "Rose" to "Pond" and trash "Fern"',
  ]) {
    const result = await s.propose(text);
    refused(result);
    const wire = JSON.stringify(result);
    for (const row of before.rows) assert.ok(!wire.includes(row.id));
    assert.ok(!wire.includes(secret));
  }
  const after = await s.read();
  assert.equal(after.revision, before.revision);
  assert.deepEqual(fileState(after), fileState(before));
  assert.equal(s.streamChat.mock.callCount(), 0);
});

test('batch review cannot survive cancellation, permission loss or an edit to any member', async (t) => {
  const s = await batchSession(t);
  const before = await s.read();
  const cancelled = await batchReview(s, 'move');
  await s.chat({ op: 'cancel' });
  refused(await s.confirm(cancelled));
  const declined = await batchReview(s, 'trash');
  refused(await s.confirm(declined, { confirm: false }));
  refused(await s.confirm(declined));
  for (const access of ['search', 'off']) {
    const token = await batchReview(s, 'duplicate');
    s.setAccess(access);
    refused(await s.confirm(token));
    refused(await s.propose(batchCommands.trash));
    s.setAccess('drafts');
    refused(await s.confirm(token));
  }
  const stale = await batchReview(s, 'move');
  await s.request('rename', { title: 'Changed rose' }, await s.find('Rose'));
  const manual = await s.read();
  refused(await s.confirm(stale));
  assert.deepEqual(fileState(await s.read()), fileState(manual));
  await s.request('undo');
  assert.deepEqual(fileState(await s.read()), fileState(before));
  const previous = await batchReview(s, 'trash');
  await s.create('Unrelated');
  const unrelated = await s.read();
  refused(await s.confirm(previous));
  assert.deepEqual(fileState(await s.read()), fileState(unrelated));
  assert.equal(s.streamChat.mock.callCount(), 0);
});

test('caller-supplied batch fields cannot add members, change operation or redirect a reviewed change', async (t) => {
  const s = await batchSession(t);
  const before = await s.read();
  const fern = await s.find('Fern');
  const forged = {
    action: 'batch',
    operation: 'trash',
    names: ['Fern', 'Rose'],
    ids: [fern.id],
    value: 'Library',
    command: { op: 'trash', id: fern.id },
  };
  refused(await s.confirm(fern.id, forged));
  const token = await batchReview(s, 'move');
  const result = await s.confirm(token, forged);
  const after = await s.read();
  if (result.error) {
    refused(result);
    assert.deepEqual(fileState(after), fileState(before));
  } else {
    assert.equal(result.fileChanged, true);
    assert.equal(result.checkedCount, pair.length);
    const destination = childOf(before, 'Pond', 'Library');
    const expected = fileState(before);
    for (const row of expected)
      if (pair.includes(row.title)) row.parent = destination.id;
    assert.deepEqual(fileState(after), expected);
  }
  assert.equal(s.streamChat.mock.callCount(), 0);
});

test('batch copy and Undo use fresh identities even when the destination already has an Iris copy', async (t) => {
  const s = await batchSession(t);
  const pond = await s.find('Pond');
  await s.request(
    'create',
    {
      title: 'Iris copy',
      garden: false,
      description: 'An older, unrelated note',
    },
    pond,
  );
  const before = fileState(await s.read());
  const older = before.find((row) => row.title === 'Iris copy');
  const token = await batchReview(s, 'duplicate');
  assert.deepEqual(await s.confirm(token), {
    fileChanged: true,
    checkedCount: pair.length,
  });
  const after = fileState(await s.read());
  const created = after.filter(
    (row) => !before.some((original) => original.id === row.id),
  );
  assert.equal(created.length, pair.length);
  for (const title of pair) {
    const copy = created.find((row) => row.title === title + ' copy');
    assert.equal(copy.parent, pond.id);
    assert.equal(copy.description, secret + ' ' + title);
    assert.equal(copy.trashed, false);
  }
  assert.deepEqual(
    after.find((row) => row.id === older.id),
    older,
  );
  const reverse = await batchReview(s, 'duplicate', true);
  assert.deepEqual(await s.confirm(reverse), {
    fileChanged: true,
    undone: true,
    checkedCount: pair.length,
  });
  await s.restart();
  const restored = fileState(await s.read());
  assert.deepEqual(
    restored.filter((row) => !row.trashed),
    before,
  );
  assert.deepEqual(
    restored.filter((row) => row.trashed).map((row) => row.id),
    created.map((row) => row.id),
  );
  assert.equal(s.streamChat.mock.callCount(), 0);
});

async function batchWithTrigger(t, trigger) {
  const s = await batchSession(t);
  await s.restart((filename) => {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(filename);
    try {
      db.exec(trigger);
    } finally {
      db.close();
    }
  });
  await s.choose();
  return s;
}

test('a failed second copy rolls back both files and cannot reuse approval after restart', async (t) => {
  const s = await batchWithTrigger(
    t,
    `CREATE TRIGGER block_copy BEFORE INSERT ON cruxes
    WHEN NEW.title='Rose copy' AND EXISTS (SELECT 1 FROM cruxes WHERE title='Iris copy')
    BEGIN SELECT RAISE(ABORT,'fixture refuses second copy'); END`,
  );
  const before = fileState(await s.read());
  const token = await batchReview(s, 'duplicate');
  refused(await s.confirm(token));
  assert.deepEqual(fileState(await s.read()), before);
  await noUndo(s);
  await s.restart();
  await s.choose();
  refused(await s.confirm(token));
  assert.deepEqual(fileState(await s.read()), before);
});

test('a storage failure during grouped Undo never leaves a partially removed copy set', async (t) => {
  const s = await batchWithTrigger(
    t,
    `CREATE TRIGGER block_undo BEFORE UPDATE OF deleted ON cruxes
    WHEN OLD.title IN ('Rose copy','Iris copy') AND NEW.deleted IS NOT NULL
      AND EXISTS (SELECT 1 FROM cruxes WHERE title IN ('Rose copy','Iris copy') AND deleted IS NOT NULL)
    BEGIN SELECT RAISE(ABORT,'fixture refuses second removal'); END`,
  );
  const saved = await s.confirm(await batchReview(s, 'duplicate'));
  assert.equal(saved.checkedCount, 2);
  const before = fileState(await s.read());
  const token = await batchReview(s, 'duplicate', true);
  refused(await s.confirm(token));
  assert.deepEqual(fileState(await s.read()), before);
  await s.restart();
  assert.deepEqual(fileState(await s.read()), before);
});

test('a committed copy with a mismatched Atlas title reports saved but unverified and blocks automatic reversal', async (t) => {
  const s = await batchWithTrigger(
    t,
    `CREATE TRIGGER change_title AFTER INSERT ON cruxes
    WHEN NEW.title='Rose copy' BEGIN UPDATE cruxes SET title='Other copy' WHERE id=NEW.id; END`,
  );
  const token = await batchReview(s, 'duplicate');
  assert.deepEqual(await s.confirm(token), {
    fileChanged: true,
    checkFailed: true,
  });
  refused(await s.confirm(token));
  assert.ok(await s.find('Other copy'));
  await noUndo(s);
  assert.ok(!(await s.find('Other copy')).trashed);
  assert.ok(!(await s.find('Iris copy')).trashed);
});

test('a committed rename with a different stored title reports an unverified change and cannot be undone by Gyro', async (t) => {
  const s = await batchWithTrigger(
    t,
    `CREATE TRIGGER change_rename AFTER UPDATE OF title ON cruxes
    WHEN OLD.title='Iris' AND NEW.title='Tulip'
    BEGIN UPDATE cruxes SET title='Other flower' WHERE id=NEW.id; END`,
  );
  const original = await s.find('Iris');
  const token = await s.review('Rename Iris to Tulip', {
    action: 'rename',
    name: 'Iris',
    value: 'Tulip',
  });
  assert.deepEqual(await s.confirm(token), {
    fileChanged: true,
    checkFailed: true,
  });
  refused(await s.confirm(token));
  await noUndo(s);
  const saved = await s.find('Other flower');
  assert.equal(saved.id, original.id);
  assert.equal(saved.description, original.description);
  assert.equal(saved.trashed, false);
  assert.equal(await s.find('Tulip'), undefined);
});
