// The owner publishes immutable bytes before the graph transaction can refer
// to them. A failed graph commit may leave an unreferenced, reusable object.
const fs = require('node:fs');
const { join } = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { createRequire } = require('node:module');
const packLimit = 64 * 1024;
const streamLimit = 1024 * 1024;
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const corrupt = () => Error('A stored file failed its integrity check.');

// Reuse one buffer. Consumers must finish with each slice before advancing.
async function* chunks(file, size) {
  const fd = await fs.promises.open(
    file,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
  );
  try {
    const stat = await fd.stat();
    if (!stat.isFile() || stat.size !== size) throw corrupt();
    const buf = Buffer.allocUnsafe(streamLimit);
    let count = 0;
    while (count < size) {
      const { bytesRead } = await fd.read(
        buf,
        0,
        Math.min(buf.length, size - count),
        count,
      );
      if (!bytesRead) throw corrupt();
      count += bytesRead;
      yield buf.subarray(0, bytesRead);
    }
    if ((await fd.stat()).size !== size) throw corrupt();
  } finally {
    await fd.close();
  }
}
async function hashStream(source, size, service) {
  const digest = createHash('sha256');
  for await (const bytes of chunks(source, size)) {
    digest.update(bytes);
    if (service) await service();
  }
  return digest.digest('hex');
}
async function copyChecked(source, size, key, dest, service) {
  const digest = createHash('sha256');
  const fd = dest ? await fs.promises.open(dest, 'wx', 0o600) : null;
  try {
    for await (const bytes of chunks(source, size)) {
      digest.update(bytes);
      if (fd) await fd.writeFile(bytes);
      if (service) await service();
    }
    if (digest.digest('hex') !== key) throw corrupt();
    if (fd) await fd.sync();
  } finally {
    await fd?.close();
  }
}

function mark(dir) {
  const tmp = join(dir, randomUUID());
  try {
    fs.writeFileSync(tmp, '2', { flag: 'wx', mode: 0o600, flush: true });
    fs.renameSync(tmp, join(dir, 'files.version'));
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
function blobStore(runtime, dir, state) {
  const folder = join(dir, 'objects'),
    filename = join(dir, 'objects.db');
  const Database = createRequire(join(runtime, 'index.js'))('better-sqlite3');
  const location = (key) => {
    if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key)) throw corrupt();
    return join(folder, key);
  };
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  if (!fs.lstatSync(folder).isDirectory()) throw corrupt();
  if (!fs.existsSync(filename)) {
    if (state === '2')
      throw Error(
        'The packed object database is missing. Restore the complete Home profile.',
      );
    fs.closeSync(fs.openSync(filename, 'wx', 0o600));
  }
  if (!fs.lstatSync(filename).isFile()) throw corrupt();
  const db = new Database(filename, { fileMustExist: true });
  try {
    db.pragma('journal_mode=WAL');
    db.pragma('synchronous=FULL');
    if (state !== '2')
      db.exec(
        'CREATE TABLE IF NOT EXISTS objects(hash BLOB PRIMARY KEY,data BLOB NOT NULL) WITHOUT ROWID',
      );
    const get = db.prepare('SELECT data FROM objects WHERE hash=?').pluck();
    const insert = db.prepare('INSERT INTO objects(hash,data) VALUES (?,?)');
    function packed(key) {
      return get.get(Buffer.from(key, 'hex'));
    }
    function read(key) {
      const file = location(key);
      let data = packed(key);
      if (data === undefined) {
        let fd;
        try {
          fd = fs.openSync(
            file,
            fs.constants.O_RDONLY |
              fs.constants.O_NOFOLLOW |
              fs.constants.O_NONBLOCK,
          );
          const stat = fs.fstatSync(fd);
          if (!stat.isFile() || stat.size > 32 * 1024 * 1024) throw corrupt();
          data = fs.readFileSync(fd);
        } catch (e) {
          if (e.code === 'ENOENT') return null;
          throw e;
        } finally {
          if (fd !== undefined) fs.closeSync(fd);
        }
      }
      if (hash(data) !== key) throw corrupt();
      return data;
    }
    return {
      read: async (key) => read(key),
      chunks: (key, size) => chunks(location(key), size),
      async streamIn(source, file, stage, service) {
        const dest = location(file.sha256);
        // There is one in-flight copy per reviewed job. Reclaim an
        // interrupted partial before retrying, even on a nearly full disk.
        const tmp = join(stage, 'original.partial');
        await fs.promises.rm(tmp, { force: true });
        try {
          // Even when deduplicating, re-hash the selected source.
          const exists = fs.existsSync(dest);
          await copyChecked(
            source,
            file.size,
            file.sha256,
            exists ? null : tmp,
            service,
          );
          if (!exists) await fs.promises.rename(tmp, dest);
        } finally {
          await fs.promises.rm(tmp, { force: true });
        }
      },
      async verify(entry, service) {
        await copyChecked(
          location(entry.fingerprint),
          entry.size,
          entry.fingerprint,
          null,
          service,
        );
      },
      async exportCopy(entry, tmp) {
        await copyChecked(
          location(entry.fingerprint),
          entry.size,
          entry.fingerprint,
          tmp,
        );
        await copyChecked(tmp, entry.size, entry.fingerprint);
      },
      async write(key, data) {
        const file = location(key);
        if (hash(data) !== key) throw corrupt();
        if (read(key) !== null) return;
        if (data.length <= packLimit) {
          // Do not allow an older build to open a profile with packed references.
          if (state === '1') {
            mark(dir);
            state = '2';
          }
          insert.run(Buffer.from(key, 'hex'), Buffer.from(data));
          return;
        }
        const tmp = join(folder, randomUUID());
        try {
          fs.writeFileSync(tmp, data, { flag: 'wx', mode: 0o600, flush: true });
          fs.renameSync(tmp, file);
        } finally {
          fs.rmSync(tmp, { force: true });
        }
      },
      close: () => db.close(),
    };
  } catch (e) {
    db.close();
    throw e;
  }
}
module.exports = { blobStore, mark, packLimit, streamLimit, hashStream };
