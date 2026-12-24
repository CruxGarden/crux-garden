// Native Home only. Reuse Migrate's file engine with the Home installation's
// database. A job reserves IDs before the first create, so replay is idempotent.
const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath, pathToFileURL } = require('node:url');
const { randomUUID, createHash } = require('node:crypto');
const {
  inventory,
  inside,
  checkedPath,
  safeName,
  hashFile,
} = require('../../../packages/migration-engine/src/files.ts');
const { streamLimit, hashStream, partialSize } = require('./object-store.cjs');
const exportsInfo = require('./export-context.cjs');
const {
  parts: exportParts,
  checkDownloadName,
  checkDownloadFile,
} = require('./export-parts.cjs');
const incoming = require('./incoming.cjs');
const pageStore = require('./cloud-page.cjs');
const drive = require('./drive.cjs');
const dropbox = require('./dropbox.cjs');
const providers = new Map([
  ['drive', { label: 'Google Drive', reader: drive }],
  ['dropbox', { label: 'Dropbox', reader: dropbox }],
  ['onedrive', { label: 'OneDrive', reader: require('./onedrive.cjs') }],
]);
const providerFor = (cloud) => providers.get(cloud.provider ?? 'dropbox');
const reader = (cloud) => providerFor(cloud).reader;
const label = (cloud) => providerFor(cloud).label;
const idle = () => {};
const automaticBytes = 1024 ** 3;
const automaticCount = 100;
function checkAutomatic(job, stat) {
  if (
    job.automatic &&
    (stat.dev !== job.volume ||
      (stat.isFile() && (stat.nlink !== 1 || stat.size > automaticBytes)))
  )
    throw Error('Review this source manually.');
}
const key = 'files:migrate:1';
const draftKey = 'files:dropbox:review:1';
// The receipt transaction matches the plain job ID in draftKey. Bind the
// physical directory separately and pair the two across interrupted writes.
const draftStageKey = draftKey + ':stage';
const needsSpace = (error) =>
  ['ENOSPC', 'EDQUOT', 'SQLITE_FULL'].includes(error?.code);
function requireSpace(job) {
  if (job.space.available < job.space.required)
    throw Object.assign(Error('Insufficient space for this transfer.'), {
      code: 'ENOSPC',
    });
}
// A killed process can leave a reviewed inventory in the private staging area.
// A confirmed transfer owns its page until resume or explicit cancellation.
async function clearDraft(db) {
  await db.removeSetting(draftKey);
  await db.removeSetting(draftStageKey);
}
async function discardDraft(db, profile, id, pending) {
  if (!id) return;
  if (id !== pending?.job) {
    const row = await db.get('SELECT value FROM settings WHERE key=?', [
      draftStageKey,
    ]);
    // A name alone never authorizes removal. Leave a busy or replaced
    // folder for a later startup to retry against the original identity.
    if (
      typeof row?.value === 'string' &&
      row.value.startsWith(id + ':') &&
      !retireCloud(profile, id, row.value.slice(id.length + 1))
    )
      return;
  }
  await clearDraft(db);
}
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

function requireResident(job, file, stat) {
  // A local original can become cloud-only between Review, Copy and Resume.
  // Provider downloads have their own verified physical staging file.
  checkAutomatic(job, stat);
  if (
    job.gog ||
    job.exportMode ||
    job.parts ||
    (file.incoming && !file.physical)
  )
    checkDownloadFile(stat);
}

function displayPath(relative) {
  const name = relative.replace(/[\p{Cc}\p{Cf}]/gu, '�');
  return name.length > 240 ? '…' + Array.from(name).slice(-239).join('') : name;
}

async function checkSource(job, file, reviewing = false) {
  try {
    await verifySource(job, file, reviewing);
  } catch (error) {
    if (!reviewing && !job.cloud && !job.uploaded && file?.path) {
      // This name is for display only. The next attempt still checks the
      // original inventory, folder identity, residency and reviewed bytes.
      error.sourceHint = displayPath(file.path);
    }
    throw error;
  }
}

async function verifySource(job, file, reviewing) {
  const { root } = job;
  if (!file?.folders)
    throw Error('Keep completed copies and review the source again.');
  let stat;
  try {
    const source = await checkedPath(root, file.path);
    const physical = file.physical ?? file.incoming;
    if (
      physical &&
      ((await incoming.identity(source)) !== physical.object ||
        (await incoming.identity(root, true)) !== physical.source)
    )
      throw Error();
    if ((await folderFingerprint(root, file.path)) !== file.folders)
      throw Error();
    stat = await fs.promises.lstat(source);
    if (!stat.isFile()) throw Error();
  } catch {
    if (reviewing) throw Error('Source changed. Choose the files again.');
    throw Error(
      'Restore the original folder and files, then choose Resume. Or keep completed copies and review the source again.',
    );
  }
  requireResident(job, file, stat);
}

// These are explicit local choices, never provider identities. Keep the same
// receipt hash as a generic export of the exact same files.
const downloadedFolders = new Map([
  ['takeout', 'Google Photos Takeout'],
  ['drive-export', 'Google Drive export'],
  ['dropbox-export', 'Dropbox folder'],
  ['onedrive-export', 'OneDrive folder'],
  ['icloud-photos', 'iCloud Photos folder'],
  ['icloud-drive', 'iCloud Drive folder'],
]);
const photoOriginal = exportsInfo.media;

// An incomplete download during a metadata poll should prompt Review changes.
// The manual review reports the specific error before opening the file.
function readyForReview(check, value, monitor) {
  try {
    check(value);
    return true;
  } catch (error) {
    if (!monitor?.poll) throw error;
    monitor.incomplete = true;
    return false;
  }
}

// A complete Takeout can include messages, browsing history and other
// services. Stop a named Google import before hashing unrelated originals.
// A folder name like "Drive" by itself is not a package signature.
function checkGoogleRoot(mode, root, prefix, names) {
  if (mode !== 'takeout' && mode !== 'drive-export') return;
  if (prefix && !/^takeout\/$/i.test(prefix)) return;
  const googlePhotos = mode === 'takeout';
  const expected = googlePhotos ? 'Google Photos' : 'Drive';
  const other = googlePhotos ? 'Drive' : 'Google Photos';
  const leaf = path.basename(root);
  const inPackage = /^takeout$/i.test(path.basename(path.dirname(root)));
  if (
    names.some((name) => /^archive_browser\.html$/i.test(name)) ||
    ((prefix || /^takeout$/i.test(leaf)) &&
      names.some((name) => /^(drive|google photos)$/i.test(name))) ||
    (!prefix && inPackage && leaf.toLowerCase() === other.toLowerCase())
  )
    throw Error(
      'Choose the ' +
        expected +
        ' folder inside the extracted Takeout export. The whole package may include other services.',
    );
}

// Review one directory at a time. Collision keys are local to each parent.
// Keep the archive and explicit selection limits in the shared engine intact.
async function* walk(root, job, prefix = '', stable = false, monitor) {
  monitor?.signal?.throwIfAborted();
  const names = await fs.promises.readdir(path.join(root, prefix));
  checkGoogleRoot(job.exportMode, root, prefix, names);
  const seen = new Set();
  // Receipt order must not depend on the owner's language settings.
  names.sort(stable ? undefined : (a, b) => a.localeCompare(b));
  for (const part of names) {
    monitor?.signal?.throwIfAborted();
    if (monitor && ++monitor.entries > 500000)
      throw Error('Too many entries to monitor.');
    // An iCloud placeholder can be hidden even alongside visible files.
    if (
      (job.gog || job.exportMode || monitor) &&
      !readyForReview(checkDownloadName, part, monitor)
    )
      return;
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
    checkAutomatic(job, stat);
    if (stat.isDirectory()) {
      const count = job.visited ?? job.count;
      yield* walk(root, job, name + '/', stable, monitor);
      if (monitor?.incomplete) return;
      if (count === (job.visited ?? job.count))
        job.empty = (job.empty || 0) + 1;
    } else if (stat.isFile()) {
      if (
        (job.gog || job.exportMode || monitor) &&
        !readyForReview(checkDownloadFile, stat, monitor)
      )
        return;
      monitor?.hash.update(
        JSON.stringify([
          name,
          stat.dev,
          stat.ino,
          stat.size,
          stat.mtimeMs,
          stat.ctimeMs,
          stat.birthtimeMs,
        ]),
      );
      yield { path: name, size: stat.size, modified: stat.mtimeMs };
    } else throw Error('Links and special files are not supported.');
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
  const prefix = job.cloud?.oversized
    ? 'trimmed-'
    : job.cloud?.ready
      ? 'ready-'
      : '';
  const hashes = readPage(stage, prefix + 'manifest', job.manifest);
  for (const [i, hash] of hashes.entries())
    yield readPage(stage, prefix + 'page-' + i, hash);
}

// Budget the remaining payload plus conservative overhead for metadata,
// pack pages, block rounding and the journal. Free space can still change.
function budget(profile, entries, payload) {
  const required = entries ? payload + entries * 16384 + 128 * 1024 ** 2 : 0;
  if (!Number.isSafeInteger(required) || required < 0)
    throw Error('Selection too large to estimate safely.');
  const { bavail, bsize } = fs.statfsSync(profile, { bigint: true });
  return {
    available: Number(bavail * bsize),
    required,
  };
}
// Only a regular local folder can cross the single-transfer allowance.
// Keep new parents with their first original. No parent IDs or file names
// need to be copied into the checkpoint when a new batch starts.
function folderBatches({ entries = 250_000, bytes = 1024 ** 4 } = {}) {
  if (
    !Number.isSafeInteger(entries) ||
    entries < 1 ||
    entries > 250_000 ||
    !Number.isSafeInteger(bytes) ||
    bytes < 1 ||
    bytes > 1024 ** 4
  )
    throw Error('Invalid folder batch limits.');
  let used = 0,
    size = 0,
    count = 1;
  return {
    limits: { entries, bytes },
    get count() {
      return count;
    },
    add(group, length) {
      if (
        group > pageSize ||
        group > entries ||
        !Number.isSafeInteger(length) ||
        length < 0 ||
        length > Math.min(bytes, 256 * 1024 ** 3)
      )
        throw Error('A file and its folders exceed the transfer limits.');
      const split = used + group > entries || size + length > bytes;
      if (split) {
        count++;
        used = size = 0;
      }
      used += group;
      size += length;
      return split;
    },
  };
}

async function plan(profile, job, stage, store, service, starts) {
  // Reconstruct boundaries from the checked inventory on every restart.
  // Prefix costs exclude completed entries, loose duplicates and partials.
  const batches = job.batchLimits && folderBatches(job.batchLimits);
  let group = 0,
    files = 0,
    bytes = 0;
  let index = 0,
    payload = 0;
  const context = exportsInfo.inventory();
  let archives = 0;
  const seen = new Set();
  for (const page of pages(job, stage)) {
    for (const [position, entry] of page.entries()) {
      context.collect(entry);
      const { file } = entry;
      // Names alone cannot distinguish a delivery ZIP from an original
      // archive. Warn at review without rejecting legitimate downloads.
      if (
        job.exportMode &&
        file &&
        /^[^/]+\.(?:zip|tar|tgz|tar\.gz)$/i.test(file.path)
      )
        archives++;
      if (batches) {
        group++;
        if (file) {
          files++;
          bytes += file.size;
          if (batches.add(group, file.size)) {
            if (position + 1 !== group)
              throw Error('Invalid folder batch boundary.');
            const offset = index + 1 - group;
            starts?.set(offset, payload);
          }
          group = 0;
        }
      }
      if (index++ < job.completed || !file) continue;
      if (file.size <= streamLimit) payload += file.size;
      else if (!seen.has(file.sha256)) {
        seen.add(file.sha256);
        if (!store.hasLoose(file))
          payload += file.size - (stage ? partialSize(stage, file) : 0);
      }
    }
    if (group) throw Error('Incomplete folder batch.');
    await new Promise((resolve) => setImmediate(resolve));
    if (service) await service();
  }
  if (
    batches?.count !== job.batches ||
    (batches && (files !== job.count || bytes !== job.bytes))
  )
    throw Error('Invalid folder batch totals.');
  if (starts)
    for (const [offset, before] of starts) starts.set(offset, payload - before);
  if (index !== total(job)) throw Error('Incomplete migration inventory.');
  job.space = budget(profile, index - job.completed, payload);
  if (context.needsLookup()) {
    for (const page of pages(job, stage)) {
      for (const entry of page) context.resolve(entry);
      await new Promise((resolve) => setImmediate(resolve));
      if (service) await service();
    }
  }
  job.reconciliation = context.finish();
  if (archives) job.reconciliation.archives = archives;
  return context;
}

async function annotate(job, file, linkBudget) {
  const logical = file.logical ?? file.path;
  if (!file.ambiguous && exportsInfo.possible(logical)) {
    file.context = exportsInfo.parse(
      { path: logical },
      file.size <= 128 * 1024 ? await readReviewed(job, file, true) : null,
    );
    if (file.context?.tracks) {
      const cost = Buffer.byteLength(JSON.stringify(file.context.tracks));
      if (cost > linkBudget) file.context = { unread: true };
      else linkBudget -= cost;
    }
  }
  return linkBudget;
}

async function inspect(
  profile,
  urls,
  folder,
  destination,
  limit,
  progress = idle,
  service,
  store,
  {
    db,
    capacity = limit,
    scope,
    folderLimits,
    automatic = false,
    expectedSource,
    remote,
    onSource,
  } = {},
) {
  // Repeating an export needs no new slots. Bound the review by the
  // whole library, then enforce free slots before staging any new transfer.
  const combined = folder === 'parts';
  const downloaded = downloadedFolders.has(folder);
  const photos = folder === 'takeout' || folder === 'icloud-photos';
  const driveExport = folder === 'drive-export';
  const isExport = combined || folder === 'export' || downloaded;
  const checking = folder === 'incoming';
  const localUpdates = checking && !remote;
  const reviewLimit = isExport || checking ? capacity : limit;
  if (
    !Number.isSafeInteger(limit) ||
    !Number.isSafeInteger(reviewLimit) ||
    reviewLimit < 1
  )
    throw Error('Library is full.');
  // An export receipt identifies a complete set of reviewed originals in
  // this destination. It says nothing about remote identity or local state.
  const exportHash = isExport
    ? createHash('sha256').update(
        JSON.stringify(combined ? [destination, 'parts-v1'] : [destination]),
      )
    : null;
  const paths = urls.map(fileURLToPath);
  if (folder === 'drop') {
    const directories = paths.filter((p) => fs.lstatSync(p).isDirectory());
    if (directories.length && paths.length !== 1)
      throw Error(
        'Drop one folder at a time, or select files from one folder.',
      );
    folder = directories.length === 1;
  }
  if (
    !paths.length ||
    (folder && (paths.length !== 1 || !fs.lstatSync(paths[0]).isDirectory()))
  )
    throw Error('Choose a regular folder.');
  const root = fs.realpathSync(folder ? paths[0] : path.dirname(paths[0]));
  if (
    !remote &&
    ((inside(root, fs.realpathSync(profile)) && folder) ||
      inside(fs.realpathSync(profile), root))
  )
    throw Error('Choose a source separate from Garden storage.');
  if (!folder && paths.some((p) => fs.realpathSync(path.dirname(p)) !== root))
    throw Error('Choose files from one folder.');
  const job = {
    root,
    destination,
    job: remote?.id ?? randomUUID(),
    cloud: remote?.checkpoint,
    uploaded: folder === 'upload' || folder === 'visit-upload',
    count: 0,
    excluded: 0,
    bytes: 0,
    completed: 0,
    names: [],
    length: 0,
  };
  if (automatic) {
    if (!localUpdates || !expectedSource)
      throw Error('Choose a watched folder.');
    job.automatic = true;
    job.volume = (await fs.promises.lstat(root)).dev;
  }
  if (downloaded || combined || localUpdates) {
    for (const part of root.split(path.sep)) checkDownloadName(part);
  }
  if (downloaded) job.exportMode = folder;
  if (folder === 'gog') {
    if (!fs.lstatSync(path.resolve(paths[0])).isDirectory() || remote)
      throw Error('Choose a local game folder.');
    job.gog = await require('./gog-backup.cjs').review(root);
  }
  let foundMedia = false;
  let linkBudget = 8 * 1024 * 1024;
  const monitor = localUpdates
    ? { hash: createHash('sha256'), entries: 0 }
    : null;
  const files = remote
    ? remote.items
    : combined
      ? exportParts(root, job, service)
      : folder
        ? walk(root, job, '', !!exportHash || checking, monitor)
        : await inventory(
            root,
            idle,
            paths.map((p) => path.basename(p)),
          );
  let entries = [],
    stage;
  const hashes = [],
    parents = [];
  // Keep a pair of counts per page, rather than all changed names, in RAM.
  const fileEnds = [];
  const changePages = [];
  function indexChanges() {
    if (!checking || remote) return;
    const counts = [0, 0];
    for (const { file } of entries)
      if (file?.change) counts[Number(file.change.local.edited)]++;
    changePages.push(counts);
  }
  function flush() {
    indexChanges();
    if (remote || !stage) stage = staging(profile, job);
    hashes.push(writePage(stage, 'page-' + hashes.length, entries));
    if (!remote && !job.uploaded) fileEnds.push(job.count);
    entries = [];
  }
  const updates = checking
    ? await incoming.review(db, scope, job, remote, store)
    : null;
  const batches =
    folder === true && !remote
      ? folderBatches({
          entries: Math.min(limit, folderLimits?.entries ?? 250_000),
          bytes: folderLimits?.bytes,
        })
      : null;
  let reviewedBytes = 0;
  if (updates) job.visited = 0;
  try {
    if (expectedSource && updates?.source !== expectedSource)
      throw Error('Reconnect the original folder.');
    if (updates && !remote && onSource) await onSource(updates.source);
    for await (const next of files) {
      const f = combined ? next.entry : next;
      if (service) await service();
      if (job.gog && !job.gog.files.includes(f.path))
        throw Error('The game folder changed. Select it again.');
      if (
        !Number.isSafeInteger(f.size) ||
        f.size < 0 ||
        (folder !== 'visit-upload' && f.size > 256 * 1024 ** 3)
      )
        throw Error('Choose files up to 256 GiB each.');
      // Parts and local update folders can contain ordinary ZIPs and
      // sidecars. Match delivery names before any collision renames.
      if (
        (photos && /\.(?:zip|tgz|tar|tar\.gz)$/i.test(f.path)) ||
        ((driveExport || combined || localUpdates) &&
          /^(?:takeout|drive-download)-[^/]*\.(?:zip|tgz|tar\.gz)$/i.test(
            driveExport ? f.path : path.posix.basename(f.path),
          ))
      )
        throw Error(
          combined
            ? 'Extract the archives first. Keep each part in its own folder.'
            : 'Extract the archives first. For multiple parts, use Choose split export.',
        );
      if (driveExport || combined || localUpdates) {
        if (
          /\.(?:gdoc|gsheet|gslides|gdraw|gform|gsite|gmap|gshortcut)$/i.test(
            f.path,
          )
        )
          throw Error(
            'This folder contains a Drive link. Export the document from Google Drive and choose a folder of downloaded files.',
          );
      }
      if ((photos || combined || localUpdates) && photoOriginal.test(f.path)) {
        if (!f.size)
          throw Error(
            'A photo or video is empty. Download the original and try again.',
          );
        foundMedia = true;
      }
      reviewedBytes += f.size;
      if (!Number.isSafeInteger(reviewedBytes))
        throw Error('Source too large.');
      if (folder === 'visit-upload' && (job.count || f.path.includes('/')))
        throw Error('Save one received file at a time.');
      if (!batches && folder !== 'visit-upload' && reviewedBytes > 1024 ** 4)
        throw Error('Source exceeds 1 TiB.');
      if (updates && ++job.visited > capacity)
        throw Error('Too many source files for a single check.');
      const file = { ...f };
      if (remote) {
        // Provider content hashes suffice to plan the review. Fetching even
        // small sidecars must wait until the owner accepts this exact page.
        file.incoming = {
          source: updates.source,
          object: f.object,
          revision: f.revision,
          ...(f.versionKey
            ? {
                driveVersion: f.versionKey,
                representation: f.format ?? 'original',
              }
            : { dropboxHash: f.hash }),
          // Remember the same portable spelling used for collision checks.
          // A replacement must not bypass a removal by changing case.
          pathKey: f.pathKey ?? f.path.normalize('NFC').toLowerCase(),
        };
      } else {
        const source = await checkedPath(root, f.path);
        if (updates)
          file.incoming = {
            object: await incoming.identity(source),
            source: updates.physical,
          };
        file.folders = await folderFingerprint(root, f.path);
        file.sha256 =
          f.size > streamLimit
            ? await hashStream(source, f.size, service)
            : await hashFile(source, idle);
        await checkSource(job, file, true);
      }
      if (updates) {
        if (job.visited % pageSize === 0) progress(job.visited, 0);
        if (!(await updates.include(file))) continue;
        if (file.format && !job.cloud.formats.includes(file.format)) {
          job.cloud.formats.push(file.format);
          job.cloud.formats.sort();
        }
      }
      if (
        automatic &&
        (job.count >= automaticCount || job.bytes + file.size > automaticBytes)
      )
        throw Error('Review this larger import manually.');
      job.bytes += file.size;
      const parts = (f.logical ?? f.path).split('/'),
        title = parts.pop();
      if (folder && !job.uploaded)
        parts.unshift(
          updates && !job.incoming.initial
            ? path.basename(root) + ' (updates ' + updates.batch + ')'
            : path.basename(root),
        );
      let depth = 0;
      while (depth < parts.length && parents[depth]?.title === parts[depth])
        depth++;
      parents.length = depth;
      const missing = parts.length - depth;
      if (
        !batches &&
        job.length + missing + 1 > (checking ? limit : reviewLimit)
      )
        throw Error(
          'Not enough room in this library. Each file and folder counts as one item.',
        );
      // Keep each new ancestor together with its first leaf.
      const split = batches?.add(missing + 1, file.size);
      if (split || entries.length + missing + 1 > pageSize) flush();
      while (depth < parts.length) {
        const parent = {
          title: parts[depth++],
          parent: parents.at(-1)?.id ?? destination,
          id: randomUUID(),
        };
        parents.push(parent);
        entries.push(parent);
      }
      exportHash?.update(JSON.stringify([file.path, file.size, file.sha256]));
      if (combined && next.overlap) {
        file.ambiguous = true;
        if (next.overlap.has(file.sha256)) job.parts.repeats++;
        next.overlap.add(file.sha256);
      }
      if (!remote) {
        linkBudget = await annotate(job, file, linkBudget);
        if (file.context?.tracks && !stage) stage = staging(profile, job);
      }
      entries.push({
        title,
        parent: parents.at(-1)?.id ?? destination,
        id: randomUUID(),
        file,
      });
      job.length += missing + 1;
      job.count++;
      if (!updates && job.count % pageSize === 0) progress(job.count, 0);
      if (job.names.length < 4) job.names.push(title);
    }
    if (updates) {
      await updates.finish();
      if (remote) {
        stage = staging(profile, job);
        job.cloud.physical = updates.physical;
        // Keep names out of per-entry checkpoints. Hold the immutable
        // outcomes beside the inventory until all new copies verify.
        if (job.conflicts)
          remote.issues.sort(
            (a, b) => Number(!!b.local?.edited) - Number(!!a.local?.edited),
          );
        Object.defineProperty(job, 'issues', { value: remote.issues });
        job.cloud.links = writePage(stage, 'links', updates.links);
        if (remote.outcomes.length)
          job.cloud.outcomes = writePage(stage, 'outcomes', remote.outcomes);
        job.space = budget(profile, job.length, 2 * job.bytes);
        if (
          (await reader(job.cloud).account(remote.client)) !== job.cloud.source
        )
          throw Error('Reconnect ' + label(job.cloud) + '.');
      } else {
        job.watchSource = updates.source;
        job.watchStamp = monitor.hash.digest('hex');
      }
    }
    if (photos && !foundMedia)
      throw Error(
        folder === 'takeout'
          ? 'Choose the extracted Google Photos folder with photos or videos from Takeout.'
          : 'Choose a folder with downloaded iCloud Photos originals.',
      );
    if (!job.count && driveExport)
      throw Error('Choose the extracted Drive folder with downloaded files.');
    if (
      !job.count &&
      (folder === 'dropbox-export' || folder === 'onedrive-export')
    )
      throw Error(
        'Choose a folder with downloaded files. Extract any delivery archives first.',
      );
    if (!job.count && folder === 'icloud-drive')
      throw Error(
        'Download files from iCloud Drive before choosing this folder.',
      );
    if (!job.count && !updates) throw Error('Choose at least one file.');
    if (batches?.count > 1) {
      job.batches = batches.count;
      job.batchLimits = batches.limits;
    }
    if (stage) {
      flush();
      job.manifest = writePage(stage, 'manifest', hashes);
      if (fileEnds.length)
        job.fileEnds = writePage(stage, 'file-ends', fileEnds);
    } else {
      indexChanges();
      job.entries = entries;
    }
    if (!remote && job.incoming?.changed)
      Object.defineProperty(job, 'changePages', { value: changePages });
    if (job.gog) require('./gog-backup.cjs').manifest(job);
    if (exportHash) {
      job.receipt = exportHash.digest('hex');
      job.previous = !!(await db.get('SELECT 1 FROM settings WHERE key=?', [
        receiptKey(job),
      ]));
      if (!job.previous && job.length > limit)
        throw Error(
          'Not enough room in this library. Each file and folder counts as one item.',
        );
    }
    if (!remote && store && job.count && !job.previous) {
      await plan(profile, job, stage, store, service);
    }
    return job;
  } catch (error) {
    // inspectCloud owns any cloud cleanup, including a failed review.
    if (stage && !remote) cleanup(profile, job);
    throw error;
  } finally {
    if (updates) await updates.drop();
  }
}

function staging(dir, job, create = true) {
  if (!/^[a-f0-9-]{36}$/.test(job.job))
    throw Error('Invalid migration checkpoint.');
  let base = fs.realpathSync(dir);
  for (const part of ['staging', job.job]) {
    base = path.join(base, part);
    if (create && !job.cloud?.staging && !fs.existsSync(base))
      fs.mkdirSync(base, { mode: 0o700 });
    if (!fs.lstatSync(base).isDirectory() || fs.realpathSync(base) !== base)
      throw Error('Invalid staging folder.');
  }
  if (
    job.cloud?.staging &&
    incoming.statIdentity(fs.lstatSync(base, { bigint: true }), true) !==
      job.cloud.staging
  )
    throw Error('Invalid staging folder.');
  return base;
}
function cleanup(dir, job) {
  const stage = staging(dir, job);
  fs.rmSync(stage, { recursive: true, force: true });
}
// SQLite settles the page before we can unlink its private downloads.
// A failed unlink must never turn a committed page back into a paused job.
function retireCloud(dir, job, identity) {
  try {
    const stage = staging(dir, { job }, false);
    const stat = fs.lstatSync(stage, { bigint: true });
    if (incoming.statIdentity(stat, true) !== identity) return false;
    fs.rmSync(stage, { recursive: true, force: true });
    return true;
  } catch (error) {
    // A busy folder must never prevent opening the local library.
    return error.code === 'ENOENT';
  }
}
function cleanupSettled(dir, job) {
  if (job.cloud?.staging) retireCloud(dir, job.job, job.cloud.staging);
  else cleanup(dir, job);
}
async function recoverCloud(db, scope, dir, pending) {
  const base = path.join(dir, 'staging');
  // A normal launch has no downloads left. Avoid probing a directory for
  // every old receipt, and never follow an alias to look for work.
  try {
    if (!fs.lstatSync(base).isDirectory()) return;
    const entries = fs.opendirSync(base, { bufferSize: 1 });
    try {
      if (!entries.readSync()) return;
    } finally {
      entries.closeSync();
    }
  } catch {
    return;
  }
  const exists = await db.get(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='files_transfer_receipts'",
  );
  if (!exists) return;
  // Never sweep the directory by name. The retained receipt binds the
  // current owner, job and physical folder without storing a source path.
  const receipts = await db.all(
    `SELECT job, CASE WHEN json_valid(report) THEN json_extract(report,'$.origin.staging') END AS identity
     FROM files_transfer_receipts WHERE owner=? ORDER BY sequence DESC LIMIT 100`,
    [activityOwner(scope)],
  );
  for (const { job, identity } of receipts) {
    if (job !== pending?.job && typeof identity === 'string')
      retireCloud(dir, job, identity);
  }
}
function changedOriginal(job, file) {
  if (job.cloud || job.uploaded)
    return Error('The source changed. Review it again.');
  const error = Error(
    'The source changed. Restore the original and choose Resume, or keep completed copies and review the source again.',
  );
  error.sourceHint = displayPath(file.path);
  return error;
}
async function readReviewed(job, file, reviewing = false) {
  const { root } = job;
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
    requireResident(job, file, stat);
    if (
      !stat.isFile() ||
      stat.size !== file.size ||
      fs.readSync(fd, bytes, 0, file.size, 0) !== file.size ||
      digest(bytes) !== file.sha256
    ) {
      if (reviewing) throw Error('Source changed. Choose the files again.');
      throw changedOriginal(job, file);
    }
    await checkSource(job, file, reviewing);
    return bytes;
  } finally {
    fs.closeSync(fd);
  }
}
const receiptKey = (job) => 'files:export:1:' + job.receipt;

async function clearPartial(job, stage, service, guard) {
  const scratch = path.join(stage, 'download.partial');
  const partial = fs.lstatSync(scratch, {
    bigint: true,
    throwIfNoEntry: false,
  });
  if (!partial) return;
  const identity = incoming.statIdentity(partial, false);
  // A crash between link and unlink can leave one approved original
  // attached to the partial. Never discard an unrecognized link.
  if (partial.nlink === 2n) {
    let found = false;
    for (const page of pages(job, stage)) {
      for (const { file } of page) {
        if (!file) continue;
        const local = await checkedPath(job.root, file.path, true);
        const stat = fs.lstatSync(local, {
          bigint: true,
          throwIfNoEntry: false,
        });
        if (stat && incoming.statIdentity(stat, false) === identity) {
          found = true;
          break;
        }
      }
      if (found) break;
      if (service) await service();
      guard();
    }
    if (!found) throw Error();
  } else if (partial.nlink !== 1n) throw Error();
  guard();
  const current = fs.lstatSync(scratch, { bigint: true });
  if (
    incoming.statIdentity(current, false) !== identity ||
    current.nlink !== partial.nlink
  )
    throw Error();
  fs.unlinkSync(scratch);
}

// Keep the approved inventory immutable. Publish a second, byte-verified
// inventory only when every original and both account checks agree. Until
// then a restart rechecks the cache against the original approved hashes.
async function prepareCloud(
  job,
  dir,
  stage,
  client,
  service,
  signal,
  checkSession,
) {
  let linkBudget = 8 * 1024 * 1024,
    remaining = job.bytes;
  const hashes = [];
  function save(name, value) {
    guard();
    fs.rmSync(path.join(stage, name), { force: true });
    return writePage(stage, name, value);
  }
  function guard() {
    signal?.throwIfAborted();
    checkSession();
    if (
      (job.cloud.staging &&
        incoming.statIdentity(fs.lstatSync(stage, { bigint: true }), true) !==
          job.cloud.staging) ||
      incoming.statIdentity(fs.lstatSync(job.root, { bigint: true }), true) !==
        job.cloud.physical
    )
      throw Error();
  }
  if (job.completed || job.root !== path.join(stage, label(job.cloud)))
    throw Error();
  guard();
  await clearPartial(job, stage, service, guard);
  for (const page of pages(job, stage)) {
    guard();
    for (const { file } of page) {
      if (file && (await pageStore.cached(job.root, file)))
        remaining -= file.size;
    }
    if (service) await service();
  }
  job.space = budget(dir, job.length, job.bytes + remaining);
  requireSpace(job);
  const oversized = [];
  for (const page of pages(job, stage)) {
    for (const { file } of page) {
      if (!file) continue;
      signal?.throwIfAborted();
      file.sha256 = await reader(job.cloud).download(
        client,
        job.root,
        file,
        service,
        signal,
        guard,
      );
      if (
        file.sha256 === null &&
        job.cloud.provider === 'drive' &&
        file.exportMime
      ) {
        oversized.push({
          kind: 'defer',
          object: file.object,
          path: file.path,
          oversized: true,
        });
        continue;
      }
      const source = await checkedPath(job.root, file.path);
      file.physical = {
        object: await incoming.identity(source),
        source: job.cloud.physical,
      };
      file.modified = (await fs.promises.lstat(source)).mtimeMs;
      file.folders = await folderFingerprint(job.root, file.path);
      await checkSource(job, file, true);
      linkBudget = await annotate(job, file, linkBudget);
    }
    hashes.push(save('ready-page-' + hashes.length, page));
  }
  if ((await reader(job.cloud).account(client)) !== job.cloud.source)
    throw Error();
  signal?.throwIfAborted();
  if (oversized.length) {
    const trimmed = trimDrivePage(job, stage, hashes, oversized, save);
    Object.assign(job, trimmed);
  } else job.manifest = save('ready-manifest', hashes);
  job.cloud.ready = true;
}

// One bounded Drive batch. Stage a separate inventory, leaving the original
// review replayable until the new checkpoint lands. Never create an empty
// ancestor for a skipped export, even across inventory page boundaries.
function trimDrivePage(job, stage, hashes, oversized, save) {
  const parents = new Map(),
    selected = [],
    names = [];
  let bytes = 0,
    count = 0,
    length = 0,
    page = [];
  function flush() {
    if (page.length)
      selected.push(save('trimmed-page-' + selected.length, page));
    page = [];
  }
  for (const [i, hash] of hashes.entries()) {
    for (const entry of readPage(stage, 'ready-page-' + i, hash)) {
      const { id, parent, title, file } = entry;
      if (!file) {
        parents.set(id, entry);
        continue;
      }
      if (file.sha256 === null) continue;
      if (names.length < 4) names.push(title);
      bytes += file.size;
      count++;
      // A removed leaf may have been the only file on its staging page.
      // Emit each new ancestor on the same page as its first retained leaf.
      const group = [entry];
      for (
        let ancestor = parents.get(parent);
        ancestor;
        ancestor = parents.get(ancestor.parent)
      ) {
        parents.delete(ancestor.id);
        group.push(ancestor);
      }
      if (page.length + group.length > pageSize) flush();
      page.push(...group.reverse());
      length += group.length;
    }
  }
  flush();
  if (count + oversized.length !== job.count) throw Error();
  const skipped = new Set(oversized.map((e) => e.object));
  const [, prior] = cloudInventory(stage, job.cloud);
  // A document already on the pending list stays pending until a verified
  // copy actually succeeds. Discard its provisional 'copied' outcome.
  const outcomes = prior
    .filter((e) => !skipped.has(e.object))
    .concat(oversized);
  return {
    names,
    bytes,
    count,
    length,
    manifest: save('trimmed-manifest', selected),
    cloud: {
      ...job.cloud,
      blocked: job.cloud.blocked + oversized.length,
      oversized: oversized.length,
      sizeReview: randomUUID(),
      outcomes: save('ready-outcomes', outcomes),
    },
  };
}
function cloudInventory(stage, cloud) {
  return [
    readPage(stage, 'links', cloud.links),
    cloud.outcomes
      ? readPage(
          stage,
          cloud.oversized ? 'ready-outcomes' : 'outcomes',
          cloud.outcomes,
        )
      : [],
  ];
}
// A lost acknowledgement can leave a copy ahead of the checkpoint. List
// unverified originals only. Never probe the source or update the receipt.
function remainingFiles(dir, job, start) {
  const verified = job.verified ?? 0;
  const total = job.count - verified;
  if (
    !Number.isSafeInteger(start) ||
    start < 0 ||
    start >= total ||
    !Number.isSafeInteger(verified) ||
    verified < 0 ||
    !Number.isSafeInteger(total) ||
    job.cloud ||
    job.uploaded
  )
    throw Error('Invalid file range.');
  const first = verified + start;
  const size = Math.min(5, total - start);
  const items = [];
  function append(page, before, end) {
    const files = page.filter((entry) => entry.file);
    if (files.length !== end - before) throw Error('Invalid inventory page.');
    for (const { file } of files.slice(
      Math.max(0, first - before),
      first + size - before,
    )) {
      items.push({ path: displayPath(safeName(file.path)), size: file.size });
    }
  }
  if (job.entries) append(job.entries, 0, job.count);
  else {
    // Variable page boundaries keep ancestors together with their first
    // original. Seek by cumulative file count, never by entry count.
    const stage = staging(dir, job, false);
    const hashes = readPage(stage, 'manifest', job.manifest);
    const ends = readPage(stage, 'file-ends', job.fileEnds);
    if (
      ends.length !== hashes.length ||
      ends.at(-1) !== job.count ||
      ends.some((n, i) => !Number.isSafeInteger(n) || n <= (ends[i - 1] ?? 0))
    )
      throw Error('Invalid file index.');
    let lo = 0,
      hi = ends.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (ends[mid] <= first) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < ends.length && items.length < size; i++)
      append(
        readPage(stage, 'page-' + i, hashes[i]),
        ends[i - 1] ?? 0,
        ends[i],
      );
  }
  if (items.length !== size) throw Error('Incomplete file list.');
  return { start, total, items };
}

function folderIssue(dir, job, index) {
  const edited = index < (job.conflicts ?? 0);
  let offset = edited ? index : index - (job.conflicts ?? 0);
  for (const [i, counts] of job.changePages.entries()) {
    const count = counts[Number(edited)];
    if (offset >= count) {
      offset -= count;
      continue;
    }
    let page = job.entries;
    if (!page) {
      const stage = staging(dir, job);
      const hashes = readPage(stage, 'manifest', job.manifest);
      page = readPage(stage, 'page-' + i, hashes[i]);
    }
    const { file } = page.filter(
      (e) => e.file?.change?.local.edited === edited,
    )[offset];
    return {
      kind: 'changed',
      index,
      total: job.incoming.changed,
      path: file.path,
      local: file.change.local,
    };
  }
}

async function validateChanges(db, scope, dir, job, service) {
  if (!job.incoming?.changed) return;
  for (const page of pages(job, staging(dir, job))) {
    for (const { file } of page) {
      if (!file?.change) continue;
      await incoming.recheck(db, scope, job, file);
      if (service) await service();
    }
  }
}

function sizeIssue(dir, job, index) {
  const [, outcomes] = cloudInventory(staging(dir, job), job.cloud);
  const list = outcomes.filter((e) => e.oversized);
  if (list.length !== job.cloud.oversized || !list[index])
    throw Error('Incomplete size review.');
  return {
    kind: 'oversized',
    path: list[index].path,
    index,
    total: list.length,
  };
}
// Keep the local activity list independent of live accounts. A receipt
// summarizes just this batch, never a complete archive or a current backup.
const activityOwner = (scope) => pageStore.digest(scope.homeId, scope.authorId);
const reviewPages = require('./import-review-pages.cjs');
const exportSources = new Set([
  'Export folder',
  'Split export',
  ...downloadedFolders.values(),
]);

// Only a complete export's reviewed inventory describes all verified copies.
// Project counts both at commit and on read. Never forward paths, sidecar
// contents or extra fields from a stored report into the UI or saved JSON.
function includeMetadataIssues(report, counts) {
  if (
    !counts ||
    report.stopped !== false ||
    report.remaining !== 0 ||
    report.unconfirmed ||
    !exportSources.has(report.source) ||
    !Number.isSafeInteger(report.verified) ||
    report.verified < 1
  )
    return;
  const { missingPhotos, ambiguousPhotos, unmatchedTracks, unread } = counts;
  const issues = { missingPhotos, ambiguousPhotos, unmatchedTracks, unread };
  if (!Object.values(issues).every((n) => Number.isSafeInteger(n) && n >= 0))
    return;
  // Each photo sidecar or unread file accounts for one original. A playlist
  // can refer to many tracks, including repeated or unavailable ones.
  const files =
    missingPhotos +
    ambiguousPhotos +
    unread +
    Math.ceil(unmatchedTracks / exportsInfo.playlistLimit);
  if (files > 0 && files <= report.verified) report.metadataIssues = issues;
}

function receipt(scope, job, stopped = false, candidates) {
  const { cloud, incoming: counts } = job;
  const verified = job.verified ?? 0;
  if (!stopped && verified !== job.count) throw Error('Incomplete transfer.');
  const report = {
    time: Date.now(),
    source: cloud
      ? label(cloud)
      : job.parts
        ? 'Split export'
        : job.receipt
          ? (downloadedFolders.get(job.exportMode) ?? 'Export folder')
          : counts
            ? 'Folder check'
            : job.uploaded
              ? job.gyro
                ? 'Gyro'
                : 'Web import'
              : job.gog
                ? 'GOG installers'
                : 'Local import',
    stopped,
    ...(stopped && job.unconfirmed ? { unconfirmed: true } : {}),
    verified,
    verifiedBytes: job.verifiedBytes ?? 0,
    converted: job.converted ?? 0,
    conflicts: job.conflictsCopied ?? 0,
    remaining: job.count - verified,
    unchanged: counts?.unchanged ?? 0,
    held: counts?.held ?? 0,
    removed: cloud?.removed ?? counts?.missing ?? 0,
    excluded: job.excluded ?? 0,
    empty: job.empty ?? 0,
    deferred: stopped ? 0 : (cloud?.blocked ?? 0),
    unresolved: stopped ? (cloud?.blocked ?? 0) : 0,
    more: !!cloud?.more,
    // Keep the opaque source binding inside the owner, even for an
    // empty page with no imported Crux from which to recover it.
    origin: cloud
      ? {
          source: cloud.source,
          provider: cloud.provider ?? 'dropbox',
          staging: cloud.staging,
        }
      : job.watchSource
        ? { source: job.watchSource, provider: 'folder' }
        : undefined,
  };
  if (job.receipt) includeMetadataIssues(report, job.reconciliation);
  // Optional owner-only bindings are never part of exported receipts.
  const compact = JSON.stringify(report);
  const reviewed =
    !job.uploaded &&
    verified &&
    candidates &&
    (!stopped || (!job.cloud && !job.unconfirmed))
      ? JSON.stringify({
          ...report,
          ...candidates,
          ...(stopped ? { verifiedPrefix: verified } : {}),
        })
      : compact;
  return {
    owner: activityOwner(scope),
    id: job.job,
    report: reviewed.length <= 2048 ? reviewed : compact,
    exportKey: !stopped && job.receipt ? receiptKey(job) : undefined,
  };
}
const receiptSources = new Set([
  ...exportSources,
  ...Array.from(providers.values(), (provider) => provider.label),
  'Folder check',
  'Gyro',
  'Web import',
  'GOG installers',
  'Local import',
]);

// The same summary reaches the TV and saved JSON. A new private field in
// storage must never become public simply because the reader doesn't know it.
function receiptSummary(report) {
  const { source, time, stopped } = report;
  if (
    !receiptSources.has(source) ||
    !Number.isSafeInteger(time) ||
    time < 0 ||
    typeof stopped !== 'boolean'
  )
    throw Error('Invalid transfer summary.');
  const summary = { source, time, stopped };
  for (const key of ['more', 'unconfirmed']) {
    if (!Object.hasOwn(report, key)) continue;
    if (typeof report[key] !== 'boolean') throw Error('Invalid transfer flag.');
    summary[key] = report[key];
  }
  for (const key of [
    'verified',
    'verifiedBytes',
    'converted',
    'conflicts',
    'remaining',
    'unchanged',
    'held',
    'removed',
    'excluded',
    'empty',
    'deferred',
    'unresolved',
  ]) {
    if (!Object.hasOwn(report, key)) continue;
    if (!Number.isSafeInteger(report[key]) || report[key] < 0)
      throw Error('Invalid transfer count.');
    summary[key] = report[key];
  }
  includeMetadataIssues(summary, report.metadataIssues);
  return summary;
}

async function history(db, scope, index, includeCandidates = false, page = 0) {
  if (!Number.isSafeInteger(index) || index < 0 || index >= 100) throw Error();
  const owner = activityOwner(scope);
  const exists = await db.get(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='files_transfer_receipts'",
  );
  const total = exists
    ? (
        await db.get(
          'SELECT count(*) n FROM files_transfer_receipts WHERE owner=?',
          [owner],
        )
      ).n
    : 0;
  if (index >= Math.max(total, 1)) throw Error();
  if (!total)
    return includeCandidates === true ? { total, candidates: [] } : { total };
  const row = await db.get(
    'SELECT job,report FROM files_transfer_receipts WHERE owner=? ORDER BY sequence DESC LIMIT 1 OFFSET ?',
    [owner, index],
  );
  const stored = JSON.parse(row.report);
  const { origin, candidates, candidatePages, verifiedPrefix } = stored;
  const receipt = receiptSummary(stored);
  return {
    total,
    index,
    stamp: pageStore.digest(row.job, row.report),
    receipt,
    origin,
    checkable: !!origin,
    ...(includeCandidates === true
      ? {
          job: row.job,
          candidates: await reviewPages.readPage(
            db,
            owner,
            row.job,
            receipt,
            candidates,
            candidatePages,
            page,
            verifiedPrefix,
          ),
          pages: candidatePages ?? 1,
        }
      : {}),
  };
}
async function settle(db, scope, job, stopped = false, candidates) {
  await db.commitTransfer(receipt(scope, job, stopped, candidates));
}
async function finishCloud(db, scope, dir, job, checkSession, candidates) {
  const inventory = cloudInventory(staging(dir, job), job.cloud);
  checkSession();
  await pageStore.finish(
    db,
    scope,
    job.cloud,
    ...inventory,
    receipt(scope, job, false, candidates),
    checkSession,
  );
  cleanupSettled(dir, job);
  // Empty reviews skip the normal handoff to a resumable checkpoint.
  // Their receipt already retired draftKey. A stale digest is inert.
  if (!job.count) await db.removeSetting(draftStageKey).catch(() => {});
}

// The frozen Atlas projection cannot authorize parents just created by
// the previous batch. Follow live, unambiguous membership back to Files.
async function checkFolder(db, scope, root, destination, id) {
  const seen = new Set();
  while (!seen.has(id)) {
    seen.add(id);
    const folder = await db.get(
      "SELECT 1 FROM cruxes WHERE id=? AND author_id=? AND home_id=? AND deleted IS NULL AND kind='garden'",
      [id, scope.authorId, scope.homeId],
    );
    if (!folder) break;
    if (id === root && seen.has(destination)) return;
    const parents = await db.all(
      "SELECT source_id FROM dimensions WHERE target_id=? AND home_id=? AND deleted IS NULL AND type='garden' AND kind='membership' LIMIT 2",
      [id, scope.homeId],
    );
    if (parents.length !== 1) break;
    id = parents[0].source_id;
  }
  throw Error('The import folder is no longer available.');
}

async function priorEntry(
  db,
  scope,
  job,
  { id, title, parent, file },
  beyond = false,
) {
  const prior = await db.get(
    'SELECT title,kind,author_id,home_id,deleted,meta FROM cruxes WHERE id=?',
    [id],
  );
  if (prior) {
    const origin = JSON.parse(prior.meta || '{}')?.files;
    const parents = await db.gardenParents(id);
    if (
      beyond ||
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
  }
  return !!prior;
}

async function verifyStored(db, store, { id, file }, service) {
  const expected = await db.fileContentHead(id);
  if (file.size > streamLimit) {
    const saved = await db.lookupFileContent(
      { cruxId: id, path: 'original', expected },
      store,
    );
    if (
      saved?.entry.fingerprint !== file.sha256 ||
      saved.entry.size !== file.size
    )
      throw Error('Stored reference does not match the source.');
    await store.verify(saved.entry, service);
  } else {
    const saved = await db.readFileContent(
      { cruxId: id, path: 'original', expected },
      store,
    );
    if (
      !saved ||
      saved.bytes.length !== file.size ||
      createHash('sha256').update(saved.bytes).digest('hex') !== file.sha256
    )
      throw Error('Could not verify stored bytes.');
  }
}

function countVerified(counts, file) {
  counts.verified = (counts.verified ?? 0) + 1;
  counts.verifiedBytes = (counts.verifiedBytes ?? 0) + file.size;
  if (file.exportMime) counts.converted = (counts.converted ?? 0) + 1;
  if (file.change?.local.edited)
    counts.conflictsCopied = (counts.conflictsCopied ?? 0) + 1;
}

// Rebuild the private review only from the checkpointed part of the
// inventory. A folder advances the entry offset but is never a candidate.
// Only the first outstanding ID could have committed without acknowledgement.
async function outstanding(job, dir, service, review) {
  let offset = job.completed;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > total(job))
    throw Error('Invalid migration checkpoint.');
  if (offset === total(job) && !review) return {};
  const stage = job.entries ? undefined : staging(dir, job, false);
  let count = 0,
    bytes = 0,
    entry;
  for (const page of pages(job, stage)) {
    if (review) {
      for (let i = 0; i < Math.min(offset, page.length); ++i) {
        const { id, title, parent, file } = page[i];
        if (!file) continue;
        count++;
        bytes += file.size;
        const write = review.add(id, title, parent, file.sha256);
        if (write) await write;
      }
    }
    if (offset < page.length) {
      entry = page[offset];
      break;
    }
    offset -= page.length;
    await new Promise((resolve) => setImmediate(resolve));
    if (service) await service();
  }
  if (!entry && (offset || job.completed !== total(job)))
    throw Error('Incomplete migration inventory.');
  const matches =
    count === (job.verified ?? 0) && bytes === (job.verifiedBytes ?? 0);
  return { entry, review: matches ? review : undefined };
}

// Preserve historical evidence even if the optional index fails. Stop
// never requires the source drive, a model, or a live provider session.
async function stop({ db, scope, job, dir, store, service }) {
  const stopped = { ...job };
  let candidates;
  if (!job.cloud || (job.cloud.ready && !job.cloud.sizeReview)) {
    try {
      const local =
        !job.cloud && reviewPages.collector(db, activityOwner(scope), job);
      const { entry, review } = await outstanding(
        job,
        dir,
        service,
        local || undefined,
      );
      if (entry?.file && (await priorEntry(db, scope, job, entry))) {
        await verifyStored(db, store, entry, service);
        countVerified(stopped, entry.file);
        await review?.add(
          entry.id,
          entry.title,
          entry.parent,
          entry.file.sha256,
        );
      }
      if (review && stopped.verified)
        candidates = await review.finish(stopped.verified);
    } catch {
      // Keep cancellation possible if the inventory or copy is damaged.
      if (job.completed !== total(job)) stopped.unconfirmed = true;
    }
  }
  await settle(db, scope, stopped, true, candidates);
}

async function transfer({
  job,
  root,
  db,
  dir,
  scope,
  store,
  put,
  progress,
  rechecking,
  signal,
  service,
  watch,
  client,
  checkSession,
  onCloudCheckpoint,
  approval,
  automatic,
}) {
  const through = job.completed;
  if (!Number.isSafeInteger(through) || through < 0 || through > total(job))
    throw Error('Invalid migration checkpoint.');
  const stage = staging(dir, job);
  // Refuse a damaged review before downloading or publishing any originals.
  // Recheck at commit as well, since transfers can span several launches.
  if (job.cloud) {
    checkSession();
    cloudInventory(stage, job.cloud);
  }
  if (job.cloud && !job.cloud.ready) {
    await db.putSetting(key, JSON.stringify(job));
    onCloudCheckpoint?.();
    await clearDraft(db);
    try {
      await prepareCloud(
        job,
        dir,
        stage,
        client,
        service,
        signal,
        checkSession,
      );
    } catch (error) {
      if (signal?.aborted) return false;
      if (needsSpace(error)) throw error;
      if (error instanceof pageStore.DamagedCache)
        throw Error(
          'A saved download was damaged. Choose Resume to download it again.',
        );
      throw Error(
        'Could not verify this ' +
          label(job.cloud) +
          ' download. Retry or cancel and review a fresh page.',
      );
    }
  }
  // A size rejection is discovered only after the first approval. Require
  // a new explicit choice before creating even one Crux or saving a cursor.
  if (job.cloud?.sizeReview) {
    if (!approval) {
      await db.putSetting(key, JSON.stringify(job));
      return false;
    }
    if (
      approval.approve !== job.cloud.sizeReview ||
      approval.deferExports !== job.cloud.oversized
    )
      throw Error('Confirm the oversized Drive exports before continuing.');
    const cloud = { ...job.cloud };
    delete cloud.sizeReview;
    await db.putSetting(key, JSON.stringify({ ...job, cloud }));
    job.cloud = cloud;
  }
  const starts = job.batchLimits ? new Map() : null;
  const context = await plan(dir, job, stage, store, service, starts);
  if (automatic && !automatic.valid()) return false;
  await db.putSetting(key, JSON.stringify(job));
  if (job.cloud) requireSpace(job);
  if (job.space.available < job.space.required)
    throw Error('Free up disk space and try again. Originals are unchanged.');
  // Replay starts at zero. Count only files that passed read-back, never
  // directory entries, staged downloads or in-flight copies.
  const review = reviewPages.collector(db, activityOwner(scope), job);
  const counts = {
    verified: 0,
    verifiedBytes: 0,
    converted: 0,
    conflictsCopied: 0,
  };
  // Checkpointed copies still need to exist and verify. Only the first
  // outstanding ID can have committed just before a process interruption.
  // Reopening a large job can spend minutes reading prior copies. Keep
  // these updates distinct from durable checkpoints and limit pipe traffic.
  let percent = 0;
  if (through) rechecking?.(0);
  let index = -1;
  for (const page of pages(job, stage)) {
    for (const [position, entry] of page.entries()) {
      index++;
      // Finish each in-flight item through verification and its checkpoint.
      // Yield even during replay, when all reads may resolve synchronously.
      await new Promise((resolve) => setImmediate(resolve));
      if (service) await service();
      if (signal?.aborted) return false;
      if (job.cloud) checkSession();
      const { id, title, parent, file } = entry;
      if (
        starts &&
        index >= through &&
        (index === through || starts.has(index))
      ) {
        await checkFolder(db, scope, root, job.destination, parent);
        if (index > through) {
          const space = budget(dir, total(job) - index, starts.get(index));
          if (space.available < space.required) {
            job.space = space;
            await db.putSetting(key, JSON.stringify(job));
            throw Error(
              'Free up disk space and try again. Originals are unchanged.',
            );
          }
        }
      }
      if (!(await priorEntry(db, scope, job, entry, index > through))) {
        if (index < through)
          throw Error(
            'A migrated item is missing. Review the copies before starting again.',
          );
        // A new Garden immediately precedes its first leaf. Check that leaf
        // before creating empty ancestors. Already verified copies never need
        // the source, even after a crash between create and checkpoint.
        const nextFile =
          file || page.slice(position + 1).find((e) => e.file)?.file;
        if (!file && nextFile?.change)
          await incoming.recheck(db, scope, job, nextFile);
        await checkSource(job, nextFile);
        const input = {
          ...scope,
          id,
          slug: id,
          title,
          gardenId: parent,
          kind: file ? 'page' : 'garden',
        };
        if (file) {
          if (file.size > streamLimit) {
            const source = await checkedPath(job.root, file.path);
            if (
              !(await store.streamIn(source, file, stage, service, signal, () =>
                changedOriginal(job, file),
              ))
            )
              return false;
            await checkSource(job, file);
            input.initialFiles = [put('original', undefined, file)];
          } else
            input.initialFiles = [
              put('original', await readReviewed(job, file)),
            ];
          const mimeType = await require('./media-types.cjs').mediaType(
            title,
            file.size,
            input.initialFiles[0].bytes,
            store,
            file.sha256,
          );
          if (mimeType) input.initialFiles[0].put.mimeType = mimeType;
          input.description =
            title + '   ·   ' + file.size.toLocaleString('en-US') + ' bytes';
          input.meta = {
            files: {
              ...context.metadata(entry),
              file: 'original',
              ...(mimeType ? { mimeType } : {}),
              size: file.size,
              type: 'File',
              art: 11,
              source: file.path,
              ...(file.incoming
                ? {
                    incoming: {
                      ...file.incoming,
                      local: id,
                      parent,
                      title,
                      ...(file.change
                        ? { previous: file.change.local.id }
                        : {}),
                    },
                  }
                : {}),
              ...(file.part ? { part: file.part } : {}),
              modified: file.modified,
              sha256: file.sha256,
              job: job.job,
            },
          };
        }
        // Stream before the owner transaction so even a long recording
        // leaves room for reads. The manifest checks every byte itself.
        const sourceStore =
          (service || job.cloud) && file?.size > streamLimit
            ? {
                ...store,
                async *chunks(key, size) {
                  for await (const part of store.chunks(key, size)) {
                    yield part;
                    if (service) await service();
                    // The API finishes reading before its create transaction.
                    // Revocation may have been serviced on the final chunk.
                    if (job.cloud) checkSession();
                    if (automatic && !automatic.valid())
                      throw Error('Automatic copies stopped.');
                  }
                },
              }
            : store;
        if (file?.change) await incoming.recheck(db, scope, job, file);
        if (automatic) {
          if (!automatic.valid()) return false;
          await checkFolder(db, scope, root, job.destination, parent);
          if (!automatic.valid()) return false;
        }
        if (signal?.aborted) return false;
        if (job.cloud) checkSession();
        await db.createCrux(
          input,
          undefined,
          sourceStore,
          job.cloud ? checkSession : undefined,
        );
      }
      if (file) {
        await verifyStored(db, store, entry, service);
        const write = review?.add(id, title, parent, file.sha256);
        if (write) await write;
        countVerified(counts, file);
      }
      if (index < through) {
        const next = Math.floor(((index + 1) * 100) / through);
        if (next > percent) {
          percent = next;
          rechecking?.(percent);
        }
        continue;
      }

      const checkpoint = { completed: index + 1, ...counts };
      await db.putSetting(key, JSON.stringify({ ...job, ...checkpoint }));
      Object.assign(job, checkpoint);
      progress(job.completed, total(job));
    }
  }
  if (job.completed !== total(job))
    throw Error('Incomplete migration inventory.');
  // A crash here leaves the ordinary checkpoint in place. A replay verifies
  // those same IDs before writing the same receipt and clearing the job.
  Object.assign(job, counts);
  const candidates = await review?.finish();
  if (signal?.aborted) return false;
  if (job.cloud)
    await finishCloud(db, scope, dir, job, checkSession, candidates);
  else {
    if (job.gog) {
      // A stopped or partial transfer must never advertise a usable backup.
      const gogBackup = require('./gog-backup.cjs').manifest(job);
      await db.mergeCruxMeta(gogBackup.id, { gogBackup });
    }
    await watch?.reviewed(job);
    await settle(db, scope, job, false, candidates);
    cleanup(dir, job);
  }
  return true;
}
function folderWatch(db, scope, settings) {
  return incoming.watcher(db, scope, settings, async (root, signal) => {
    const monitor = {
      hash: createHash('sha256'),
      entries: 0,
      signal,
      poll: true,
    };
    for await (const _ of walk(root, { excluded: 0 }, '', true, monitor)) {
      // walk feeds the same metadata digest used by a manual review.
    }
    return monitor.incomplete ? null : monitor.hash.digest('hex');
  });
}
async function inspectCloud(
  provider,
  client,
  profile,
  destination,
  limit,
  progress,
  service,
  store,
  options,
) {
  const page = await reader({ provider }).page(
    client,
    options.db,
    options.scope,
  );
  const id = randomUUID();
  const stage = staging(profile, { job: id });
  const identity = incoming.statIdentity(
    fs.lstatSync(stage, { bigint: true }),
    true,
  );
  try {
    await options.db.putSetting(draftKey, id);
    await options.db.putSetting(draftStageKey, id + ':' + identity);
    page.checkpoint.staging = identity;
    const folder = path.join(
      staging(profile, { job: id, cloud: page.checkpoint }),
      label(page.checkpoint),
    );
    fs.mkdirSync(folder, { mode: 0o700 });
    return await inspect(
      profile,
      [pathToFileURL(folder).href],
      'incoming',
      destination,
      limit,
      progress,
      service,
      store,
      { ...options, remote: { ...page, id, client } },
    );
  } catch (error) {
    if (retireCloud(profile, id, identity)) await clearDraft(options.db);
    throw error;
  }
}
module.exports = {
  checkFolder,
  needsSpace,
  label,
  reader,
  inspectCloud,
  sizeIssue,
  remainingFiles,
  folderIssue,
  validateChanges,
  finishCloud,
  history,
  settle,
  stop,
  draftKey,
  discardDraft,
  recoverCloud,
  key,
  total,
  inspect,
  transfer,
  inside,
  cleanup,
  cleanupSettled,
  folderWatch,
};
