// A Calendar activity row survives completion of its source. Keep a private
// Graft to the schedule even after it leaves the active list. Only clock and
// retry state belong to the Calendar itself.
const { randomUUID } = require('node:crypto');
const { privateGraph } = require('./content-graph.cjs');

function agendaContent(db, scope) {
  const run = (fn) => db.installation((c) =>
    c.transaction(() => fn(privateGraph(c, scope), c))(),
  );

  function activity(g, c, parent) {
    const entries = g.list(parent, 'agenda-activity');
    if (!entries.length) return [];
    const sources = new Map();
    for (const row of c.prepare(`
      SELECT d.source_id AS entry, s.id AS item FROM dimensions d
      JOIN cruxes s ON s.id=d.target_id
      JOIN dimensions p ON p.target_id=s.id AND p.source_id=?
      WHERE d.source_id IN (SELECT value FROM json_each(?))
        AND d.home_id=? AND d.type='graft' AND d.kind='schedule' AND d.deleted IS NULL
        AND s.home_id=d.home_id AND s.author_id=? AND s.kind='agenda'
        AND s.discoverable=0 AND s.visibility='private'
        AND p.home_id=d.home_id AND p.type='garden' AND p.kind='private-content' AND p.deleted IS NULL
    `).all(parent, JSON.stringify(entries.map(row => row.id)), scope.homeId, scope.authorId)) {
      if (sources.has(row.entry)) throw Error('Ambiguous activity source.');
      sources.set(row.entry, row.item);
    }
    return entries.map(({ id, value }) => {
      if (!sources.has(id) || Object.hasOwn(value, 'id')) throw Error('Invalid activity source.');
      // Match record() on the first send and on an idempotent retry.
      return { id, value: { id: sources.get(id), ...value } };
    });
  }

  return {
    read(parent, kind) {
      return run((g, c) => {
        const state = g.state(parent, kind)?.data;
        if (!state) return;
        const items = g.list(parent, kind);
        // Validate old history and recheck the caller's grant in the scheduler
        // before retiring either a setting or the earlier inline graph format.
        if (Object.hasOwn(state, 'history')) return { items, state, migrate: true };
        const history = activity(g, c, parent).map(row => row.value);
        return { items, state: { ...state, history } };
      });
    },
    replace(parent, kind, items, { history, ...clock }, setting) {
      const next = structuredClone({ items, history, clock });
      return run((g, c) => {
        const key = row => row.id + ':' + row.occurrence;
        const previous = new Map(activity(g, c, parent).map(row => [key(row.value), row.id]));
        g.replace(parent, kind, next.items, next.clock);
        const additions = new Map();
        const entries = next.history.map(row => {
          const { id: source, ...value } = row;
          const id = previous.get(key(row));
          if (id) return { id, value };
          const entry = randomUUID();
          additions.set(entry, source);
          return { id: entry, value };
        });
        g.replace(parent, 'agenda-activity', entries, {});
        for (const [id, source] of additions) {
          // Older settings can contain an occurrence of a schedule removed
          // before the first graph import. Preserve only its retired identity.
          if (!c.prepare('SELECT 1 FROM cruxes WHERE id=?').get(source)) {
            g.create(parent, kind, source);
            g.remove(parent, kind, source);
          }
          g.importReference(id, source, 'schedule');
        }
        // Reject foreign or malformed sources before committing the import.
        if (additions.size) activity(g, c, parent);
        if (setting) c.prepare('DELETE FROM settings WHERE key=?').run(setting);
      });
    },
  };
}
module.exports = { agendaContent };
