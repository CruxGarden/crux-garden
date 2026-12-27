// Actual local owner and stream store, no network services or accounts.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { createHash } = require('node:crypto');
const JSZip = require('../../../tools/home-runtime/node_modules/jszip');
const runtime = process.env.HOME_RUNTIME;
const { startHome } = require(join(runtime, 'home.cjs'));

for (const surface of ['Files', 'Atlas'])
  test(`${surface} withholds plain text if membership is lost during the read`, async (t) => {
    const base = fs.mkdtempSync(join(tmpdir(), 'home-reader-'));
    const profile = join(base, 'home');
    fs.mkdirSync(profile);
    const home = await startHome(runtime, profile);
    t.after(async () => {
      await home.close();
      fs.rmSync(base, { recursive: true, force: true });
    });
    const path = join(base, 'Sample.txt');
    fs.writeFileSync(path, 'Private reader text');
    let state = await home.request({ op: 'read', windowed: true });
    for (const op of ['inspect', 'migrate']) {
      state = await home.request({
        op,
        id: state.rows[0].id,
        windowed: true,
        revision: state.revision,
        value: { folder: false, urls: [pathToFileURL(path).href] },
      });
      assert.ifError(state.error);
    }
    const id = state.rows.find((row) => row.title === 'Sample.txt').id;
    let serial = 0;
    const preview =
      surface === 'Atlas'
        ? async () => {
            const { result } = await home.navigate({
              v: 1,
              id: ++serial,
              op: 'atlasPreview',
              cruxId: id,
              revision: state.revision,
            });
            return result.status === 'unavailable'
              ? { error: true }
              : result.detail;
          }
        : () =>
            home.request({
              op: 'preview',
              id,
              windowed: true,
              contentOnly: true,
              revision: state.revision,
            });
    assert.equal((await preview()).text, 'Private reader text');
    const proto = require(runtime).LocalGraphRuntime.prototype;
    const read = proto.readFileContent;
    let detached = false;
    t.mock.method(proto, 'readFileContent', async function (...args) {
      const saved = await read.apply(this, args);
      await this.run(
        "UPDATE dimensions SET deleted=updated WHERE target_id=? AND kind='membership' AND deleted IS NULL",
        [id],
      );
      detached = true;
      return saved;
    });
    const reply = await preview();
    assert.ok(detached);
    assert.ok(reply.error);
    assert.equal(reply.text, undefined);
  });

test('a disconnected cloud export opens from Atlas, Files and a private Gyro choice after restart', async (t) => {
  const base = fs.mkdtempSync(join(tmpdir(), 'home-documents-'));
  let home;
  t.after(async () => {
    await home?.close();
    fs.rmSync(base, { recursive: true, force: true });
  });
  const profile = join(base, 'home'),
    drive = join(base, 'Drive');
  fs.mkdirSync(profile);
  fs.mkdirSync(drive);
  const title = 'Understory.docx',
    text = 'A quiet place near the river';
  const zip = new JSZip();
  zip.file(
    'word/document.xml',
    '<w:document><w:body><w:p><w:r><w:t>' +
      text +
      '</w:t></w:r></w:p></w:body></w:document>',
  );
  zip.file('word/media/large.png', Buffer.alloc(180000, 42));
  const bytes = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'STORE',
  });
  fs.writeFileSync(join(drive, title), bytes);
  home = await startHome(runtime, profile);
  let state = await home.request({ op: 'read', windowed: true });
  for (const op of ['inspect', 'migrate']) {
    state = await home.request({
      op,
      id: state.rows[0].id,
      windowed: true,
      revision: state.revision,
      value: { folder: 'drive-export', urls: [pathToFileURL(drive).href] },
    });
    assert.ifError(state.error);
  }
  await home.close();
  home = null;
  fs.rmSync(drive, { recursive: true });
  let access = 'drafts';
  const calls = t.mock.fn(async () => {
    throw Error('document must stay local');
  });
  home = await startHome(runtime, profile, {
    access: () => access,
    localInference: {
      discoverModels: async () => ['small:1b'],
      streamChat: calls,
    },
  });
  const nav = (op, fields, id) =>
    home
      .navigate({ op, v: 1, id, windowed: true, ...fields })
      .then((r) => r.result);
  const map = await nav('map', { query: 'Understory type:docx' }, 1);
  const [hit] = map.hits.items;
  const opened = await nav('open', { cruxId: hit.id }, 2);
  assert.equal(opened.item.id, hit.id);
  const read = () => home.request({ op: 'read', windowed: true });
  const preview = async (extra) =>
    home.request({
      op: 'preview',
      contentOnly: true,
      id: hit.id,
      revision: (await read()).revision,
      windowed: true,
      ...extra,
    });
  const result = await preview();
  assert.ifError(result.error);
  assert.equal(result.text, 'Text preview\n\n' + text);
  assert.ok((await preview({ revision: 'stale' })).error);
  assert.ok(!(await preview({ browser: true })).text);
  const chat = (msg) => home.chat(msg);
  const provider = 'ollama';
  await chat({ op: 'models', provider });
  assert.ok(
    (await chat({ op: 'connect', provider, model: 'small:1b' })).connected,
  );
  const find = () =>
    chat({ op: 'findFiles', query: 'Understory', confirm: true });
  const open = (token) => chat({ op: 'openFile', token, confirm: true });
  const first = (await find()).choices[0].token;
  const reply = await open(first);
  assert.ifError(reply.error);
  assert.equal(reply.reader.text, result.text);
  assert.ok((await open(first)).error);
  assert.deepEqual((await chat({ op: 'history' })).topics, []);
  const next = (await find()).choices[0].token;
  access = 'off';
  assert.ok((await open(next)).error);
  assert.equal(calls.mock.callCount(), 0);
  const original = join(
    profile,
    'objects',
    createHash('sha256').update(bytes).digest('hex'),
  );
  assert.deepEqual(fs.readFileSync(original), bytes);
  bytes[bytes.length - 1] ^= 1;
  fs.writeFileSync(original, bytes);
  const damaged = await preview();
  assert.ok(damaged.error);
  assert.equal(damaged.text, undefined);
});
