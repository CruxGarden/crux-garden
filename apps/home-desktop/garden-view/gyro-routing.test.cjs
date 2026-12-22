const test = require('node:test');
const assert = require('node:assert/strict');
const { route, asksAboutFiles } = require('./GyroRequests.js');
const { parseIntent } = require('./gyro-intent.cjs');
const { chatSession } = require('./gyro-chat.cjs');

// Exercise the composer's actual classifier and Home's local chat handler.
// No provider, filesystem profile or WebDAV endpoint is needed.
test('local permission questions always use Home instead of a small model', async (t) => {
  let mode = 'drafts', enabled = true;
  const provider = 'ollama', model = 'fixture';
  const streamChat = t.mock.fn(async () => 'I can only navigate.');
  const plan = t.mock.fn(async (intent) => ({ review: intent }));
  const session = chatSession(
    { history: () => ({}), checkCapacity() {}, save: (topic) => ({ topic }) },
    () => enabled,
    (task) => task(),
    { discoverModels: () => [model], streamChat },
    undefined,
    { chatAccess: () => mode, plan },
  );
  t.after(() => session.close());
  await session.handle({ op: 'models', provider });
  assert.ok((await session.handle({ op: 'connect', provider, model })).connected);
  const send = (prompt) =>
    session.handle({ op: 'send', provider, model, name: 'Test', prompt });
  for (const prompt of [
    'Can you only navigate?',
    'Can you do more than navigate?',
    'Can you create a new folder?',
    'Can you create a folder for me?',
    'What can you do in Files?',
    'Can you manage my files and folders?',
    'Could you help me manage my files?',
    'Can you create or move files?',
    'Gyro, can you please create folders and notes?',
  ]) {
    assert.equal(route(prompt, false).kind, 'chat', prompt);
    const { topic } = await send(prompt);
    assert.equal(topic.turns[0], prompt);
    assert.match(topic.turns[1], /create notes and folders/);
  }
  assert.equal(plan.mock.callCount(), 0);
  assert.equal(parseIntent('Can you create a folder for me?'), undefined);
  mode = 'search';
  assert.match((await send('Can you only navigate?')).topic.turns[1], /Search only/);
  mode = 'off';
  assert.match((await send('Can you create a new folder?')).topic.turns[1], /is Off/);
  mode = 'drafts';
  const text = 'Please can you move Iris to Pond?';
  assert.equal(route(text, false).kind, 'review');
  const { proposal } = await session.handle({ op: 'proposeAction', text });
  assert.equal(proposal.name, 'Iris');
  assert.equal(proposal.value, 'Pond');
  enabled = false;
  assert.match((await send('Can you only navigate?')).error, /AI is off/);
  assert.match((await session.handle({ op: 'proposeAction', text })).error, /AI is off/);
  assert.equal(plan.mock.callCount(), 1);
  assert.equal(streamChat.mock.callCount(), 0);
});

test('explicit names stay on the local command path with either model type', () => {
  for (const cloud of [true, false]) {
    for (const line of [
      'Gyro, open my note Iris',
      'Can you please open my note Iris?',
      'Gyro, please search for my note Iris',
      'Find my note Iris',
      'Could you please open my file named "Iris"?',
    ]) assert.deepEqual(route(line, cloud), { kind: 'search', term: 'Iris' });
    for (const line of [
      'Can you create a new folder called "for me"?',
      'Can you create a folder called "Files"?',
      'Please move Iris to Pond',
      'Gyro, could you please show me my files?',
      'Please can you move Iris to Pond?',
    ]) {
      assert.equal(asksAboutFiles(line), false);
      assert.equal(route(line, cloud).kind, 'review');
      assert.ok(parseIntent(line), line);
    }
    assert.equal(route('Find Iris', cloud).kind, 'files');
    assert.equal(route('How can I organize my projects?', cloud).kind, 'chat');
  }
});
