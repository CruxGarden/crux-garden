// Run under the profile lock. A partial write must never occupy the live
// name, even if the first owner dies before SQLite finishes its schema.
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { basename, dirname, join } = require('node:path');
const { syncDirectory } = require('./object-store.cjs');

const stat = (path) =>
  fs.lstatSync(path, { bigint: true, throwIfNoEntry: false });
const suffix = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const journals = ['value-wal', 'value-shm', 'value-journal'];
function same(a, b) {
  return a && b && a.dev === b.dev && a.ino === b.ino;
}
function privatePath(info) {
  return (
    process.platform === 'win32' ||
    (info.uid === BigInt(process.getuid()) && !(info.mode & 0o077n))
  );
}
function staged(name, target) {
  const prefix = target + '.initial-';
  return name.startsWith(prefix) && suffix.test(name.slice(prefix.length));
}

// Never reclaim a previous owner's work. Only tolerate private, unfinished
// setup directories containing the names this step could have produced.
function scratch(dir, graph, linked) {
  const folder = stat(dir);
  if (!folder?.isDirectory() || !privatePath(folder)) return;
  const files = [];
  for (const name of fs.readdirSync(dir)) {
    if (name !== 'value' && !(graph && journals.includes(name))) return;
    const path = join(dir, name);
    const info = stat(path);
    if (!info?.isFile() || !privatePath(info)) return;
    if (linked ? !same(info, linked) : info.nlink !== 1n) return;
    files.push({ path, info });
  }
  return files;
}

function checkEmpty(dir, creating) {
  for (const name of fs.readdirSync(dir)) {
    if (name === 'owner.lock' || (creating && name === 'files.version')) continue;
    const graph = creating && staged(name, 'files.db');
    if ((graph || staged(name, 'files.version')) && scratch(join(dir, name), graph))
      continue;
    throw Error('Choose an empty Files profile.');
  }
}

// link is exclusive, unlike rename. An interruption between link and
// unlink leaves exactly two names for the same flushed, private inode.
function finishLink(file) {
  const info = stat(file);
  if (!info?.isFile() || info.nlink !== 2n || !privatePath(info)) return;
  const dir = dirname(file);
  for (const name of fs.readdirSync(dir)) {
    if (!staged(name, basename(file))) continue;
    const stage = join(dir, name);
    const files = scratch(stage, false, info);
    if (files?.length !== 1) continue;
    fs.unlinkSync(files[0].path);
    fs.rmdirSync(stage);
    syncDirectory(dir);
    return;
  }
}

function prepare(file, graph = false) {
  const dir = file + '.initial-' + randomUUID();
  fs.mkdirSync(dir, { mode: 0o700 });
  const folder = stat(dir);
  const path = join(dir, 'value');
  let original;
  return {
    path,
    capture() {
      original = stat(path);
      return original;
    },
    publish() {
      const files = scratch(dir, false);
      if (!same(folder, stat(dir)) || files?.length !== 1 ||
          !same(original, files[0].info))
        throw Error('Home storage changed during setup.');
      fs.linkSync(path, file);
      fs.unlinkSync(path);
      fs.rmdirSync(dir);
      syncDirectory(dirname(file));
      const current = stat(file);
      if (!same(original, current) || current.nlink !== 1n)
        throw Error('Home storage changed during setup.');
    },
    discard() {
      // Only this call's private directory. Preserve unknown, shared,
      // redirected or substituted files, including a published link.
      if (!same(folder, stat(dir))) return;
      const files = scratch(dir, graph);
      if (!files || (original && !same(original, stat(path)))) return;
      for (const entry of files) {
        if (!same(entry.info, stat(entry.path))) return;
        fs.unlinkSync(entry.path);
      }
      fs.rmdirSync(dir);
    },
  };
}

function firstMarker(file, value) {
  const stage = prepare(file);
  try {
    fs.writeFileSync(stage.path, value, { flag: 'wx', mode: 0o600, flush: true });
    stage.capture();
    stage.publish();
  } catch (error) {
    if (error.code !== 'EEXIST') stage.discard();
    throw error;
  }
}

async function firstGraph(Graph, file) {
  const marker = join(dirname(file), 'files.version');
  const initial = stat(marker);
  const stage = prepare(file, true);
  try {
    const db = await Graph.create(stage.path);
    const info = stage.capture();
    await db.close();
    // Require a clean checkpoint. Never detach a graph from its journal.
    if (!info?.isFile() || !stat(stage.path)?.size)
      throw Error('Could not finish preparing the Home database.');
    const fd = fs.openSync(stage.path, fs.constants.O_RDWR | fs.constants.O_NOFOLLOW);
    try {
      if (!same(info, fs.fstatSync(fd, { bigint: true })))
        throw Error('Home storage changed during setup.');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    checkEmpty(dirname(file), true);
    if (!same(initial, stat(marker)) || fs.readFileSync(marker, 'utf8') !== 'creating')
      throw Error('Home storage changed during setup.');
    stage.publish();
  } catch (error) {
    if (error.code !== 'EEXIST') stage.discard();
    throw error;
  }
}

module.exports = { finishLink, firstMarker, firstGraph, checkEmpty };
