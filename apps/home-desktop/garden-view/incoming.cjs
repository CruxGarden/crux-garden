// A manually selected, locally hydrated folder, never a provider account.
// Identity comes from the host filesystem. A replacement is a new object,
// even if it occupies the same path. Changes always enter separate batches.
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');

async function identity(path, directory = false) {
  const s = await fs.lstat(path, { bigint: true });
  if (
    !(directory ? s.isDirectory() : s.isFile()) ||
    s.ino === 0n ||
    s.birthtimeNs <= 0n
  )
    throw Error(
      'This drive cannot identify items for updates. Use a one-time import.',
    );
  return createHash('sha256')
    .update([s.dev, s.ino, s.birthtimeNs].join(':'))
    .digest('hex');
}

async function review(db, scope, job) {
  const source = await identity(job.root, true);
  const counts = (job.incoming = {
    initial: true,
    added: 0,
    changed: 0,
    unchanged: 0,
    missing: 0,
    held: 0,
  });
  const drop = async () => {
    await db.run('DROP TABLE IF EXISTS temp.incoming_seen');
    await db.run('DROP TABLE IF EXISTS temp.incoming_known');
  };
  // Rebuild only this source's history in SQLite. A Crux is its own receipt:
  // copying bytes and recording the link in its metadata commit together.
  await drop();
  try {
    await db.run(
      'CREATE TEMP TABLE incoming_seen(object TEXT PRIMARY KEY) WITHOUT ROWID',
    );
    await db.run(
      `CREATE TEMP TABLE incoming_known AS
     SELECT c.id, json_extract(c.meta,'$.files.incoming.object') object,
       json_extract(c.meta,'$.files.sha256') version,
       json_extract(c.meta,'$.files.job') batch, json_extract(c.meta,'$.files.source') path, 1 held
     FROM cruxes c
     WHERE c.author_id=? AND c.home_id=? AND c.kind='page'
       AND json_extract(c.meta,'$.files.incoming.source')=?
       AND json_extract(c.meta,'$.files.incoming.local')=c.id`,
      [scope.authorId, scope.homeId, source],
    );
    await db.run(
      'CREATE INDEX temp.incoming_object ON incoming_known(object,version)',
    );
    await db.run('CREATE INDEX temp.incoming_path ON incoming_known(path)');
    const { batch } = await db.get(
      'SELECT count(distinct batch) batch FROM temp.incoming_known',
    );
    if (batch) {
      counts.initial = false;
      // Absence includes a trashed ancestor. Never create a fresh copy of an
      // excluded item, even if an upstream client replaced it at the same path.
      // Pin the traversal order. On a 100k-item profile SQLite otherwise
      // scanned all of the owner's Cruxes for every visited parent.
      await db.run(
        `WITH RECURSIVE visible(id) AS (
       SELECT ? UNION
       SELECT c.id FROM visible v CROSS JOIN dimensions d ON d.source_id=v.id
       CROSS JOIN cruxes c ON c.id=d.target_id
       WHERE d.home_id=? AND d.type='garden' AND d.kind='membership' AND d.deleted IS NULL
         AND c.author_id=? AND c.home_id=? AND c.deleted IS NULL
     ) UPDATE temp.incoming_known SET held=0 WHERE id IN (SELECT id FROM visible)`,
        [job.destination, scope.homeId, scope.authorId, scope.homeId],
      );
    }
    return {
      async include(file) {
        const object = file.incoming.object;
        const inserted = await db.run(
          'INSERT OR IGNORE INTO temp.incoming_seen VALUES (?)',
          [object],
        );
        if (!inserted.changes)
          throw Error(
            'The same file has multiple links in this folder. Use a one-time import.',
          );
        const prior = await db.get(
          'SELECT count(*) n, max(version=?) same, max(held) held FROM temp.incoming_known WHERE object=?',
          [file.sha256, object],
        );
        if (
          prior.held ||
          (await db.get(
            'SELECT 1 FROM temp.incoming_known WHERE path=? AND held=1 LIMIT 1',
            [file.path],
          ))
        ) {
          counts.held++;
          return false;
        }
        if (prior.same) {
          counts.unchanged++;
          return false;
        }
        if (prior.n) counts.changed++;
        else counts.added++;
        return true;
      },
      source,
      batch,
      async finish() {
        counts.missing = (
          await db.get(`SELECT count(distinct object) n FROM temp.incoming_known k
         WHERE NOT EXISTS(SELECT 1 FROM temp.incoming_seen s WHERE s.object=k.object)`)
        ).n;
        if ((await identity(job.root, true)) !== source)
          throw Error('The selected folder changed. Review it again.');
      },
      drop,
    };
  } catch (error) {
    await drop();
    throw error;
  }
}

module.exports = { identity, review };
