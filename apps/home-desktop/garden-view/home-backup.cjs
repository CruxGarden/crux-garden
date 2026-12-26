// Encrypted snapshots of a CLOSED Home-v1. The store sees only opaque keys,
// encrypted objects, a public random vault salt and snapshot dates.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  createHash,
  createHmac,
  randomBytes,
  scrypt,
  createCipheriv,
  createDecipheriv,
  timingSafeEqual,
} = require('node:crypto');
const { promisify } = require('node:util');
const { setImmediate: yieldToOwner } = require('node:timers/promises');
const {
  check,
  hex,
  cleanPath,
  folder,
  stat,
  same,
  regular,
  readAt,
  read,
  withInput,
  snapshot,
  inspect,
} = require('./home-backup-profile.cjs');

const chunk = 4 * 1024 * 1024;
const inventoryPage = 1024;
const maxObject = 5 * 1024 * 1024;
const corrupt = 'An encrypted backup object is missing or damaged.';
const wrongKey = 'Incorrect recovery passphrase or damaged backup key.';
const exists =
  'Choose a new restore folder. Existing files cannot be replaced.';
const separate = 'Keep the backup destination separate from the Home profile.';
const saltName = createHash('sha256')
  .update('Crux Garden Home backup v1 salt')
  .digest('hex');
const publicHeader = Buffer.from('CGHB1');
const headerSize = publicHeader.length + 32 + 32; // salt and verifier
const driveRoots = new WeakMap();
function checkHeader(header) {
  check(
    Buffer.isBuffer(header) &&
      header.length === headerSize &&
      header.subarray(0, publicHeader.length).equals(publicHeader),
    wrongKey,
  );
}
function identifier(id) {
  check(hex(id), corrupt);
  return id;
}
function syncFolder(dir) {
  if (process.platform === 'win32') return;
  const fd = fs.openSync(
    dir,
    fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW,
  );
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
function within(parent, file) {
  const relative = path.relative(parent, file);
  return (
    !path.isAbsolute(relative) &&
    relative !== '..' &&
    !relative.startsWith('..' + path.sep)
  );
}
function separateDrive(store, directory) {
  const root = driveRoots.get(store);
  if (root)
    check(!within(root, directory) && !within(directory, root), separate);
}

// The selected folder must already be mounted. Never create it on another
// volume after unplug, or follow replacement directories.
async function driveStore(directory) {
  const base = folder(directory),
    device = stat(base);
  const root = path.join(base, 'Crux Garden Backups');
  const known = new Map([[base, device]]);
  function location(parts, make = false) {
    let dir = base;
    for (const name of ['', path.basename(root), ...parts]) {
      const parent = dir;
      if (name) dir = path.join(dir, name);
      if (!stat(dir)) {
        check(!known.has(dir), 'Reconnect the original backup drive.');
        if (!make) return;
        fs.mkdirSync(dir, { mode: 0o700 });
        syncFolder(parent);
      }
      const info = stat(dir);
      check(
        info.isDirectory() &&
          info.dev === device.dev &&
          (!known.has(dir) || same(known.get(dir), info)),
        'Reconnect the original backup drive.',
      );
      known.set(dir, info);
    }
    return dir;
  }
  function object(id, make) {
    const dir = location(['objects', identifier(id).slice(0, 2)], make);
    return dir && path.join(dir, id);
  }
  function writeExclusive(file, bytes) {
    const staging = fs.openSync(file, 'wx', 0o600);
    let staged;
    try {
      try {
        fs.writeFileSync(staging, bytes);
        fs.fsyncSync(staging);
      } finally {
        // Even a partial write can change the inode on exFAT.
        try {
          staged = fs.fstatSync(staging, { bigint: true });
        } finally {
          fs.closeSync(staging);
        }
      }
      check(same(staged, stat(file)), corrupt);
      return staged;
    } catch (error) {
      // Clean up a failed write only while the name still belongs to us.
      if (staged && same(staged, stat(file))) fs.unlinkSync(file);
      throw error;
    }
  }
  function removePending(temp, staged, published) {
    if (!same(staged, stat(temp))) return;
    try {
      fs.unlinkSync(temp);
    } catch (error) {
      // Readers reject objects with more than one link. Withdraw only
      // our new link if a busy temporary name would block every retry.
      if (!published) throw error;
      const dir = path.dirname(published);
      location(path.relative(root, dir).split(path.sep));
      const pending = stat(temp);
      if (
        same(staged, pending) &&
        pending.nlink === 2n &&
        same(staged, stat(published))
      ) {
        fs.unlinkSync(published);
        syncFolder(dir);
      }
      throw error;
    }
  }
  function publish(file, bytes) {
    const dir = path.dirname(file);
    const temp = path.join(dir, '.pending-' + randomBytes(16).toString('hex'));
    const staged = writeExclusive(temp, bytes);
    let fallback = false;
    let linked;
    try {
      fs.linkSync(temp, file);
      linked = file;
    } catch (error) {
      if (
        ['ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'EINVAL'].includes(
          error.code,
        )
      )
        fallback = true;
      else if (error.code !== 'EEXIST') throw error;
    } finally {
      removePending(temp, staged, linked);
    }
    if (fallback) {
      // On drives without hard links, write the same bytes exclusively.
      // Keep the handle from creation through flush for safe cleanup.
      location(path.relative(root, dir).split(path.sep));
      try {
        writeExclusive(file, bytes);
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
    syncFolder(dir);
  }
  function checkManifest(id) {
    // A date can survive a lost object. Without the passphrase we can
    // still require a regular file with room for the nonce, tag and body.
    const file = object(id, false);
    const info = file && stat(file);
    check(info && regular(info, chunk + 28) > 28, corrupt);
  }
  function existingObject(id, versions) {
    const file = object(id, false);
    const info = file && stat(file);
    check(info, corrupt);
    if (versions) {
      regular(info, chunk + 28);
      // Keep only an ordered digest, even for a drive with millions of
      // chunks. Access time can change during our own verification reads.
      const fields = [id, info.dev, info.ino, info.size, info.ctimeNs, info.mtimeNs];
      versions.update(fields.join(':') + '\n');
    }
    return file;
  }
  function record(file, id) {
    const createdAt = read(file, 64).toString('utf8');
    check(
      createdAt.length === 24 &&
        new Date(createdAt).toISOString() === createdAt,
      corrupt,
    );
    return { id, createdAt };
  }
  const store = {
    async missing(ids) {
      return ids.filter((id) => {
        const file = object(id, false);
        if (!file || !stat(file)) return true;
        regular(stat(file), maxObject);
        return false;
      });
    },
    async put(id, bytes) {
      check(Buffer.isBuffer(bytes) && bytes.length <= maxObject, corrupt);
      publish(object(id, true), bytes);
    },
    async get(id, versions) {
      const file = existingObject(id, versions);
      return read(file, id === saltName ? headerSize : maxObject);
    },
    checkChunk(id, versions) {
      existingObject(id, versions);
    },
    async commit(id) {
      checkManifest(id);
      const file = path.join(location(['snapshots'], true), identifier(id));
      publish(file, Buffer.from(new Date().toISOString()));
      return record(file, id);
    },
    async list() {
      const dir = location(['snapshots']);
      if (!dir) return { snapshots: [] };
      const snapshots = [];
      let unreadableSnapshots = 0;
      const ids = fs.readdirSync(dir).filter(hex);
      location(['snapshots']);
      for (const id of ids) {
        try {
          const receipt = record(path.join(dir, id), id);
          checkManifest(id);
          snapshots.push(receipt);
        } catch {
          // A torn date or missing manifest must not hide older copies.
          // Never repair or follow an unreadable entry during discovery.
          unreadableSnapshots++;
        }
      }
      if (snapshots.length) {
        // Every date depends on the same recovery header. Only its shape
        // can be checked before the owner enters the recovery phrase.
        try {
          checkHeader(await store.get(saltName));
        } catch {
          unreadableSnapshots += snapshots.length;
          snapshots.length = 0;
        }
      }
      // Losing the selected archive invalidates the entire listing.
      location(['snapshots']);
      return {
        snapshots: snapshots.sort((a, b) =>
          b.createdAt.localeCompare(a.createdAt),
        ),
        ...(unreadableSnapshots && { unreadableSnapshots }),
      };
    },
  };
  driveRoots.set(store, root);
  return store;
}

async function missing(store, ids) {
  const wanted = new Set(ids),
    answer = await store.missing([...wanted]);
  check(Array.isArray(answer) && answer.every((id) => wanted.has(id)), corrupt);
  return new Set(answer);
}
async function vault(store, passphrase, initialize, driveVersions) {
  check(
    typeof passphrase === 'string' &&
      passphrase.trim() &&
      Buffer.byteLength(passphrase) >= 12 &&
      Buffer.byteLength(passphrase) <= 1024 &&
      Buffer.from(passphrase).toString('utf8') === passphrase,
    'Use a recovery passphrase between 12 and 1024 UTF-8 bytes.',
  );
  const derive = async (salt) =>
    promisify(scrypt)(passphrase, salt, 64, {
      N: 65536,
      r: 8,
      p: 1,
      maxmem: 128 * 1024 * 1024,
    });
  const verifier = (key) =>
    createHmac('sha256', key.subarray(32))
      .update('Home backup key v1')
      .digest();
  let generated, key;
  if (initialize && (await missing(store, [saltName])).size) {
    const { snapshots, unreadableSnapshots = 0 } = await store.list();
    // Even a damaged record is evidence of an existing archive.
    check(snapshots.length === 0 && unreadableSnapshots === 0, wrongKey);
    const salt = randomBytes(32);
    key = await derive(salt);
    generated = Buffer.concat([publicHeader, salt, verifier(key)]);
    await store.put(saltName, generated);
  }
  // Concurrent initialization can only adopt the first published salt.
  const header = await store.get(saltName);
  checkHeader(header);
  if (!generated || !generated.equals(header))
    key = await derive(header.subarray(5, 37));
  check(timingSafeEqual(header.subarray(37), verifier(key)), wrongKey);
  const address = (kind, bytes) =>
    createHmac('sha256', key.subarray(32))
      .update('Home backup v1/' + kind + '/')
      .update(bytes)
      .digest('hex');
  const aad = (kind, id) =>
    Buffer.from('Home backup v1/' + kind + '/' + identifier(id));
  function encrypt(kind, id, bytes) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key.subarray(0, 32), nonce);
    cipher.setAAD(aad(kind, id));
    const body = cipher.update(bytes);
    return Buffer.concat([nonce, body, cipher.final(), cipher.getAuthTag()]);
  }
  async function fetch(kind, id) {
    const encrypted = driveVersions && kind === 'chunk'
      ? await store.get(identifier(id), driveVersions)
      : await store.get(identifier(id));
    check(
      Buffer.isBuffer(encrypted) &&
        encrypted.length >= 28 &&
        encrypted.length <= chunk + 28,
      corrupt,
    );
    try {
      const decipher = createDecipheriv(
        'aes-256-gcm',
        key.subarray(0, 32),
        encrypted.subarray(0, 12),
      );
      decipher.setAAD(aad(kind, id));
      decipher.setAuthTag(encrypted.subarray(-16));
      const bytes = Buffer.concat([
        decipher.update(encrypted.subarray(12, -16)),
        decipher.final(),
      ]);
      check(address(kind, bytes) === id, corrupt);
      return bytes;
    } catch {
      throw new Error(corrupt);
    }
  }
  async function save(kind, id, bytes, fresh) {
    check(bytes.length <= chunk, corrupt);
    if (fresh) await store.put(id, encrypt(kind, id, bytes));
    // Only a remote service may vouch for blobs already in its immutable
    // index. Verify every new transfer and every drive object by readback.
    if (fresh || store.remote !== true) await fetch(kind, id);
  }
  async function manifest(kind, value) {
    const bytes = Buffer.from(JSON.stringify(value));
    const id = address(kind, bytes);
    await save(kind, id, bytes, (await missing(store, [id])).size > 0);
    return id;
  }
  return {
    address,
    save,
    manifest,
    fetch,
    async commit(id) {
      // A long transfer can outlive the drive header we unlocked.
      if (driveRoots.has(store))
        check(header.equals(await store.get(saltName)), wrongKey);
      return store.commit(id);
    },
    close() {
      key.fill(0);
    },
  };
}

function progressOf({ files, bytes }) {
  return { files, bytes };
}
async function backup({
  directory,
  objectsDirectory,
  store,
  passphrase,
  progress,
}) {
  const source = folder(directory);
  const objects = folder(objectsDirectory ?? path.join(source, 'objects'));
  separateDrive(store, source);
  separateDrive(store, objects);
  if (
    objectsDirectory &&
    stat(path.join(path.dirname(objects), 'files.version'))
  )
    separateDrive(store, path.dirname(objects));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'home-backup-'));
  let keys;
  try {
    const { version, loose, checkClosed } = snapshot(source, objects, tmp);
    const versions = driveRoots.has(store) ? createHash('sha256') : undefined;
    keys = await vault(store, passphrase, true, versions);
    const totals = { files: 1, bytes: 1, uploadedBytes: 0, reusedBytes: 0 };
    const pages = [];
    let rows = [],
      batch = [],
      buffered = 0;
    async function flush() {
      if (!batch.length) return;
      await yieldToOwner();
      const absent = await missing(
        store,
        batch.map((b) => b.id),
      );
      for (const { name, id, size, offset, bytes } of batch) {
        const fresh = absent.delete(id);
        await keys.save('chunk', id, bytes, fresh);
        totals[fresh ? 'uploadedBytes' : 'reusedBytes'] += bytes.length;
        totals.bytes += bytes.length;
        if (offset + bytes.length === size) totals.files++;
        rows.push([name, size, offset, id]);
        if (rows.length === inventoryPage) {
          pages.push(await keys.manifest('page', rows));
          rows = [];
        }
        progress?.(progressOf(totals));
      }
      batch = [];
      buffered = 0;
    }
    async function file(name, sourceFile, expected) {
      const info = stat(sourceFile),
        size = regular(info);
      if (expected !== undefined) check(size === expected);
      const hash = createHash('sha256');
      for (let offset = 0; offset < size || offset === 0; offset += chunk) {
        const bytes = withInput(sourceFile, (fd, length) => {
          check(length === size);
          return readAt(fd, Math.min(chunk, size - offset), offset);
        });
        hash.update(bytes);
        batch.push({
          name,
          id: keys.address('chunk', bytes),
          size,
          offset,
          bytes,
        });
        buffered += bytes.length;
        if (batch.length >= 256 || buffered >= 16 * 1024 * 1024) await flush();
      }
      const after = stat(sourceFile);
      check(same(info, after) && info.ctimeNs === after.ctimeNs);
      if (expected !== undefined) check(hash.digest('hex') === name.slice(8));
    }
    await file('files.db', path.join(tmp, 'files.db'));
    if (stat(path.join(tmp, 'objects.db')))
      await file('objects.db', path.join(tmp, 'objects.db'));
    for (const name of [...loose.keys()].sort())
      await file('objects/' + name, path.join(objects, name), loose.get(name));
    await flush();
    if (rows.length) pages.push(await keys.manifest('page', rows));
    checkClosed();
    const id = await keys.manifest('snapshot', {
      version: 1,
      marker: version,
      ...progressOf(totals),
      pages,
      nonce: randomBytes(16).toString('hex'),
    });
    await yieldToOwner();
    progress?.(progressOf(totals));
    // Early chunks can disappear or change during a long copy. Recheck
    // their versions in authenticated inventory order, without a second
    // full media read or an in-memory copy of the entire inventory.
    if (versions) {
      const current = createHash('sha256');
      let checked = 0;
      for (const page of pages) {
        const data = await keys.fetch('page', page);
        const entries = JSON.parse(data.toString('utf8'));
        for (const [, , , part] of entries) {
          store.checkChunk(part, current);
          if (++checked % 128 === 0) {
            await yieldToOwner();
            progress?.(progressOf(totals));
          }
        }
      }
      check(current.digest('hex') === versions.digest('hex'), corrupt);
      // Even a short final batch can block on a removable drive. Process a
      // queued Stop before the last manifest and recovery-header checks.
      if (checked % 128) {
        await yieldToOwner();
        progress?.(progressOf(totals));
      }
      await keys.fetch('snapshot', id);
    }
    checkClosed();
    const receipt = await keys.commit(id);
    check(receipt.id === id, corrupt);
    return { ...totals, id, createdAt: receipt.createdAt };
  } finally {
    keys?.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// On macOS, exFAT adds AppleDouble metadata for the entries we create.
// Never treat it as a restored object or follow it as a link.
function contents(dir) {
  const names = new Set(fs.readdirSync(dir));
  if (process.platform === 'darwin') {
    for (const name of names) {
      const original = name.slice(2);
      if (
        name.startsWith('._') &&
        !original.startsWith('.') &&
        names.has(original)
      ) {
        regular(stat(path.join(dir, name)));
        names.delete(name);
      }
    }
  }
  return [...names];
}

function restoredFolder(dir, selected, checkDestination) {
  const parent = folder(path.dirname(dir));
  function checkParent() {
    // The worker creates Recovered-* beneath the owner's chosen folder.
    // Both must still match before writing, finalizing or cleaning up.
    checkDestination?.();
    check(
      same(selected, stat(parent)),
      'Reconnect the original restore folder.',
    );
  }
  checkParent();
  check(!stat(dir), exists);
  fs.mkdirSync(dir, { mode: 0o700 });
  const root = stat(dir),
    loose = path.join(dir, 'objects');
  const made = new Map();
  let sub;
  function current() {
    checkParent();
    check(
      same(root, stat(folder(dir))) && (!sub || same(sub, stat(folder(loose)))),
      exists,
    );
  }
  function create(name) {
    current();
    const file = path.join(dir, name);
    const fd = fs.openSync(file, 'wx', 0o600);
    made.set(file, fs.fstatSync(fd, { bigint: true }));
    return fd;
  }
  // A path can retain its inode even after another writer replaces its
  // contents. Check across every download and again before cleanup.
  function unchanged(file) {
    const expected = made.get(file);
    const info = stat(file);
    return (
      same(expected, info) &&
      info.nlink === 1n &&
      info.ctimeNs === expected.ctimeNs &&
      info.mtimeNs === expected.mtimeNs &&
      info.size === expected.size
    );
  }
  function write(name, fd, bytes) {
    current();
    const file = path.join(dir, name);
    check(unchanged(file), exists);
    try {
      fs.writeFileSync(fd, bytes);
    } finally {
      // exFAT can assign a different inode at first allocation. Remember
      // our open handle's new state even after a partial disk-full write.
      const info = fs.fstatSync(fd, { bigint: true });
      check(same(info, stat(file)) && info.nlink === 1n, exists);
      made.set(file, info);
    }
  }
  function verified(file) {
    const current = stat(file);
    check(same(made.get(file), current), exists);
    made.set(file, current);
  }
  function cleanup() {
    // Only remove files created here. Never recursively delete a caller path.
    try {
      current();
      // Withdraw the completion marker before removing anything it describes.
      // If someone owns or locks the marker, leave the contents intact.
      const marker = path.join(dir, 'files.version');
      if (stat(marker)) {
        if (!unchanged(marker)) return;
        fs.unlinkSync(marker);
        syncFolder(dir);
        current();
        if (stat(marker)) return;
      }
      for (const file of made.keys()) {
        if (file === marker || !unchanged(file)) continue;
        try {
          fs.unlinkSync(file);
        } catch (error) {
          // A locked file need not strand all the other plaintext.
          if (!['EBUSY', 'EACCES', 'EPERM'].includes(error.code)) throw error;
          current();
          if (stat(marker)) return;
        }
      }
      if (sub) fs.rmdirSync(loose);
      fs.rmdirSync(dir);
    } catch {
      /* Leave a changed or inaccessible destination alone. */
    }
  }
  try {
    fs.mkdirSync(loose, { mode: 0o700 });
    sub = stat(loose);
  } catch (error) {
    cleanup();
    throw error;
  }
  function complete(marker) {
    current();
    for (const file of made.keys()) check(unchanged(file), exists);
    check(
      contents(dir).every(
        (name) => name === 'objects' || made.has(path.join(dir, name)),
      ) && contents(loose).every((name) => made.has(path.join(loose, name))),
      exists,
    );
    syncFolder(loose);
    syncFolder(dir);
    // Home refuses to open an incomplete directory without this marker.
    const fd = create('files.version');
    try {
      write('files.version', fd, marker);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    current();
    syncFolder(dir);
    syncFolder(parent);
    // The last write can fail silently or outlive the selected drive.
    // Verify the exact version from the snapshot before reporting success.
    current();
    const file = path.join(dir, 'files.version');
    check(unchanged(file), exists);
    check(read(file, 1).toString() === marker, corrupt);
  }
  return {
    dir,
    loose,
    current,
    create,
    write,
    verified,
    cleanup,
    complete,
  };
}

async function restore({
  directory,
  store,
  passphrase,
  id,
  progress,
  checkDestination,
}) {
  identifier(id);
  const dir = cleanPath(directory);
  // A slow key or snapshot read can outlast a removable drive connection.
  // Pin the chosen folder before either await, even on the same device.
  const selected = stat(folder(path.dirname(dir)));
  check(!stat(dir), exists);
  separateDrive(store, dir);
  const keys = await vault(store, passphrase, false);
  let target, fd;
  try {
    const getJSON = async (kind, key) =>
      JSON.parse((await keys.fetch(kind, key)).toString('utf8'));
    const root = await getJSON('snapshot', id);
    check(
      root?.version === 1 &&
        ['1', '2'].includes(root.marker) &&
        Number.isSafeInteger(root.files) &&
        root.files >= 2 &&
        Number.isSafeInteger(root.bytes) &&
        root.bytes > 1 &&
        Array.isArray(root.pages) &&
        root.pages.length &&
        root.pages.every(hex),
      corrupt,
    );
    target = restoredFolder(dir, selected, checkDestination);
    const totals = { files: 1, bytes: 1 };
    let last = '',
      offset = 0,
      size,
      digest,
      sinceYield = 0;
    for (const page of root.pages) {
      const entries = await getJSON('page', page);
      check(
        Array.isArray(entries) &&
          entries.length > 0 &&
          entries.length <= inventoryPage,
        corrupt,
      );
      for (const entry of entries) {
        if (++sinceYield === 16) {
          await yieldToOwner();
          sinceYield = 0;
        }
        check(Array.isArray(entry) && entry.length === 4, corrupt);
        const [name, length, start, part] = entry;
        check(
          typeof name === 'string' &&
            (name === 'files.db' ||
              name === 'objects.db' ||
              (name.startsWith('objects/') && hex(name.slice(8)))) &&
            Number.isSafeInteger(length) &&
            length >= 0 &&
            Number.isSafeInteger(start) &&
            start === offset &&
            length <= root.bytes &&
            hex(part),
          corrupt,
        );
        if (!offset) {
          check(
            name > last &&
              (last || name === 'files.db') &&
              totals.files < root.files,
            corrupt,
          );
          fd = target.create(name);
          last = name;
          size = length;
          digest = createHash('sha256');
        }
        check(name === last && size === length, corrupt);
        const bytes = await keys.fetch('chunk', part);
        check(
          bytes.length === Math.min(chunk, size - offset) &&
            totals.bytes + bytes.length <= root.bytes,
          corrupt,
        );
        target.write(name, fd, bytes);
        digest.update(bytes);
        offset += bytes.length;
        totals.bytes += bytes.length;
        if (offset === size) {
          fs.fsyncSync(fd);
          // A delayed disk error can arrive after close releases the
          // descriptor. Never retry it in the failure handler.
          const finished = fd;
          fd = undefined;
          fs.closeSync(finished);
          const expected = digest.digest('hex');
          if (name.startsWith('objects/'))
            check(expected === name.slice(8), corrupt);
          target.current();
          withInput(path.join(dir, name), (file, n) => {
            check(n === size, corrupt);
            const hash = createHash('sha256');
            for (let off = 0; off < size; off += chunk)
              hash.update(readAt(file, Math.min(size - off, chunk), off));
            check(hash.digest('hex') === expected, corrupt);
          });
          target.verified(path.join(dir, name));
          totals.files++;
          offset = 0;
          // The last download may have Stop queued directly behind it.
          // Let the worker receive it before the synchronous integrity scan.
          if (totals.files === root.files) await yieldToOwner();
        }
        progress?.(progressOf(totals));
      }
    }
    check(
      !offset && totals.files === root.files && totals.bytes === root.bytes,
      corrupt,
    );
    target.current();
    const loose = inspect(dir, root.marker, target.loose);
    check(loose.size === contents(target.loose).length, corrupt);
    // The scan itself may take time. Progress checks for cancellation
    // before the completion marker makes this Home usable.
    await yieldToOwner();
    progress?.(progressOf(totals));
    target.complete(root.marker);
    return { id, ...totals };
  } catch (error) {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // Preserve the original write failure and still clean up our files.
      }
    }
    target?.cleanup();
    throw error;
  } finally {
    keys.close();
  }
}
module.exports = { backup, restore, driveStore };
