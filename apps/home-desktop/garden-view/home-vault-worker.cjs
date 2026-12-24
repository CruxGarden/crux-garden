// Keep database copying, encryption and drive verification off the owner event loop.
// Credentials remain in the owner. The only messages it forwards are encrypted objects.
const { workerData: job, parentPort } = require('node:worker_threads');
const fs = require('node:fs/promises');
const { lstatSync, mkdirSync, rmdirSync } = require('node:fs');
const { join } = require('node:path');
const { createRequire } = require('node:module');
const { backup, restore, driveStore } = require('./home-backup.cjs');
const { randomUUID } = require('node:crypto');
const pending = new Map();
let serial = 0;
let cancelled = false;
function active() {
  if (cancelled) throw Error('Cancelled');
}
parentPort.on('message', ({ cancel, seq, value, failed }) => {
  if (cancel) {
    cancelled = true;
    for (const item of pending.values()) item.reject(Error('Cancelled'));
    pending.clear();
    return;
  }
  const item = pending.get(seq);
  if (!item) return;
  pending.delete(seq);
  if (failed) item.reject(Error('Transfer failed'));
  else item.resolve(value);
});
function send(method, ...args) {
  active();
  const seq = ++serial;
  return new Promise((resolve, reject) => {
    pending.set(seq, { resolve, reject });
    parentPort.postMessage({ seq, method, args });
  });
}
const cloud = {
  remote: true,
  list: () => send('list'),
  missing: (ids) => send('missing', ids),
  put: (id, bytes) => send('put', id, bytes),
  get: async (id) => Buffer.from(await send('get', id)),
  commit: (id) => send('commit', id),
};
async function snapshot(directory, dest) {
  const Database = createRequire(join(job.runtime, 'index.js'))(
    'better-sqlite3',
  );
  // Packed bytes are immutable and committed before their references.
  // Capture the graph first. Never copy live WALs or hardlink a live DB.
  for (const name of ['files.db', 'objects.db']) {
    active();
    const file = join(directory, name);
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.nlink !== 1) throw Error('Invalid library');
    const db = new Database(file, { readonly: true, fileMustExist: true });
    try {
      await db.backup(join(dest, name), {
        progress: () => {
          active();
          return 256;
        },
      });
    } finally {
      db.close();
    }
  }
  const marker = await fs.lstat(join(directory, 'files.version'));
  if (!marker.isFile() || marker.nlink !== 1) throw Error('Invalid marker');
  await fs.copyFile(
    join(directory, 'files.version'),
    join(dest, 'files.version'),
  );
}
function checkFolder(expected) {
  if (!expected) return;
  const info = lstatSync(expected.target, { bigint: true });
  if (
    !info.isDirectory() ||
    info.dev !== expected.dev ||
    info.ino !== expected.ino
  )
    throw Error('Folder changed');
}
async function run() {
  checkFolder(job.sourceIdentity);
  const store = job.drive ? await driveStore(job.drive) : cloud;
  let last = 0;
  const progress = ({ files, bytes }) => {
    active();
    if (Date.now() - last < 250) return;
    last = Date.now();
    parentPort.postMessage({ progress: { files, bytes } });
  };
  const options = { store, passphrase: job.passphrase, progress };
  if (job.op === 'restore') {
    const name = 'Recovered-' + randomUUID();
    const path = join(job.output || join(job.directory, '..'), name);
    // Keep the identity checks beside the filesystem operations in this
    // worker. A failed download may outlast the selected drive connection.
    checkFolder(job.outputIdentity);
    mkdirSync(path, { mode: 0o700 });
    const { dev, ino } = lstatSync(path, { bigint: true });
    checkFolder(job.outputIdentity);
    try {
      const result = await restore({
        ...options,
        directory: join(path, 'Home-v1'),
        checkDestination: () => checkFolder(job.outputIdentity),
        id: job.id,
      });
      return { ...result, folder: name };
    } catch (error) {
      try {
        checkFolder(job.outputIdentity);
        checkFolder({ target: path, dev, ino });
        rmdirSync(path);
      } catch {
        // Leave a moved, replaced or nonempty folder alone.
      }
      throw error;
    }
  }
  const copy = await fs.mkdtemp(join(job.directory, '..', '.home-snapshot-'));
  try {
    await snapshot(job.directory, copy);
    active();
    return await backup({
      ...options,
      directory: copy,
      objectsDirectory: join(job.directory, 'objects'),
    });
  } finally {
    await fs.rm(copy, { recursive: true, force: true });
  }
}
run()
  .then(
    ({ id, files, bytes, folder }) =>
      parentPort.postMessage({
        done: true,
        result: { id, files, bytes, folder },
      }),
    (error) =>
      parentPort.postMessage({
        done: true,
        failed: true,
        full: error?.code === 'ENOSPC',
      }),
  )
  .finally(() => parentPort.close());
