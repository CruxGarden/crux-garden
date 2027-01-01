// Tags are private identities, never placements in Files. Their Grafts point
// to the tagged items. Existing metadata remains the ordered label projection
// for search, transfer receipts and the authorized Atlas windows.
'use strict';
const { randomUUID } = require('node:crypto');
const { privateGraph } = require('./content-graph.cjs');
const valid = (label) =>
  typeof label === 'string' && /^[a-z0-9-]{1,50}$/.test(label);

async function tagGraph(db, scope, home) {
  const { authorId, homeId } = scope;
  const run = (fn) =>
    db.installation((c) =>
      c.transaction(() => fn(privateGraph(c, scope), c))(),
    );
  const sources = "kind IN ('page','garden') AND instr(meta,'\"tags\"')>0";
  const links = `SELECT d.id,d.source_id FROM dimensions d JOIN cruxes t ON t.id=d.source_id
    WHERE d.target_id=? AND d.home_id=? AND d.type='graft' AND d.kind='tag' AND d.deleted IS NULL
    AND t.kind='tag' AND t.home_id=d.home_id AND t.author_id=? AND t.deleted IS NULL`;

  // Reconcile old profiles, including labels written by metadata-only clients.
  // The partial index keeps untagged originals out of subsequent opens. Only
  // differences touch graph rows, so an intact Atlas seal survives restart.
  const ids = await run((g, c) => {
    c.exec(
      `CREATE INDEX IF NOT EXISTS home_tagged_items ON cruxes(home_id,author_id) WHERE ${sources}`,
    );
    const known = new Map();
    for (const { id, value } of g.list(home, 'tag')) {
      if (!valid(value.label) || known.has(value.label))
        throw Error('Invalid private tag identity.');
      known.set(value.label, id);
    }
    const items = c.prepare(`SELECT rowid,id,json_extract(meta,'$.tags') AS tags
      FROM cruxes WHERE home_id=? AND author_id=? AND ${sources}
      AND json_type(CASE WHEN json_valid(meta) THEN meta END,'$.tags')='array'
      AND rowid>? ORDER BY rowid LIMIT 256`);
    const current = c.prepare(links);
    let after = 0;
    for (;;) {
      const chunk = items.all(homeId, authorId, after);
      if (!chunk.length) break;
      for (const row of chunk) {
        after = row.rowid;
        const desired = new Set();
        for (const label of JSON.parse(row.tags)) {
          if (!valid(label)) continue;
          if (!known.has(label)) {
            const id = randomUUID();
            g.write(home, 'tag', id, { label });
            known.set(label, id);
          }
          desired.add(known.get(label));
        }
        for (const { source_id } of current.all(row.id, homeId, authorId)) {
          if (!desired.delete(source_id))
            g.unlink(source_id, row.id, 'graft', 'tag');
        }
        // Keep a trashed item's identity for undo. Its visibility is still
        // determined solely by the authorized membership walk.
        for (const tag of desired) g.importReference(tag, row.id, 'tag');
      }
    }
    return known;
  });

  // Reserve labels once. An unused identity (including after an interrupted
  // edit) never appears in a hub. Associations commit with the item itself.
  async function plan(id, tags, copy = false, allowed) {
    const labels = new Set(tags.filter(valid));
    const missing = [...labels].filter((label) => !ids.has(label));
    if (missing.length) {
      const added = await run((g) =>
        missing.map((label) => {
          if (allowed && !allowed()) throw Error('Check access.');
          const id = randomUUID();
          g.write(home, 'tag', id, { label });
          return [label, id];
        }),
      );
      for (const [label, key] of added) ids.set(label, key);
    }
    const add = new Set([...labels].map((label) => ids.get(label)));
    const prior = copy ? [] : await db.all(links, [id, homeId, authorId]);
    const drop = prior.filter((row) => !add.delete(row.source_id));
    return async (dimension) => {
      for (const row of drop) await dimension.delete(row.id);
      for (const sourceId of add)
        await dimension.create({
          ...scope,
          sourceId,
          targetId: id,
          type: 'graft',
          kind: 'tag',
        });
    };
  }

  async function update(id, patch, allowed = () => true) {
    const apply = await plan(id, patch.tags, false, allowed);
    await db.execute(async ({ crux, fileContent, dimension }) => {
      if (!allowed()) throw Error('Check access.');
      await fileContent.assertWorkspaceWritable(id);
      const { meta } = await crux.findById(id);
      await crux.update(id, { meta: { ...meta, ...patch } });
      await apply(dimension);
      if (!allowed()) throw Error('Check access.');
    });
  }
  return { plan, update };
}
module.exports = { tagGraph };
