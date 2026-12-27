// Private to the local owner. A collection records references only. Its name
// is chosen by the owner and never copied from the target or its directory.
const { randomUUID } = require('node:crypto');
const { visitAnchors, pageOf } = require('./map-window.cjs');

function atlasCollections(db, { homeId, authorId }) {
  const scope = [homeId, authorId];
  const mine = 'home_id=? AND author_id=? AND deleted IS NULL';
  let initialized = false;
  async function initialize() {
    await db.run(`CREATE TABLE IF NOT EXISTS home_atlas_collections(
      id TEXT PRIMARY KEY, home_id TEXT NOT NULL, author_id TEXT NOT NULL,
      title TEXT NOT NULL, folded TEXT NOT NULL, deleted TEXT)`);
    await db.run(`CREATE UNIQUE INDEX IF NOT EXISTS home_atlas_names
      ON home_atlas_collections(home_id,author_id,folded) WHERE deleted IS NULL`);
    await db.run(`CREATE TABLE IF NOT EXISTS home_atlas_members(
      seq INTEGER PRIMARY KEY, collection_id TEXT NOT NULL REFERENCES home_atlas_collections(id),
      crux_id TEXT NOT NULL, deleted TEXT)`);
    await db.run(`CREATE UNIQUE INDEX IF NOT EXISTS home_atlas_reference
      ON home_atlas_members(collection_id,crux_id) WHERE deleted IS NULL`);
    await db.run(`CREATE INDEX IF NOT EXISTS home_atlas_order
      ON home_atlas_members(collection_id,seq) WHERE deleted IS NULL`);
    initialized = true;
  }

  return async function access({ collection, cruxId, offset }) {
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
    if (!initialized) await initialize();
    if (
      id &&
      !(await db.get(
        `SELECT 1 FROM home_atlas_collections WHERE ${mine} AND id=?`,
        [...scope, id],
      ))
    )
      return;
    if (naming) {
      const name = title.trim().normalize('NFC');
      const folded = name.toLowerCase();
      if (create) id = randomUUID();
      const write = create
        ? await db.run(
            'INSERT OR IGNORE INTO home_atlas_collections(id,home_id,author_id,title,folded) VALUES(?,?,?,?,?)',
            [id, ...scope, name, folded],
          )
        : await db.run(
            `UPDATE OR IGNORE home_atlas_collections SET title=?,folded=? WHERE ${mine} AND id=?`,
            [name, folded, ...scope, id],
          );
      if (!write.changes) return { conflict: true };
    } else if (action === 'delete') {
      await db.run(
        `UPDATE home_atlas_collections SET deleted=CURRENT_TIMESTAMP WHERE ${mine} AND id=?`,
        [...scope, id],
      );
      id = undefined;
    } else if (action === 'add') {
      // Reject an entire mixed-visibility selection before writing any links.
      const ids = batch ?? [cruxId];
      if (
        batch &&
        (await db.get(
          `SELECT 1 FROM json_each(?) j LEFT JOIN atlas_nodes a
          ON a.id=j.value WHERE a.id IS NULL LIMIT 1`,
          [ids],
        ))
      )
        return;
      await db.run(
        `INSERT OR IGNORE INTO home_atlas_members(collection_id,crux_id)
          SELECT ?,value FROM json_each(?) ORDER BY key`,
        [id, ids],
      );
    } else if (action === 'remove') {
      await db.run(
        'UPDATE home_atlas_members SET deleted=CURRENT_TIMESTAMP WHERE collection_id=? AND crux_id=? AND deleted IS NULL',
        [id, cruxId],
      );
    }
    const limit = 24;
    let start =
      Number.isSafeInteger(offset) && offset >= 0 ? pageOf(offset) : 0;
    if (!id) {
      const source = `FROM home_atlas_collections WHERE ${mine}`;
      const { total } = await db.get('SELECT count(*) total ' + source, scope);
      if (start >= total) start = pageOf(Math.max(0, total - 1));
      const items = await db.all(
        'SELECT id,title ' + source + ' ORDER BY folded LIMIT ? OFFSET ?',
        [...scope, limit, start],
      );
      return { directory: true, items, start, total };
    }
    const info = await db.get(
      `SELECT id,title FROM home_atlas_collections WHERE ${mine} AND id=?`,
      [...scope, id],
    );
    if (!info) return;
    // Walk only this set. Even the count and anchor rank exclude lost access.
    const source = `FROM home_atlas_members m CROSS JOIN atlas_nodes a ON a.id=m.crux_id`;
    const where = ' WHERE m.collection_id=? AND m.deleted IS NULL';
    const current =
      !!cruxId &&
      !!(await db.get('SELECT 1 ' + source + where + ' AND m.crux_id=?', [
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
        ? 'a.title COLLATE NOCASE,m.seq'
        : sort === 'newest'
          ? 'm.seq DESC'
          : 'm.seq';
    for (const anchor of visitAnchors(anchors)) {
      const row = await db.get(
        'SELECT m.seq,a.title ' + source + match + ' AND m.crux_id=?',
        [...args, anchor],
      );
      if (!row) continue;
      const earlier =
        sort === 'name'
          ? '(a.title COLLATE NOCASE,m.seq)<(?,?)'
          : sort === 'newest'
            ? 'm.seq>?'
            : 'm.seq<?';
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
  };
}
module.exports = { atlasCollections };
