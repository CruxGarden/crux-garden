// Offline Home-v1 only. SQLite never opens the source databases or follows
// includes, grants, paths or URLs from the graph. All edits use private copies.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const hex = (value) =>
  typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const invalid = 'The Home profile is incomplete, damaged or incompatible.';
const unsafe = 'Choose a local folder without links or redirected paths.';
const stopped = 'Close Home before backing up. The profile is busy or changed.';
function check(condition, message = invalid) {
  if (!condition) throw new Error(message);
}
function cleanPath(input) {
  check(
    typeof input === 'string' &&
      path.isAbsolute(input) &&
      !input.includes('\0') &&
      !input.split(path.sep).some((x) => x === '.' || x === '..'),
    unsafe,
  );
  let value = path.resolve(input);
  // macOS maps the system temporary folders to /private.
  if (process.platform === 'darwin' && /^\/(?:var|tmp)(?:\/|$)/.test(value))
    value = '/private' + value;
  return value;
}
function folder(value) {
  const dir = cleanPath(value);
  check(
    fs.lstatSync(dir).isDirectory() &&
      path.relative(dir, fs.realpathSync.native(dir)) === '',
    unsafe,
  );
  return dir;
}
const stat = (file) =>
  fs.lstatSync(file, { bigint: true, throwIfNoEntry: false });
const same = (a, b) => a && b && a.dev === b.dev && a.ino === b.ino;
function regular(info, max = Number.MAX_SAFE_INTEGER) {
  check(
    info?.isFile() && info.nlink === 1n && info.size <= BigInt(max),
    invalid,
  );
  return Number(info.size);
}
function withInput(file, fn, max) {
  folder(path.dirname(file));
  const info = stat(file),
    size = regular(info, max);
  const c = fs.constants;
  const fd = fs.openSync(file, c.O_RDONLY | c.O_NOFOLLOW | c.O_NONBLOCK);
  try {
    check(same(info, fs.fstatSync(fd, { bigint: true })), unsafe);
    const result = fn(fd, size);
    const after = fs.fstatSync(fd, { bigint: true });
    check(
      same(info, stat(file)) &&
        info.ctimeNs === after.ctimeNs &&
        info.size === after.size,
      stopped,
    );
    return result;
  } finally {
    fs.closeSync(fd);
  }
}
function readAt(fd, size, offset = 0) {
  const bytes = Buffer.allocUnsafe(size);
  let used = 0;
  while (used < size) {
    const count = fs.readSync(fd, bytes, used, size - used, offset + used);
    check(count > 0);
    used += count;
  }
  return bytes;
}
function read(file, max) {
  return withInput(file, (fd, size) => readAt(fd, size), max);
}

// A live owner supplies closed SQLite snapshots separately, never its live
// databases. For a stopped Home, also detect a writer returning mid-backup.
function snapshot(directory, objectsDirectory, tmp) {
  const files = new Map();
  function checkClosed() {
    folder(directory);
    check(!stat(path.join(directory, 'owner.lock')), stopped);
    for (const name of ['files.db', 'objects.db']) {
      for (const suffix of ['-wal', '-journal', '-shm']) {
        const info = stat(path.join(directory, name + suffix));
        if (info) check(regular(info) === 0 || suffix === '-shm', stopped);
      }
    }
    for (const [name, info] of files) {
      const now = stat(path.join(directory, name));
      check(
        same(info, now) &&
          info.ctimeNs === now.ctimeNs &&
          info.size === now.size,
        stopped,
      );
    }
  }
  checkClosed();
  const marker = path.join(directory, 'files.version');
  files.set('files.version', stat(marker));
  const version = read(marker, 1).toString();
  check(version === '1' || version === '2');
  for (const name of ['files.db', 'objects.db']) {
    const file = path.join(directory, name),
      info = stat(file);
    if (!info && name === 'objects.db' && version === '1') continue;
    files.set(name, info);
    withInput(file, (fd, size) => {
      check(size > 0);
      const dest = fs.openSync(path.join(tmp, name), 'wx', 0o600);
      try {
        for (let off = 0; off < size; off += 4 * 1024 * 1024)
          fs.writeFileSync(
            dest,
            readAt(fd, Math.min(size - off, 4 * 1024 * 1024), off),
          );
      } finally {
        fs.closeSync(dest);
      }
    });
  }
  checkClosed();
  const loose = inspect(tmp, version, objectsDirectory, true);
  return { version, loose, checkClosed };
}

// Home has no persisted appliance credentials. Only carry forward settings
// known to be data. Watches, mounted libraries, transfers, provider cursors
// and new kinds of grants must all be reviewed afresh after recovery.
const safeKeys = new Set([
  'cruxgarden:local:authorId',
  'cruxgarden:local:homeId',
  'cruxgarden:local:rootGardenId',
  'cruxgarden:localAuthorId',
  'home:destinations:1',
  'files:seed:1',
  'files:layout',
  'files:gyro:1',
]);
const resetTables = [
  'home_openai_clients',
  'home_openai_hosts',
  'files_dropbox_paths',
  'files_dropbox_exports',
  'files_import_review_pages',
  'files_transfer_receipts',
];
function graph(db, sanitize) {
  const tables = new Set(
    db
      .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
      .all()
      .map((x) => x.name),
  );
  const core = [
    'schema_version',
    'settings',
    'authors',
    'cruxes',
    'dimensions',
    'artifacts',
    'file_content_heads',
    'edit_history',
    'working_copies',
    'task_merges',
    'store',
  ];
  for (const name of core) check(tables.has(name));
  // Require review before a future schema can add credentials or automations
  // outside settings. Preserve the private topics and Atlas collections.
  const known = new Set([
    ...core,
    ...resetTables,
    'home_gyro_conversations',
    'home_gyro_topics',
    'home_atlas_cache',
    'home_atlas_progress',
    'home_atlas_collections',
    'home_atlas_members',
    'atlas_nodes',
    'atlas_links',
    'atlas_summary',
    'atlas_calendar',
    'atlas_slots',
    'atlas_tags',
    'atlas_names',
    'atlas_names_data',
    'atlas_names_idx',
    'atlas_names_config',
    'atlas_names_docsize',
    'sqlite_stat1',
    'sqlite_stat4',
    'sqlite_sequence',
  ]);
  for (const name of tables) check(known.has(name));
  for (const row of db
    .prepare(
      "SELECT type,tbl_name FROM sqlite_schema WHERE type IN ('trigger','view')",
    )
    .iterate())
    check(
      row.type === 'trigger' &&
        ['cruxes', 'dimensions', 'home_atlas_progress'].includes(row.tbl_name),
    );
  const versions = db
    .prepare('SELECT version FROM schema_version LIMIT 2')
    .all();
  check(versions.length === 1 && versions[0].version === 7);
  const setting = db.prepare('SELECT value FROM settings WHERE key=?');
  const get = (key) => setting.get(key)?.value;
  const plan = JSON.parse(get('home:destinations:1'));
  const author = get('cruxgarden:local:authorId'),
    home = get('cruxgarden:local:homeId');
  check(
    author &&
      home &&
      plan.ready === true &&
      plan.ids.home === get('cruxgarden:local:rootGardenId') &&
      plan.ids.library &&
      plan.ids.apps &&
      [plan.ids.home, plan.ids.library].includes(plan.filesRoot) &&
      JSON.parse(get('files:seed:1'))[0] === plan.filesRoot,
  );
  const profile = createHash('sha256')
    .update(
      JSON.stringify([
        author,
        home,
        plan.ids.home,
        plan.ids.library,
        plan.ids.apps,
        plan.filesRoot,
      ]),
    )
    .digest('hex');
  const keep = new Set([
    ...safeKeys,
    'home:agenda:1:' + profile,
    'files:playback:1:' + profile,
    'atlas:saved:' + home + ':' + author,
  ]);
  if (sanitize) {
    db.exec('PRAGMA secure_delete=ON; BEGIN');
    for (const name of resetTables) db.exec('DROP TABLE IF EXISTS ' + name);
    db.prepare(
      'DELETE FROM settings WHERE key IS NULL OR key NOT IN (' +
        [...keep].map(() => '?').join(',') +
        ')',
    ).run(...keep);
    db.prepare(
      "INSERT OR REPLACE INTO settings(key,value) VALUES('files:gyro:1','off')",
    ).run();
    // Rebuild free pages and slack space rather than exporting deleted secrets.
    db.exec('COMMIT; VACUUM');
  }
  for (const row of db.prepare('SELECT key FROM settings').iterate())
    check(keep.has(row.key));
  check(get('files:gyro:1') === 'off');
  for (const name of resetTables)
    check(!db.prepare('SELECT 1 FROM sqlite_schema WHERE name=?').get(name));
}

function inspect(directory, version, objectsDirectory, sanitize = false) {
  const { DatabaseSync } = require('node:sqlite');
  const dbs = [];
  function open(name) {
    const file = path.join(directory, name);
    regular(stat(file));
    const db = new DatabaseSync(file, { readOnly: !sanitize });
    dbs.push(db);
    db.exec('PRAGMA trusted_schema=OFF');
    if (sanitize) db.exec('PRAGMA journal_mode=DELETE');
    check(
      db.prepare('PRAGMA integrity_check(1)').get()?.integrity_check === 'ok',
    );
    return db;
  }
  try {
    check(version === '1' || version === '2');
    const db = open('files.db');
    graph(db, sanitize);
    const hasPack = !!stat(path.join(directory, 'objects.db'));
    check(version === '1' || hasPack);
    const pack = hasPack ? open('objects.db') : null;
    if (pack) {
      for (const row of pack
        .prepare(
          "SELECT name FROM sqlite_schema WHERE type IN ('table','trigger','view')",
        )
        .iterate())
        check(
          [
            'objects',
            'preview_prefix_v1',
            'sqlite_stat1',
            'sqlite_stat4',
          ].includes(row.name),
        );
      for (const row of pack
        .prepare('SELECT hash,data FROM objects')
        .iterate()) {
        check(
          row.hash instanceof Uint8Array &&
            row.data instanceof Uint8Array &&
            row.data.length <= 65536 &&
            createHash('sha256').update(row.data).digest().equals(row.hash),
        );
      }
    }
    const packed = pack?.prepare(
      'SELECT length(data) size FROM objects WHERE hash=?',
    );
    const payload = pack?.prepare('SELECT data FROM objects WHERE hash=?');
    // Collect loose names only from retained content in this snapshot. This
    // also excludes new objects arriving after a live owner's graph copy.
    const loose = new Map(),
      seen = new Set();
    function requireObject(hash, size) {
      check(hex(hash));
      const key = Buffer.from(hash, 'hex');
      const inPack = packed?.get(key);
      if (inPack) {
        check(size === undefined || size === inPack.size);
        return true;
      }
      const length =
        loose.get(hash) ?? regular(stat(path.join(objectsDirectory, hash)));
      check(size === undefined || size === length);
      loose.set(hash, length);
      return false;
    }
    function manifest(hash, depth = 0) {
      check(depth <= 64 && hex(hash));
      if (seen.has(hash)) return;
      const packedNode = requireObject(hash);
      const bytes = packedNode
        ? Buffer.from(payload.get(Buffer.from(hash, 'hex')).data)
        : read(path.join(objectsDirectory, hash), 32 * 1024 * 1024);
      check(createHash('sha256').update(bytes).digest('hex') === hash);
      const node = JSON.parse(bytes.toString('utf8'));
      check(node.version === 1);
      if (node.type === 'leaf') {
        check(Array.isArray(node.entries) && node.entries.length <= 64);
        for (const entry of node.entries) {
          check(Number.isSafeInteger(entry.size) && entry.size >= 0);
          requireObject(entry.fingerprint, entry.size);
        }
      } else {
        check(
          node.type === 'branch' &&
            Array.isArray(node.children) &&
            node.children.length > 0 &&
            node.children.length <= 16,
        );
        for (const child of node.children) manifest(child.hash, depth + 1);
      }
      seen.add(hash);
    }
    for (const head of db
      .prepare('SELECT root,format_version FROM file_content_heads')
      .iterate()) {
      check(head.format_version === 1);
      manifest(head.root);
    }
    for (const row of db
      .prepare('SELECT checkpoints FROM edit_history')
      .iterate())
      for (const point of JSON.parse(row.checkpoints)) manifest(point.root);
    for (const row of db
      .prepare('SELECT base_state FROM working_copies')
      .iterate())
      manifest(JSON.parse(row.base_state).root);
    for (const row of db.prepare('SELECT data FROM task_merges').iterate()) {
      const state = JSON.parse(row.data);
      for (const key of ['sourceState', 'targetState', 'resultState'])
        if (state[key] !== undefined) manifest(state[key].root);
    }
    for (const row of db
      .prepare(
        'SELECT fingerprint FROM artifacts WHERE fingerprint IS NOT NULL',
      )
      .iterate())
      requireObject(row.fingerprint);
    for (const row of db
      .prepare(
        "SELECT json_extract(meta,'$.avatarFingerprint') hash FROM authors WHERE hash IS NOT NULL",
      )
      .iterate())
      requireObject(row.hash);
    return loose;
  } finally {
    for (const db of dbs) db.close();
  }
}
module.exports = {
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
};
