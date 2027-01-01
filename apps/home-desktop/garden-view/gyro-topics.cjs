// Per-topic Crux identity and lifecycle. This private extension belongs to the
// installation's built-in Gyro, outside public membership and search. The title
// and transcript never enter generic Crux fields, indexes or navigation data.
const { randomUUID } = require('node:crypto');

const { privateGraph } = require('./content-graph.cjs');

function topics(db, profile, { authorId, homeId }, gyroId, check) {
  // The installation's profile ID never enters this private Library.
  const speaker = require('./portable-content.cjs').privateId(
    'gyro-speaker:' + profile,
  );
  const bindings = [profile, gyroId, authorId, homeId];
  const scope = `FROM home_gyro_topics t JOIN cruxes c ON c.id=t.id
    WHERE t.profile=? AND t.gyro_id=? AND c.author_id=? AND c.home_id=?
      AND c.kind='gyro-topic' AND c.visibility='private' AND c.discoverable=0`;
  const live = scope + ' AND c.deleted IS NULL';
  let ready = false;

  // One synchronous SQLite transaction on the API's owned connection. No
  // nested queue entry, other database owner or network wait during a write.
  function run(operation) {
    return db.installation((c) => {
      const result = c.transaction(() => {
        check(
          c
            .prepare(
              `SELECT 1 FROM cruxes WHERE id=? AND author_id=? AND home_id=?
          AND kind='page' AND json_extract(meta,'$.home.role')='gyro' AND deleted IS NULL`,
            )
            .get(gyroId, authorId, homeId),
        );
        if (!ready) prepare(c);
        return operation(c);
      })();
      ready = true;
      return result;
    });
  }
  const graph = (c) => privateGraph(c, { authorId, homeId });
  // Gyro only commits complete question/answer pairs. Preserve explicit
  // provenance even though the client receives a compact array of strings.
  function provenance(turns, visit) {
    check(turns.length % 2 === 0);
    for (let i = 0; i < turns.length; i += 2) {
      const prompt = turns[i].id,
        answer = turns[i + 1].id;
      visit(prompt, speaker, 'sender');
      visit(answer, gyroId, 'sender');
      visit(answer, prompt, 'reply-to');
    }
  }
  function linkTurns(g, turns) {
    provenance(turns, (from, to, kind) => g.link(from, to, 'gate', kind));
  }
  // Preserve each turn's UUID on append. The transcript stays protected.
  function persist(g, id, name, turns) {
    g.write(gyroId, 'gyro-topic', id, { name });
    const prior = g.list(id, 'gyro-turn');
    check(prior.every((turn, index) => turn.value === turns[index]));
    const added = turns
      .slice(prior.length)
      .map((value) => ({ id: randomUUID(), value }));
    g.replace(id, 'gyro-turn', [...prior, ...added], {});
    linkTurns(g, added);
  }
  function prepare(c) {
    c.exec(`CREATE TABLE IF NOT EXISTS home_gyro_topics(
      id TEXT PRIMARY KEY NOT NULL REFERENCES cruxes(id),
      gyro_id TEXT NOT NULL REFERENCES cruxes(id),
      profile TEXT NOT NULL, name TEXT NOT NULL, revision TEXT NOT NULL,
      turns TEXT NOT NULL, touched INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS home_gyro_topics_by_owner
      ON home_gyro_topics(profile,gyro_id,touched DESC);`);
    const g = graph(c);
    // Before sender Gates, position was the only record of authorship.
    // Upgrade existing turns, including archived ones, without restoring a
    // trashed topic or changing any of its timestamps, IDs or text.
    if (!g.read(gyroId, 'gyro-speaker', speaker)) {
      g.write(gyroId, 'gyro-speaker', speaker, {});
      const turns = c.prepare(`SELECT d.target_id AS id FROM dimensions d
        JOIN cruxes v ON v.id=d.target_id
        WHERE d.source_id=? AND d.type='garden' AND d.kind='private-content'
        AND d.deleted IS NULL AND v.kind='gyro-turn' AND v.deleted IS NULL
        AND v.author_id=? AND v.home_id=? ORDER BY d.weight,d.rowid`);
      for (const { id } of c
        .prepare('SELECT t.id ' + scope + " AND t.turns=''")
        .all(...bindings)) {
        linkTurns(g, turns.all(id, authorId, homeId));
      }
    }
    if (
      c
        .prepare(
          "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='home_gyro_conversations'",
        )
        .get()
    ) {
      for (const row of c
        .prepare(
          'SELECT * FROM home_gyro_conversations WHERE profile=? ORDER BY rowid',
        )
        .all(profile)) {
        g.create(gyroId, 'gyro-topic', row.id);
        c.prepare(
          'INSERT INTO home_gyro_topics(id,gyro_id,profile,name,revision,turns,touched) VALUES(?,?,?,?,?,?,?)',
        ).run(
          row.id,
          gyroId,
          profile,
          row.name,
          row.revision,
          row.turns,
          row.touched,
        );
      }
      c.prepare('DELETE FROM home_gyro_conversations WHERE profile=?').run(
        profile,
      );
    }
    // Empty text is the migrated sentinel. A legacy transcript is always a
    // JSON array, even for an empty thread. Roll back the entire conversion on error.
    for (const row of c
      .prepare(
        'SELECT t.id,t.name,t.turns,c.deleted ' + scope + " AND t.turns<>''",
      )
      .all(...bindings)) {
      g.adopt(gyroId, 'gyro-topic', row.id);
      if (row.deleted !== null) g.remove(gyroId, 'gyro-topic', row.id, true);
      persist(g, row.id, row.name, JSON.parse(row.turns));
      if (row.deleted !== null) g.remove(gyroId, 'gyro-topic', row.id);
      c.prepare("UPDATE home_gyro_topics SET turns='' WHERE id=?").run(row.id);
    }
  }
  function read(c, id, revision) {
    check(typeof id === 'string');
    const row = c
      .prepare('SELECT t.id,t.revision ' + live + ' AND t.id=?')
      .get(...bindings, id);
    check(row && (revision === undefined || row.revision === revision));
    const g = graph(c);
    const { name } = g.read(gyroId, 'gyro-topic', id);
    const entries = g.list(id, 'gyro-turn');
    const links = c
      .prepare(
        `SELECT source_id, target_id, kind FROM dimensions
      WHERE source_id IN (SELECT value FROM json_each(?)) AND type='gate'
      AND deleted IS NULL AND kind IN ('sender','reply-to') AND author_id=? AND home_id=?`,
      )
      .all(JSON.stringify(entries.map((t) => t.id)), authorId, homeId);
    const targets = new Map(
      links.map((edge) => [edge.source_id + ':' + edge.kind, edge.target_id]),
    );
    check(targets.size === links.length);
    provenance(entries, (from, to, kind) => {
      const key = from + ':' + kind;
      check(targets.get(key) === to);
      targets.delete(key);
    });
    check(!targets.size);
    return {
      ...row,
      name,
      turns: entries.map((turn) => turn.value),
    };
  }
  function titles(c) {
    return c
      .prepare(
        'SELECT t.id,t.name,t.revision ' +
          live +
          ' ORDER BY t.touched DESC,t.rowid DESC',
      )
      .all(...bindings);
  }
  function history(c, id) {
    const topics = titles(c);
    const selected = id || topics[0]?.id;
    return { topics, topic: selected ? read(c, selected) : null };
  }
  function capacity(c) {
    check(
      c.prepare('SELECT count(*) AS n ' + live).get(...bindings).n < 100,
      'Move a conversation to Trash to make room.',
    );
  }
  function save(topic) {
    const turns = JSON.stringify(topic.turns);
    check(
      Buffer.byteLength(turns) <= 512 * 1024,
      'This conversation is full. Start a new one.',
    );
    return run((c) => {
      const id = topic.id || randomUUID(),
        revision = randomUUID();
      const g = graph(c);
      if (topic.id) read(c, id, topic.revision);
      else {
        capacity(c);
        g.create(gyroId, 'gyro-topic', id);
      }
      persist(g, id, topic.name, topic.turns);
      // Only the history list and concurrency token are indexed here.
      c.prepare(
        `INSERT INTO home_gyro_topics(id,gyro_id,profile,name,revision,turns,touched)
        VALUES(?,?,?,?,?,'',?) ON CONFLICT(id) DO UPDATE SET
        name=excluded.name,revision=excluded.revision,touched=excluded.touched`,
      ).run(id, gyroId, profile, topic.name, revision, Date.now());
      return history(c, id);
    });
  }
  function trashed(offset = 0) {
    check(Number.isSafeInteger(offset) && offset >= 0 && offset % 20 === 0);
    return run((c) => {
      const rows = c
        .prepare(
          `SELECT t.id,t.name,t.revision,c.deleted AS removed ${scope}
        AND c.deleted IS NOT NULL ORDER BY c.deleted DESC,t.rowid DESC LIMIT 21 OFFSET ?`,
        )
        .all(...bindings, offset);
      return { trashed: rows.slice(0, 20), offset, more: rows.length > 20 };
    });
  }
  function change(id, revision, restore, { openNext } = { openNext: true }) {
    check(typeof id === 'string' && typeof revision === 'string');
    return run((c) => {
      const row = c
        .prepare('SELECT c.deleted ' + scope + ' AND t.id=? AND t.revision=?')
        .get(...bindings, id, revision);
      check(row && (row.deleted !== null) === restore);
      if (restore) capacity(c);
      const now = Date.now();
      graph(c).remove(gyroId, 'gyro-topic', id, restore);
      // A stale turn, action draft or cloud approval can never survive Trash.
      c.prepare(
        'UPDATE home_gyro_topics SET revision=?,touched=? WHERE id=?',
      ).run(randomUUID(), now, id);
      if (!restore && !openNext) return { topics: titles(c), topic: null };
      return history(c, restore ? id : undefined);
    });
  }
  return {
    read: (id, revision) => run((c) => read(c, id, revision)),
    titles: () => run(titles),
    checkCapacity: () => run(capacity),
    history: (id) => run((c) => history(c, id)),
    save,
    trashed,
    change,
  };
}
module.exports = { topics };
