// The owner publishes immutable bytes before the graph transaction can refer
// to them. A failed graph commit may leave an unreferenced, reusable object.
const fs = require('node:fs');
const { join } = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { createRequire } = require('node:module');
const { prefixBytes, excerpt } = require('./atlas-text.cjs');
const { maxPreviewBytes, imageHeader } = require('./atlas-image.cjs');
const packLimit = 64 * 1024;
const streamLimit = 1024 * 1024;
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const corrupt = () => Error('A stored file failed its integrity check.');

// Reuse one buffer. Consumers must finish with each slice before advancing.
async function* chunks(file, size, limit = size, invalid = corrupt) {
  const fd = await fs.promises.open(
    file,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
  );
  try {
    const stat = await fd.stat();
    if (!stat.isFile() || stat.size !== size) throw invalid();
    const buf = Buffer.allocUnsafe(Math.min(streamLimit, limit));
    let count = 0;
    while (count < limit) {
      const { bytesRead } = await fd.read(
        buf,
        0,
        Math.min(buf.length, limit - count),
        count,
      );
      if (!bytesRead) throw invalid();
      count += bytesRead;
      yield buf.subarray(0, bytesRead);
    }
    if ((await fd.stat()).size !== size) throw invalid();
  } finally {
    await fd.close();
  }
}
async function hashStream(source, size, service, invalid = corrupt) {
  const digest = createHash('sha256');
  for await (const bytes of chunks(source, size, size, invalid)) {
    digest.update(bytes);
    if (service) await service();
  }
  return digest.digest('hex');
}
async function copyChecked(source, size, key, dest, service, record) {
  const prefix =
    record && size > maxPreviewBytes ? Buffer.alloc(prefixBytes) : null;
  let copied = 0;
  const digest = createHash('sha256');
  const fd = dest ? await fs.promises.open(dest, 'wx', 0o600) : null;
  try {
    for await (const bytes of chunks(source, size)) {
      digest.update(bytes);
      if (prefix && copied < prefixBytes) copied += bytes.copy(prefix, copied);
      if (fd) await fd.writeFile(bytes);
      if (service) await service();
    }
    if (digest.digest('hex') !== key) throw corrupt();
    if (fd) await fd.sync();
    if (prefix) record(key, prefix);
  } finally {
    await fd?.close();
  }
}

// One private, digest-named partial per unfinished original. A crash may
// leave a short or torn tail. Compare the prefix against the selected source
// and overwrite from the first bad byte range. Never trust a byte count alone.
async function resumeCopy(source, file, tmp, service, signal, changed) {
  const { O_CREAT, O_RDWR, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  const fd = await fs.promises.open(
    tmp,
    O_CREAT | O_RDWR | O_NOFOLLOW | O_NONBLOCK,
    0o600,
  );
  try {
    const stat = await fd.stat();
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > file.size)
      throw corrupt();
    const digest = createHash('sha256');
    const compare = Buffer.allocUnsafe(streamLimit);
    let prefix = stat.size,
      offset = 0,
      dirty = 0;
    for await (const bytes of chunks(source, file.size, file.size, changed)) {
      if (signal?.aborted) {
        await fd.sync();
        return false;
      }
      digest.update(bytes);
      const length = Math.min(bytes.length, Math.max(0, prefix - offset));
      let done = 0;
      if (length) {
        const { bytesRead } = await fd.read(compare, 0, length, offset);
        if (
          bytesRead === length &&
          compare.subarray(0, length).equals(bytes.subarray(0, length))
        )
          done = length;
        else prefix = offset;
      }
      while (done < bytes.length) {
        const { bytesWritten } = await fd.write(
          bytes,
          done,
          bytes.length - done,
          offset + done,
        );
        if (!bytesWritten) throw corrupt();
        done += bytesWritten;
        dirty += bytesWritten;
      }
      offset += bytes.length;
      if (dirty >= 32 * streamLimit) {
        await fd.sync();
        dirty = 0;
      }
      if (service) await service();
    }
    if (digest.digest('hex') !== file.sha256) throw changed();
    await fd.sync();
    const saved = await fs.promises.lstat(tmp);
    if (
      !saved.isFile() ||
      saved.size !== file.size ||
      saved.nlink !== 1 ||
      saved.ino !== stat.ino ||
      saved.dev !== stat.dev
    )
      throw corrupt();
    return !signal?.aborted;
  } finally {
    await fd.close();
  }
}
function partialSize(stage, file) {
  const stat = fs.lstatSync(join(stage, file.sha256 + '.partial'), {
    throwIfNoEntry: false,
  });
  if (!stat) return 0;
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > file.size)
    throw corrupt();
  return stat.size;
}

// A file flush alone does not persist the name created by rename on Linux.
// Windows does not expose directory handles through Node's openSync.
function syncDirectory(dir) {
  if (process.platform === 'win32') return;
  const { O_RDONLY, O_DIRECTORY, O_NOFOLLOW } = fs.constants;
  const fd = fs.openSync(dir, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function mark(dir) {
  const tmp = join(dir, randomUUID());
  try {
    fs.writeFileSync(tmp, '2', { flag: 'wx', mode: 0o600, flush: true });
    fs.renameSync(tmp, join(dir, 'files.version'));
    syncDirectory(dir);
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
  if (state !== '2') fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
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
    // Also settle any names left visible by an interrupted previous owner.
    syncDirectory(dir);
    syncDirectory(folder);
    let pendingSync = false;
    function publishLoose() {
      // If sync fails, require another attempt even when the file now
      // exists. Otherwise deduplication could bypass the failed flush.
      pendingSync = true;
      syncDirectory(folder);
      pendingSync = false;
    }
    db.pragma('journal_mode=WAL');
    db.pragma('synchronous=FULL');
    if (state !== '2')
      db.exec(
        'CREATE TABLE IF NOT EXISTS objects(hash BLOB PRIMARY KEY,data BLOB NOT NULL) WITHOUT ROWID',
      );
    const get = db
      .prepare(
        'SELECT CASE WHEN length(data)<=? THEN data END FROM objects WHERE hash=?',
      )
      .pluck();
    const insert = db.prepare('INSERT INTO objects(hash,data) VALUES (?,?)');
    function packed(key) {
      const data = get.get(packLimit, Buffer.from(key, 'hex'));
      if (data === null) throw corrupt();
      return data;
    }
    // Only a whole, verified object can attest its own prefix. No plaintext
    // or names in this optional index. A missing row leaves Meta on metadata.
    db.exec(
      'CREATE TABLE IF NOT EXISTS preview_prefix_v1(hash BLOB PRIMARY KEY,digest BLOB NOT NULL) WITHOUT ROWID',
    );
    const recordPrefix = db.prepare(
      'INSERT OR IGNORE INTO preview_prefix_v1(hash,digest) VALUES(?,?)',
    );
    const proof = db
      .prepare('SELECT digest FROM preview_prefix_v1 WHERE hash=?')
      .pluck();
    function remember(key, bytes) {
      const prefix = Buffer.from(bytes.subarray(0, prefixBytes));
      if (imageHeader(prefix) || excerpt(prefix, true))
        recordPrefix.run(
          Buffer.from(key, 'hex'),
          createHash('sha256').update(prefix).digest(),
        );
    }
    function read(key, limit = 32 * 1024 * 1024) {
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
          if (!stat.isFile() || stat.size > limit) throw corrupt();
          // A concurrent change cannot turn a stat-sized preview into
          // an unbounded read. Short reads and growth fail closed.
          data = Buffer.allocUnsafe(stat.size);
          let used = 0;
          while (used < data.length) {
            const n = fs.readSync(fd, data, used, data.length - used, used);
            if (!n) throw corrupt();
            used += n;
          }
          if (fs.fstatSync(fd).size !== stat.size) throw corrupt();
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
      preview: { read: async (key) => read(key, maxPreviewBytes) },
      visit: { read: async (key) => read(key, 16 * 1024 * 1024) },
      // Media libraries never hand out a writable path or materialize
      // a player copy. Small packed files are verified in memory.
      async mediaPrefix({ fingerprint, size }) {
        if (size <= packLimit) return read(fingerprint, packLimit);
        for await (const data of chunks(
          location(fingerprint),
          size,
          Math.min(size, maxPreviewBytes),
        ))
          return data;
      },
      async *mediaRange({ fingerprint, size }, start, end) {
        if (
          !Number.isSafeInteger(size) ||
          !Number.isSafeInteger(start) ||
          !Number.isSafeInteger(end) ||
          start < 0 ||
          end < start ||
          end >= size
        )
          throw corrupt();
        if (size <= packLimit) {
          const data = read(fingerprint, packLimit);
          if (data?.length !== size) throw corrupt();
          yield data.subarray(start, end + 1);
          return;
        }
        const file = await fs.promises.open(
          location(fingerprint),
          fs.constants.O_RDONLY |
            fs.constants.O_NOFOLLOW |
            fs.constants.O_NONBLOCK,
        );
        try {
          const stat = await file.stat();
          if (!stat.isFile() || stat.size !== size) throw corrupt();
          for (let offset = start; offset <= end; ) {
            const buf = Buffer.allocUnsafe(
              Math.min(256 * 1024, end - offset + 1),
            );
            const { bytesRead } = await file.read(buf, 0, buf.length, offset);
            if (!bytesRead) throw corrupt();
            offset += bytesRead;
            yield buf.subarray(0, bytesRead);
          }
        } finally {
          await file.close();
        }
      },
      async previewPrefix({ fingerprint: key, size }) {
        if (!Number.isSafeInteger(size) || size <= maxPreviewBytes)
          throw corrupt();
        const file = location(key);
        const expected = proof.get(Buffer.from(key, 'hex'));
        if (!expected) return;
        const prefix = Buffer.alloc(prefixBytes);
        let offset = 0;
        for await (const part of chunks(file, size, prefixBytes))
          offset += part.copy(prefix, offset);
        if (
          offset !== prefixBytes ||
          !createHash('sha256').update(prefix).digest().equals(expected)
        )
          throw corrupt();
        return prefix;
      },
      chunks: (key, size) => chunks(location(key), size),
      hasLoose(file) {
        const stat = fs.lstatSync(location(file.sha256), {
          throwIfNoEntry: false,
        });
        return !!stat && stat.isFile() && stat.size === file.size;
      },
      async streamIn(source, file, stage, service, signal, changed = corrupt) {
        const dest = location(file.sha256);
        if (pendingSync) publishLoose();
        if (fs.existsSync(dest)) {
          // A mismatch here concerns the selected source. The stored
          // object has its own independent verification after import.
          if (
            (await hashStream(source, file.size, service, changed)) !==
            file.sha256
          )
            throw changed();
          return !signal?.aborted;
        }
        const tmp = join(stage, file.sha256 + '.partial');
        if (!(await resumeCopy(source, file, tmp, service, signal, changed)))
          return false;
        await fs.promises.rename(tmp, dest);
        publishLoose();
        return true;
      },
      async verify(entry, service) {
        await copyChecked(
          location(entry.fingerprint),
          entry.size,
          entry.fingerprint,
          null,
          service,
          remember,
        );
      },
      async exportCopy(entry, tmp) {
        await copyChecked(
          location(entry.fingerprint),
          entry.size,
          entry.fingerprint,
          tmp,
        );
        await copyChecked(
          tmp,
          entry.size,
          entry.fingerprint,
          null,
          null,
          remember,
        );
      },
      async write(key, data) {
        const file = location(key);
        if (hash(data) !== key) throw corrupt();
        if (pendingSync) publishLoose();
        if (read(key) !== null) {
          if (data.length > maxPreviewBytes) remember(key, data);
          return;
        }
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
          publishLoose();
          if (data.length > maxPreviewBytes) remember(key, data);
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
module.exports = {
  syncDirectory,
  partialSize,
  blobStore,
  mark,
  packLimit,
  streamLimit,
  hashStream,
};
