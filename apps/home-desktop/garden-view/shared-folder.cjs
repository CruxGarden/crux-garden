// A separate local graph, never a projection of a person's Library. The
// private owner selects the directory and authenticates the active person.
const fs = require('node:fs');
const { join, isAbsolute } = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { firstMarker, firstGraph } = require('./first-start.cjs');
const { blobStore, mark } = require('./object-store.cjs');
const { safeName } = require('../../../packages/migration-engine/src/files.ts');

const pageSize = 100;
const maxDepth = 32;
const maxBytes = 16 * 1024 * 1024;
const unavailable = 'Shared folder unavailable.';
const stale = 'Shared folder changed. Refresh before saving.';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
function check(ok) {
  if (!ok) throw Error(unavailable);
}

function displayName(value) {
  check(
    typeof value === 'string' &&
      value.isWellFormed() &&
      value.trim() &&
      value.length <= 40 &&
      !/[\p{Cc}\p{Cf}]/u.test(value),
  );
  return value.trim();
}

function titleOf(value, file = false) {
  check(
    typeof value === 'string' &&
      value.isWellFormed() &&
      value.trim() &&
      value.length <= (file ? 120 : 80) &&
      !/[\u0000-\u001f\u007f/\\\u202a-\u202e\u2066-\u2069]/u.test(value),
  );
  const title = value.trim();
  check(title !== '.' && title !== '..');
  if (file) {
    check(
      value === title &&
        Buffer.byteLength(title) <= 255 &&
        !title.startsWith('.'),
    );
    safeName(title);
  }
  return title;
}

function shareable(title, size) {
  try {
    return (
      titleOf(title, true) === title &&
      Number.isSafeInteger(size) &&
      size > 0 &&
      size <= maxBytes
    );
  } catch {
    return false;
  }
}

// No transfer command is accepted over run(). Copy the reviewed bytes
// immediately, before the first await. No path or original identity persists.
function capture(input, person, transfer) {
  check(person && typeof person.id === 'string' && person.id.length > 0);
  const by = displayName(person.name);
  check(input && Object.getPrototypeOf(input) === Object.prototype);
  const op = transfer ?? input.op;
  const keys = {
    list: ['op', 'id'],
    open: ['op', 'id'],
    folder: ['op', 'id', 'title', 'revision'],
    note: ['op', 'id', 'title', 'text', 'revision'],
    save: ['op', 'id', 'title', 'text', 'revision'],
  };
  if (transfer) {
    keys.import = ['id', 'revision', 'title', 'bytes'];
    keys.export = ['id', 'revision'];
  }
  check(
    typeof op === 'string' &&
      Object.hasOwn(keys, op) &&
      Object.keys(input).every((key) => keys[op].includes(key)),
  );
  const { id, revision } = input;
  check(
    (op === 'list' && id === undefined) ||
      (typeof id === 'string' && uuid.test(id)),
  );
  if (op !== 'list' && op !== 'open')
    check(typeof revision === 'string' && uuid.test(revision));
  const command = { op, id, revision, by, writer: person.id };
  if (
    op === 'folder' ||
    op === 'note' ||
    op === 'import' ||
    (op === 'save' && input.title !== undefined)
  )
    command.title = titleOf(input.title, op === 'import');
  if (op === 'note' || op === 'save') {
    const text = op === 'note' && input.text === undefined ? '' : input.text;
    check(
      typeof text === 'string' &&
        text.length <= 16000 &&
        text.isWellFormed() &&
        !text.includes('\0'),
    );
    command.bytes = Buffer.from(text);
  } else if (op === 'import') {
    const bytes = input.bytes;
    check(
      bytes instanceof Uint8Array &&
        bytes.length > 0 &&
        bytes.length <= maxBytes,
    );
    command.bytes = Buffer.from(bytes);
  }
  return command;
}

// Require a dedicated container. Reuse the Files bootstrap in its own
// private subdirectory. Never accept a personal profile as that container.
function prepare(directory) {
  check(isAbsolute(directory));
  if (!fs.existsSync(directory)) fs.mkdirSync(directory, { mode: 0o700 });
  check(fs.lstatSync(directory).isDirectory());
  const entries = fs.readdirSync(directory);
  check(entries.every((name) => name === 'shared-v1'));
  directory = join(directory, 'shared-v1');
  if (!entries.length) fs.mkdirSync(directory, { mode: 0o700 });
  const info = fs.lstatSync(directory);
  check(info.isDirectory());
  if (process.getuid)
    check(info.uid === process.getuid() && !(info.mode & 0o077));
  const names = fs.readdirSync(directory);
  for (const name of names) {
    const info = fs.lstatSync(join(directory, name));
    if (name === 'objects') check(info.isDirectory());
    else
      check(
        /^(?:files\.version|(?:files|objects)\.db(?:-wal|-shm|-journal)?)$/.test(
          name,
        ) &&
          info.isFile() &&
          info.nlink === 1,
      );
  }
  const marker = join(directory, 'files.version');
  if (!names.length) firstMarker(marker, 'creating');
  check(fs.lstatSync(marker).size <= 8);
  const state = fs.readFileSync(marker, 'utf8');
  check(
    state === 'creating' ||
      (state === '2' &&
        ['files.db', 'objects', 'objects.db'].every((name) =>
          names.includes(name),
        )),
  );
  return { dir: directory, state, create: !names.includes('files.db') };
}

// The byline is a snapshot on the Gate. A writer has one private identity
// within Shared. Never store a profile ID here or identify anyone by name.
function attribution({ crux, dimension, lifecycle }, root, scope) {
  const { homeId, authorId } = scope;
  const kind = 'shared-writer';
  async function read(item) {
    const rows = await dimension
      .findBySourceIdAndTypeQuery(item, 'gate', false, false)
      .join('cruxes as w', 'w.id', 'dimensions.target_id')
      .join('dimensions as p', 'p.target_id', 'w.id')
      .where({
        'dimensions.kind': kind,
        'dimensions.home_id': homeId,
        'dimensions.author_id': authorId,
        'w.kind': kind,
        'w.home_id': homeId,
        'w.author_id': authorId,
        'w.visibility': 'private',
        'w.discoverable': 0,
        'p.source_id': root,
        'p.type': 'garden',
        'p.kind': 'private-content',
        'p.home_id': homeId,
        'p.author_id': authorId,
      })
      .whereNull('w.deleted')
      .whereNull('p.deleted')
      .limit(2);
    check(rows.length === 1);
    const gate = dimension.asDimension(rows[0]);
    return {
      id: gate.id,
      writer: gate.targetId,
      by: displayName(gate.meta.by),
    };
  }
  async function write(item, by, person, previous) {
    // Old bylines have no trustworthy author ID. Preserve each separately.
    const slug = person
      ? 'writer-' +
        createHash('sha256').update(root).update(person).digest('hex')
      : 'unknown-' + item;
    const existing = await crux
      .findAllByAuthorQuery(authorId)
      .where({ home_id: homeId, slug })
      .first();
    let targetId = existing?.id;
    if (!targetId) {
      targetId = await lifecycle.create({ ...scope, slug, kind });
      await dimension.create({
        ...scope,
        sourceId: root,
        targetId,
        type: 'garden',
        kind: 'private-content',
      });
    } else check(existing.kind === kind);
    if (previous?.writer === targetId) {
      if (previous.by !== by)
        await dimension.update(previous.id, { meta: { by } });
      return;
    }
    if (previous) await dimension.delete(previous.id);
    await dimension.create({
      ...scope,
      sourceId: item,
      targetId,
      type: 'gate',
      kind,
      meta: { by },
    });
  }
  return { read, write };
}

async function adoptBylines(ops, root) {
  const { crux } = ops;
  const { authorId, homeId, meta } = await crux.findById(root);
  if (meta.sharedWriters === 1) return;
  check(meta.sharedWriters === undefined);
  const writers = attribution(ops, root, { authorId, homeId });
  let after = '';
  for (;;) {
    const items = await crux
      .findAllByAuthorQuery(authorId)
      .where('home_id', homeId)
      .whereRaw("json_extract(meta, '$.shared.root') = ?", [root])
      .where('id', '>', after)
      .clearOrder()
      .orderBy('id')
      .limit(100);
    for (const item of crux.asCruxes(items)) {
      const { by, ...shared } = item.meta.shared;
      await writers.write(item.id, displayName(by));
      await crux.update(item.id, { meta: { ...item.meta, shared } });
      after = item.id;
    }
    if (items.length < 100) break;
  }
  await crux.update(root, { meta: { ...meta, sharedWriters: 1 } });
}

async function openSharedFolder({ runtime, directory }) {
  let db, store, root;
  try {
    const { LocalGraphRuntime } = require(runtime);
    const { dir, state, create } = prepare(directory);
    const filename = join(dir, 'files.db');
    if (create) await firstGraph(LocalGraphRuntime, filename);
    db = await LocalGraphRuntime.open(filename);
    const key = 'shared:root:1';
    if (state === 'creating') {
      // An interrupted first start can have an empty graph, never an
      // already populated private Library.
      check(
        !(await db.get('SELECT 1 FROM settings WHERE key IN (?,?) LIMIT 1', [
          'files:seed:1',
          'home:destinations:1',
        ])),
      );
      root = (await db.enterLocalGarden()).id;
      await db.updateCrux(root, {
        title: 'Shared',
        meta: { sharedRevision: randomUUID() },
      });
      await db.putSetting(key, root);
    } else {
      root = (await db.get('SELECT value FROM settings WHERE key=?', [key]))
        ?.value;
      check(typeof root === 'string' && uuid.test(root));
    }
    await db.execute((ops) => adoptBylines(ops, root));
    store = blobStore(runtime, dir, state);
    if (state === 'creating') mark(dir);
  } catch {
    store?.close();
    await db?.close();
    throw Error(unavailable);
  }

  async function execute(ops, command) {
    const { crux, garden, fileContent, lifecycle } = ops;
    const { op, id = root, by, bytes } = command;
    const home = await crux.findById(root);
    const { authorId, homeId } = home;
    const scope = { authorId, homeId };
    const writers = attribution(ops, root, scope);
    let revision = home.meta.sharedRevision;
    check(home.kind === 'garden' && !home.deleted && uuid.test(revision));
    if (command.revision && command.revision !== revision)
      return { error: stale };

    async function load(key) {
      const item = await crux.findOwnedById(key, authorId);
      check(
        !item.deleted &&
          item.homeId === homeId &&
          item.meta.shared?.root === root,
      );
      const { kind, size } = item.meta.shared;
      const writer = await writers.read(key);
      check(
        kind === 'folder'
          ? item.kind === 'garden'
          : item.kind === 'page' && (kind === 'note' || kind === 'file'),
      );
      const parents = await garden.parents(key);
      check(parents.length === 1 && parents[0].available);
      const row = {
        id: key,
        title: titleOf(item.title, kind === 'file'),
        kind,
        by: writer.by,
      };
      if (kind === 'file') {
        check(Number.isSafeInteger(size) && size > 0 && size <= maxBytes);
        row.size = size;
      }
      return { row, parent: parents[0].id, gate: writer };
    }
    // Resolve the complete placement, including hidden or ambiguous parents.
    const top = {
      row: { id: root, title: 'Shared', kind: 'folder' },
      parent: null,
    };
    const target = id === root ? top : await load(id);
    let folder = target;
    let depth = 0;
    for (let current = target; current.row.id !== root; ) {
      check(++depth <= maxDepth);
      current = current.parent === root ? top : await load(current.parent);
      check(current.row.kind === 'folder');
      if (depth === 1 && target.row.kind !== 'folder') folder = current;
    }
    async function read(key, path) {
      const expected = await fileContent.head(key);
      check(expected);
      const content = await fileContent.read(
        { cruxId: key, expected, path },
        store.visit,
      );
      check(content);
      return content;
    }
    if (op === 'export') {
      check(target.row.kind === 'file');
      const original = await read(id, 'original');
      check(original.bytes.length === target.row.size);
      return { title: target.row.title, bytes: Buffer.from(original.bytes) };
    }
    const editing = op === 'save';
    const creating = op === 'folder' || op === 'note' || op === 'import';
    check(target.row.kind === (editing || op === 'open' ? 'note' : 'folder'));
    let noteId = op === 'open' || editing ? id : null;
    const parent = folder.row.id;
    if (creating || editing) {
      const key = editing ? id : randomUUID();
      const kind =
        op === 'folder' ? 'folder' : op === 'import' ? 'file' : 'note';
      const title = command.title ?? target.row.title;
      const meta = { shared: { root, kind, size: bytes?.length } };
      if (creating) {
        if (depth >= maxDepth)
          return { error: 'Choose a folder closer to Shared.' };
        // Do not stage immutable data that cannot fit in the reply.
        const siblings = await garden.list(parent, { limit: pageSize });
        if (siblings.items.length >= pageSize)
          return { error: 'This folder is full. Choose another folder.' };
        await lifecycle.create({
          ...scope,
          id: key,
          slug: key,
          title,
          kind: kind === 'folder' ? 'garden' : 'page',
          meta,
        });
        await garden.add({ ...scope, gardenId: parent, memberId: key });
      } else await crux.update(key, { title, meta });
      await writers.write(
        key,
        by,
        command.writer,
        editing ? target.gate : undefined,
      );
      if (bytes) {
        const path = kind === 'file' ? 'original' : 'note.txt';
        const before = editing ? await read(key, path) : null;
        const fingerprint = createHash('sha256').update(bytes).digest('hex');
        const put = {
          id: before?.entry.id ?? randomUUID(),
          path,
          fingerprint,
          size: bytes.length,
          mimeType: 'application/octet-stream',
          encoding: 'binary',
          mode: 0o644,
          attributes: {},
        };
        const change = {
          cruxId: key,
          expected: before?.head ?? null,
          edits: [{ put }],
          files: [{ fingerprint, bytes }],
        };
        if (editing) await fileContent.edit(change, store);
        else await fileContent.initialize(change, store);
        if (kind === 'note') noteId = key;
      }
      revision = randomUUID();
      await crux.update(root, {
        meta: { ...home.meta, sharedRevision: revision },
      });
    }
    const page = await garden.list(parent, { limit: pageSize });
    check(!page.next);
    const rows = [];
    for (const item of page.items) {
      const child = await load(item.id);
      check(child.parent === parent);
      rows.push(child.row);
    }
    const reply = {
      revision,
      folder: { id: parent, title: folder.row.title, parent: folder.parent },
      rows,
    };
    if (noteId) {
      const row = rows.find((row) => row.id === noteId);
      check(row?.kind === 'note');
      const original = await read(noteId, 'note.txt');
      reply.note = {
        id: noteId,
        title: row.title,
        text: Buffer.from(original.bytes).toString('utf8'),
        by: row.by,
      };
    }
    return reply;
  }

  let closed;
  async function run(input, person, active, transfer) {
    try {
      const authorize = () =>
        check(!closed && (active === undefined || active() === true));
      authorize();
      const command = capture(input, person, transfer);
      // One transaction binds reviewed revision, membership and immutable
      // head to the reply. No owner-specific indexes or access grants.
      return await db.execute(async (ops) => {
        authorize();
        const reply = await execute(ops, command);
        // A profile switch or withdrawn paired grant rolls back a queued
        // mutation and withholds an in-flight read before leaving the owner.
        authorize();
        return reply;
      });
    } catch {
      return { error: unavailable };
    }
  }
  return {
    run: (input, person, active) => run(input, person, active),
    importOriginal: (input, person, active) =>
      run(input, person, active, 'import'),
    exportOriginal: (input, person, active) =>
      run(input, person, active, 'export'),
    close: () => (closed ??= db.close().finally(() => store.close())),
  };
}

module.exports = { openSharedFolder, shareable };
