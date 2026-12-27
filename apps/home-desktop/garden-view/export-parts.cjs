// Each direct child is one extracted archive part. Keep the physical path
// for source verification and a separate path for the combined Library tree.
const fs = require('node:fs/promises');
const path = require('node:path');
const {
  checkedPath,
  safeName,
} = require('../../../packages/migration-engine/src/files.ts');
const canonical = (name) => name.normalize('NFC').toLowerCase();

function checkDownloadName(name) {
  if (/\.(?:icloud|download|crdownload|part|partial)$/i.test(name))
    throw Error(
      'Finish downloading all files to this device, then choose the folder again.',
    );
  if (/\.photoslibrary$/i.test(name))
    throw Error(
      'Export the originals from Photos and choose the exported folder.',
    );
}

// A nonempty file without resident blocks may still be cloud-only.
// Do not trigger a download by opening it during inventory.
function checkDownloadFile(stat) {
  if (process.platform !== 'win32' && stat.size > 0 && stat.blocks === 0)
    throw Error(
      'A file may be offline. Save a local copy and choose the folder again.',
    );
}

async function namesAt(root, prefix, job) {
  const directory = prefix ? await checkedPath(root, prefix) : root;
  if (!(await fs.lstat(directory)).isDirectory())
    throw Error('An export part moved or became a link.');
  const names = await fs.readdir(directory);
  const seen = new Set(),
    visible = [];
  for (const name of names.sort()) {
    // Even a hidden entry can be an unfinished iCloud download.
    checkDownloadName(name);
    if (name.startsWith('.')) {
      job.excluded++;
      continue;
    }
    const key = canonical(name);
    if (seen.has(key) || name.includes('\uFFFD'))
      throw Error('Ambiguous filename in an export part.');
    seen.add(key);
    visible.push(name);
  }
  return visible;
}

function distinct(name, part, reserved) {
  const ext = path.posix.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let n = 1; ; n++) {
    const candidate =
      stem + ' (part ' + part + (n > 1 ? ' - ' + n : '') + ')' + ext;
    const key = canonical(candidate);
    if (!reserved.has(key)) {
      reserved.add(key);
      return candidate;
    }
  }
}

async function* parts(root, job, service) {
  const names = await namesAt(root, '', job);
  if (names.length < 2)
    throw Error(
      'Choose a folder containing at least two extracted part folders.',
    );
  const sources = [];
  for (const name of names) {
    if (service) await service();
    const full = await checkedPath(root, safeName(name));
    if (!(await fs.lstat(full)).isDirectory())
      throw Error('Keep only extracted part folders in the selected folder.');
    sources.push({ prefix: name, part: sources.length + 1 });
  }
  const report = (job.parts = {
    count: sources.length,
    collisions: 0,
    repeats: 0,
    examples: [],
  });
  const used = new Set();
  // Merge one directory level at a time. Never guess a sequence from
  // filenames, read an archive or replace an existing Library item.
  async function* level(directories, parent) {
    const groups = new Map();
    for (const { prefix, part } of directories) {
      if (service) await service();
      for (const name of await namesAt(root, prefix, job)) {
        const key = canonical(name);
        if (!groups.has(key)) groups.set(key, []);
        groups
          .get(key)
          .push({ name, part, prefix: safeName(prefix + '/' + name) });
      }
    }
    const reserved = new Set(groups.keys());
    for (const key of [...groups.keys()].sort()) {
      const files = [],
        folders = [];
      for (const child of groups.get(key)) {
        if (service) await service();
        const file = await checkedPath(root, child.prefix);
        const stat = await fs.lstat(file);
        if (stat.isDirectory()) folders.push(child);
        else if (stat.isFile()) {
          checkDownloadFile(stat);
          files.push({ ...child, size: stat.size, modified: stat.mtimeMs });
        } else throw Error('Links and special files are not supported.');
      }
      const collision = files.length && files.length + folders.length > 1;
      if (collision) {
        report.collisions++;
        if (report.examples.length < 3) report.examples.push(files[0].name);
      }
      // Keep every source identity, including equal bytes from separate
      // parts. The content store already shares the underlying objects.
      const hashes = new Set();
      for (const { name, prefix, part, size, modified } of files) {
        used.add(part);
        const title = collision ? distinct(name, part, reserved) : name;
        const record = {
          path: prefix,
          logical: parent + title,
          part,
          size,
          modified,
        };
        // The reviewer uses this set only for siblings at this path.
        // Never serialize it into a transfer page.
        yield { entry: record, overlap: collision ? hashes : undefined };
      }
      if (folders.length) {
        if (folders.some((f) => f.name !== folders[0].name))
          throw Error(
            'Folder names differ only by case or normalization across parts. Review them separately.',
          );
        const before = job.count;
        yield* level(folders, parent + folders[0].name + '/');
        if (before === job.count) job.empty = (job.empty || 0) + 1;
      }
    }
  }
  yield* level(sources, '');
  if (used.size !== sources.length)
    throw Error(
      'One or more parts contain no visible files. Check the extracted folders.',
    );
}

module.exports = { parts, checkDownloadName, checkDownloadFile };
