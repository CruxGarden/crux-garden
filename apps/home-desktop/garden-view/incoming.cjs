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

async function review(db, scope, job, remote) {
  const physical = await identity(job.root, true);
  const source = job.cloud?.source ?? physical;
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
       coalesce(json_extract(c.meta,'$.files.incoming.driveVersion'),json_extract(c.meta,'$.files.incoming.dropboxHash'),json_extract(c.meta,'$.files.sha256')) version,
       json_extract(c.meta,'$.files.job') batch,
       coalesce(json_extract(c.meta,'$.files.incoming.pathKey'),json_extract(c.meta,'$.files.source')) path, 1 held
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
    // The next provider page may reveal a move of an excluded original
    // onto a name that looks new today. Never silently copy such candidates.
    const reviewNew =
      job.cloud?.more &&
      batch &&
      (await db.get('SELECT 1 FROM temp.incoming_known WHERE held=1 LIMIT 1'));
    const history = job.cloud
      ? await require('./cloud-page.cjs').pathHistory(
          db,
          scope,
          source,
          job.cloud.provider,
          counts.initial ? [] : remote.items,
        )
      : null;
    return {
      links: history?.links,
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
        const path = file.incoming.pathKey ?? file.path;
        const prior = await db.get(
          'SELECT count(*) n, max(version=?) same, max(held) held, max(path=?) atPath FROM temp.incoming_known WHERE object=?',
          [
            file.incoming.driveVersion ??
              file.incoming.dropboxHash ??
              file.sha256,
            path,
            object,
          ],
        );
        const removed =
          prior.held ||
          (await db.get(
            'SELECT object FROM temp.incoming_known WHERE path=? AND held=1 LIMIT 1',
            [path],
          ));
        const issue = history
          ? await history.classify(file, prior, removed)
          : undefined;
        if (issue) remote.issues.push({ kind: issue, path: file.path });
        if (job.cloud?.outstandingCount) {
          // Only a fresh read-back can retire a pending export. An older
          // matching copy or a local exclusion still needs attention.
          const kind =
            removed || issue === 'held'
              ? 'held'
              : prior.same
                ? 'verify'
                : 'copied';
          remote.outcomes.push(
            kind === 'copied'
              ? { kind, object }
              : { kind, object, path: file.path },
          );
        }
        if (removed || issue === 'held') {
          counts.held++;
          return false;
        }
        if (prior.same) {
          counts.unchanged++;
          return false;
        }
        if (prior.n) {
          remote?.issues.push({ kind: 'changed', path: file.path });
          counts.changed++;
        } else {
          counts.added++;
          if (reviewNew) {
            job.cloud.reviewNew = counts.added;
            remote.issues.push({ kind: 'new', path: file.path });
          }
        }
        return true;
      },
      source,
      physical,
      batch,
      async finish() {
        if (!job.cloud)
          counts.missing = (
            await db.get(`SELECT count(distinct object) n FROM temp.incoming_known k
         WHERE NOT EXISTS(SELECT 1 FROM temp.incoming_seen s WHERE s.object=k.object)`)
          ).n;
        if ((await identity(job.root, true)) !== physical)
          throw Error('The selected folder changed. Review it again.');
      },
      drop,
    };
  } catch (error) {
    await drop();
    throw error;
  }
}

// Only the native owner gets this handle. A poll touches file metadata, never
// file contents or the graph. Its result is a hint. Review always re-hashes.
function watcher(db, scope, settings, scan) {
  const key = 'files:watch:1:' + scope.homeId + ':' + scope.authorId;
  let active = settings[key] ? JSON.parse(settings[key]) : null;
  let state = 'checking',
    checked = null,
    running,
    control;
  function replace(record) {
    control?.abort();
    active = record;
    state = 'current';
    checked = record?.reviewed;
  }
  async function validate(record) {
    if (
      !record ||
      (await fs.realpath(record.root)) !== record.root ||
      (await identity(record.root, true)) !== record.source
    )
      throw Error('Folder changed.');
  }
  return {
    summary() {
      return active
        ? { name: require('node:path').basename(active.root), state, checked }
        : null;
    },
    async source() {
      try {
        await validate(active);
        return active;
      } catch {
        state = 'unavailable';
        throw Error('Reconnect the original folder or stop watching it.');
      }
    },
    async forget() {
      await db.removeSetting(key);
      replace(null);
    },
    async reviewed(job) {
      if (
        !job?.watchStamp ||
        (!job.follow &&
          (active?.source !== job.watchSource || active?.root !== job.root))
      )
        return;
      const record = {
        root: job.root,
        source: job.watchSource,
        stamp: job.watchStamp,
        reviewed: Date.now(),
      };
      if (active && active.source !== record.source)
        throw Error('Stop watching the other folder first.');
      // A moved root cannot transfer consent to its replacement.
      await validate(record);
      await db.putSetting(key, JSON.stringify(record));
      replace(record);
    },
    async poll() {
      if (!active || running) return false;
      const record = active;
      control = new AbortController();
      const signal = control.signal;
      running = (async () => {
        let next;
        try {
          await validate(record);
          const digest = await scan(record.root, signal);
          await validate(record);
          next = digest === record.stamp ? 'current' : 'changed';
        } catch {
          next = 'unavailable';
        }
        if (signal.aborted || active !== record) return false;
        const changed = next !== state;
        state = next;
        if (next !== 'unavailable') checked = Date.now();
        return changed;
      })();
      try {
        return await running;
      } finally {
        running = null;
        control = null;
      }
    },
    async close() {
      control?.abort();
      await running;
    },
  };
}

module.exports = { identity, review, watcher };
