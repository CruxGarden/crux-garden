// Offline, read-only check of one source's linked copies. Only the owner
// resolves a receipt to a source. Never enumerate or reopen the provider.
const { buildKnown } = require('./incoming.cjs');
const { key, outstanding, digest } = require('./cloud-page.cjs');
const { streamLimit } = require('./object-store.cjs');

async function checkCopies({
  db,
  scope,
  root,
  origin,
  store,
  service,
  signal,
  progress,
}) {
  const { source, provider } = origin;
  if (
    !/^[a-f0-9]{64}$/.test(source) ||
    !['drive', 'dropbox', 'folder'].includes(provider)
  )
    throw Error();
  signal?.throwIfAborted();
  const clear = () => db.run('DROP TABLE IF EXISTS temp.incoming_known');
  await clear();
  try {
    await buildKnown(db, scope, root, source);
    await db.run(
      'CREATE INDEX temp.check_visible ON incoming_known(held,imported)',
    );
    const { linked, objects, held } =
      await db.get(`SELECT count(*) linked,count(distinct object) objects,
     coalesce(sum(held),0) held FROM temp.incoming_known`);
    // Retention can drop receipts before their files. Check all linked
    // versions, but infer lost links only from batches we can still count.
    const batches = await db.all(
      `WITH counts AS (
    SELECT batch,count(*) n FROM temp.incoming_known GROUP BY batch
  ) SELECT r.report,coalesce(c.n,0) actual
      FROM files_transfer_receipts r LEFT JOIN counts c ON c.batch=r.job
      WHERE r.owner=? AND json_extract(r.report,'$.origin.source')=?
      AND json_extract(r.report,'$.origin.provider')=? ORDER BY r.sequence DESC`,
      [digest(scope.homeId, scope.authorId), source, provider],
    );
    const last = JSON.parse(batches[0].report);
    const report = {
      linked,
      objects,
      held,
      batches: batches.length,
      more: last.more,
      skipped: last.held,
      removed: last.removed,
      stopped: 0,
      missing: 0,
      pending:
        provider === 'folder'
          ? 0
          : await outstanding(db, key(scope, source, provider)),
      verified: 0,
      verifiedBytes: 0,
      edited: 0,
      unreadable: 0,
    };
    for (const batch of batches) {
      const receipt = JSON.parse(batch.report);
      if (receipt.stopped) report.stopped++;
      report.missing += Math.max(0, receipt.verified - batch.actual);
    }
    const total = linked - held;
    let after = 0,
      done = 0;
    const yieldRead = async () => {
      signal?.throwIfAborted();
      if (service) await service();
    };
    progress(0, total);
    while (done < total) {
      const page = await db.all(
        `SELECT k.imported,k.id,json_extract(c.meta,'$.files.sha256') original
      FROM temp.incoming_known k CROSS JOIN cruxes c ON c.rowid=k.imported
      WHERE k.held=0 AND k.imported>? ORDER BY k.imported LIMIT 64`,
        [after],
      );
      if (!page.length) throw Error();
      for (const row of page) {
        await yieldRead();
        try {
          const expected = await db.fileContentHead(row.id);
          const { entry } = await db.lookupFileContent(
            { cruxId: row.id, path: 'original', expected },
            store,
          );
          if (entry.size > streamLimit) await store.verify(entry, yieldRead);
          else {
            // Packed and loose reads both authenticate the object fingerprint.
            const bytes = await store.read(entry.fingerprint);
            if (bytes?.length !== entry.size) throw Error();
          }
          if (entry.fingerprint !== row.original) report.edited++;
          else {
            report.verified++;
            report.verifiedBytes += entry.size;
          }
        } catch {
          signal?.throwIfAborted();
          report.unreadable++;
        }
        after = row.imported;
        done++;
      }
      progress(done, total);
      await new Promise((resolve) => setImmediate(resolve));
    }
    signal?.throwIfAborted();
    return report;
  } finally {
    await clear();
  }
}
module.exports = { checkCopies };
