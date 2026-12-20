// The normal Files receipt is the only publication point. Until it commits,
// even a complete set of staged pages cannot authorize an organizer request.
const { digest } = require('./cloud-page.cjs');
const pageSize = 8;
const writeSize = 16 * pageSize;

function collector(db, owner, job) {
  if (job.uploaded || !job.count) return;
  const large = job.count > pageSize;
  let batch = [],
    written = 0,
    unavailable = false;
  async function flush() {
    if (!large || !batch.length || unavailable) return;
    try {
      if (!written) {
        await db.run(`CREATE TABLE IF NOT EXISTS files_import_review_pages (
          owner TEXT NOT NULL,job TEXT NOT NULL,page INTEGER NOT NULL,
          entries TEXT NOT NULL,seal TEXT NOT NULL,
          PRIMARY KEY(owner,job,page)) WITHOUT ROWID`);
      }
      const pages = [];
      for (let i = 0; i < batch.length; i += pageSize) {
        const page = (written + i) / pageSize;
        const entries = JSON.stringify(batch.slice(i, i + pageSize));
        pages.push([page, entries, digest(owner, job.job, page, entries)]);
      }
      // Resume and Stop reconstruct the same pages. Repair stale entries
      // without rewriting the entire verified prefix into the journal.
      await db.run(
        `INSERT INTO files_import_review_pages(owner,job,page,entries,seal)
        SELECT ?,?,value->>0,value->>1,value->>2 FROM json_each(?) WHERE true
        ON CONFLICT(owner,job,page) DO UPDATE SET entries=excluded.entries,seal=excluded.seal
        WHERE entries<>excluded.entries OR seal<>excluded.seal`,
        [owner, job.job, JSON.stringify(pages)],
      );
      written += batch.length;
    } catch {
      // A secondary index failure must never prevent an original from
      // being imported. The receipt below will omit the entire index.
      unavailable = true;
    }
    batch = [];
  }
  return {
    add(id, title, parent, sha256) {
      if (unavailable) return;
      batch.push([id, digest(title, parent, sha256)]);
      if (batch.length === writeSize) return flush();
    },
    async finish(count = job.count) {
      // Stop may retain only a few files from a much larger inventory.
      // Choose inline or paged storage from the verified count.
      if (
        unavailable ||
        count < 1 ||
        count > job.count ||
        written + batch.length !== count
      )
        return;
      if (count <= pageSize) return { candidates: batch };
      await flush();
      if (unavailable || written !== count) return;
      return { candidatePages: Math.ceil(written / pageSize) };
    },
  };
}

function decode(pairs, count) {
  if (!Array.isArray(pairs) || pairs.length !== count || count > pageSize)
    return [];
  const result = [];
  for (const pair of pairs) {
    if (!Array.isArray(pair) || pair.length !== 2) return [];
    const [id, fingerprint] = pair;
    if (
      typeof id !== 'string' ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id) ||
      typeof fingerprint !== 'string' ||
      !/^[a-f0-9]{64}$/.test(fingerprint) ||
      result.some((item) => item.id === id)
    )
      return [];
    result.push({ id, fingerprint });
  }
  return result;
}

async function readPage(
  db,
  owner,
  job,
  receipt,
  inline,
  pages,
  page,
  verifiedPrefix,
) {
  const count = receipt.verified;
  if (
    !(
      (receipt.stopped === false && receipt.remaining === 0) ||
      (receipt.stopped === true &&
        !receipt.unconfirmed &&
        verifiedPrefix === count &&
        Number.isSafeInteger(receipt.remaining) &&
        receipt.remaining >= 0)
    ) ||
    receipt.source === 'Web import' ||
    !Number.isSafeInteger(count) ||
    count < 1 ||
    !Number.isSafeInteger(page) ||
    page < 0
  )
    return [];
  if (pages === undefined) return page === 0 ? decode(inline, count) : [];
  if (
    inline !== undefined ||
    count <= pageSize ||
    pages !== Math.ceil(count / pageSize) ||
    page >= pages
  )
    return [];
  try {
    const row = await db.get(
      `SELECT entries,seal FROM files_import_review_pages
      WHERE owner=? AND job=? AND page=?`,
      [owner, job, page],
    );
    if (
      typeof row?.entries !== 'string' ||
      row.entries.length > 1024 ||
      row.seal !== digest(owner, job, page, row.entries)
    )
      return [];
    return decode(
      JSON.parse(row.entries),
      Math.min(count - page * pageSize, pageSize),
    );
  } catch {
    // A missing page does not make transfer history or JSON export unusable.
    return [];
  }
}
module.exports = { collector, readPage };
