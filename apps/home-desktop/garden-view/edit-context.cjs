// Load the records required by a single desktop command. Read membership
// directly from the owner, including deleted ancestors, so Trash and undo
// use the same checks as a small library. Never use graph links as parents.
async function editContext(db, scope, root, commands) {
  const ids = new Set([root]),
    copies = [],
    children = [];
  for (const { op, id, value } of commands) {
    ids.add(id);
    if (op === 'batch') {
      for (const item of value.ids) ids.add(item);
      ids.add(value.to);
      if (value.op === 'duplicate') copies.push(...value.ids);
    }
    if (['move', 'before', 'duplicate'].includes(op)) ids.add(value);
    if (op === 'duplicate') copies.push(id);
    if (op === 'before') {
      const parent = await db.get(
        "SELECT source_id FROM dimensions WHERE type='garden' AND kind='membership' AND target_id=? AND deleted IS NULL AND home_id=?",
        [id, scope.homeId],
      );
      if (parent) children.push(parent.source_id);
    }
    if (op === 'grow' || op === 'shrink') children.push(id);
  }
  const membership =
    "d.type='garden' AND d.kind='membership' AND d.deleted IS NULL AND d.home_id=?";
  const params = [scope.homeId, scope.authorId, scope.homeId];
  const owned = "c.author_id=? AND c.home_id=? AND c.kind IN ('garden','page')";
  const selected = [...ids].filter((x) => typeof x === 'string');
  // UNION deduplicates overlapping roots and terminates even on a corrupt cycle.
  const raw = await db.all(
    `
    WITH RECURSIVE subtree(id) AS (
      SELECT value FROM json_each(?)
      UNION SELECT d.target_id FROM subtree s CROSS JOIN dimensions d ON d.source_id=s.id
        CROSS JOIN cruxes c ON c.id=d.target_id WHERE ${membership} AND ${owned} AND c.deleted IS NULL
    ), wanted(id) AS (
      SELECT value FROM json_each(?) UNION SELECT id FROM subtree
      UNION SELECT d.target_id FROM json_each(?) j CROSS JOIN dimensions d ON d.source_id=j.value
        WHERE ${membership}
      UNION SELECT d.source_id FROM wanted w CROSS JOIN dimensions d ON d.target_id=w.id
        WHERE ${membership} AND w.id<>?
    ) SELECT c.id,c.title,c.description,c.meta,c.kind,c.deleted,d.source_id parent
      FROM wanted w CROSS JOIN cruxes c ON c.id=w.id
      LEFT JOIN dimensions d ON d.target_id=c.id AND ${membership}
      WHERE ${owned} ORDER BY c.rowid`,
    [
      copies,
      ...params,
      selected,
      children,
      scope.homeId,
      scope.homeId,
      root,
      ...params,
    ],
  );
  const edges = raw.map((r) => ({ source_id: r.parent, target_id: r.id }));
  return { raw, edges };
}
module.exports = { editContext };
