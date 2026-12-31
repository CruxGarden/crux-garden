// Project just the current Files shelf plus the paths required by the graph.
// Page positions refer to the current authorized revision. Never send a raw
// database cursor or a source path to the renderer.
const { collectionFor } = require('./home-graph.cjs');
const { advanced, filters } = require('./library-search.cjs');
const { visitAnchors } = require('./map-window.cjs');
const limit = 96;

function filesPage(db, scope, shell, prefs, store, atlas) {
  const root = shell.filesRoot,
    builtin = [...shell.builtins.keys()];
  let cached, total, notice, direct, shelfFilter;
  async function note(id) {
    const expected = await db.fileContentHead(id);
    const result = await db.readFileContent(
      { cruxId: id, path: 'note.txt', expected },
      store,
    );
    return Buffer.from(result.bytes).toString('utf8');
  }
  async function list(input = {}, firstRows = false) {
    const focus = typeof input.id === 'string' ? input.id : root;
    const current = await db.get(
      'SELECT id,parent,garden FROM atlas_nodes WHERE id=? AND version=0',
      [focus],
    );
    const id =
      current && (!shell.builtins.has(focus) || focus === root) ? focus : root;
    // Resolve a history destination before applying its filters or anchors.
    // Never turn an inaccessible location into a search of this Home.
    const unavailable = !!focus && id !== focus;
    if (unavailable) input = {};
    const folder = id === root || current.garden ? id : current.parent;
    const query =
      typeof input.query === 'string' ? input.query.trim().toLowerCase() : '';
    const { trash, favorites, collection, sort } = input;
    const filtered = !!(query || favorites || collection);
    const key = JSON.stringify([
      folder,
      query,
      trash,
      favorites,
      collection,
      sort,
    ]);
    const refined = advanced(query) && !trash;
    const naturalOrder =
      cached !== key && !Object.values(prefs).some((p) => p.order != null);
    const plain = !trash && !favorites && !collection && !sort && naturalOrder;
    const hitPage = plain && refined && filters(query).titleFiles;
    let counting = false,
      preview;
    if (hitPage) {
      // Another pane can replace the hit table. Ask the owner to ensure
      // this exact result is current before reading any positions.
      cached = undefined;
      notice = undefined;
      if (firstRows && !visitAnchors(input.anchors).length) {
        const offset =
          Number.isSafeInteger(input.start) && input.start > 0
            ? input.start
            : 0;
        preview = await atlas.shelfWindow(query, offset, limit);
      }
      const hits = preview ?? (await atlas.search(query, 0));
      if (hits.progress) return { progress: hits.progress };
      counting = !!hits.counting;
      total = hits.total;
    } else if (cached !== key) {
      cached = undefined;
      notice = undefined;
      direct = false;
      // A return to a global type or date should only read the anchored page.
      // Retain full Atlas hits for every compound, sorted or customized shelf.
      const startAt =
        Number.isSafeInteger(input.start) && input.start > 0 ? input.start : 0;
      const target =
        firstRows && !visitAnchors(input.anchors).length
          ? startAt + limit + 1
          : undefined;
      shelfFilter = plain ? await atlas.shelfFilter(query, target) : undefined;
      if (shelfFilter?.progress) return { progress: shelfFilter.progress };
      counting = !!shelfFilter?.counting;
      if (refined && !shelfFilter) {
        const hits = await atlas.search(query, 0);
        if (hits.progress) return { progress: hits.progress };
        notice =
          hits.hint ??
          (hits.skipped
            ? hits.skipped + ' unreadable or non-text items skipped'
            : undefined);
      }
      await db.run('DROP TABLE IF EXISTS temp.files_results');
      await db.run(
        'CREATE TEMP TABLE files_results(pos INTEGER PRIMARY KEY,id TEXT,parent TEXT,trashed INTEGER)',
      );
      // Trash shows only the outermost deleted row under a visible parent.
      if (shelfFilter) {
        direct = true;
        total = shelfFilter.total;
      } else if (trash) {
        total = (
          await db.run(
            `INSERT INTO temp.files_results(id,parent,trashed)
       SELECT c.id,d.source_id,1 FROM cruxes c JOIN dimensions d ON d.target_id=c.id
       JOIN atlas_nodes a ON a.id=d.source_id AND a.garden=1
       WHERE c.author_id=? AND c.home_id=? AND d.home_id=? AND c.deleted IS NOT NULL
       AND c.kind IN ('garden','page') AND d.deleted IS NULL AND d.type='garden' AND d.kind='membership'
       AND c.id NOT IN (SELECT value FROM json_each(?)) ORDER BY c.rowid`,
            [scope.authorId, scope.homeId, scope.homeId, builtin],
          )
        ).changes;
      } else if (favorites && !query && !collection) {
        // Resolve only the starred IDs, even in a million-item Library. Joining
        // the live Atlas projection keeps hidden, deleted and version rows out.
        const stars = Object.entries(prefs).filter(([, p]) => p.star)
          .map(([id, p]) => [id, p.order]);
        total = (await db.run(
          `INSERT INTO temp.files_results(id,parent,trashed)
           SELECT n.id,n.parent,0 FROM json_each(?) s CROSS JOIN atlas_nodes n
           WHERE n.id=(s.value->>0) AND n.version=0 AND n.id NOT IN (SELECT value FROM json_each(?))
           ORDER BY ${sort ? 'n.title COLLATE NOCASE,' : ''} coalesce(s.value->>1,n.seq-?),n.seq`,
          [stars, builtin, builtin.length],
        )).changes;
      } else {
        // Keep user ordering and JS Unicode case folding. Only retain matches in
        // SQLite, and fetch descriptions/notes on demand.
        // Layout and favorite preferences do not change unfiltered order.
        const simple = !filtered && !sort && naturalOrder;
        if (
          query &&
          !collection &&
          !favorites &&
          !sort &&
          naturalOrder &&
          (refined ||
            query.startsWith('#') ||
            !(await db.get('SELECT 1 FROM atlas_nodes WHERE note=1 LIMIT 1')))
        ) {
          // The common imports-only case can share Atlas's literal title
          // index. Notes also match body text and need the richer filter.
          if (!refined) {
            const hits = await atlas.search(input.query, 0);
            if (hits.progress) return { progress: hits.progress };
          }
          total = (
            await db.run(
              `INSERT INTO temp.files_results(id,parent,trashed)
            SELECT n.id,n.parent,0 FROM temp.atlas_hits h JOIN atlas_nodes n ON n.seq=h.seq
            WHERE n.version=0 AND n.id NOT IN (SELECT value FROM json_each(?)) ORDER BY h.pos`,
              [builtin],
            )
          ).changes;
        } else if (simple) {
          // A non-system folder has only user children. Use its stored
          // count and read one slice instead of copying every sibling.
          direct = true;
          total = shell.builtins.has(folder)
            ? (
                await db.get(
                  'SELECT count(*) n FROM atlas_nodes WHERE parent=? AND version=0 AND id NOT IN (SELECT value FROM json_each(?))',
                  [folder, builtin],
                )
              ).n
            : ((
                await db.get('SELECT children FROM atlas_summary WHERE id=?', [
                  folder,
                ])
              )?.children ?? 0);
        } else {
          await db.run('DROP TABLE IF EXISTS temp.files_filtered');
          await db.run(
            'CREATE TEMP TABLE files_filtered(seq INTEGER PRIMARY KEY,id TEXT,parent TEXT,title TEXT,rank INTEGER)',
          );
          const byTag = query.startsWith('#') || refined;
          if (query && !refined) {
            const hits = await atlas.search(query, 0);
            if (hits.progress) return { progress: hits.progress };
          }
          let after = 0;
          for (;;) {
            const part = await db.all(
              `SELECT seq,id,parent,title,note FROM atlas_nodes
           WHERE seq>? AND version=0 AND id NOT IN (SELECT value FROM json_each(?))
           ${byTag ? 'AND seq IN (SELECT seq FROM temp.atlas_hits)' : query ? 'AND (note=1 OR seq IN (SELECT seq FROM temp.atlas_hits))' : ''}
           ${filtered ? '' : 'AND parent=?'} ORDER BY seq LIMIT 512`,
              filtered ? [after, builtin] : [after, builtin, folder],
            );
            if (!part.length) break;
            const matches = [];
            for (const r of part) {
              if (favorites && !prefs[r.id]?.star) continue;
              if (collection && collectionFor(r.title) !== collection) continue;
              if (
                !byTag &&
                query &&
                !r.title.toLowerCase().includes(query) &&
                !(r.note && (await note(r.id)).toLowerCase().includes(query))
              )
                continue;
              matches.push([
                r.seq,
                r.id,
                r.parent,
                r.title,
                prefs[r.id]?.order ?? r.seq - builtin.length,
              ]);
            }
            if (matches.length)
              await db.run(
                `INSERT INTO temp.files_filtered SELECT value->>0,value->>1,value->>2,value->>3,value->>4 FROM json_each(?)`,
                [matches],
              );
            after = part.at(-1).seq;
          }
          total = (
            await db.run(`INSERT INTO temp.files_results(id,parent,trashed)
          SELECT id,parent,0 FROM temp.files_filtered ORDER BY ${sort ? 'title COLLATE NOCASE,' : ''} rank,seq`)
          ).changes;
          await db.run('DROP TABLE temp.files_filtered');
        }
      }
      // A partial count cannot authorize a return anchor or the last page.
      if (!counting) cached = key;
    }
    let start =
      Number.isSafeInteger(input.start) &&
      input.start >= 0 &&
      input.start < total
        ? input.start
        : 0;
    // Only resolve the return position inside the current authorized shelf,
    // after filtering and sorting. A checked copy has an explicit target.
    const anchors =
      input.locate === true && !filtered && !trash && id !== folder
        ? [id]
        : visitAnchors(input.anchors);
    let page;
    if (preview) {
      // The path lookup below resolves parents on the authorized projection.
      // A partial result never populates either pane's complete hit table.
      start = preview.start;
      page = preview.items;
    } else if (hitPage) {
      // Every hit is an original. Reuse its position instead of copying
      // every matching UUID and parent into a second result table.
      for (const anchor of anchors) {
        const hit = await db.get(
          'SELECT pos FROM temp.atlas_hits WHERE seq=(SELECT seq FROM atlas_nodes WHERE id=?)',
          [anchor],
        );
        if (hit) {
          start = Math.floor((hit.pos - 1) / limit) * limit;
          break;
        }
      }
      page = await db.all(
        `SELECT n.id,n.parent,0 trashed FROM temp.atlas_hits h
         CROSS JOIN atlas_nodes n ON n.seq=h.seq WHERE h.pos>? ORDER BY h.pos LIMIT ?`,
        [start, limit],
      );
    } else if (direct && shelfFilter?.dates) {
      for (const anchor of anchors) {
        const match = await shelfFilter.dates.rank(anchor);
        if (!match) continue;
        start = Math.floor(match.pos / limit) * limit;
        break;
      }
      page = await shelfFilter.dates.page(start, limit);
    } else if (direct) {
      const system = shell.builtins.has(folder);
      const source = shelfFilter?.source ?? 'atlas_nodes';
      const hasChild =
        shelfFilter?.where ??
        (system
          ? 'parent=? AND version=0 AND id NOT IN (SELECT value FROM json_each(?))'
          : 'parent=?');
      const args = shelfFilter?.args ?? (system ? [folder, builtin] : [folder]);
      for (const anchor of anchors) {
        const match = await db.get(
          `SELECT seq FROM atlas_nodes n WHERE id=? AND ${hasChild}`,
          [anchor, ...args],
        );
        if (!match) continue;
        // Count from the nearer end of a global result. A stale
        // anchor was rejected above, so the match itself consumes one row.
        const fromEnd = shelfFilter && match.seq > atlas.count / 2;
        const { n } = await db.get(
          `SELECT count(*) n FROM ${source} WHERE ${hasChild} AND seq${fromEnd ? '>' : '<'}?`,
          [...args, match.seq],
        );
        const pos = fromEnd ? total - 1 - n : n;
        start = Math.floor(pos / limit) * limit;
        break;
      }
      const size = Math.min(limit, total - start);
      const tail = total - start - size;
      const reverse = tail < start;
      page = await db.all(
        `SELECT id,parent,0 trashed FROM ${source} WHERE ${hasChild}
        ORDER BY seq ${reverse ? 'DESC' : 'ASC'} LIMIT ? OFFSET ?`,
        [...args, size, reverse ? tail : start],
      );
      if (reverse) page.reverse();
    } else {
      if (anchors.length) {
        const hit = await db.get(
          `SELECT r.pos FROM temp.files_results r JOIN json_each(?) a ON a.value=r.id
         ORDER BY a.key LIMIT 1`,
          [anchors],
        );
        if (hit) start = Math.floor((hit.pos - 1) / limit) * limit;
      }
      page = await db.all(
        'SELECT id,parent,trashed FROM temp.files_results WHERE pos>? ORDER BY pos LIMIT ?',
        [start, limit],
      );
    }
    const wanted = [
      root,
      id,
      ...page.map((r) => (r.trashed ? r.parent : r.id)),
    ];
    const chain = await db.all(
      `WITH RECURSIVE path(id) AS (
     SELECT value FROM json_each(?) UNION SELECT a.parent FROM path p JOIN atlas_nodes a ON a.id=p.id WHERE a.id<>? AND a.parent IS NOT NULL
   ) SELECT a.id,a.parent,0 trashed FROM path p JOIN atlas_nodes a ON a.id=p.id ORDER BY a.seq`,
      [wanted, root],
    );
    chain.push(...page.filter((r) => r.trashed));
    const order = new Map(chain.map((r, i) => [r.id, i]));
    if (chain[0]?.id !== root) throw Error('Invalid Files root.');
    const raw = await db.all(
      `SELECT c.id,c.title,c.description,c.kind,c.meta,coalesce(s.children,0) children
     FROM json_each(?) j CROSS JOIN cruxes c ON c.id=j.value LEFT JOIN atlas_summary s ON s.id=c.id
     WHERE c.author_id=? AND c.home_id=?`,
      [[...order.keys()], scope.authorId, scope.homeId],
    );
    const byId = new Map(raw.map((r) => [r.id, r]));
    const rows = [];
    for (const r of chain) {
      const c = byId.get(r.id),
        meta = JSON.parse(c.meta || '{}'),
        info = meta?.files || {},
        p = prefs[r.id] || {};
      const garden = c.kind === 'garden';
      const description =
        info.file === 'note.txt' ? await note(r.id) : c.description || '';
      rows.push({
        id: r.id,
        parent: r.id === root ? -1 : order.get(r.parent),
        title: c.title,
        ...(Array.isArray(meta?.tags) ? { tags: meta.tags } : {}),
        garden,
        ...(garden ? { children: c.children } : {}),
        ...(meta?.gogBackup?.version === 1 && meta.gogBackup.id === r.id
          ? { gogBackup: true }
          : {}),
        ...shell.capabilities(r.id, garden),
        description,
        trashed: !!r.trashed,
        file: info.file,
        ...(info.file === 'note.txt' && info.builder ? { builder: info.builder } : {}),
        type: info.type,
        art: info.art,
        size:
          info.file === 'note.txt' ? Buffer.byteLength(description) : info.size,
        collection:
          info.file === 'original' ? collectionFor(c.title) : undefined,
        layout: p.layout ?? info.initialLayout,
        star: p.star,
        order: p.order,
        uses: (info.uses || [])
          .map((x) => order.get(x))
          .filter(Number.isInteger),
      });
    }
    return {
      rows,
      focus: id,
      shelf: {
        start,
        ...(counting ? { counting: true } : { total }),
        limit,
        notice,
        ...(unavailable
          ? { unavailable: true, notice: 'Item unavailable' }
          : {}),
        ids: page.map((r) => r.id),
      },
    };
  }
  return list;
}
module.exports = { filesPage, shelfSize: limit };
