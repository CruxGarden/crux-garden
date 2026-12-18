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
  preserve,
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

async function inspect(profile, urls, folder, destination) {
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
  let excluded = 0;
  const files = await inventory(
    root,
    idle,
    folder ? undefined : paths.map((p) => path.basename(p)),
    folder
      ? () => {
          excluded++;
        }
      : undefined,
  );
  if (
    !files.length ||
    files.length > 500 ||
    files.some((f) => f.size > 32 * 1024 * 1024)
  )
    throw Error('Choose 1–500 files, up to 32 MiB each.');
  const folders = new Map(),
    entries = [];
  function garden(name) {
    if (!name) return destination;
    if (!folders.has(name)) {
      const parts = name.split('/'),
        title = parts.pop(),
        id = randomUUID();
      entries.push({ title, id, parent: garden(parts.join('/')) });
      folders.set(name, id);
    }
    return folders.get(name);
  }
  for (const f of files) {
    const parts = f.path.split('/'),
      title = parts.pop();
    const parent = garden(
      [...(folder ? [path.basename(root)] : []), ...parts].join('/'),
    );
    const source = await checkedPath(root, f.path);
    const file = {
      ...f,
      folders: await folderFingerprint(root, f.path),
      sha256: await hashFile(source, idle),
    };
    await checkSource(root, file, true);
    entries.push({ title, parent, id: randomUUID(), file });
  }
  return {
    root,
    entries,
    destination,
    job: randomUUID(),
    count: files.length,
    excluded,
    bytes: files.reduce((n, f) => n + f.size, 0),
    completed: 0,
  };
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
async function transfer({ job, db, dir, scope, store, put, progress, signal }) {
  const through = job.completed;
  if (
    !Number.isSafeInteger(through) ||
    through < 0 ||
    through > job.entries.length
  )
    throw Error('Invalid migration checkpoint.');
  const stage = staging(dir, job);
  await db.putSetting(key, JSON.stringify(job));
  // Checkpointed copies still need to exist and verify. Only the first
  // outstanding ID can have committed just before a process interruption.
  for (const [index, entry] of job.entries.entries()) {
    // Finish each in-flight item through verification and its checkpoint.
    // Yield even during replay, when all reads may resolve synchronously.
    await new Promise((resolve) => setImmediate(resolve));
    if (signal?.aborted) return false;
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
        file || job.entries.slice(index + 1).find((e) => e.file)?.file;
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
        const copy = await preserve(job.root, stage, file, idle);
        await checkSource(job.root, file);
        if (copy.sha256 !== file.sha256)
          throw Error('The source changed. Review it again.');
        const bytes = fs.readFileSync(await checkedPath(stage, file.path));
        if (createHash('sha256').update(bytes).digest('hex') !== file.sha256)
          throw Error('Verification failed.');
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
      await db.createCrux(input, undefined, store);
    }
    if (file) {
      const expected = await db.fileContentHead(id);
      const saved = await db.readFileContent(
        { cruxId: id, path: 'original', expected },
        store,
      );
      if (
        !saved ||
        createHash('sha256').update(saved.bytes).digest('hex') !== file.sha256
      )
        throw Error('Could not verify stored bytes.');
    }
    if (index < through) continue;
    if (file)
      fs.rmSync(await checkedPath(stage, file.path, true), { force: true });
    const completed = index + 1;
    await db.putSetting(key, JSON.stringify({ ...job, completed }));
    job.completed = completed;
    progress(job.completed, job.entries.length);
  }
  cleanup(dir, job);
  await db.removeSetting(key);
  return true;
}
module.exports = { key, inspect, transfer, inside, cleanup };
