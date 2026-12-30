// Only these installation-owned IDs can select a native view. A title, file
// or imported Crux can never register a command.
const { randomUUID } = require('node:crypto');
const catalog = [
  ['library', 'Library', 'home', true],
  ['apps', 'Apps', 'home', true],
  ['gyro', 'Gyro', 'home'],
  ['mood', 'Mood', 'home'],
  ['settings', 'Settings', 'home'],
  ['files', 'Library', 'apps'],
  ['photos', 'Photos', 'apps'],
  ['music', 'Music', 'apps'],
  ['films', 'Films', 'apps'],
  ['calendar', 'Calendar', 'apps'],
  ['games', 'Games', 'apps'],
  ['books', 'Books', 'apps'],
  ['smartHome', 'Smart Home', 'apps'],
  ['migrate', 'Migrate', 'apps'],
  ['builder', 'Builder', 'apps'],
  ['visit', 'Connect', 'apps'],
];

// Compact clients get only a known visual role. Never forward an arbitrary
// Builder payload or use the artwork choice to grant an action.
const symbols = new Set(['home', ...catalog.map(([role]) => role), 'app', 'file', 'art', 'quiz', 'website']);
function symbolFor(row) {
  const kind = row.role || row.builder;
  return symbols.has(kind) ? kind : undefined;
}

// Presentation filters only. An extension never grants permission to execute
// or decode an imported file.
const media = {
  photos: 'avif bmp gif heic jpeg jpg png tif tiff webp',
  music: 'aac aif aiff alac caf flac m4a m4b mp3 oga ogg opus wav wave wma',
  films: 'avi m4v mkv mov mp4 webm',
  books: 'epub mobi pdf',
  calendar: 'ics',
};
const bySuffix = new Map();
for (const [role, kinds] of Object.entries(media)) {
  media[role] = Object.freeze(kinds.split(' ').map(kind => '.' + kind));
  for (const suffix of media[role]) bySuffix.set(suffix, role);
}

function mediaSuffixes(role) {
  return Object.hasOwn(media, role) ? media[role] : undefined;
}

function collectionFor(title) {
  const start = title.lastIndexOf('.');
  if (start >= 0) return bySuffix.get(title.slice(start).toLowerCase());
}

async function installHome(db, scope, home, settings, existingRoot) {
  const key = 'home:destinations:1';
  let plan = settings[key] && JSON.parse(settings[key]);
  if (!plan) {
    // An existing Files profile has a durable root even if it is empty.
    if (existingRoot !== undefined && existingRoot !== home)
      throw Error('Unexpected Files root');
    const ids = { home };
    for (const [role] of catalog) ids[role] = randomUUID();
    plan = { ids, filesRoot: existingRoot ?? ids.library };
    await db.putSetting(key, JSON.stringify(plan));
  }
  const { ids, filesRoot } = plan;
  if (ids.home !== home || ![home, ids.library].includes(filesRoot))
    throw Error('Unexpected Home root');
  // Persist new role identities together before creating their Cruxes.
  // Existing identities, user-created names and membership stay untouched.
  const additions = ['migrate', 'mood', 'visit', 'builder'].filter(
    (role) => !Object.hasOwn(ids, role),
  );
  if (additions.length) {
    for (const role of additions) ids[role] = randomUUID();
    plan.ready = false;
    await db.putSetting(key, JSON.stringify(plan));
  }
  const builtins = new Map([
    [home, { id: home, title: 'Home', role: 'home', garden: true }],
  ]);
  for (const [role, title, parent, garden = false] of catalog) {
    const id = ids[role],
      gardenId = ids[parent];
    if (!id) throw Error('Missing Home identity');
    // IDs are durable before creation, so an interrupted setup can resume.
    if (
      !plan.ready &&
      !(await db.get('SELECT id FROM cruxes WHERE id=?', [id]))
    ) {
      await db.createCrux({
        ...scope,
        id,
        slug: id,
        title,
        gardenId,
        kind: garden ? 'garden' : 'page',
        meta: { home: { role } },
      });
    }
    builtins.set(id, {
      id,
      role,
      title,
      garden,
      parentId: gardenId,
      collection: Object.hasOwn(media, role),
    });
  }
  if (!plan.ready) {
    // Files is another way to work with Library. It is not its parent.
    if (
      !(await db.get(
        "SELECT id FROM dimensions WHERE source_id=? AND target_id=? AND type='graft' AND home_id=? AND deleted IS NULL",
        [ids.files, ids.library, scope.homeId],
      ))
    )
      await db.createDimension({
        sourceId: ids.files,
        targetId: ids.library,
        homeId: scope.homeId,
        type: 'graft',
      });
    await db.putSetting(key, JSON.stringify({ ...plan, ready: true }));
  }
  // Capabilities are granted by this installation. Never trust a note's
  // title, metadata, a client-supplied role or a flag on a command.
  function capabilities(id, garden) {
    const managed = builtins.has(id);
    return {
      modifiable: !managed,
      canCreate:
        !!garden && (!managed || id === ids.library || id === filesRoot),
    };
  }
  for (const node of builtins.values())
    Object.assign(node, capabilities(node.id, node.garden));
  return { ids, filesRoot, builtins, capabilities };
}

// Project the same membership edges in both directions. Growth and Grafts
// never change placement. Omit hidden subtrees and foreign endpoints.
async function mapHome(db, scope, shell, rows, hidden, indexed = false) {
  const { builtins } = shell;
  // The service command remains addressable for shortcuts and old clients.
  // Only Library is a destination in the map.
  const nodes = new Map(builtins);
  nodes.delete(shell.ids.files);
  rows.forEach((r, i) => {
    if (!hidden(i) && !builtins.has(r.id))
      nodes.set(r.id, {
        ...shell.capabilities(r.id, r.garden),
        id: r.id,
        title: r.title,
        ...(r.tags?.length ? { tags: r.tags } : {}),
        garden: r.garden,
        note: r.file === 'note.txt',
        ...(r.file === 'note.txt' && r.builder ? { builder: r.builder } : {}),
        parentId: rows[r.parent].id,
      });
  });
  const edges = [];
  const relations = await db.all(
    `SELECT d.type,d.kind,d.source_id AS src,d.target_id AS dst,c.kind AS targetKind,c.title
   FROM dimensions d JOIN cruxes c ON c.id=d.target_id
   WHERE d.deleted IS NULL AND d.home_id=? AND c.deleted IS NULL AND c.author_id=? AND c.home_id=?
   AND d.type IN ('gate','garden','growth','graft')
   ${indexed ? "AND NOT (d.type='garden' AND d.kind='membership')" : ''} ORDER BY d.rowid`,
    [scope.homeId, scope.authorId, scope.homeId],
  );
  for (const { src, dst, type, kind, title, targetKind } of relations) {
    if (!nodes.has(src)) continue;
    if (type === 'growth' && targetKind === 'snapshot' && nodes.get(src).note)
      nodes.set(dst, {
        id: dst,
        title,
        parentId: src,
        version: true,
        modifiable: false,
        canCreate: false,
      });
    if (!nodes.has(dst)) continue;
    if (type === 'graft' && kind === 'builder-app' && src === shell.ids.apps &&
        nodes.get(dst).builder === 'app') nodes.get(dst).pinned = true;
    edges.push({
      src,
      dst,
      type,
      placement: type === 'garden' && kind === 'membership',
    });
  }
  return { nodes: [...nodes.values()], edges };
}
module.exports = { installHome, mapHome, collectionFor, mediaSuffixes, symbolFor };
