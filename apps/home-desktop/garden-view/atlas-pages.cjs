// A disposable read model on the owner's single SQLite connection. Only TEMP
// objects are written here. Source identities, membership and content remain
// owned by LocalGraphRuntime. Rebuild on revision change, never on camera ticks.
const {
  advanced,
  contentSearch,
  fileKind,
  searchTables,
} = require('./library-search.cjs');
const { searchRange, visitAnchors, pageOf } = require('./map-window.cjs');
const pageSize = 24;
const budget = 144;
const offsetOf = (offset, total) =>
  Number.isSafeInteger(offset) && offset >= 0 && offset < total ? offset : 0;

async function atlasPages(db, scope, shell, content) {
  content ??= contentSearch(db);
  const home = shell.ids.home;
  const { authorId, homeId } = scope;
  const run = (sql, args = []) => db.run(sql, args);
  const builtins = [...shell.builtins.values()];
  for (const table of [
    'atlas_folders',
    'atlas_tags',
    'atlas_hits',
    'atlas_hits_second',
    'library_candidates',
    'library_candidates_second',
    'atlas_names',
    'atlas_slots',
    'atlas_summary',
    'atlas_links',
    'atlas_nodes',
  ])
    await run('DROP TABLE IF EXISTS temp.' + table);
  // Keep only the original file role and modification timestamp alongside
  // the names we already project. Note update times are mutable and must
  // still come from the current Crux. Both flags are virtual SQLite columns.
  await run(`CREATE TEMP TABLE atlas_nodes(
    seq INTEGER PRIMARY KEY, version INTEGER DEFAULT 0, modified REAL, garden INTEGER,
    file TEXT, title TEXT NOT NULL, id TEXT NOT NULL, parent TEXT, tags TEXT NOT NULL DEFAULT '[]',
    note INTEGER AS (file IS 'note.txt'), original INTEGER AS (file IS 'original'))`);
  await run(
    `INSERT INTO temp.atlas_nodes(id,parent,title,garden,file)
    SELECT value->>'id',value->>'parentId',value->>'title',value->>'garden',NULL
    FROM json_each(?)`,
    [builtins],
  );
  // Only allow the installation's own membership edges. A second parent is
  // ambiguous and fails the unique constraint rather than exposing the node.
  await run(
    `INSERT INTO temp.atlas_nodes(id,parent,title,garden,file,tags,modified)
    SELECT c.id,d.source_id,c.title,c.kind='garden',json_extract(c.meta,'$.files.file'),
      CASE WHEN json_type(c.meta,'$.tags')='array' THEN json_extract(c.meta,'$.tags') ELSE '[]' END,
      json_extract(c.meta,'$.files.modified')
    FROM cruxes c JOIN dimensions d ON d.target_id=c.id
    WHERE c.author_id=? AND c.home_id=? AND c.deleted IS NULL
      AND c.kind IN ('garden','page') AND d.home_id=? AND d.deleted IS NULL
      AND d.type='garden' AND d.kind='membership'
      AND c.id NOT IN (SELECT value->>'id' FROM json_each(?))
    ORDER BY c.rowid`,
    [authorId, homeId, homeId, builtins],
  );
  // Bulk-sort UUIDs instead of doing a random index write for every file.
  // Keep the uniqueness check before traversal or any results can be read.
  await run('CREATE UNIQUE INDEX temp.atlas_identity ON atlas_nodes(id)');
  await run('CREATE INDEX temp.atlas_parent ON atlas_nodes(parent)');
  // Starting at Home excludes detached branches, cycles, and all descendants
  // of trashed or inaccessible parents before search or totals are built.
  // Force the parent lookup. SQLite can otherwise build an automatic index
  // on the garden flag and revisit every folder for each reachable folder.
  // Find the missing parents once in the index, then delete their children.
  await run(
    `WITH RECURSIVE reachable(id) AS (
    SELECT ? UNION ALL SELECT a.id FROM temp.atlas_nodes a INDEXED BY atlas_parent
    JOIN reachable r ON r.id=a.parent WHERE a.garden=1
  ) DELETE FROM temp.atlas_nodes WHERE id<>? AND parent IN (
    SELECT DISTINCT parent FROM temp.atlas_nodes WHERE parent IS NOT NULL
    EXCEPT SELECT id FROM reachable
  )`,
    [home, home],
  );
  // Start with reachable notes and look up their Growth edges by source.
  await run(
    `INSERT INTO temp.atlas_nodes(id,parent,title,garden,file,version)
    SELECT c.id,d.source_id,c.title,0,NULL,1
    FROM temp.atlas_nodes n CROSS JOIN dimensions d ON n.id=d.source_id AND n.note=1
    JOIN cruxes c ON c.id=d.target_id WHERE d.type='growth' AND d.home_id=?
      AND c.kind='snapshot' AND c.author_id=? AND c.home_id=?
      AND d.deleted IS NULL AND c.deleted IS NULL ORDER BY d.rowid`,
    [homeId, authorId, homeId],
  );
  await run(
    `CREATE TEMP TABLE atlas_links AS
    SELECT d.source_id src,d.target_id dst,d.type FROM dimensions d
    JOIN temp.atlas_nodes a ON a.id=d.source_id JOIN temp.atlas_nodes b ON b.id=d.target_id
    WHERE d.home_id=? AND d.deleted IS NULL AND
      (d.type IN ('gate','graft') OR (d.type='garden' AND d.kind IS NOT 'membership'))
    ORDER BY d.rowid`,
    [homeId],
  );
  await run('CREATE INDEX temp.atlas_src ON atlas_links(src)');
  await run('CREATE INDEX temp.atlas_dst ON atlas_links(dst)');
  await run(
    `CREATE TEMP TABLE atlas_summary(id TEXT PRIMARY KEY,children INTEGER,descendants INTEGER)`,
  );
  // Propagate one count per branch, never one path per leaf.
  await run(`WITH RECURSIVE sizes(id,n,direct) AS (
    SELECT parent,count(*),1 FROM temp.atlas_nodes WHERE parent IS NOT NULL GROUP BY parent
    UNION ALL SELECT a.parent,s.n,0 FROM sizes s JOIN temp.atlas_nodes a ON a.id=s.id WHERE a.parent IS NOT NULL
  ) INSERT INTO temp.atlas_summary SELECT id,sum(n*direct),sum(n) FROM sizes GROUP BY id`);
  // The parent index already orders children by seq. Number only the
  // extra peers that follow them, collapsing reciprocal links for paging.
  await run(
    `CREATE TEMP TABLE atlas_slots(parent TEXT,pos INTEGER,seq INTEGER,PRIMARY KEY(parent,pos)) WITHOUT ROWID`,
  );
  async function appendLinks(parent) {
    await run(
      `WITH peers(id,peer) AS (
    SELECT src,dst FROM temp.atlas_links ${parent ? 'WHERE src=?' : ''}
    UNION SELECT dst,src FROM temp.atlas_links ${parent ? 'WHERE dst=?' : ''}
  ) INSERT INTO temp.atlas_slots
    SELECT p.id,coalesce(s.children,0)+row_number() OVER(PARTITION BY p.id ORDER BY b.seq)-1,b.seq
    FROM peers p JOIN temp.atlas_nodes a ON a.id=p.id JOIN temp.atlas_nodes b ON b.id=p.peer
    LEFT JOIN temp.atlas_summary s ON s.id=p.id
    WHERE a.parent IS NOT b.id AND b.parent IS NOT a.id AND a.id<>b.id`,
      parent ? [parent, parent] : [],
    );
  }
  await appendLinks();
  await run('CREATE INDEX temp.atlas_slot_node ON atlas_slots(seq,parent)');
  async function seek(offset, total, anchors, lookup) {
    for (const id of visitAnchors(anchors)) {
      const row = await lookup(id);
      if (row && Number.isInteger(row.pos) && row.pos >= 0 && row.pos < total)
        return pageOf(row.pos);
    }
    return offsetOf(offset, total);
  }
  // Only index reachable identities. Tags are an alternate way in, never edges.
  await run(
    'CREATE TEMP TABLE atlas_tags(label TEXT,seq INTEGER,PRIMARY KEY(label,seq)) WITHOUT ROWID',
  );
  await run(`INSERT OR IGNORE INTO temp.atlas_tags
    SELECT j.value,n.seq FROM temp.atlas_nodes n,json_each(n.tags) j
    WHERE n.tags<>'[]' AND j.type='text' AND length(j.value) BETWEEN 1 AND 50 AND j.value NOT GLOB '*[^a-z0-9-]*'`);
  await run('CREATE INDEX temp.atlas_tag_node ON atlas_tags(seq)');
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
        SELECT id FROM temp.atlas_nodes WHERE id=? AND garden=1
        UNION ALL SELECT n.id FROM folders f JOIN temp.atlas_nodes n INDEXED BY atlas_parent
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
      ? '(SELECT t.label FROM temp.atlas_tags t JOIN temp.atlas_nodes n ON n.seq=t.seq WHERE n.parent IN temp.atlas_folders)'
      : 'temp.atlas_tags';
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
  let { count } = await db.get('SELECT count(*) count FROM temp.atlas_nodes');
  const visible = async (id) =>
    !!(await db.get('SELECT 1 FROM temp.atlas_nodes WHERE id=?', [id]));
  // A local address confers no rights. A supplied context must still be
  // the item's actual parent. Never use branch()'s missing-focus fallback.
  async function resolveAddress(address) {
    if (
      !address ||
      typeof address !== 'object' ||
      Array.isArray(address) ||
      Object.keys(address).some(
        (key) => !['gardenId', 'cruxId'].includes(key),
      ) ||
      Object.values(address).some(
        (value) => typeof value !== 'string' || !value || value.length > 128,
      )
    )
      return null;
    const { cruxId, gardenId } = address;
    const id = cruxId ?? gardenId ?? home;
    const row = await db.get(
      'SELECT garden,parent FROM temp.atlas_nodes WHERE id=?',
      [id],
    );
    if (!row || (!cruxId && !row.garden)) return null;
    if (
      cruxId &&
      gardenId &&
      (row.parent !== gardenId ||
        !(await db.get(
          'SELECT 1 FROM temp.atlas_nodes WHERE id=? AND garden=1',
          [gardenId],
        )))
    )
      return null;
    return id;
  }
  // Saved references are private to this Home profile. Resolve the names,
  // parent labels and even the count against the current reachable set.
  // Walk the references and probe atlas_identity, never scan the library.
  async function savedPage(ids, offset) {
    const source = `FROM json_each(?) s CROSS JOIN temp.atlas_nodes a
      ON a.id=s.value`;
    const { total } = await db.get('SELECT count(*) total ' + source, [ids]);
    const start = offsetOf(offset, total);
    const items = await db.all(
      `SELECT a.id,a.title,p.title AS location ${source}
       LEFT JOIN temp.atlas_nodes p ON p.id=a.parent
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
      'SELECT id,parent,title FROM temp.atlas_nodes WHERE id=? AND garden=1',
      [id],
    );
    if (!parent || !shell.capabilities(id, true).canCreate) return null;
    const denied = [...excluded, ...shell.builtins.keys()].filter(
      (key) => key !== root && key !== shell.ids.library,
    );
    const where =
      'FROM temp.atlas_nodes WHERE parent=? AND garden=1 AND id NOT IN (SELECT value FROM json_each(?))';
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
      `SELECT children,coalesce((SELECT max(pos)+1 FROM temp.atlas_slots WHERE parent=?), children) total
        FROM (SELECT coalesce((SELECT children FROM temp.atlas_summary WHERE id=?),0) children)`,
      [id, id],
    );
    const start = await seek(offset, total, anchors, (key) =>
        db.get(
          `SELECT CASE WHEN a.parent=? THEN
             (SELECT count(*) FROM temp.atlas_nodes WHERE parent=? AND seq<a.seq)
           ELSE (SELECT pos FROM temp.atlas_slots WHERE parent=? AND seq=a.seq) END pos
           FROM temp.atlas_nodes a WHERE a.id=?`,
          [id, id, id, key],
        ),
      ),
      showAll = total <= budget - 8;
    const first = showAll ? 0 : start;
    const limit = showAll ? budget : pageSize;
    const slots =
      first < children
        ? await db.all(
            'SELECT id FROM temp.atlas_nodes WHERE parent=? ORDER BY seq LIMIT ? OFFSET ?',
            [id, limit, first],
          )
        : [];
    if (total > children && slots.length < limit) {
      slots.push(
        ...(await db.all(
          `SELECT a.id FROM temp.atlas_slots s JOIN temp.atlas_nodes a ON a.seq=s.seq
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
        JOIN temp.atlas_nodes p ON p.id=j.value AND p.parent=?
        CROSS JOIN json_each((SELECT json_group_array(id) FROM (
          SELECT id FROM temp.atlas_nodes WHERE parent=p.id ORDER BY seq LIMIT ?
        ))) a
        ORDER BY a.key,j.key LIMIT ?`,
        [nearby, id, budget, budget - 8 - selected.size],
      );
      for (const row of grandchildren) selected.add(row.id);
    }
    const siblings = await db.all(
      `SELECT b.id FROM temp.atlas_nodes a
      JOIN temp.atlas_summary s ON s.id=a.parent AND s.children<=12
      JOIN temp.atlas_nodes b ON b.parent=a.parent WHERE a.id=? ORDER BY b.seq LIMIT 12`,
      [id],
    );
    for (const row of siblings)
      if (selected.size < budget - 8) selected.add(row.id);
    const rows = await db.all(
      `WITH RECURSIVE chain(id) AS (
        SELECT value FROM json_each(?) UNION SELECT a.parent FROM chain c
        JOIN temp.atlas_nodes a ON a.id=c.id WHERE a.parent IS NOT NULL
      ) SELECT a.id,a.title,a.tags,a.parent parentId,a.garden,a.note,a.version,coalesce(s.descendants,0) descendants
      FROM chain c JOIN temp.atlas_nodes a ON a.id=c.id LEFT JOIN temp.atlas_summary s ON s.id=c.id ORDER BY a.seq`,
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
        ...shell.capabilities(r.id, !!r.garden),
        ...(r.version
          ? { version: true, modifiable: false, canCreate: false }
          : {}),
      }),
      descendants: r.descendants,
      folded: r.descendants,
    }));
    const shown = new Map(nodes.map((r) => [r.id, r]));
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
      'SELECT src,dst,type FROM temp.atlas_links WHERE src IN (SELECT value FROM json_each(?))',
      [[...shown.keys()]],
    );
    for (const link of links)
      if (shown.has(link.dst)) edges.push({ ...link, placement: false });
    return { nodes, edges, window: { focus: id, count, start, total, ids } };
  }
  // Searches use exact substring matches in sequence order. Keep trigram
  // positions for phrases, but skip the per-document size table used for ranking.
  // Index only the authorized rows, once per projection.
  await run(
    "CREATE VIRTUAL TABLE temp.atlas_names USING fts5(title,content='atlas_nodes',content_rowid='seq',tokenize='trigram',columnsize=0)",
  );
  await run("INSERT INTO temp.atlas_names(atlas_names) VALUES('rebuild')");
  // The suffix includes the dot and one extra character beyond the
  // 24-character grammar limit. A longer extension cannot match a prefix.
  // Only original files in the authorized projection enter this index.
  const suffix =
    "lower(substr(title,length(rtrim(title,'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-')),26))";
  const originals = 'version=0 AND original=1';
  await run(
    `CREATE INDEX temp.atlas_suffix ON atlas_nodes(${suffix}) WHERE ${originals}`,
  );
  await run(
    `CREATE INDEX temp.atlas_original_seq ON atlas_nodes(seq) WHERE ${originals}`,
  );
  // Files consumes the complete hit table. Atlas can read an exact count
  // and one ordered page for a global file type without replacing that table.
  async function searchWindow(
    query,
    offset,
    topic,
    anchors,
    within,
    secondPane,
  ) {
    const q = query.trim().toLowerCase();
    const kind =
      within === undefined && q.startsWith('type:') && fileKind(q.slice(5));
    if (!kind || kind === 'folder' || kind === 'note')
      return search(query, offset, topic, anchors, within, secondPane);
    const all = kind === 'file';
    const args = all ? [] : ['.' + kind];
    const where = all ? originals : `${originals} AND ${suffix}=?`;
    const { total } = await db.get(
      'SELECT count(*) total FROM temp.atlas_nodes WHERE ' + where,
      args,
    );
    if (!total) return { query, start: 0, total, items: [] };
    const start = await seek(offset, total, anchors, async (id) => {
      // A physical row only anchors this particular result if it still
      // matches the filter on this revision.
      const hit = await db.get(
        `SELECT seq FROM temp.atlas_nodes WHERE id=? AND ${where}`,
        [id, ...args],
      );
      if (!hit) return;
      return db.get(
        `SELECT count(*) pos FROM temp.atlas_nodes WHERE ${where} AND seq<?`,
        [...args, hit.seq],
      );
    });
    // For all originals scan the compact sequence index. For an extension the
    // equality range of the suffix index is already in the same order.
    const items = await db.all(
      `SELECT a.id,a.title,coalesce(g.title||' › ','')||coalesce(p.title,'Home') AS "group"
       FROM (SELECT id,title,parent,seq FROM temp.atlas_nodes ${all ? 'INDEXED BY atlas_original_seq' : ''}
       WHERE ${where} ORDER BY seq LIMIT ? OFFSET ?) a
       LEFT JOIN temp.atlas_nodes p ON p.id=a.parent LEFT JOIN temp.atlas_nodes g ON g.id=p.parent
       ORDER BY a.seq`,
      [...args, pageSize, start],
    );
    return { query, start, total, items };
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
              ? 'SELECT DISTINCT seq FROM temp.atlas_tags'
              : 'SELECT seq FROM temp.atlas_tags WHERE label=?';
          args = q === '#' ? [] : [q.slice(1)];
        } else if (Array.from(q).length >= 3) {
          source =
            'SELECT rowid AS seq FROM temp.atlas_names WHERE atlas_names MATCH ?';
          args = ['"' + q.replaceAll('"', '""') + '"'];
        } else {
          source =
            'SELECT seq FROM temp.atlas_nodes WHERE instr(lower(title),?)';
          args = [q];
        }
        if (scoped)
          source = `SELECT m.seq AS seq FROM (${source}) m
          JOIN temp.atlas_nodes n ON n.seq=m.seq WHERE n.parent IN temp.atlas_folders`;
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
        `SELECT pos-1 pos FROM temp.${results} WHERE seq=(SELECT seq FROM temp.atlas_nodes WHERE id=?)`,
        [key],
      ),
    );
    const { base, size } = searchRange(q, start, topic && !cursor.scan);
    const items = await db.all(
      `SELECT a.id,a.title,${size > pageSize ? 'a.garden,' : ''}coalesce(g.title||' › ','')||coalesce(p.title,'Home') AS "group"
      FROM temp.${results} h JOIN temp.atlas_nodes a ON a.seq=h.seq
      LEFT JOIN temp.atlas_nodes p ON p.id=a.parent LEFT JOIN temp.atlas_nodes g ON g.id=p.parent
      WHERE h.pos>? ORDER BY h.pos LIMIT ?`,
      [base, size],
    );
    return {
      query,
      start,
      total,
      items,
      ...cursor.scan,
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
        json_extract(c.meta,'$.files.captured') captured,json_extract(c.meta,'$.files.album') album,
        json_extract(c.meta,'$.files.tracks') tracks,
        json_extract(c.meta,'$.files.part') part,
        json_extract(c.meta,'$.files.modified') modified,json_extract(c.meta,'$.files.type') type,
        coalesce(s.children,0) children,coalesce(s.descendants,0) descendants
       FROM temp.atlas_nodes n JOIN cruxes c ON c.id=n.id
       LEFT JOIN temp.atlas_nodes p ON p.id=n.parent
       LEFT JOIN temp.atlas_summary s ON s.id=n.id
       WHERE n.id=? AND c.deleted IS NULL AND c.author_id=? AND c.home_id=?`,
      [id, authorId, homeId],
    );
    if (!row) return;
    const role = shell.builtins.get(id)?.role;
    // Keep the nearest three ancestors. Each crumb is clickable and comes
    // from the same authorized projection as the selected record.
    const ancestors = row.parent
      ? await db.all(
          `WITH RECURSIVE path(id,title,parent,depth) AS (
         SELECT id,title,parent,1 FROM temp.atlas_nodes WHERE id=?
         UNION ALL SELECT n.id,n.title,n.parent,p.depth+1 FROM path p
         JOIN temp.atlas_nodes n ON n.id=p.parent WHERE p.depth<3)
       SELECT id,title FROM path ORDER BY depth DESC`,
          [row.parent],
        )
      : [];
    const items = row.children
      ? await db.all(
          'SELECT title,garden,note,version FROM temp.atlas_nodes WHERE parent=? ORDER BY seq LIMIT 5',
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
  // Maintain a warm projection for common edits. Any unsupported change
  // discards this disposable index and rebuilds from the authoritative DB.
  async function update(commands, focus) {
    folderRoot = undefined;
    searches.clear();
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
          'SELECT seq,title FROM temp.atlas_nodes WHERE id=?',
          [id],
        );
        if (!node) return false;
        if (op === 'rename') {
          const { title } = await db.get(
            'SELECT title FROM cruxes WHERE id=?',
            [id],
          );
          await run(
            "INSERT INTO temp.atlas_names(atlas_names,rowid,title) VALUES('delete',?,?)",
            [node.seq, node.title],
          );
          await run('UPDATE temp.atlas_nodes SET title=? WHERE seq=?', [
            title,
            node.seq,
          ]);
          await run('INSERT INTO temp.atlas_names(rowid,title) VALUES(?,?)', [
            node.seq,
            title,
          ]);
        } else {
          await run(
            "UPDATE temp.atlas_nodes SET tags=(SELECT json_extract(meta,'$.tags') FROM cruxes WHERE id=?) WHERE seq=?",
            [id, node.seq],
          );
          await run('DELETE FROM temp.atlas_tags WHERE seq=?', [node.seq]);
          await run(
            'INSERT INTO temp.atlas_tags SELECT j.value,n.seq FROM temp.atlas_nodes n,json_each(n.tags) j WHERE n.seq=?',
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
        `INSERT INTO temp.atlas_nodes(id,parent,title,garden,file,modified)
         SELECT id,?,title,kind='garden',json_extract(meta,'$.files.file'),json_extract(meta,'$.files.modified')
         FROM cruxes WHERE id=?`,
        [ids[0], focus],
      );
      if (inserted.changes !== 1) return false;
      await run(
        'INSERT INTO temp.atlas_names(rowid,title) SELECT seq,title FROM temp.atlas_nodes WHERE id=?',
        [focus],
      );
      count++;
    } else {
      const affected = await db.all(
        `SELECT n.id,n.parent,n.seq,n.title,coalesce(s.descendants,0) descendants
        FROM json_each(?) j CROSS JOIN temp.atlas_nodes n ON n.id=j.value
        LEFT JOIN temp.atlas_summary s ON s.id=n.id`,
        [ids],
      );
      // Restore can bring back arbitrary descendants and links. Re-project.
      if (affected.length !== ids.length) return false;
      for (const row of affected) parents.add(row.parent);
      if (
        await db.get(
          `SELECT 1 FROM json_each(?) j
          WHERE EXISTS (SELECT 1 FROM temp.atlas_links WHERE src=j.value OR dst=j.value) LIMIT 1`,
          [ids],
        )
      )
        return false;
      if (op === 'move') {
        const to = commands[0].value;
        if (commands.some((c) => c.value !== to)) return false;
        parents.add(to);
        await run(
          'UPDATE temp.atlas_nodes SET parent=? WHERE id IN (SELECT value FROM json_each(?))',
          [to, ids],
        );
      } else {
        if (affected.some((r) => r.descendants)) return false;
        await run(
          `INSERT INTO temp.atlas_names(atlas_names,rowid,title)
          SELECT 'delete',seq,title FROM temp.atlas_nodes WHERE id IN (SELECT value FROM json_each(?))`,
          [ids],
        );
        await run(
          'DELETE FROM temp.atlas_tags WHERE seq IN (SELECT value FROM json_each(?))',
          [affected.map((r) => r.seq)],
        );
        await run(
          'DELETE FROM temp.atlas_nodes WHERE id IN (SELECT value FROM json_each(?))',
          [ids],
        );
        count -= ids.length;
      }
    }
    // Refresh child counts before numbering links after the last child.
    for (const parent of parents) {
      await run('DELETE FROM temp.atlas_slots WHERE parent=?', [parent]);
      let id = parent;
      while (id) {
        await run(
          `INSERT OR REPLACE INTO temp.atlas_summary
          SELECT ?,count(*),count(*)+coalesce(sum(s.descendants),0)
          FROM temp.atlas_nodes n LEFT JOIN temp.atlas_summary s ON s.id=n.id WHERE n.parent=?`,
          [id, id],
        );
        id = (
          await db.get('SELECT parent FROM temp.atlas_nodes WHERE id=?', [id])
        ).parent;
      }
      await appendLinks(parent);
    }
    return true;
  }
  return {
    branch,
    folders,
    search,
    searchWindow,
    tagIndex,
    savedPage,
    resolveAddress,
    visible,
    get count() {
      return count;
    },
    detail,
    update,
  };
}
module.exports = { atlasPages };
