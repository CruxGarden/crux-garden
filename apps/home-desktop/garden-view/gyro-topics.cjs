// Per-topic Crux identity and lifecycle. This private extension belongs to the
// installation's built-in Gyro, outside garden membership and search. The title
// and transcript never enter generic Crux fields, indexes or navigation data.
const { randomUUID } = require('node:crypto');

function topics(db, profile, { authorId, homeId }, gyroId, check) {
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
  function identity(c, id, date) {
    // No generic membership, public slug, prompt, account or bearer token.
    check(
      typeof id === 'string' &&
        /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id),
    );
    check(
      !c
        .prepare(
          'SELECT 1 FROM dimensions WHERE source_id=? OR target_id=? LIMIT 1',
        )
        .get(id, id),
    );
    c.prepare(
      `INSERT INTO cruxes(id,kind,title,visibility,discoverable,author_id,home_id,created,updated)
      VALUES(?,'gyro-topic','Conversation','private',0,?,?,?,?)`,
    ).run(id, authorId, homeId, date, date);
  }
  function prepare(c) {
    c.exec(`CREATE TABLE IF NOT EXISTS home_gyro_topics(
      id TEXT PRIMARY KEY NOT NULL REFERENCES cruxes(id),
      gyro_id TEXT NOT NULL REFERENCES cruxes(id),
      profile TEXT NOT NULL, name TEXT NOT NULL, revision TEXT NOT NULL,
      turns TEXT NOT NULL, touched INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS home_gyro_topics_by_owner
      ON home_gyro_topics(profile,gyro_id,touched DESC);`);
    if (
      !c
        .prepare(
          "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='home_gyro_conversations'",
        )
        .get()
    )
      return;
    // Keep other profiles untouched. A collision rolls back the entire move.
    // A previous build cannot accidentally resurface topics moved to Trash.
    const rows = c
      .prepare(
        'SELECT id,touched FROM home_gyro_conversations WHERE profile=? ORDER BY rowid',
      )
      .all(profile);
    for (const row of rows)
      identity(c, row.id, new Date(row.touched).toISOString());
    c.prepare(
      `INSERT INTO home_gyro_topics(id,gyro_id,profile,name,revision,turns,touched)
      SELECT id,?,profile,name,revision,turns,touched FROM home_gyro_conversations
      WHERE profile=? ORDER BY rowid`,
    ).run(gyroId, profile);
    c.prepare('DELETE FROM home_gyro_conversations WHERE profile=?').run(
      profile,
    );
  }
  function read(c, id, revision) {
    check(typeof id === 'string');
    const row = c
      .prepare('SELECT t.id,t.name,t.revision,t.turns ' + live + ' AND t.id=?')
      .get(...bindings, id);
    check(row && (revision === undefined || row.revision === revision));
    return { ...row, turns: JSON.parse(row.turns) };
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
      const now = Date.now(),
        date = new Date(now).toISOString();
      const id = topic.id || randomUUID(),
        revision = randomUUID();
      if (topic.id) {
        read(c, id, topic.revision);
        c.prepare(
          'UPDATE home_gyro_topics SET name=?,revision=?,turns=?,touched=? WHERE id=?',
        ).run(topic.name, revision, turns, now, id);
        c.prepare('UPDATE cruxes SET updated=? WHERE id=?').run(date, id);
      } else {
        capacity(c);
        identity(c, id, date);
        c.prepare(
          'INSERT INTO home_gyro_topics(id,gyro_id,profile,name,revision,turns,touched) VALUES(?,?,?,?,?,?,?)',
        ).run(id, gyroId, profile, topic.name, revision, turns, now);
      }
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
      const now = Date.now(),
        date = new Date(now).toISOString();
      c.prepare('UPDATE cruxes SET deleted=?,updated=? WHERE id=?').run(
        restore ? null : date,
        date,
        id,
      );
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
