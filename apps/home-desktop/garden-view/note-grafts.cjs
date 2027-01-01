const { parseAtlasAddress } = require('./atlas-address.cjs');

// Resolve the explicit local references before entering the API command.
// The owner serializes projection reads and writes. The API transaction owns
// the content head, any new resource, and the complete change in dimensions.
function noteGrafts(db, scope, projection, settings = {}) {
  async function plan(source, text, existing = true) {
    const previous = existing
      ? await db.all(
          `SELECT id,target_id FROM dimensions WHERE source_id=? AND home_id=?
        AND type='graft' AND kind='note-link' AND deleted IS NULL`,
          [source, scope.homeId],
        )
      : [];
    const targets = new Set();
    if (text.includes('[[/garden/')) {
      const atlas = await projection();
      const { links = [] } = await atlas.noteLinks(text);
      for (const item of links) {
        // Bare pasted routes, external links, and paths conditional on a
        // Gate or Graft are not durable relationships. In particular, never
        // let a route that requires this very Graft keep itself alive.
        if (!item.raw.startsWith('[[') || item.context) continue;
        if (item.id && item.id !== source) targets.add(item.id);
        if (item.unavailable) {
          // A hidden destination stays hidden, including its name. If this
          // exact reference already had a Graft, leave it in place while the
          // destination is in Trash. Never mint one from an unresolved ID.
          const route = parseAtlasAddress(item.raw.slice(2, -2));
          const id = route?.growthId ?? route?.cruxId;
          if (
            id &&
            !route.gateId &&
            !route.graftId &&
            previous.some((row) => row.target_id === id)
          )
            targets.add(id);
        }
      }
    }
    const removed = previous.filter((row) => !targets.delete(row.target_id));
    if (!targets.size && !removed.length) return;
    return async (dimension) => {
      for (const row of removed) await dimension.delete(row.id);
      for (const targetId of targets)
        await dimension.create({
          ...scope,
          sourceId: source,
          targetId,
          type: 'graft',
          kind: 'note-link',
        });
    };
  }

  async function create(input, store) {
    const { id, description, meta, initialFiles, gardenId, ...rest } = input;
    const apply =
      initialFiles &&
      !meta.files.builder &&
      !meta.files.fromConnect &&
      (await plan(id, description, false));
    if (!apply) return db.createCrux(input, undefined, store);
    return db.execute(async ({ lifecycle, garden, fileContent, dimension }) => {
      await lifecycle.create({ ...rest, id, description, meta });
      await garden.add({ ...scope, memberId: id, gardenId });
      await fileContent.initialize(change(id, null, initialFiles[0]), store);
      await apply(dimension);
    });
  }
  function change(cruxId, expected, { put, bytes }) {
    return {
      cruxId,
      expected,
      edits: [{ put }],
      files: [{ fingerprint: put.fingerprint, bytes }],
    };
  }
  async function edit(input, text, store) {
    const apply = await plan(input.cruxId, text);
    if (!apply) return db.editFileContent(input, store);
    await db.execute(async ({ fileContent, dimension }) => {
      await fileContent.edit(
        change(input.cruxId, input.expected, input.changes[0]),
        store,
      );
      await apply(dimension);
    });
  }
  async function restore(input, text, store) {
    const apply = await plan(input.safety.cruxId, text);
    if (!apply) return db.restoreGrowthContent(input, store);
    await db.execute(async ({ growthContent, dimension }) => {
      await growthContent.restore(input, store);
      await apply(dimension);
    });
  }
  // One pass over older local notes in the existing idle indexing queue.
  // Never tie a durable write to Atlas browsing, search or preview. Keep
  // only row numbers in the checkpoint. A crash between graph commit and
  // checkpoint is safe because plan() diffs the live, typed relationships.
  const key = 'atlas:note-grafts:1';
  let cursor = settings[key];
  async function backfill(store, changed) {
    if (cursor === 'done') return false;
    const [after, ceiling] = cursor
      ? JSON.parse(cursor)
      : [0, (await db.get('SELECT coalesce(max(rowid),0) n FROM cruxes')).n];
    const rows = await db.all(
      `SELECT rowid n, CASE WHEN kind IN ('page','garden') AND deleted IS NULL
          AND author_id=? AND home_id=? AND json_extract(meta,'$.files.file')='note.txt'
          AND json_extract(meta,'$.files.builder') IS NULL
          AND NOT coalesce(json_extract(meta,'$.files.fromConnect'),0) THEN id END note
       FROM cruxes WHERE rowid>? AND rowid<=? ORDER BY rowid LIMIT 256`,
      [scope.authorId, scope.homeId, after, ceiling],
    );
    let through = after,
      checked = 0;
    for (const { n, note } of rows) {
      through = n;
      if (!note) continue;
      const atlas = await projection();
      if (await atlas.visibleOriginal(note)) {
        const expected = await db.fileContentHead(note);
        const file = await db.readFileContent(
          { cruxId: note, expected, path: 'note.txt' },
          store,
        );
        const text = Buffer.from(file.bytes).toString('utf8');
        if (text.includes('[[/garden/')) {
          const apply = await plan(note, text);
          if (apply) {
            await db.execute(async ({ fileContent, dimension }) => {
              const head = await fileContent.head(note);
              if (
                head?.revision !== expected.revision ||
                head.root !== expected.root
              )
                throw Error('Reopen this note.');
              await apply(dimension);
            });
            await changed(note);
          }
          break;
        }
      }
      if (++checked === 4) break;
    }
    const more = rows.length > 0 && through < ceiling;
    const next = more ? JSON.stringify([through, ceiling]) : 'done';
    await db.putSetting(key, next);
    cursor = next;
    return more;
  }
  return { create, edit, restore, plan, backfill };
}
module.exports = { noteGrafts };
