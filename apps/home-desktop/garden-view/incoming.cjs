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

// Follow the import receipt, never a name. Only a small display projection
// leaves the owner. A changed head or placement invalidates the approval.
async function snapshot(db, scope, destination, id, allowMissingHead = false) {
  const row = await db.get(
    `WITH RECURSIVE chain(id) AS (
    SELECT ? UNION SELECT d.source_id FROM chain v
    CROSS JOIN dimensions d ON d.target_id=v.id
    CROSS JOIN cruxes p ON p.id=d.source_id
    WHERE d.type='garden' AND d.kind='membership' AND d.deleted IS NULL
      AND d.home_id=? AND p.author_id=? AND p.home_id=? AND p.deleted IS NULL
  ) SELECT c.id,c.title,c.meta,p.id parent,p.title folder,f.root,f.revision
    FROM cruxes c JOIN dimensions d ON d.target_id=c.id
    JOIN cruxes p ON p.id=d.source_id
    LEFT JOIN file_content_heads f ON f.crux_id=c.id
    WHERE c.id=? AND c.author_id=? AND c.home_id=? AND c.deleted IS NULL
      AND d.type='garden' AND d.kind='membership' AND d.deleted IS NULL AND d.home_id=c.home_id
      AND p.deleted IS NULL AND p.home_id=c.home_id AND p.author_id=c.author_id
      AND EXISTS (SELECT 1 FROM chain WHERE id=?)`,
    [
      id,
      scope.homeId,
      scope.authorId,
      scope.homeId,
      id,
      scope.authorId,
      scope.homeId,
      destination,
    ],
  );
  if (!row || (!allowMissingHead && row.revision == null)) throw stale();
  return {
    row,
    stamp: createHash('sha256').update(JSON.stringify(row)).digest('hex'),
  };
}
function stale() {
  return Error('The local copy changed. Cancel this batch and review again.');
}
async function recheck(db, scope, job, file) {
  const { stamp } = await snapshot(
    db,
    scope,
    job.destination,
    file.change.local.id,
  );
  if (stamp !== file.change.stamp) throw stale();
}
async function compare(db, scope, job, store, id) {
  const { row, stamp } = await snapshot(db, scope, job.destination, id);
  const { files, tags } = JSON.parse(row.meta);
  const expected = await db.fileContentHead(id);
  const { entry } = await db.lookupFileContent(
    { cruxId: id, expected, path: 'original' },
    store,
  );
  if (!entry) throw stale();
  return {
    stamp,
    local: {
      id,
      title: row.title,
      folder: row.folder,
      bytes: entry.size,
      moved: !!files.incoming.parent && files.incoming.parent !== row.parent,
      renamed:
        row.title !== (files.incoming.title ?? files.source.split('/').at(-1)),
      tagged: !!tags?.length,
      edited: entry.fingerprint !== files.sha256,
    },
  };
}

// Run only on the Files owner's serialized command queue. The review
// and offline verification must apply the same membership and Trash rules.
async function buildKnown(db, scope, destination, source) {
  await db.run(
    `CREATE TEMP TABLE incoming_known AS
     SELECT c.id,c.rowid imported, json_extract(c.meta,'$.files.incoming.object') object,
       coalesce(json_extract(c.meta,'$.files.incoming.driveVersion'),json_extract(c.meta,'$.files.incoming.dropboxHash'),json_extract(c.meta,'$.files.sha256')) version,
       json_extract(c.meta,'$.files.job') batch,
       coalesce(json_extract(c.meta,'$.files.incoming.pathKey'),json_extract(c.meta,'$.files.source')) path, 1 held
     FROM cruxes c
     WHERE c.author_id=? AND c.home_id=? AND c.kind='page'
       AND json_extract(c.meta,'$.files.incoming.source')=?
       AND json_extract(c.meta,'$.files.incoming.local')=c.id`,
    [scope.authorId, scope.homeId, source],
  );
  const { batch } = await db.get(
    'SELECT count(distinct batch) batch FROM temp.incoming_known',
  );
  if (batch) {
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
      [destination, scope.homeId, scope.authorId, scope.homeId],
    );
  }
  return batch;
}

async function review(db, scope, job, remote, store) {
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
    const batch = await buildKnown(db, scope, job.destination, source);
    counts.initial = batch === 0;
    await db.run(
      'CREATE INDEX temp.incoming_object ON incoming_known(object,version)',
    );
    await db.run('CREATE INDEX temp.incoming_path ON incoming_known(path)');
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
          'SELECT count(*) n,max(imported) latest, max(version=?) same, max(held) held, max(path=?) atPath FROM temp.incoming_known WHERE object=?',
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
          const { id } = await db.get(
            'SELECT id FROM temp.incoming_known WHERE object=? AND imported=?',
            [object, prior.latest],
          );
          file.change = await compare(db, scope, job, store, id);
          const { local } = file.change;
          if (local.edited) job.conflicts = (job.conflicts ?? 0) + 1;
          remote?.issues.push({ kind: 'changed', path: file.path, local });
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
    identity: () => active?.source,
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

module.exports = { snapshot, buildKnown, identity, review, recheck, watcher };
