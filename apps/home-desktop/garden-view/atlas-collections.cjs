// Private to the local owner. A collection records references only. Its name
// is chosen by the owner and never copied from the target or its directory.
const { randomUUID } = require('node:crypto');
const { visitAnchors, pageOf } = require('./map-window.cjs');

const { privateGraph } = require('./content-graph.cjs');

// Collections own references, never their targets. Membership is a private
// Graft and every page is intersected with the current authorized projection.
function atlasCollections(db, scope, home) {
  const { homeId, authorId } = scope;
  let directory;
  const run = (fn) =>
    db.installation((c) =>
      c.transaction(() => fn(privateGraph(c, scope), c))(),
    );
  async function open() {
    if (directory) return directory;
    directory = await run((g, c) => {
      const existing = g.list(home, 'atlas');
      if (existing.length > 1) throw Error('Ambiguous Atlas root');
      if (existing.length) return existing[0].id;
      const root = randomUUID();
      g.write(home, 'atlas', root, {});
      const key = 'atlas:saved:' + homeId + ':' + authorId;
      const setting = c
        .prepare('SELECT value FROM settings WHERE key=?')
        .get(key);
      if (setting) {
        const ids = JSON.parse(setting.value);
        if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string'))
          throw Error('Invalid saved locations');
        for (const target of [...new Set(ids)].reverse())
          g.importReference(root, target, 'bookmark');
        c.prepare('DELETE FROM settings WHERE key=?').run(key);
      }
      if (
        c
          .prepare(
            "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='home_atlas_collections'",
          )
          .get()
      ) {
        const rows = c
          .prepare(
            'SELECT id,title FROM home_atlas_collections WHERE home_id=? AND author_id=? AND deleted IS NULL',
          )
          .all(homeId, authorId);
        for (const { id, title } of rows) {
          g.create(root, 'collection', id);
          g.write(root, 'collection', id, { title });
          const refs = c
            .prepare(
              'SELECT crux_id FROM home_atlas_members WHERE collection_id=? AND deleted IS NULL ORDER BY seq',
            )
            .all(id);
          for (const { crux_id } of refs)
            g.importReference(id, crux_id, 'collection-item');
          c.prepare(
            'UPDATE home_atlas_collections SET deleted=CURRENT_TIMESTAMP WHERE id=?',
          ).run(id);
        }
      }
      return root;
    });
    return directory;
  }
  async function bookmarks(id, saved) {
    const root = await open();
    return run((g, c) => {
      if (saved === true) g.link(root, id, 'graft', 'bookmark');
      if (saved === false) g.unlink(root, id, 'graft', 'bookmark');
      return c
        .prepare(
          `SELECT target_id FROM dimensions WHERE source_id=? AND home_id=?
        AND type='graft' AND kind='bookmark' AND deleted IS NULL ORDER BY rowid DESC`,
        )
        .all(root, homeId)
        .map((r) => r.target_id);
    });
  }
  async function access({ collection, cruxId, offset }) {
    if (
      !collection ||
      typeof collection !== 'object' ||
      Array.isArray(collection)
    )
      return;
    const { action, title, anchors, query = '', sort = 'added' } = collection;
    let { id } = collection;
    if (
      (id !== undefined &&
        (typeof id !== 'string' || !id || id.length > 128)) ||
      !['added', 'newest', 'name'].includes(sort) ||
      typeof query !== 'string' ||
      query.length > 128 ||
      (action !== undefined &&
        !['create', 'rename', 'add', 'remove', 'delete'].includes(action))
    )
      return;
    const batch = collection.ids;
    if (
      batch !== undefined &&
      (action !== 'add' ||
        !Array.isArray(batch) ||
        !batch.length ||
        batch.length > 128 ||
        batch.some(
          (item) => typeof item !== 'string' || !item || item.length > 128,
        ))
    )
      return;
    const create = action === 'create';
    const naming = create || action === 'rename';
    if (
      (create && id !== undefined) ||
      (action && !create && !id) ||
      (naming &&
        (typeof title !== 'string' ||
          !title.trim() ||
          title.length > 80 ||
          /[\p{Cc}]/u.test(title))) ||
      ((action === 'add' || action === 'remove') && !cruxId && !batch)
    )
      return;
    const root = await open();
    const records = await run((g, c) => {
      const entries = g
        .list(root, 'collection')
        .map(({ id, value }) => ({ id, title: value.title }));
      if (id && !entries.some((entry) => entry.id === id)) return;
      if (naming) {
        const name = title.trim().normalize('NFC');
        if (
          entries.some(
            (e) => e.id !== id && e.title.toLowerCase() === name.toLowerCase(),
          )
        )
          return { conflict: true };
        if (create) {
          id = randomUUID();
          entries.push({ id, title: name });
        } else entries.find((e) => e.id === id).title = name;
        g.write(root, 'collection', id, { title: name });
      } else if (action === 'delete') {
        g.remove(root, 'collection', id);
        entries.splice(
          entries.findIndex((e) => e.id === id),
          1,
        );
        id = undefined;
      } else if (action === 'add') {
        const targets = batch ?? [cruxId];
        const visible = c.prepare('SELECT 1 FROM atlas_nodes WHERE id=?');
        if (targets.some((target) => !visible.get(target))) return;
        for (const target of targets)
          g.link(id, target, 'graft', 'collection-item');
      } else if (action === 'remove') {
        g.unlink(id, cruxId, 'graft', 'collection-item');
      }
      return entries;
    });
    if (!records || records.conflict) return records;
    const limit = 24;
    let start =
      Number.isSafeInteger(offset) && offset >= 0 ? pageOf(offset) : 0;
    if (!id) {
      const total = records.length;
      if (start >= total) start = pageOf(Math.max(0, total - 1));
      records.sort((a, b) =>
        a.title.toLowerCase().localeCompare(b.title.toLowerCase()),
      );
      return {
        directory: true,
        items: records.slice(start, start + limit),
        start,
        total,
      };
    }
    const info = records.find((e) => e.id === id);
    // Rank and count only accessible members. A Graft never grants access.
    const source = `FROM dimensions m CROSS JOIN atlas_nodes a ON a.id=m.target_id`;
    const where =
      " WHERE m.source_id=? AND m.type='graft' AND m.kind='collection-item' AND m.deleted IS NULL";
    const current =
      !!cruxId &&
      !!(await db.get('SELECT 1 ' + source + where + ' AND m.target_id=?', [
        id,
        cruxId,
      ]));
    const filter = query.trim();
    const match =
      where + (filter ? ' AND instr(lower(a.title),lower(?))>0' : '');
    const args = filter ? [id, filter] : [id];
    const { total } = await db.get(
      'SELECT count(*) total ' + source + match,
      args,
    );
    // Rank the anchor in the same filtered order as the requested page.
    // Equal titles always retain collection order.
    const order =
      sort === 'name'
        ? 'a.title COLLATE NOCASE,m.rowid'
        : sort === 'newest'
          ? 'm.rowid DESC'
          : 'm.rowid';
    for (const anchor of visitAnchors(anchors)) {
      const row = await db.get(
        'SELECT m.rowid AS seq,a.title ' +
          source +
          match +
          ' AND m.target_id=?',
        [...args, anchor],
      );
      if (!row) continue;
      const earlier =
        sort === 'name'
          ? '(a.title COLLATE NOCASE,m.rowid)<(?,?)'
          : sort === 'newest'
            ? 'm.rowid>?'
            : 'm.rowid<?';
      const { pos } = await db.get(
        'SELECT count(*) pos ' + source + match + ' AND ' + earlier,
        sort === 'name' ? [...args, row.title, row.seq] : [...args, row.seq],
      );
      start = pageOf(pos);
      break;
    }
    if (start >= total) start = pageOf(Math.max(0, total - 1));
    const items = await db.all(
      `SELECT a.id,a.title,p.title AS location ${source}
      LEFT JOIN atlas_nodes p ON p.id=a.parent ${match} ORDER BY ${order} LIMIT ? OFFSET ?`,
      [...args, limit, start],
    );
    return { collection: info, sort, current, items, start, total };
  }
  return { access, bookmarks };
}
module.exports = { atlasCollections };
