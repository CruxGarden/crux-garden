// Desktop only. Reuse Migrate's file engine with the Home installation's
// database. A job reserves IDs before the first create, so replay is idempotent.
const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const { randomUUID, createHash } = require('node:crypto');
const {
  inventory,
  inside,
  checkedPath,
  safeName,
  hashFile,
} = require('../../../packages/migration-engine/src/files.ts');
const idle = () => {};
const key = 'files:migrate:1';
// Reusing a path after a pause does not guarantee it still refers to the
// selected folder. Bind every ancestor of a reviewed file, including the
// selected root. Keep full-width device/inode numbers out of JSON.
async function folderFingerprint(root, name) {
  const digest = createHash('sha256');
  let dir = root;
  const parts = name.split('/');
  parts.pop();
  for (const part of ['', ...parts]) {
    dir = path.join(dir, part);
    const stat = await fs.promises.lstat(dir, { bigint: true });
    if (!stat.isDirectory()) throw Error('Expected a regular folder.');
    digest.update(`${stat.dev}:${stat.ino}/`);
  }
  return digest.digest('hex');
}

async function checkSource(root, file, reviewing = false) {
  if (!file?.folders)
    throw Error('Keep completed copies and review the source again.');
  try {
    const source = await checkedPath(root, file.path);
    if (
      (await folderFingerprint(root, file.path)) !== file.folders ||
      !(await fs.promises.lstat(source)).isFile()
    )
      throw Error();
  } catch {
    if (reviewing) throw Error('Source changed. Choose the files again.');
    throw Error(
      'Restore the original folder and files, then choose Resume. Or keep completed copies and review the source again.',
    );
  }
}

// Review one directory at a time. Collision keys are local to each parent.
// Keep the archive and explicit selection limits in the shared engine intact.
async function* walk(root, job, prefix = '') {
  const names = await fs.promises.readdir(path.join(root, prefix));
  const seen = new Set();
  for (const part of names.sort((a, b) => a.localeCompare(b))) {
    if (part.startsWith('.')) {
      job.excluded++;
      continue;
    }
    const name = safeName(prefix + part);
    const normalized = part.normalize('NFC').toLowerCase();
    if (seen.has(normalized) || part.includes('\uFFFD'))
      throw Error('Ambiguous filename: ' + name);
    seen.add(normalized);
    const full = await checkedPath(root, name);
    const stat = await fs.promises.lstat(full);
    if (stat.isDirectory()) yield* walk(root, job, name + '/');
    else if (stat.isFile())
      yield { path: name, size: stat.size, modified: stat.mtimeMs };
    else throw Error('Links and special files are not supported.');
  }
}

const digest = (data) => createHash('sha256').update(data).digest('hex');
const total = (job) => job.length ?? job.entries.length;
const pageSize = 256;
function writePage(stage, name, value) {
  const data = JSON.stringify(value);
  fs.writeFileSync(path.join(stage, name), data, {
    flag: 'wx',
    mode: 0o600,
    flush: true,
  });
  return digest(data);
}
function readPage(stage, name, expected) {
  const fd = fs.openSync(
    path.join(stage, name),
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW,
  );
  try {
    if (!fs.fstatSync(fd).isFile()) throw Error('Invalid migration inventory.');
    const data = fs.readFileSync(fd);
    if (digest(data) !== expected)
      throw Error('Migration inventory changed. Review the source again.');
    return JSON.parse(data);
  } finally {
    fs.closeSync(fd);
  }
}
function* pages(job, stage) {
  if (job.entries) {
    yield job.entries;
    return;
  }
  const hashes = readPage(stage, 'manifest', job.manifest);
  for (const [i, hash] of hashes.entries())
    yield readPage(stage, 'page-' + i, hash);
}

async function inspect(
  profile,
  urls,
  folder,
  destination,
  limit,
  progress = idle,
) {
  if (!Number.isSafeInteger(limit) || limit < 1)
    throw Error('Library is full.');
  const paths = urls.map(fileURLToPath);
  if (
    !paths.length ||
    (folder && (paths.length !== 1 || !fs.lstatSync(paths[0]).isDirectory()))
  )
    throw Error('Choose a regular folder.');
  const root = fs.realpathSync(folder ? paths[0] : path.dirname(paths[0]));
  if (
    (inside(root, fs.realpathSync(profile)) && folder) ||
    inside(fs.realpathSync(profile), root)
  )
    throw Error('Choose a source separate from Garden storage.');
  if (!folder && paths.some((p) => fs.realpathSync(path.dirname(p)) !== root))
    throw Error('Choose files from one folder.');
  const job = {
    root,
    destination,
    job: randomUUID(),
    count: 0,
    excluded: 0,
    bytes: 0,
    completed: 0,
    names: [],
    length: 0,
  };
  const files = folder
    ? walk(root, job)
    : await inventory(
        root,
        idle,
        paths.map((p) => path.basename(p)),
      );
  let entries = [],
    stage;
  const hashes = [],
    parents = [];
  function flush() {
    stage ??= staging(profile, job);
    hashes.push(writePage(stage, 'page-' + hashes.length, entries));
    entries = [];
  }
  try {
    for await (const f of files) {
      if (f.size > 32 * 1024 * 1024)
        throw Error('Choose files up to 32 MiB each.');
      job.bytes += f.size;
      if (job.bytes > 1024 ** 4) throw Error('Source exceeds 1 TiB.');
      const parts = f.path.split('/'),
        title = parts.pop();
      if (folder) parts.unshift(path.basename(root));
      let depth = 0;
      while (depth < parts.length && parents[depth]?.title === parts[depth])
        depth++;
      parents.length = depth;
      const missing = parts.length - depth;
      if (job.length + missing + 1 > limit)
        throw Error(
          'Not enough room in this library. Each file and folder counts as one item.',
        );
      // Keep each new ancestor together with its first leaf.
      if (entries.length + missing + 1 > pageSize) flush();
      while (depth < parts.length) {
        const parent = {
          title: parts[depth++],
          parent: parents.at(-1)?.id ?? destination,
          id: randomUUID(),
        };
        parents.push(parent);
        entries.push(parent);
      }
      const source = await checkedPath(root, f.path);
      const file = {
        ...f,
        folders: await folderFingerprint(root, f.path),
        sha256: await hashFile(source, idle),
      };
      await checkSource(root, file, true);
      entries.push({
        title,
        parent: parents.at(-1)?.id ?? destination,
        id: randomUUID(),
        file,
      });
      job.length += missing + 1;
      job.count++;
      if (job.count % pageSize === 0) progress(job.count, 0);
      if (job.names.length < 4) job.names.push(title);
    }
    if (!job.count) throw Error('Choose at least one file.');
    if (stage) {
      flush();
      job.manifest = writePage(stage, 'manifest', hashes);
    } else job.entries = entries;
    return job;
  } catch (error) {
    if (stage) cleanup(profile, job);
    throw error;
  }
}

function staging(dir, job) {
  if (!/^[a-f0-9-]{36}$/.test(job.job))
    throw Error('Invalid migration checkpoint.');
  let base = fs.realpathSync(dir);
  for (const part of ['staging', job.job]) {
    base = path.join(base, part);
    if (!fs.existsSync(base)) fs.mkdirSync(base, { mode: 0o700 });
    if (!fs.lstatSync(base).isDirectory() || fs.realpathSync(base) !== base)
      throw Error('Invalid staging folder.');
  }
  return base;
}
function cleanup(dir, job) {
  const stage = staging(dir, job);
  fs.rmSync(stage, { recursive: true, force: true });
}
async function readReviewed(root, file) {
  // The complete reviewed file fits the per-file bound. Read only
  // that many bytes through a no-follow descriptor. The store already
  // stages, flushes and atomically publishes the content-addressed copy.
  const fd = fs.openSync(
    await checkedPath(root, file.path),
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
  );
  try {
    const bytes = Buffer.alloc(file.size);
    const stat = fs.fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.size !== file.size ||
      fs.readSync(fd, bytes, 0, file.size, 0) !== file.size ||
      digest(bytes) !== file.sha256
    )
      throw Error('The source changed. Review it again.');
    await checkSource(root, file);
    return bytes;
  } finally {
    fs.closeSync(fd);
  }
}
// Flush small upcoming blobs concurrently into private staging. Recheck the
// source at commit and publish only on the runtime's normal store.write call.
async function prepare(job, stage, group, store) {
  const ready = new Map();
  await Promise.all(
    group.map(async ({ file }) => {
      if (!file || file.size > 256 * 1024 || ready.has(file.sha256)) return;
      const tmp = path.join(stage, randomUUID());
      ready.set(file.sha256, tmp);
      try {
        await checkSource(job.root, file);
        const bytes = await readReviewed(job.root, file);
        await fs.promises.writeFile(tmp, bytes, {
          flag: 'wx',
          mode: 0o600,
          flush: true,
        });
      } catch {
        // The foreground path must report any error in source order.
        ready.delete(file.sha256);
        fs.rmSync(tmp, { force: true });
      }
    }),
  );
  return {
    read: store.read.bind(store),
    async write(key, bytes) {
      const tmp = ready.get(key);
      if (!tmp) return store.write(key, bytes);
      await store.publish(key, tmp);
      ready.delete(key);
    },
    dispose() {
      for (const tmp of ready.values()) fs.rmSync(tmp, { force: true });
    },
  };
}
async function transfer({ job, db, dir, scope, store, put, progress, signal }) {
  const through = job.completed;
  if (!Number.isSafeInteger(through) || through < 0 || through > total(job))
    throw Error('Invalid migration checkpoint.');
  const stage = staging(dir, job);
  await db.putSetting(key, JSON.stringify(job));
  // Checkpointed copies still need to exist and verify. Only the first
  // outstanding ID can have committed just before a process interruption.
  let index = -1;
  for (const page of pages(job, stage)) {
    let prepared;
    try {
      for (const [position, entry] of page.entries()) {
        index++;
        // Finish each in-flight item through verification and its checkpoint.
        // Yield even during replay, when all reads may resolve synchronously.
        await new Promise((resolve) => setImmediate(resolve));
        if (signal?.aborted) return false;
        if (
          job.manifest &&
          index >= through &&
          (position % 32 === 0 || !prepared)
        ) {
          prepared?.dispose();
          prepared = await prepare(
            job,
            stage,
            page.slice(position, position + 32),
            store,
          );
        }
        const { id, title, parent, file } = entry;
        const prior = await db.get(
          'SELECT title,kind,author_id,home_id,deleted,meta FROM cruxes WHERE id=?',
          [id],
        );
        if (prior) {
          const origin = JSON.parse(prior.meta || '{}')?.files;
          const parents = await db.gardenParents(id);
          if (
            index > through ||
            prior.deleted ||
            prior.author_id !== scope.authorId ||
            prior.home_id !== scope.homeId ||
            prior.title !== title ||
            prior.kind !== (file ? 'page' : 'garden') ||
            parents.length !== 1 ||
            parents[0].id !== parent ||
            (file &&
              (origin?.job !== job.job ||
                origin.source !== file.path ||
                origin.sha256 !== file.sha256))
          )
            throw Error(
              'A migrated item changed. Review the copies before starting again.',
            );
        } else {
          if (index < through)
            throw Error(
              'A migrated item is missing. Review the copies before starting again.',
            );
          // A new Garden immediately precedes its first leaf. Check that leaf
          // before creating empty ancestors. Already verified copies never need
          // the source, even after a crash between create and checkpoint.
          const nextFile =
            file || page.slice(position + 1).find((e) => e.file)?.file;
          await checkSource(job.root, nextFile);
          const input = {
            ...scope,
            id,
            slug: id,
            title,
            gardenId: parent,
            kind: file ? 'page' : 'garden',
          };
          if (file) {
            const bytes = await readReviewed(job.root, file);
            input.initialFiles = [put('original', bytes)];
            input.description =
              title + '   ·   ' + file.size.toLocaleString('en-US') + ' bytes';
            input.meta = {
              files: {
                file: 'original',
                size: file.size,
                type: 'File',
                art: 11,
                source: file.path,
                modified: file.modified,
                sha256: file.sha256,
                job: job.job,
              },
            };
          }
          await db.createCrux(input, undefined, prepared ?? store);
        }
        if (file) {
          const expected = await db.fileContentHead(id);
          const saved = await db.readFileContent(
            { cruxId: id, path: 'original', expected },
            store,
          );
          if (
            !saved ||
            createHash('sha256').update(saved.bytes).digest('hex') !==
              file.sha256
          )
            throw Error('Could not verify stored bytes.');
        }
        if (index < through) continue;

        const completed = index + 1;
        await db.putSetting(key, JSON.stringify({ ...job, completed }));
        job.completed = completed;
        progress(job.completed, total(job));
      }
    } finally {
      prepared?.dispose();
    }
  }
  if (job.completed !== total(job))
    throw Error('Incomplete migration inventory.');
  await db.removeSetting(key);
  cleanup(dir, job);
  return true;
}
module.exports = { key, total, inspect, transfer, inside, cleanup };
