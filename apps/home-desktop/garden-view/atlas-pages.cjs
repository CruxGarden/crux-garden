// The single SQLite owner keeps large projections across launches. Small
// libraries use the same queries with connection-local TEMP tables.
const {
  indexFixedDates,
  extendCalendar,
  removeDates,
  datePages,
} = require('./atlas-calendar.cjs');
const { mediaSuffixes } = require('./home-graph.cjs');
const { atlasFields, atlasPath, isAtlasToken, parseAtlasAddress } = require('./atlas-address.cjs');
const { prepareCache } = require('./atlas-cache.cjs');
const {
  advanced,
  contentSearch,
  fileKind,
  filters,
  indexedFilters,
  originals,
  suffix,
  searchTables,
} = require('./library-search.cjs');
const { searchRange, visitAnchors, pageOf } = require('./map-window.cjs');
// Keep a UTC instant in the authorized projection. The owner's current
// time zone sets the year at search time. Reject strings and JSON booleans.
const captureTime = (meta) =>
  `CASE WHEN json_type(${meta},'$.files.captured')='integer' THEN json_extract(${meta},'$.files.captured') END`;
const pageSize = 24;
const searchRangeSize = 131072;
const budget = 144;
const offsetOf = (offset, total) =>
  Number.isSafeInteger(offset) && offset >= 0 && offset < total ? offset : 0;

async function atlasPages(
  db,
  scope,
  shell,
  content,
  persistent = false,
  background = false,
  reuseOnly = false,
  checkpoint,
) {
  content ??= contentSearch(db);
  const home = shell.ids.home;
  const { authorId, homeId } = scope;
  const run = (sql, args = []) => db.run(sql, args);
  // Exclude the organizer command from both the built-in list and the
  // membership walk. A personal item actually named Files remains visible.
  const managed = [...shell.builtins.values()];
  const builtins = managed.filter((node) => node.id !== shell.ids.files);
  const cache = await prepareCache(
    db,
    persistent,
    scope,
    builtins,
    reuseOnly,
    checkpoint,
  );
  if (!cache) return;
  const { schema, saved } = cache;
  let count, originalsCount;
  if (!saved) {
    // A fixed original time takes precedence over the mutable Crux date.
    await run(`CREATE TABLE ${schema}.atlas_nodes(
    seq INTEGER PRIMARY KEY, version INTEGER DEFAULT 0, modified REAL, garden INTEGER,
    file TEXT, title TEXT NOT NULL, id TEXT NOT NULL, parent TEXT, tags TEXT NOT NULL DEFAULT '[]',
    fallback REAL, captured REAL, note INTEGER AS (file IS 'note.txt'), original INTEGER AS (file IS 'original'))`);
    await run(
      `INSERT INTO atlas_nodes(id,parent,title,garden,file,fallback)
    SELECT value->>'id',value->>'parentId',value->>'title',value->>'garden',NULL,
      (SELECT unixepoch(updated,'subsec')*1000 FROM cruxes WHERE id=b.value->>'id')
    FROM json_each(?) b`,
      [builtins],
    );

    // Walk by rowid in the same order as the bulk projection. Choose the
    // upper bound from source rows, even if an entire slice is inaccessible.
    // Keep 64-bit rowids as decimal strings across the JS boundary.
    const members = async (range, params) =>
      run(
        `INSERT INTO atlas_nodes(id,parent,title,garden,file,tags,modified,fallback,captured)
    SELECT c.id,d.source_id,c.title,c.kind='garden',json_extract(c.meta,'$.files.file'),
      CASE WHEN json_type(c.meta,'$.tags')='array' THEN json_extract(c.meta,'$.tags') ELSE '[]' END,
      json_extract(c.meta,'$.files.modified'),
      CASE WHEN json_extract(c.meta,'$.files.modified') IS NULL THEN unixepoch(c.updated,'subsec')*1000 END,
      ${captureTime('c.meta')}
    FROM cruxes c NOT INDEXED CROSS JOIN dimensions d INDEXED BY idx_dimensions_target ON d.target_id=c.id
    WHERE c.author_id=? AND c.home_id=? AND c.deleted IS NULL
      AND c.kind IN ('garden','page') AND d.home_id=? AND d.deleted IS NULL
      AND d.type='garden' AND d.kind='membership'
      AND c.id NOT IN (SELECT value->>'id' FROM json_each(?))
      ${range}
    ORDER BY c.rowid`,
        [authorId, homeId, homeId, managed, ...params],
      );
    if (!persistent) await members('', []);
    else {
      // Cold membership lookups are much slower than subsequent reads.
      // Start small on the interactive pipe and adapt between statements.
      let size = checkpoint ? 128 : 4096;
      let after;
      for (;;) {
        const started = performance.now();
        const where = after === undefined ? '' : 'WHERE rowid>?';
        const args = after === undefined ? [] : [after];
        const { last } = await db.get(
          `SELECT CAST(max(rowid) AS TEXT) last FROM (
             SELECT rowid FROM cruxes ${where} ORDER BY rowid LIMIT ?
           )`,
          [...args, size],
        );
        if (last === null) break;
        await members(
          (after === undefined ? '' : 'AND c.rowid>? ') + 'AND c.rowid<=?',
          [...args, last],
        );
        after = last;
        if (checkpoint) {
          const elapsed = performance.now() - started;
          if (elapsed < 14) size = Math.min(4096, size * 2);
          else if (elapsed > 45) size = Math.max(128, size / 2);
          await checkpoint();
        }
      }
    }
    // Bulk-sort UUIDs instead of doing a random index write for every file.
    // Keep the uniqueness check before traversal or any results can be read.
    await run(
      `CREATE UNIQUE INDEX ${schema}.atlas_identity ON atlas_nodes(id)`,
    );
    await checkpoint?.();
    // Sort parent keys once after the last membership batch. Traversal
    // needs this index even for branches about to be pruned.
    await run(`CREATE INDEX ${schema}.atlas_parent ON atlas_nodes(parent)`);
    await checkpoint?.();
    // Starting at Home excludes detached branches, cycles, and all descendants
    // of trashed or inaccessible parents before search or totals are built.
    // Force the parent lookup. SQLite can otherwise build an automatic index
    // on the garden flag and revisit every folder for each reachable folder.
    // Find the missing parents once in the index, then delete their children.
    await run(
      `WITH RECURSIVE reachable(id) AS (
    SELECT ? UNION ALL SELECT a.id FROM atlas_nodes a INDEXED BY atlas_parent
    JOIN reachable r ON r.id=a.parent WHERE a.garden=1
  ) DELETE FROM atlas_nodes WHERE id<>? AND parent IN (
    SELECT DISTINCT parent FROM atlas_nodes WHERE parent IS NOT NULL
    EXCEPT SELECT id FROM reachable
  )`,
      [home, home],
    );
    await checkpoint?.();
    // Index only reachable originals. Libraries without capture metadata
    // need no per-file entries in the capture index.
    await run(
      `CREATE INDEX ${schema}.atlas_capture ON atlas_nodes(captured) WHERE ${originals} AND captured IS NOT NULL`,
    );
    await checkpoint?.();
    await run(
      `CREATE INDEX ${schema}.atlas_suffix ON atlas_nodes(${suffix}) WHERE ${originals}`,
    );
    await run(
      `CREATE INDEX ${schema}.atlas_original_seq ON atlas_nodes(seq) WHERE ${originals}`,
    );
    await checkpoint?.();
    // Start with reachable notes and look up their Growth edges by source.
    await run(
      `INSERT INTO atlas_nodes(id,parent,title,garden,file,version)
    SELECT c.id,d.source_id,c.title,0,NULL,1
    FROM atlas_nodes n CROSS JOIN dimensions d ON n.id=d.source_id AND n.note=1
    JOIN cruxes c ON c.id=d.target_id WHERE d.type='growth' AND d.home_id=?
      AND c.kind='snapshot' AND c.author_id=? AND c.home_id=?
      AND d.deleted IS NULL AND c.deleted IS NULL ORDER BY d.rowid`,
      [homeId, authorId, homeId],
    );
    await checkpoint?.();
    await run(
      `CREATE TABLE ${schema}.atlas_links AS
    SELECT d.source_id src,d.target_id dst,d.type FROM dimensions d
    JOIN atlas_nodes a ON a.id=d.source_id JOIN atlas_nodes b ON b.id=d.target_id
    WHERE d.home_id=? AND d.deleted IS NULL AND
      (d.type IN ('gate','graft') OR (d.type='garden' AND d.kind IS NOT 'membership'))
    ORDER BY d.rowid`,
      [homeId],
    );
    await checkpoint?.();
    await run(`CREATE INDEX ${schema}.atlas_src ON atlas_links(src)`);
    await run(`CREATE INDEX ${schema}.atlas_dst ON atlas_links(dst)`);
    await run(
      `CREATE TABLE ${schema}.atlas_summary(id TEXT PRIMARY KEY,children INTEGER,descendants INTEGER)`,
    );
    await run(
      `CREATE TABLE ${schema}.atlas_calendar(id INTEGER PRIMARY KEY,low REAL,high REAL,n INTEGER,low2 REAL,high2 REAL,n2 INTEGER)`,
    );
    await extendCalendar(db, 0, checkpoint);
    await checkpoint?.();
    await indexFixedDates(db, schema);
    await run(
      `CREATE INDEX ${schema}.atlas_live_dates ON atlas_nodes(seq,fallback) WHERE version=0 AND modified IS NULL`,
    );
    await checkpoint?.();
    // Propagate one count per branch, never one path per leaf.
    await run(`WITH RECURSIVE sizes(id,n,direct) AS (
    SELECT parent,count(*),1 FROM atlas_nodes WHERE parent IS NOT NULL GROUP BY parent
    UNION ALL SELECT a.parent,s.n,0 FROM sizes s JOIN atlas_nodes a ON a.id=s.id WHERE a.parent IS NOT NULL
  ) INSERT INTO atlas_summary SELECT id,sum(n*direct),sum(n) FROM sizes GROUP BY id`);
    await checkpoint?.();
    // The parent index already orders children by seq. Number only the
    // extra peers that follow them, collapsing reciprocal links for paging.
    await run(
      `CREATE TABLE ${schema}.atlas_slots(parent TEXT,pos INTEGER,seq INTEGER,PRIMARY KEY(parent,pos)) WITHOUT ROWID`,
    );
    await appendLinks();
    await run(
      `CREATE INDEX ${schema}.atlas_slot_node ON atlas_slots(seq,parent)`,
    );
    // Only index reachable identities. Tags are an alternate way in, never edges.
    await run(
      `CREATE TABLE ${schema}.atlas_tags(label TEXT,seq INTEGER,PRIMARY KEY(label,seq)) WITHOUT ROWID`,
    );
    await run(`INSERT OR IGNORE INTO atlas_tags
    SELECT j.value,n.seq FROM atlas_nodes n,json_each(n.tags) j
    WHERE n.tags<>'[]' AND j.type='text' AND length(j.value) BETWEEN 1 AND 50 AND j.value NOT GLOB '*[^a-z0-9-]*'`);
    await run(`CREATE INDEX ${schema}.atlas_tag_node ON atlas_tags(seq)`);
    // Searches use exact substring matches in sequence order. Keep trigram
    // positions for phrases, but skip the per-document size table used for ranking.
    // Index only the authorized rows, once per projection.
    await run(
      `CREATE VIRTUAL TABLE ${schema}.atlas_names USING fts5(title,content='atlas_nodes',content_rowid='seq',tokenize='trigram',columnsize=0)`,
    );
    if (!persistent)
      await run("INSERT INTO atlas_names(atlas_names) VALUES('rebuild')");
    else await cache.startTitles();
    await checkpoint?.();
    count = (await db.get('SELECT count(*) n FROM atlas_nodes')).n;
    originalsCount = (
      await db.get('SELECT count(*) n FROM atlas_nodes WHERE ' + originals)
    ).n;
    await cache.publish?.(count, originalsCount);
  } else {
    count = saved.nodes;
    originalsCount = saved.originals;
  }
  // The exclusive owner is the only graph writer. Track its changes in
  // the same transaction, including Note edits during frozen imports. A
  // connection-local trigger cannot outlive this owner or break older
  // clients. The persistent source guards still invalidate any external edit.
  await run(`CREATE TEMP TRIGGER atlas_refresh_date AFTER UPDATE OF updated ON main.cruxes
    WHEN NEW.kind IS NOT 'gyro-topic' AND NEW.updated IS NOT OLD.updated BEGIN
      UPDATE atlas_nodes SET fallback=unixepoch(NEW.updated,'subsec')*1000
      WHERE id=NEW.id AND version=0 AND modified IS NULL;
    END`);
  let through = persistent ? (saved?.seq ?? 0) : Infinity;
  let last = persistent
    ? (await db.get('SELECT coalesce(max(seq),0) n FROM atlas_nodes')).n
    : 0;
  async function indexSlice() {
    if (through >= last) return false;
    const next = Math.min(last, through + 4096);
    await run('UPDATE home_atlas_progress SET seq=?', [next]);
    through = next;
    return through < last;
  }
  async function ready(query) {
    if (through >= last || !query) return;
    // A capture date is ready as soon as the authorized projection is.
    // Only queries with title terms can depend on the background index.
    if (advanced(query)) {
      if (!filters(query).matchFields?.includes('title')) return;
    } else if (query.startsWith('#')) return;
    while (await indexSlice()) {
      if (background) return { done: through, total: last };
    }
  }
  async function appendLinks(parent) {
    await run(
      `WITH peers(id,peer) AS (
    SELECT src,dst FROM atlas_links ${parent ? 'WHERE src=?' : ''}
    UNION SELECT dst,src FROM atlas_links ${parent ? 'WHERE dst=?' : ''}
  ) INSERT INTO atlas_slots
    SELECT p.id,coalesce(s.children,0)+row_number() OVER(PARTITION BY p.id ORDER BY b.seq)-1,b.seq
    FROM peers p JOIN atlas_nodes a ON a.id=p.id JOIN atlas_nodes b ON b.id=p.peer
    LEFT JOIN atlas_summary s ON s.id=p.id
    WHERE a.parent IS NOT b.id AND b.parent IS NOT a.id AND a.id<>b.id`,
      parent ? [parent, parent] : [],
    );
  }
  async function seek(offset, total, anchors, lookup) {
    for (const id of visitAnchors(anchors)) {
      const row = await lookup(id);
      if (row && Number.isInteger(row.pos) && row.pos >= 0 && row.pos < total)
        return pageOf(row.pos);
    }
    return offsetOf(offset, total);
  }
  // Here includes descendants through membership only. Cache folder IDs
  // for repeated refinements. An unknown or hidden root yields an empty set.
  let folderRoot;
  await run(
    'CREATE TEMP TABLE atlas_folders(id TEXT PRIMARY KEY) WITHOUT ROWID',
  );
  async function restrictTo(within) {
    if (within === undefined) return false;
    if (typeof within !== 'string' || !within)
      throw Error('Invalid search root');
    if (folderRoot !== within) {
      folderRoot = undefined;
      await run('DELETE FROM temp.atlas_folders');
      await run(
        `WITH RECURSIVE folders(id) AS (
        SELECT id FROM atlas_nodes WHERE id=? AND garden=1
        UNION ALL SELECT n.id FROM folders f JOIN atlas_nodes n INDEXED BY atlas_parent
        ON n.parent=f.id WHERE n.garden=1)
        INSERT INTO temp.atlas_folders SELECT id FROM folders`,
        [within],
      );
      folderRoot = within;
    }
    return true;
  }
  async function tagIndex(offset, anchors, within) {
    const tags = (await restrictTo(within))
      ? '(SELECT t.label FROM atlas_tags t JOIN atlas_nodes n ON n.seq=t.seq WHERE n.parent IN temp.atlas_folders)'
      : 'atlas_tags';
    const { total } = await db.get(
      `SELECT count(DISTINCT label) total FROM ${tags}`,
    );
    const start = await seek(
      offset,
      total,
      anchors,
      (key) =>
        key.startsWith('#') &&
        db.get(
          `SELECT count(DISTINCT label) pos FROM ${tags} WHERE label<? HAVING EXISTS(SELECT 1 FROM ${tags} WHERE label=?)`,
          [key.slice(1), key.slice(1)],
        ),
    );
    const items = await db.all(
      `SELECT label,count(*) AS uses FROM ${tags} GROUP BY label ORDER BY label LIMIT ? OFFSET ?`,
      [pageSize, start],
    );
    return { start, total, items };
  }

  const visible = async (id) =>
    !!(await db.get('SELECT 1 FROM atlas_nodes WHERE id=?', [id]));
  // Large previews read loose bytes asynchronously. Check the actual chain
  // against the selected placement before opening and again before replying.
  // Reach the installation's Files root via current membership only.
  const visibleOriginal = (id) => visibleWithin(id, shell.filesRoot);
  async function visibleWithin(id, root) {
    return (await membersWithin([id], root)).length === 1;
  }
  async function membersWithin(ids, root) {
    return db.all(
      `WITH RECURSIVE chain(member,id) AS (
        SELECT value,value FROM json_each(?) UNION SELECT a.member,n.parent FROM chain a
        CROSS JOIN atlas_nodes n ON n.id=a.id
        JOIN cruxes c ON c.id=a.id
        JOIN dimensions d ON d.target_id=a.id AND d.source_id=n.parent
        WHERE a.id<>? AND c.home_id=? AND c.author_id=? AND c.deleted IS NULL
          AND d.home_id=? AND d.deleted IS NULL AND d.type='garden' AND d.kind='membership'
          AND NOT EXISTS (SELECT 1 FROM dimensions other WHERE other.target_id=d.target_id
            AND other.rowid<>d.rowid AND other.home_id=d.home_id AND other.deleted IS NULL
            AND other.type='garden' AND other.kind='membership')
      ) SELECT member FROM chain WHERE id=?`,
      [ids, root, homeId, authorId, homeId, root],
    );
  }
  // A saved version belongs to a note through Growth. Never substitute a
  // cached parent or an ordinary folder link for that live relationship.
  async function visibleVersion(id) {
    const edge = await db.get(
      `SELECT n.parent FROM atlas_nodes n
        JOIN dimensions d ON d.source_id=n.parent AND d.target_id=n.id
        JOIN cruxes c ON c.id=n.id
        WHERE n.id=? AND n.version=1 AND d.type='growth' AND d.deleted IS NULL
          AND d.home_id=? AND c.kind='snapshot' AND c.deleted IS NULL AND c.home_id=? AND c.author_id=?`,
      [id, homeId, homeId, authorId],
    );
    return !!edge && visibleOriginal(edge.parent);
  }
  // A local address confers no rights. A supplied context must still be
  // the item's actual parent. Never use branch()'s missing-focus fallback.
  async function resolveAddress(value) {
    const address = atlasFields(value);
    if (!address) return null;
    const { cruxId, gardenId, gateId, graftId, growthId } = address;
    // An earlier Home could copy an address for Apps > Files. Accept
    // that one trusted command identity only in its original context.
    const organizer = cruxId === shell.ids.files && !!cruxId;
    if (organizer && gardenId && gardenId !== shell.ids.apps) return null;
    const id = organizer ? shell.ids.library : (cruxId ?? gardenId ?? home);
    const row = await db.get(
      'SELECT garden,parent,version FROM atlas_nodes WHERE id=?',
      [id],
    );
    if (!row || (!cruxId && !row.garden)) return null;
    if (!organizer && cruxId && gardenId && (row.version || row.parent !== gardenId))
      return null;
    if (gateId || graftId || growthId) {
      if (!cruxId || !gardenId || organizer) return null;
      // Membership provides an inverse Gate. Other origins and lateral
      // connections must be visible relationships of this exact Crux.
      if (gateId && gateId !== row.parent && !(await db.get(
        "SELECT 1 FROM atlas_links WHERE src=? AND dst=? AND type='gate'",
        [cruxId, gateId],
      ))) return null;
      if (graftId && !(await db.get(
        `SELECT 1 FROM atlas_links WHERE src=? AND dst=? AND type='graft'
         UNION ALL SELECT 1 FROM atlas_links WHERE src=? AND dst=? AND type='graft' LIMIT 1`,
        [cruxId, graftId, graftId, cruxId],
      ))) return null;
      // Versions are addressed through their owning Crux. Resolve all
      // other contexts on that owner before selecting the snapshot.
      if (growthId) return (await db.get(
        'SELECT id FROM atlas_nodes WHERE version=1 AND id=? AND parent=?',
        [growthId, cruxId],
      ))?.id ?? null;
    }
    return id;
  }
  // Notes carry local references, never access grants or copied display names.
  // Only the current owner's Atlas projection supplies names and icons.
  async function target(id) {
    const row = await db.get(
      `SELECT a.title,a.garden,a.note,a.version,a.parent,p.parent grandparent,
              p.title location, CASE WHEN a.note=1 AND a.version=0 THEN
                (SELECT json_extract(meta,'$.files.builder') FROM cruxes WHERE id=a.id AND deleted IS NULL)
              END builder
       FROM atlas_nodes a LEFT JOIN atlas_nodes p ON p.id=a.parent WHERE a.id=?`,
      [id],
    );
    if (!row) return;
    const { title, garden, note, version, parent, grandparent, location } = row;
    const role = shell.builtins.get(id)?.role;
    const kind = version ? 'version' : id === home ? 'home' : role === 'settings'
      ? 'settings' : (role && role !== 'library') || row.builder === 'app' ? 'app' : garden ? 'folder' : note ? 'note' : 'file';
    const path = atlasPath(id === home ? { gardenId: home } : version
      ? { gardenId: grandparent, cruxId: parent, growthId: id }
      : { gardenId: parent, cruxId: id });
    if (!path) return;
    return { id, title, location, kind, path, parent };
  }
  async function resolveLink(path, followMove = false) {
    const address = parseAtlasAddress(path, home);
    if (!address) return;
    const { cruxId, gateId, graftId, growthId } = address;
    // An inserted reference follows the same local Crux through a move.
    // A pasted route must match exactly. Never drop a Gate or Graft.
    if (followMove && cruxId && !address.gateId && !address.graftId) {
      const current = await target(cruxId);
      if (!current || current.kind === 'version') return;
      address.gardenId = current.parent;
    }
    const id = await resolveAddress(address);
    if (!id) return;
    const item = await target(id);
    if (!item || !(gateId || graftId || growthId)) return item;
    const context = {};
    if (gateId) context.gateId = gateId;
    if (graftId) context.graftId = graftId;
    return { ...item, path: atlasPath(address), context };
  }
  async function nearestAncestors(parent) {
    // Keep the nearest three ancestors. Each crumb is clickable and comes
    // from the same authorized projection as the selected record.
    return parent
      ? await db.all(
          `WITH RECURSIVE path(id,title,parent,depth) AS (
         SELECT id,title,parent,1 FROM atlas_nodes WHERE id=?
         UNION ALL SELECT n.id,n.title,n.parent,p.depth+1 FROM path p
         JOIN atlas_nodes n ON n.id=p.parent WHERE p.depth<3)
       SELECT id,title FROM path ORDER BY depth DESC`,
          [parent],
        )
      : [];
  }
  async function noteTargets(query, start) {
    if (query.startsWith('/')) {
      const match = await resolveLink(query);
      return { items: match ? [match] : [] };
    }
    const page = await searchWindow(query, start, false, [], undefined, false, false, 6);
    if (page.progress) return { items: [], indexing: true };
    const items = [];
    for (const hit of page.items.slice(0, 6)) {
      const entry = await target(hit.id);
      if (!entry) continue;
      // Two folders called Notes can hold identically named files. Reuse
      // Meta’s authorized crumbs for just these six results, never a disk path.
      if (entry.parent && entry.parent !== home && !shell.builtins.has(entry.parent)) {
        const trail = await nearestAncestors(entry.parent);
        entry.location = trail.filter(node => node.id !== home).map(node => node.title).join(' › ');
      }
      items.push(entry);
    }
    return { items, more: page.start + items.length < page.total };
  }
  async function noteAttachments(text) {
    let body = text;
    const attachments = [];
    while (attachments.length < 64) {
      const tail = /\n\[\[(\/garden\/[^\s\]]{1,320})\]\]$/.exec(body);
      if (!tail || !isAtlasToken(tail[1])) break;
      const item = await resolveLink(tail[1], true);
      attachments.unshift({ ...(item || { unavailable: true }), raw: tail[0].slice(1) });
      body = body.slice(0, tail.index);
    }
    return { original: text, body, attachments };
  }
  async function noteLinks(text, inline = false) {
    if (typeof text !== 'string' || !text.includes('/garden/')) return {};
    const parts = [];
    const links = new Map();
    // Explicit insertions can sit next to prose. Bare pasted addresses must
    // stand alone, so URLs inside external links are never made interactive.
    const tokens = /\[\[(\/garden\/[^\s\]]{1,320})\]\]|(?<!\S)(\/garden\/\S{1,320})(?!\S)/g;
    let offset = 0;
    for (const match of text.matchAll(tokens)) {
      const [raw, wrapped, plain] = match;
      const path = wrapped ?? plain;
      if (!isAtlasToken(path)) continue;
      if (!links.has(raw)) {
        if (links.size >= 64) break;
        const item = await resolveLink(path, !!wrapped);
        links.set(raw, item ? { ...item, raw } : { raw, unavailable: true });
      }
      const item = links.get(raw);
      // A link on its own line is already labeled by its button. Keep
      // the label in running prose so the sentence still makes sense.
      const line = !inline && (match.index === 0 || text[match.index - 1] === '\n') &&
        (match.index + raw.length === text.length || text[match.index + raw.length] === '\n');
      parts.push(text.slice(offset, line && match.index > 0 ? match.index - 1 : match.index),
        line ? '' : (inline ? '↗ ' : '') + (item.title ?? 'Unavailable link'));
      offset = match.index + raw.length;
    }
    return links.size ? { links: [...links.values()], displayText: parts.join('') + text.slice(offset) } : {};
  }
  // Saved references are private to this Home profile. Resolve the names,
  // parent labels and even the count against the current reachable set.
  // Walk the references and probe atlas_identity, never scan the library.
  async function savedPage(ids, offset) {
    const source = `FROM json_each(?) s CROSS JOIN atlas_nodes a
      ON a.id=s.value`;
    const { total } = await db.get('SELECT count(*) total ' + source, [ids]);
    const start = offsetOf(offset, total);
    const items = await db.all(
      `SELECT a.id,a.title,p.title AS location ${source}
       LEFT JOIN atlas_nodes p ON p.id=a.parent
       ORDER BY s.key LIMIT ? OFFSET ?`,
      [ids, pageSize, start],
    );
    return { total, start, items };
  }
  // A move is independent of the visible shelf. Only folders on a reachable
  // membership path are destinations. The write still checks its revision,
  // expected parent and cycle constraints when the user confirms.
  async function folders(id, offset, excluded = []) {
    const root = shell.filesRoot;
    const parent = await db.get(
      'SELECT id,parent,title FROM atlas_nodes WHERE id=? AND garden=1',
      [id],
    );
    if (!parent || !shell.capabilities(id, true).canCreate) return null;
    const denied = [...excluded, ...shell.builtins.keys()].filter(
      (key) => key !== root && key !== shell.ids.library,
    );
    const where =
      'FROM atlas_nodes WHERE parent=? AND garden=1 AND id NOT IN (SELECT value FROM json_each(?))';
    const { total } = await db.get('SELECT count(*) total ' + where, [
      id,
      denied,
    ]);
    const start = offsetOf(offset, total);
    const items = await db.all(
      'SELECT id,title ' +
        where +
        ' ORDER BY title COLLATE NOCASE,seq LIMIT 24 OFFSET ?',
      [id, denied, start],
    );
    return {
      ...parent,
      parent: id === root ? null : parent.parent,
      items,
      start,
      total,
    };
  }
  async function branch(id, offset, anchors) {
    if (typeof id !== 'string' || !(await visible(id))) id = home;
    const { children, total } = await db.get(
      `SELECT children,coalesce((SELECT max(pos)+1 FROM atlas_slots WHERE parent=?), children) total
        FROM (SELECT coalesce((SELECT children FROM atlas_summary WHERE id=?),0) children)`,
      [id, id],
    );
    const start = await seek(offset, total, anchors, (key) =>
        db.get(
          `SELECT CASE WHEN a.parent=? THEN
             (SELECT count(*) FROM atlas_nodes WHERE parent=? AND seq<a.seq)
           ELSE (SELECT pos FROM atlas_slots WHERE parent=? AND seq=a.seq) END pos
           FROM atlas_nodes a WHERE a.id=?`,
          [id, id, id, key],
        ),
      ),
      showAll = total <= budget - 8;
    const first = showAll ? 0 : start;
    const limit = showAll ? budget : pageSize;
    const slots =
      first < children
        ? await db.all(
            'SELECT id FROM atlas_nodes WHERE parent=? ORDER BY seq LIMIT ? OFFSET ?',
            [id, limit, first],
          )
        : [];
    if (total > children && slots.length < limit) {
      slots.push(
        ...(await db.all(
          `SELECT a.id FROM atlas_slots s JOIN atlas_nodes a ON a.seq=s.seq
        WHERE s.parent=? AND s.pos>=? ORDER BY s.pos LIMIT ?`,
          [id, first, limit - slots.length],
        )),
      );
    }
    const nearby = slots.map((r) => r.id);
    const ids = showAll ? nearby.slice(start, start + pageSize) : nearby;
    const selected = new Set([id, ...nearby]);
    if (total <= pageSize) {
      // Round robin across branches, just as in the small in-memory map.
      const grandchildren = await db.all(
        `SELECT a.value id FROM json_each(?) j
        JOIN atlas_nodes p ON p.id=j.value AND p.parent=?
        CROSS JOIN json_each((SELECT json_group_array(id) FROM (
          SELECT id FROM atlas_nodes WHERE parent=p.id ORDER BY seq LIMIT ?
        ))) a
        ORDER BY a.key,j.key LIMIT ?`,
        [nearby, id, budget, budget - 8 - selected.size],
      );
      for (const row of grandchildren) selected.add(row.id);
    }
    const siblings = await db.all(
      `SELECT b.id FROM atlas_nodes a
      JOIN atlas_summary s ON s.id=a.parent AND s.children<=12
      JOIN atlas_nodes b ON b.parent=a.parent WHERE a.id=? ORDER BY b.seq LIMIT 12`,
      [id],
    );
    for (const row of siblings)
      if (selected.size < budget - 8) selected.add(row.id);
    const rows = await db.all(
      `WITH RECURSIVE chain(id) AS (
        SELECT value FROM json_each(?) UNION SELECT a.parent FROM chain c
        JOIN atlas_nodes a ON a.id=c.id WHERE a.parent IS NOT NULL
      ) SELECT a.id,a.title,a.tags,a.parent parentId,a.garden,a.note,a.version,
        CASE WHEN a.note=1 AND a.version=0 THEN
          (SELECT json_extract(meta,'$.files.builder') FROM cruxes WHERE id=a.id AND deleted IS NULL)
        END builder,coalesce(s.descendants,0) descendants
      FROM chain c JOIN atlas_nodes a ON a.id=c.id LEFT JOIN atlas_summary s ON s.id=c.id ORDER BY a.seq`,
      [[...selected]],
    );
    const nodes = rows.map((r) => ({
      ...(shell.builtins.get(r.id) ?? {
        id: r.id,
        title: r.title,
        ...(r.tags === '[]' ? {} : { tags: JSON.parse(r.tags) }),
        parentId: r.parentId,
        garden: !!r.garden,
        note: !!r.note,
        ...(r.builder ? { builder: r.builder } : {}),
        ...shell.capabilities(r.id, !!r.garden),
        ...(r.version
          ? { version: true, modifiable: false, canCreate: false }
          : {}),
      }),
      descendants: r.descendants,
      folded: r.descendants,
    }));
    const shown = new Map(nodes.map((r) => [r.id, r]));
    if (shown.has(shell.ids.apps) && nodes.some(r => r.builder === 'app')) {
      const pins = await db.all(
        `SELECT target_id FROM dimensions WHERE home_id=? AND source_id=?
          AND type='graft' AND kind='builder-app' AND deleted IS NULL
          AND target_id IN (SELECT value FROM json_each(?))`,
        [homeId, shell.ids.apps, [...shown.keys()]],
      );
      for (const pin of pins) if (shown.get(pin.target_id).builder === 'app')
        shown.get(pin.target_id).pinned = true;
    }
    const edges = [];
    for (const r of nodes)
      if (r.parentId) {
        shown.get(r.parentId).folded -= r.descendants + 1;
        edges.push({
          src: r.parentId,
          dst: r.id,
          type: r.version ? 'growth' : 'garden',
          placement: !r.version,
        });
      }
    const links = await db.all(
      'SELECT src,dst,type FROM atlas_links WHERE src IN (SELECT value FROM json_each(?))',
      [[...shown.keys()]],
    );
    // Only return paths through visible relationships in this projection.
    // The destination can cite an origin via Gate. Grafts work both ways.
    const gates = new Set(), grafts = new Set();
    for (const link of links) {
      if (!shown.has(link.dst)) continue;
      edges.push({ ...link, placement: false });
      if (link.type === 'gate' && link.dst === id) gates.add(link.src);
      if (link.type === 'graft') {
        if (link.src === id) grafts.add(link.dst);
        if (link.dst === id) grafts.add(link.src);
      }
    }
    const parent = shown.get(id)?.parentId;
    for (const node of nodes) {
      if (!node.parentId || node.id === id || node.version ||
          node.id === parent || node.parentId === id ||
          (id === shell.ids.apps && node.pinned)) continue;
      if (gates.has(node.id) || grafts.has(node.id))
        node.linkedAddress = atlasPath({
          gardenId: node.parentId, cruxId: node.id,
          ...(gates.has(node.id) && { gateId: id }),
          ...(grafts.has(node.id) && { graftId: id }),
        });
    }
    return { nodes, edges, window: { focus: id, count, start, total, ids } };
  }
  // Files consumes the complete hit table. Atlas can read an exact count
  // and one ordered page for a global file type without replacing that table.
  // Short repeated queries should not rebuild an entire hit list. Cache
  // only exact counts for the current authorized revision, never file rows.
  const totals = new Map();
  async function matchCount(key, sql, args) {
    if (totals.has(key)) return totals.get(key);
    const { total } = await db.get(sql, args);
    return rememberCount(key, total);
  }
  function rememberCount(key, total) {
    if (totals.size >= 16) totals.delete(totals.keys().next().value);
    totals.set(key, total);
    return total;
  }
  // Only unscoped original-file queries can use these indexes directly.
  // Builtins, Notes and versions are excluded by the original file role.
  async function originalFilter(q, firstRows = false) {
    const kind = q.startsWith('type:') && fileKind(q.slice(5));
    const group = q.startsWith('media:') && mediaSuffixes(q.slice(6));
    if (!group && (!kind || kind === 'folder' || kind === 'note')) return;
    const all = kind === 'file';
    const args = group || (all ? [] : ['.' + kind]);
    const where = group
      ? `${originals} AND ${suffix} IN (${group.map(() => '?').join(',')})`
      : all ? originals : `${originals} AND ${suffix}=?`;
    const source = all
      ? 'atlas_nodes INDEXED BY atlas_original_seq'
      : 'atlas_nodes INDEXED BY atlas_suffix';
    const total = all
      ? originalsCount
      : firstRows
        ? totals.get(q)
        : await matchCount(
            q,
            `SELECT count(*) total FROM ${source} WHERE ${where}`,
            args,
          );
    return { args, where, source, total };
  }
  const calendars = new Map();
  async function calendarFilter(plan) {
    if (!plan.calendar) return;
    const { lower, upper } = plan.calendar;
    const key = [lower, upper].join(':');
    let dates = calendars.get(key);
    if (dates) calendars.delete(key);
    else dates = await datePages(db, plan.calendar);
    // A small LRU shared by the panes. Never retain a list of matching IDs.
    if (calendars.size >= 8) calendars.delete(calendars.keys().next().value);
    calendars.set(key, dates);
    return { dates, matchFields: plan.matchFields };
  }
  async function shelfFilter(q, target) {
    const type = await originalFilter(q);
    if (type || !advanced(q)) return type;
    const filter = await calendarFilter(filters(q));
    if (filter) return filter.dates.files(builtins.length, target);
  }
  // Never alias either Atlas pane. A Files request cannot select this
  // private cursor via a serialized pane number.
  const shelfPane = Symbol('Files');
  async function shelfWindow(query, start, size) {
    return searchWindow(
      query,
      start,
      false,
      [],
      undefined,
      shelfPane,
      true,
      size,
    );
  }
  async function shelfCount(query) {
    const plan = filters(query.trim().toLowerCase());
    if (plan.titleFiles) {
      const { progress, total } = await countStep(query, shelfPane);
      return progress ? { progress } : { total };
    }
    const filter = await calendarFilter(plan);
    if (!filter) return;
    const { total, progress } = await filter.dates.files(
      builtins.length,
      Infinity,
    );
    return progress ? { progress } : { total };
  }
  async function dateWindow(query, filter, pane, offset, anchors, quick) {
    const { dates, matchFields } = filter;
    const q = query.trim().toLowerCase();
    const pending = quick && !totals.has(q);
    const target = pending ? (offset || 0) + pageSize + 1 : Infinity;
    const { total, progress } = await dates.scan(target, pending);
    if (progress)
      return { query, start: offset || 0, total: 0, items: [], progress };
    const start = await seek(offset, total, anchors, dates.rank);
    const page = await dates.page(start, pageSize);
    const items = page.length
      ? await db.all(
          `SELECT a.id,a.title,coalesce(g.title||' › ','')||coalesce(p.title,'Home') AS "group"
       FROM json_each(?) h CROSS JOIN atlas_nodes a ON a.seq=h.value
       LEFT JOIN atlas_nodes p ON p.id=a.parent LEFT JOIN atlas_nodes g ON g.id=p.parent
       ORDER BY a.seq`,
          [page.map((row) => row.seq)],
        )
      : [];
    if (total >= target) {
      pendingPages.set(pane, { q, start });
      return { query, start, items, matchFields, counting: true };
    }
    pendingPages.delete(pane);
    return { query, start, items, matchFields, total: rememberCount(q, total) };
  }
  // Qt asks for one step at a time after displaying a complete first
  // page. Keep only a cursor per pane. No timer or database work survives
  // a client that stops asking. Never trust a client-supplied partial total.
  const counting = new Map();
  const pendingPages = new Map();
  const locating = new Map();
  const titleQuery = (q) =>
    !advanced(q) && !q.startsWith('#') && Array.from(q).length >= 3;
  const titleArgs = (q) => ['"' + q.replaceAll('"', '""') + '"'];
  // Paging and counting must use exactly the same predicates and cursor.
  // FTS is joined to the authorized projection for title + original type.
  async function windowFilter(q, { quick, countOnly = false }) {
    if (titleQuery(q))
      return {
        source: 'atlas_names',
        seq: 'rowid',
        where: 'atlas_names MATCH ?',
        args: titleArgs(q),
        matchFields: ['title'],
        total: totals.get(q),
        indexedTitle: true,
      };
    const type = await originalFilter(q, quick);
    if (type) return { ...type, seq: 'seq', matchFields: ['type'] };
    if (!advanced(q)) return;
    const plan = await indexedFilters(db, q, { countOnly });
    if (plan.titleFiles)
      return { ...plan, total: totals.get(q), indexedTitle: true };
    return calendarFilter(plan);
  }
  async function countStep(query, secondPane) {
    const q = query.trim().toLowerCase();
    const pane = secondPane === shelfPane ? shelfPane : secondPane === true;
    const filter = await windowFilter(q, { quick: true, countOnly: true });
    if (!filter) return;
    const { seq, total: known, indexedTitle } = filter;
    const { source, where, args } = filter;
    if (filter.dates) {
      counting.delete(pane);
      const { total, progress } = await filter.dates.scan(Infinity, true);
      return progress
        ? { query, progress }
        : { query, total: rememberCount(q, total) };
    }
    if (known !== undefined) {
      counting.delete(pane);
      return { query, total: known };
    }
    if (indexedTitle) {
      const progress = await ready(q);
      if (progress) return { query, progress };
    }
    if (filter.rare) {
      counting.delete(pane);
      return {
        query,
        total: await matchCount(
          q,
          `SELECT count(*) total FROM ${source} WHERE ${where}`,
          args,
        ),
      };
    }
    // A sparse query needs a bound on the sequence range as well as
    // the number of matches. No OFFSET scan of earlier matches.
    const prior = counting.get(pane);
    const cursor = prior?.q === q ? prior : { q, done: 0, n: 0 };
    const limit = cursor.done ? 32768 : 8192;
    const end = persistent
      ? last
      : (await db.get('SELECT coalesce(max(seq),0) n FROM atlas_nodes')).n;
    const stop = Math.min(cursor.done + searchRangeSize, end);
    // JS numbers bind as REAL. FTS5 needs integer bounds to seek to
    // the slice instead of visiting the entire posting list each time.
    const { n, tip } = await db.get(
      `SELECT count(*) AS n,max(hit) AS tip FROM (
         SELECT ${seq} AS hit FROM ${source} WHERE ${where}
           AND ${seq}>CAST(? AS INTEGER) AND ${seq}<=CAST(? AS INTEGER)
         ORDER BY ${seq} LIMIT ?
       )`,
      [...args, cursor.done, stop, limit],
    );
    cursor.n += n;
    cursor.done = n === limit ? tip : stop;
    if (cursor.done < end) {
      counting.set(pane, cursor);
      return { query, progress: { done: cursor.done, total: end } };
    }
    counting.delete(pane);
    return { query, total: rememberCount(q, cursor.n) };
  }
  async function searchWindow(
    query,
    offset,
    topic,
    anchors,
    within,
    secondPane,
    firstRows = false,
    windowSize = pageSize,
  ) {
    const q = query.trim().toLowerCase();
    const pane = secondPane === shelfPane ? shelfPane : secondPane === true;
    const prior = pendingPages.get(pane);
    const scan = locating.get(pane);
    locating.delete(pane);
    const adjacent =
      offset > 0 &&
      prior?.q === q &&
      (offset === prior.start + windowSize ||
        offset === prior.start - windowSize);
    const quick =
      firstRows === true &&
      (!offset || adjacent) &&
      !visitAnchors(anchors).length &&
      within === undefined;
    // Only unanchored first and adjacent pages can skip materialization.
    // A jump or restored anchor still uses the complete ordered hit table.
    if (pane === shelfPane && !quick) return;
    if (!quick || !offset) pendingPages.delete(pane);
    const filter =
      within === undefined ? await windowFilter(q, { quick }) : undefined;
    if (pane === shelfPane && !filter?.titleFiles) return;
    if (!filter)
      return search(query, offset, topic, anchors, within, secondPane);
    if (filter.dates)
      return dateWindow(query, filter, pane, offset, anchors, quick);
    const { indexedTitle, matchFields, seq, source, where, args } = filter;
    const progress = indexedTitle && (await ready(q));
    if (progress && !quick)
      return { query, start: 0, total: 0, items: [], progress };
    // A first request can rule out a common extension without loading
    // every posting in a long phrase. An unfinished index cannot prove a
    // miss. Any possible match still runs the full authorized query below.
    if (
      quick &&
      !offset &&
      persistent &&
      !progress &&
      filter.missProbe &&
      !filter.rare &&
      filter.total === undefined &&
      !(await db.get(
        'SELECT 1 FROM atlas_names WHERE atlas_names MATCH ? LIMIT 1',
        [filter.missProbe],
      ))
    ) {
      return {
        query,
        start: 0,
        total: rememberCount(q, 0),
        items: [],
        matchFields,
      };
    }
    // Files already loads its own label and ancestry for each visible ID.
    const files = pane === shelfPane;
    const fields = files
      ? 'a.id'
      : `a.id,a.title,coalesce(g.title||' › ','')||coalesce(p.title,'Home') AS "group"`;
    const parents = files
      ? ''
      : 'LEFT JOIN atlas_nodes p ON p.id=a.parent LEFT JOIN atlas_nodes g ON g.id=p.parent';
    const readPage = (
      size,
      { skip = 0, reverse = false, boundary, pending = false, stop },
    ) =>
      db.all(
        `SELECT ${pending ? 'a.seq,' : ''}${fields}
       FROM (SELECT ${seq} AS hit FROM ${source} WHERE ${where}
         ${boundary === undefined ? '' : `AND ${seq}${reverse ? '<' : '>'}CAST(? AS INTEGER)`}
         ${stop === undefined ? '' : `AND ${seq}<=CAST(? AS INTEGER)`}
         ORDER BY ${seq} ${reverse ? 'DESC' : 'ASC'} LIMIT ? OFFSET ?) h
       CROSS JOIN atlas_nodes a ON a.seq=h.hit
       ${parents}
       ORDER BY a.seq`,
        [
          ...args,
          ...(boundary === undefined ? [] : [boundary]),
          ...(stop === undefined ? [] : [stop]),
          size,
          skip,
        ],
      );
    // The title index grows in sequence order. A page with one more
    // match is stable. Seek from the owner's previous page in this pane
    // without counting or scanning through all earlier matches.
    // Only one-character extensions lack a suffix trigram. Repeatedly
    // restarting a multi-term FTS intersection for each range is slower
    // than seeking it once, especially when its posting lists never meet.
    const sparse =
      persistent &&
      filter.extension?.length === 1 &&
      !filter.rare &&
      last > searchRangeSize;
    if (
      quick &&
      (files ||
        filter.total === undefined ||
        (sparse && !offset && filter.total))
    ) {
      const start = offset || 0;
      const reverse = start > 0 && start < prior.start;
      const boundary = start ? (reverse ? prior.first : prior.last) : undefined;
      let rows;
      if (sparse && !reverse) {
        // LIMIT bounds matches, not the work to find them. Search only
        // indexed ranges. Leave at most one partial page per pane and let
        // Qt decide whether to continue or issue a different request.
        const cursor =
          scan?.q === q && scan.start === start
            ? scan
            : { q, start, done: boundary ?? 0, rows: [] };
        rows = cursor.rows;
        const target = Math.min(windowSize + 1, filter.total ?? Infinity);
        const began = performance.now();
        const end = Math.min(through, cursor.done + 4 * searchRangeSize);
        while (cursor.done < end && rows.length < target) {
          const stop = Math.min(cursor.done + searchRangeSize, end);
          rows.push(
            ...(await readPage(target - rows.length, {
              boundary: cursor.done,
              pending: true,
              stop,
            })),
          );
          cursor.done = stop;
          if (performance.now() - began >= 10) break;
        }
        if (rows.length < target && cursor.done < last) {
          locating.set(pane, cursor);
          return {
            query,
            start,
            total: 0,
            items: [],
            progress: { done: cursor.done, total: last },
          };
        }
      } else {
        rows = await readPage(reverse ? windowSize : windowSize + 1, {
          reverse,
          boundary,
          pending: true,
        });
      }
      const items = rows
        .slice(0, windowSize)
        .map(({ id, title, group }) => (files ? { id } : { id, title, group }));
      // Going back, the page we came from is the lookahead. A known Files
      // total still needs a cursor so Next need not build the whole result.
      const more = reverse || rows.length > windowSize;
      if (more && (files || filter.total === undefined)) {
        pendingPages.set(pane, {
          q,
          start,
          first: rows[0].seq,
          last: rows[windowSize - 1].seq,
        });
      }
      if (filter.total !== undefined)
        return { query, start, items, matchFields, total: filter.total };
      if (more) return { query, start, items, matchFields, counting: true };
      if (progress) return { query, start: 0, total: 0, items: [], progress };
      pendingPages.delete(pane);
      return {
        query,
        start,
        matchFields,
        total: rememberCount(q, start + items.length),
        items,
      };
    }
    pendingPages.delete(pane);
    const total =
      filter.total ??
      (await matchCount(
        q,
        `SELECT count(*) total FROM ${source} WHERE ${where}`,
        args,
      ));
    if (!total) return { query, start: 0, total, items: [], matchFields };
    const start = await seek(offset, total, anchors, async (id) => {
      // A physical row only anchors this particular result if it still
      // matches the filter on this revision.
      const hit = await db.get(
        `SELECT ${seq} AS seq FROM ${source}
        WHERE ${where} AND ${seq}=(SELECT seq FROM atlas_nodes WHERE id=?)`,
        [...args, id],
      );
      if (!hit) return;
      const reverse = hit.seq > last / 2;
      return db.get(
        `SELECT ${reverse ? '?-1-' : ''}count(*) pos FROM ${source}
       WHERE ${where} AND ${seq}${reverse ? '>' : '<'}CAST(? AS INTEGER)`,
        [...(reverse ? [total] : []), ...args, hit.seq],
      );
    });
    // Walk from the closest end, including Back to a partial final page.
    const size = Math.min(windowSize, total - start);
    const tail = total - start - size;
    const reverse = tail < start;
    const items = await readPage(size, {
      skip: reverse ? tail : start,
      reverse,
    });
    return { query, start, total, items, matchFields };
  }
  const searches = new Map();
  async function search(
    query,
    offset,
    topic,
    anchors,
    within,
    secondPane = false,
  ) {
    const second = secondPane === true;
    const { results } = searchTables(second);
    let cursor = searches.get(second);
    if (!cursor) {
      await run(
        `CREATE TEMP TABLE IF NOT EXISTS ${results}(pos INTEGER PRIMARY KEY,seq INTEGER)`,
      );
      await run(
        `CREATE INDEX IF NOT EXISTS temp.${results}_node ON ${results}(seq)`,
      );
      cursor = { total: 0 };
      searches.set(second, cursor);
    }
    const q = query.trim().toLowerCase();
    const progress = await ready(q);
    if (progress) return { query, start: 0, total: 0, items: [], progress };
    const key = JSON.stringify([q, within]);
    const scoped = await restrictTo(within);
    if (cursor.previous !== key) {
      cursor.previous = undefined;
      await run(`DELETE FROM temp.${results}`);
      cursor.scan = undefined;
      if (advanced(q)) cursor.scan = await content.begin(q, scoped, second);
      else if (!q) cursor.total = 0;
      else {
        // Bind literal substrings. Neither FTS syntax nor SQL wildcards are user commands.
        let source, args;
        if (q.startsWith('#')) {
          source =
            q === '#'
              ? 'SELECT DISTINCT seq FROM atlas_tags'
              : 'SELECT seq FROM atlas_tags WHERE label=?';
          args = q === '#' ? [] : [q.slice(1)];
        } else if (Array.from(q).length >= 3) {
          source =
            'SELECT rowid AS seq FROM atlas_names WHERE atlas_names MATCH ?';
          args = ['"' + q.replaceAll('"', '""') + '"'];
        } else {
          source = 'SELECT seq FROM atlas_nodes WHERE instr(lower(title),?)';
          args = [q];
        }
        if (scoped)
          source = `SELECT m.seq AS seq FROM (${source}) m
          JOIN atlas_nodes n ON n.seq=m.seq WHERE n.parent IN temp.atlas_folders`;
        cursor.total = (
          await run(
            `INSERT INTO temp.${results}(seq) ` + source + ` ORDER BY seq`,
            args,
          )
        ).changes;
      }
      cursor.previous = key;
    }
    if (cursor.scan) {
      const state = await content.step(cursor.scan, second);
      if (state.progress)
        return {
          query,
          start: 0,
          total: 0,
          items: [],
          progress: state.progress,
        };
      cursor.scan = state;
      cursor.total = state.total;
    }
    const { total } = cursor;
    // Each hit table uses SQLite rowids starting at one. Branch slots start at zero.
    const start = await seek(offset, total, anchors, (key) =>
      db.get(
        `SELECT pos-1 pos FROM temp.${results} WHERE seq=(SELECT seq FROM atlas_nodes WHERE id=?)`,
        [key],
      ),
    );
    const { base, size } = searchRange(q, start, topic && !cursor.scan);
    const items = await db.all(
      `SELECT a.id,a.title,${size > pageSize ? 'a.garden,' : ''}coalesce(g.title||' › ','')||coalesce(p.title,'Home') AS "group"
      FROM temp.${results} h JOIN atlas_nodes a ON a.seq=h.seq
      LEFT JOIN atlas_nodes p ON p.id=a.parent LEFT JOIN atlas_nodes g ON g.id=p.parent
      WHERE h.pos>? ORDER BY h.pos LIMIT ?`,
      [base, size],
    );
    return {
      query,
      start,
      total,
      items,
      ...(cursor.scan ||
        (q ? { matchFields: [q.startsWith('#') ? 'tag' : 'title'] } : {})),
      ...(size > pageSize ? { base } : {}),
    };
  }
  // A single identity, scoped by the same reachable set used for search.
  // Never ship source paths, manifests or unbounded lists to the inspector.
  async function detail(id) {
    const row = await db.get(
      `SELECT n.title,n.note,n.version,n.garden,n.tags,n.parent,p.title location,
        c.created,c.updated,substr(c.description,1,480) description,
        json_extract(c.meta,'$.files.file') file,json_extract(c.meta,'$.files.size') size,
        json_extract(c.meta,'$.files.mimeType') mimeType,
        n.captured,json_extract(c.meta,'$.files.album') album,
        json_extract(c.meta,'$.files.tracks') tracks,
        json_extract(c.meta,'$.files.part') part,
        json_extract(c.meta,'$.files.modified') modified,json_extract(c.meta,'$.files.type') type,
        coalesce(s.children,0) children,coalesce(s.descendants,0) descendants
       FROM atlas_nodes n JOIN cruxes c ON c.id=n.id
       LEFT JOIN atlas_nodes p ON p.id=n.parent
       LEFT JOIN atlas_summary s ON s.id=n.id
       WHERE n.id=? AND c.deleted IS NULL AND c.author_id=? AND c.home_id=?`,
      [id, authorId, homeId],
    );
    if (!row) return;
    const role = shell.builtins.get(id)?.role;
    const ancestors = await nearestAncestors(row.parent);
    const items = row.children
      ? await db.all(
          'SELECT title,garden,note,version FROM atlas_nodes WHERE parent=? ORDER BY seq LIMIT 5',
          [id],
        )
      : [];
    return {
      id,
      ...row,
      ancestors,
      role,
      items,
      tags: JSON.parse(row.tags).slice(0, 12),
      description: row.file || row.version ? undefined : row.description,
    };
  }
  function clearSearches() {
    folderRoot = undefined;
    searches.clear();
    totals.clear();
    calendars.clear();
    counting.clear();
    pendingPages.clear();
    locating.clear();
  }
  async function forgetSearches() {
    clearSearches();
    await run('DELETE FROM temp.atlas_folders');
  }
  // The projection intentionally stores endpoints, not edge kinds. Refresh
  // every outgoing Graft for this note so a different kind can still keep
  // two peers connected. Never expose a target outside the visible slice.
  const pendingLinks = new Set();
  async function refreshLinks() {
    for (const id of pendingLinks) {
      const before = await db.all(
        "SELECT dst FROM atlas_links WHERE src=? AND type='graft'", [id]);
      const after = await db.all(
        `SELECT d.target_id dst FROM dimensions d
         JOIN atlas_nodes a ON a.id=d.source_id JOIN atlas_nodes b ON b.id=d.target_id
         WHERE d.source_id=? AND d.home_id=? AND d.type='graft' AND d.deleted IS NULL
         ORDER BY d.rowid`, [id, homeId]);
      if (before.length || after.length) {
        await run("DELETE FROM atlas_links WHERE src=? AND type='graft'", [id]);
        await run(
          "INSERT INTO atlas_links(src,dst,type) SELECT ?,value,'graft' FROM json_each(?)",
          [id, after.map(row => row.dst)]);
        for (const endpoint of new Set([id,...before.concat(after).map(row => row.dst)])) {
          await run('DELETE FROM atlas_slots WHERE parent=?', [endpoint]);
          await appendLinks(endpoint);
        }
      }
      pendingLinks.delete(id);
    }
  }
  // Maintain a warm projection for common edits. Any unsupported change
  // discards this disposable index and rebuilds from the authoritative DB.
  async function update(commands, focus, { frozen, firstNewRow } = {}) {
    clearSearches();
    // A Note save during import can invalidate search state. Never publish
    // the frozen, pre-transfer membership as a complete persistent index.
    const first = commands[0];
    if (first?.op === 'edit') pendingLinks.add(first.id);
    if (frozen) return true;
    await cache.invalidate?.();
    const ok =
      commands.length === 1 && commands[0].op === 'migrate'
        ? await appendImport(firstNewRow)
        : await patch(commands, focus);
    if (!ok) return false;
    if (first?.op === 'create') pendingLinks.add(focus);
    await refreshLinks();
    await cache.seal?.(count, originalsCount);
    return true;
  }
  // Migrate creates parents before children, with no links to new records.
  // Stitch only the committed tail into this owner's existing projection.
  // Refuse any gap in the authorized chain and rebuild on ambiguity.
  async function appendImport(boundary) {
    if (!persistent || !Number.isSafeInteger(boundary)) return false;
    const before = (await db.get('SELECT max(seq) n FROM atlas_nodes')).n;
    const inserted = await run(
      `INSERT INTO atlas_nodes(id,parent,title,garden,file,modified,fallback,captured)
      SELECT c.id,d.source_id,c.title,c.kind='garden',json_extract(c.meta,'$.files.file'),json_extract(c.meta,'$.files.modified'),
      CASE WHEN json_extract(c.meta,'$.files.modified') IS NULL THEN unixepoch(c.updated,'subsec')*1000 END,
      ${captureTime('c.meta')}
      FROM cruxes c CROSS JOIN dimensions d ON d.target_id=c.id
      WHERE c.rowid>? AND c.author_id=? AND c.home_id=? AND c.deleted IS NULL
        AND c.kind IN ('garden','page') AND d.home_id=? AND d.deleted IS NULL
        AND d.type='garden' AND d.kind='membership'
        AND (c.kind='garden' OR json_extract(c.meta,'$.files.file')='original')
        AND json_type(c.meta,'$.tags') IS NULL ORDER BY c.rowid`,
      [boundary, authorId, homeId, homeId],
    );
    const { n } = await db.get(
      "SELECT count(*) n FROM cruxes WHERE rowid>? AND kind IS NOT 'gyro-topic'",
      [boundary],
    );
    if (n !== inserted.changes) return false;
    if (!n) return true;
    if (
      await db.get(
        `SELECT 1 FROM atlas_nodes a LEFT JOIN atlas_nodes p ON p.id=a.parent
      WHERE a.seq>? AND (p.seq IS NULL OR p.seq>=a.seq OR p.garden<>1) LIMIT 1`,
        [before],
      )
    )
      return false;
    await extendCalendar(db, before);
    // Update descendant counts on old ancestors as well as new folders.
    await run(
      `WITH RECURSIVE sizes(id,n,direct) AS (
      SELECT parent,count(*),1 FROM atlas_nodes NOT INDEXED WHERE seq>? GROUP BY parent
      UNION ALL SELECT a.parent,s.n,0 FROM sizes s JOIN atlas_nodes a ON a.id=s.id WHERE a.parent IS NOT NULL
    ) INSERT INTO atlas_summary SELECT id,sum(n*direct),sum(n) FROM sizes GROUP BY id
      ON CONFLICT(id) DO UPDATE SET children=children+excluded.children, descendants=descendants+excluded.descendants`,
      [before],
    );
    // Only existing parents can have extra peers. Number these again to
    // avoid collisions on (parent,pos) when several links shift together.
    await run('DELETE FROM atlas_slots');
    await appendLinks();
    if (before < through)
      await run('UPDATE home_atlas_progress SET seq=?', [before]);
    through = Math.min(before, through);
    last = before + n;
    count += n;
    originalsCount += (
      await db.get(
        'SELECT count(*) n FROM atlas_nodes WHERE seq>? AND ' + originals,
        [before],
      )
    ).n;
    return true;
  }
  async function patch(commands, focus) {
    // An import page changes at most eight tag sets. Patch the affected
    // index entries under one invalidation/seal, without a Library rebuild.
    if (commands.length > 1 && commands.every((c) => c.op === 'syncTags')) {
      for (const command of commands)
        if (!(await patch([command], command.id))) return false;
      return true;
    }
    if (commands.length === 1) {
      const { op, id, value } = commands[0];
      if (
        [
          'star',
          'layout',
          'before',
          'prefs',
          'gyroAccess',
          'export',
          'inspect',
          'cancel',
          'edit',
        ].includes(op)
      )
        return true;
      if (op === 'syncTags' || op === 'rename') {
        const node = await db.get(
          'SELECT seq,title FROM atlas_nodes WHERE id=?',
          [id],
        );
        if (!node) return false;
        if (op === 'rename') {
          const { title } = await db.get(
            'SELECT title FROM cruxes WHERE id=?',
            [id],
          );
          if (node.seq <= through)
            await run(
              "INSERT INTO atlas_names(atlas_names,rowid,title) VALUES('delete',?,?)",
              [node.seq, node.title],
            );
          await run('UPDATE atlas_nodes SET title=? WHERE seq=?', [
            title,
            node.seq,
          ]);
          if (node.seq <= through)
            await run('INSERT INTO atlas_names(rowid,title) VALUES(?,?)', [
              node.seq,
              title,
            ]);
        } else {
          await run(
            "UPDATE atlas_nodes SET tags=(SELECT json_extract(meta,'$.tags') FROM cruxes WHERE id=?) WHERE seq=?",
            [id, node.seq],
          );
          await run('DELETE FROM atlas_tags WHERE seq=?', [node.seq]);
          await run(
            'INSERT INTO atlas_tags SELECT j.value,n.seq FROM atlas_nodes n,json_each(n.tags) j WHERE n.seq=?',
            [node.seq],
          );
        }
        return true;
      }
      if (op === 'batch' && ['move', 'trash'].includes(value.op))
        commands = value.ids.map((key) => ({
          op: value.op,
          id: key,
          value: value.to,
        }));
    }
    const op = commands[0]?.op;
    if (
      !['create', 'move', 'trash'].includes(op) ||
      commands.some((c) => c.op !== op)
    )
      return false;
    const ids = commands.map((c) => c.id);
    const parents = new Set();
    if (op === 'create') {
      parents.add(ids[0]);
      const inserted = await run(
        `INSERT INTO atlas_nodes(id,parent,title,garden,file,modified,fallback,captured)
         SELECT id,?,title,kind='garden',json_extract(meta,'$.files.file'),json_extract(meta,'$.files.modified'),
         CASE WHEN json_extract(meta,'$.files.modified') IS NULL THEN unixepoch(updated,'subsec')*1000 END,
         ${captureTime('meta')}
         FROM cruxes WHERE id=? AND kind IN ('garden','page')`,
        [ids[0], focus],
      );
      if (inserted.changes !== 1) return false;
      const created = await db.get(
        'SELECT seq,original FROM atlas_nodes WHERE id=?',
        [focus],
      );
      if (created.seq <= through)
        await run(
          'INSERT INTO atlas_names(rowid,title) SELECT seq,title FROM atlas_nodes WHERE id=?',
          [focus],
        );
      await extendCalendar(db, created.seq - 1);
      last = Math.max(last, created.seq);
      originalsCount += created.original;
      count++;
    } else {
      const affected = await db.all(
        `SELECT n.id,n.parent,n.seq,n.title,n.original,coalesce(s.descendants,0) descendants
        FROM json_each(?) j CROSS JOIN atlas_nodes n ON n.id=j.value
        LEFT JOIN atlas_summary s ON s.id=n.id`,
        [ids],
      );
      // Restore can bring back arbitrary descendants and links. Re-project.
      if (affected.length !== ids.length) return false;
      for (const row of affected) parents.add(row.parent);
      if (
        await db.get(
          `SELECT 1 FROM json_each(?) j
          WHERE EXISTS (SELECT 1 FROM atlas_links WHERE src=j.value OR dst=j.value) LIMIT 1`,
          [ids],
        )
      )
        return false;
      if (op === 'move') {
        const to = commands[0].value;
        if (commands.some((c) => c.value !== to)) return false;
        parents.add(to);
        await run(
          'UPDATE atlas_nodes SET parent=? WHERE id IN (SELECT value FROM json_each(?))',
          [to, ids],
        );
      } else {
        if (affected.some((r) => r.descendants)) return false;
        await run(
          `INSERT INTO atlas_names(atlas_names,rowid,title)
          SELECT 'delete',seq,title FROM atlas_nodes WHERE id IN (SELECT value FROM json_each(?))`,
          [affected.filter((r) => r.seq <= through).map((r) => r.id)],
        );
        originalsCount -= affected.filter((r) => r.original).length;
        await run(
          'DELETE FROM atlas_tags WHERE seq IN (SELECT value FROM json_each(?))',
          [affected.map((r) => r.seq)],
        );
        await run(
          'DELETE FROM atlas_nodes WHERE id IN (SELECT value FROM json_each(?))',
          [ids],
        );
        await removeDates(db, affected);
        count -= ids.length;
      }
    }
    // Refresh child counts before numbering links after the last child.
    for (const parent of parents) {
      await run('DELETE FROM atlas_slots WHERE parent=?', [parent]);
      let id = parent;
      while (id) {
        await run(
          `INSERT OR REPLACE INTO atlas_summary
          SELECT ?,count(*),count(*)+coalesce(sum(s.descendants),0)
          FROM atlas_nodes n LEFT JOIN atlas_summary s ON s.id=n.id WHERE n.parent=?`,
          [id, id],
        );
        id = (await db.get('SELECT parent FROM atlas_nodes WHERE id=?', [id]))
          .parent;
      }
      await appendLinks(parent);
    }
    return true;
  }
  return {
    // A Graft changes peer slots only, never placement or descendant counts.
    async refreshAppLink(id) {
      const apps = shell.ids.apps;
      await cache.invalidate?.();
      await run("DELETE FROM atlas_links WHERE src=? AND dst=? AND type='graft'", [apps, id]);
      await run(
        `INSERT INTO atlas_links(src,dst,type)
         SELECT source_id,target_id,type FROM dimensions WHERE home_id=? AND
         source_id=? AND target_id=? AND type='graft' AND deleted IS NULL`,
        [homeId, apps, id],
      );
      for (const parent of [apps, id]) {
        await run('DELETE FROM atlas_slots WHERE parent=?', [parent]);
        await appendLinks(parent);
      }
      await cache.seal?.(count, originalsCount);
    },
    indexSlice,
    refreshLinks,
    shelfFilter,
    shelfWindow,
    shelfCount,
    branch,
    folders,
    search,
    searchWindow,
    countStep,
    forgetSearches,
    tagIndex,
    savedPage,
    noteTargets,
    noteLinks,
    noteAttachments,
    resolveAddress,
    resolveLink,
    visible,
    async conversationTitles(ids) {
      // Current member identities only. No paths, history or missing-focus fallback.
      const items=await db.all(
        'SELECT id,title FROM atlas_nodes WHERE version=0 AND id IN (SELECT value FROM json_each(?))',
        [ids],
      );
      const owned=new Set((await membersWithin(items.map(r=>r.id),home)).map(r=>r.member));
      return new Map(items.filter(r=>owned.has(r.id) || shell.builtins.has(r.id))
        .map(r=>[r.id,shell.builtins.get(r.id)?.title ?? r.title]));
    },
    visibleOriginal,
    visibleWithin,
    membersWithin,
    visibleVersion,
    // Verify exact identities against live ownership, placement and the Atlas
    // projection. In particular, two copies can have identical display names.
    async verifyFiles({ ids, names, parent, garden, trashed, labels, star }) {
      if (
        !ids.length ||
        ids.length > 6 ||
        ids.length !== names.length ||
        new Set(ids).size !== ids.length ||
        !(await visibleOriginal(parent))
      )
        return false;
      for (const [i, id] of ids.entries()) {
        const rows = await db.all(
          `SELECT c.title,c.deleted,d.source_id folder,n.id projected,n.parent,n.title displayed,
            n.garden, n.tags, json_extract(c.meta,'$.tags') storedTags
           FROM cruxes c JOIN dimensions d ON d.target_id=c.id
           LEFT JOIN atlas_nodes n ON n.id=c.id
           WHERE c.id=? AND c.author_id=? AND c.home_id=? AND c.kind=?
             AND d.type='garden' AND d.kind='membership' AND d.home_id=? AND d.deleted IS NULL LIMIT 2`,
          [id, authorId, homeId, garden ? 'garden' : 'page', homeId],
        );
        if (rows.length !== 1) return false;
        const row = rows[0];
        if (
          row.folder !== parent ||
          row.title !== names[i] ||
          !!row.deleted !== trashed
        )
          return false;
        if (
          trashed
            ? row.projected != null
            : row.projected !== id ||
              row.parent !== parent ||
              !!row.garden !== garden ||
              row.displayed !== names[i]
        )
          return false;
        if (
          labels &&
          [row.tags, row.storedTags].some(
            (val) =>
              JSON.stringify(JSON.parse(val ?? '[]')) !==
              JSON.stringify(labels),
          )
        )
          return false;
        if (star !== undefined) {
          const favorite = await db.get(
            "SELECT json_extract(value,?) starred FROM settings WHERE key='files:layout'",
            ['$."' + id + '".star'],
          );
          if (!favorite || !!favorite.starred !== star) return false;
        }
      }
      return true;
    },
    // Match Atlas's two-level search label without opening either pane.
    // Only for a visible match. Confirm both labels and the selected
    // membership against the live owner, including a trashed item's parent.
    async gyroAncestor(row, deleted = false) {
      if (
        row.parent === shell.filesRoot ||
        !(await visibleOriginal(row.parent))
      )
        return;
      const result = await db.get(
        `SELECT g.title FROM cruxes c
         JOIN dimensions d ON d.target_id=c.id AND d.source_id=?
         JOIN atlas_nodes p ON p.id=d.source_id AND p.garden=1
         JOIN atlas_nodes g ON g.id=p.parent AND g.garden=1
         JOIN cruxes parent ON parent.id=p.id AND parent.title=p.title
         JOIN cruxes ancestor ON ancestor.id=g.id AND ancestor.title=g.title
         WHERE c.id=? AND c.title=? AND (c.deleted IS NOT NULL)=? AND p.title=?
           AND c.home_id=? AND c.author_id=? AND d.home_id=c.home_id
           AND d.type='garden' AND d.kind='membership' AND d.deleted IS NULL
           AND parent.home_id=c.home_id AND parent.author_id=c.author_id
           AND parent.deleted IS NULL AND parent.kind='garden'
           AND ancestor.home_id=c.home_id AND ancestor.author_id=c.author_id
           AND ancestor.deleted IS NULL AND ancestor.kind='garden'
           AND NOT EXISTS (SELECT 1 FROM dimensions other
             WHERE other.target_id=c.id AND other.rowid<>d.rowid AND other.home_id=d.home_id
             AND other.deleted IS NULL AND other.type='garden' AND other.kind='membership')`,
        [row.parent, row.id, row.title, +deleted, row.folder, homeId, authorId],
      );
      return result?.title;
    },
    // Gyro's literal title lookup has no pane cursor, group, exact count
    // or shared result table. Never expose an incomplete negative result.
    async gyroExact(term, trash) {
      // A seventh hit rules out a complete six-item chooser. A partial index
      // cannot prove completeness either. Trash uses the Files shelf boundary.
      if (trash)
        return db.all(
          `SELECT c.id,c.title,d.source_id parent,p.title folder,c.kind='garden' garden
        FROM cruxes c JOIN dimensions d ON d.target_id=c.id
        JOIN atlas_nodes p ON p.id=d.source_id AND p.garden=1
        WHERE c.author_id=? AND c.home_id=? AND d.home_id=? AND c.deleted IS NOT NULL
          AND c.kind IN ('garden','page') AND d.deleted IS NULL
          AND d.type='garden' AND d.kind='membership'
          AND c.title=? COLLATE NOCASE LIMIT 7`,
          [authorId, homeId, homeId, term],
        );
      const indexed = Array.from(term).length >= 3;
      if (indexed && through < last && (await indexSlice())) return null;
      return db.all(
        `SELECT a.id,a.title,a.parent,p.title folder,a.garden
          FROM ${indexed ? 'atlas_names f CROSS JOIN atlas_nodes a ON a.seq=f.rowid' : 'atlas_nodes a'}
          JOIN atlas_nodes p ON p.id=a.parent
          WHERE ${indexed ? 'atlas_names MATCH ? AND' : ''} a.version=0
          AND a.title=? COLLATE NOCASE LIMIT 7`,
        indexed ? [...titleArgs(term), term] : [term],
      );
    },
    async gyroTitles(term) {
      if (through < last && (await indexSlice())) return null;
      return db.all(
        `SELECT a.id,a.title,a.parent,p.title AS folder
          FROM atlas_names f CROSS JOIN atlas_nodes a ON a.seq=f.rowid
          JOIN atlas_nodes p ON p.id=a.parent
          WHERE atlas_names MATCH ? AND a.file IN ('note.txt','original')
          ORDER BY f.rowid LIMIT 7`,
        titleArgs(term),
      );
    },
    get count() {
      return count;
    },
    detail,
    update,
  };
}
module.exports = { atlasPages };
