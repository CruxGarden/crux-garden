// Summarize fixed dates in projection order. Never store a local year:
// the same file can belong to a different day after a time zone change.
const span = 4096;
// Keep the block expression identical in the index and correlated count.
// Within one block SQLite can seek to both timestamp bounds without
// fetching the file names, metadata and IDs from thousands of other rows.
const partition = (seq) => `((${seq}-1)/${span})`;
async function indexFixedDates(db, schema) {
  await db.run(`CREATE INDEX ${schema}.atlas_fixed_dates
    ON atlas_nodes(${partition('seq')},modified)
    WHERE version=0 AND modified IS NOT NULL`);
}
const block = (seq) => 1 + span * Math.floor((seq - 1) / span);
const end = async (db) =>
  (await db.get('SELECT coalesce(max(seq),0) n FROM atlas_nodes')).n;

async function refresh(db, id) {
  const range = [id, id + span - 1];
  const fixed =
    'FROM atlas_nodes NOT INDEXED WHERE seq BETWEEN ? AND ? AND version=0 AND modified IS NOT NULL';
  const { low, high, n } = await db.get(
    `SELECT min(modified) low,max(modified) high,count(*) n ${fixed}`,
    range,
  );
  // A few older files among recent ones can make every block look
  // relevant. Give widely separated dates one additional interval.
  // The midpoint is only a partition key. Save observed extrema.
  let groups = [low, high, n, null, null, 0];
  if (
    Number.isFinite(low) &&
    Number.isFinite(high) &&
    high - low > 366 * 86400000
  ) {
    const mid = low / 2 + high / 2;
    const { leftMax, rightMin, leftCount } = await db.get(
      `SELECT max(modified) FILTER (WHERE modified<?) leftMax,
              min(modified) FILTER (WHERE modified>=?) rightMin,
              count(*) FILTER (WHERE modified<?) leftCount ${fixed}`,
      [mid, mid, mid, ...range],
    );
    if (leftCount && leftCount < n)
      groups = [low, leftMax, leftCount, rightMin, high, n - leftCount];
  }
  await db.run('INSERT OR REPLACE INTO atlas_calendar VALUES(?,?,?,?,?,?,?)', [
    id,
    ...groups,
  ]);
}
async function extendCalendar(db, after, checkpoint) {
  // Recompute the partial tail on append, including any holes from Trash.
  const last = await end(db);
  for (let id = block(after + 1); id <= last; id += span) {
    await refresh(db, id);
    if (checkpoint && (id - 1) % (64 * span) === 0) await checkpoint();
  }
}
async function removeDates(db, removed) {
  for (const id of new Set(removed.map((row) => block(row.seq))))
    await refresh(db, id);
}

// Keep only the cumulative number of matches per nonempty block. A page
// spanning a million-row gap visits the two matching blocks, not the gap.
// The owner discards these counts whenever its search revision changes.
async function datePages(db, { lower, upper }) {
  const last = await end(db);
  const args = [upper, lower].filter(Number.isFinite);
  const bounds = (min, max = min) =>
    (Number.isFinite(upper) ? ` AND ${max}<?` : '') +
    (Number.isFinite(lower) ? ` AND ${min}>=?` : '');
  const where = 'n.version=0' + bounds('coalesce(n.modified,n.fallback)');
  // Only originals with a fixed date can be summarized. The sparse
  // complement includes mutable Notes and system destinations. Files skips
  // the initial run of system destinations. They never have fixed dates.
  const between = `n.seq BETWEEN b.id AND b.id+${span - 1}`;
  // A partial overlap in either group yields NULL, so count this
  // block exactly once. The two groups never duplicate a position.
  const subtotal = (low, high, n) => `CASE
      WHEN ${n}=0 OR NOT (1${bounds(high, low)}) THEN 0
      WHEN 1${bounds(low, high)} THEN ${n} END`;
  const sql = `SELECT b.id,
    coalesce(${subtotal('b.low', 'b.high', 'b.n')} + ${subtotal('b.low2', 'b.high2', 'b.n2')},
      (SELECT count(*) FROM atlas_nodes n INDEXED BY atlas_fixed_dates
       WHERE ${partition('n.seq')}=${partition('b.id')}
       AND n.version=0 AND n.modified IS NOT NULL${bounds('n.modified')}))
    + (SELECT count(*) FROM atlas_nodes n INDEXED BY atlas_live_dates
           WHERE ${between} AND n.version=0 AND n.modified IS NULL${bounds('n.fallback')}) AS hits
    FROM atlas_calendar b WHERE b.id>? AND b.id<=? ORDER BY b.id`;
  const ranges = [];
  // The first pass over scattered timestamps can fault in many pages.
  // Start small and adapt the next statement to the observed read time.
  let blocks = 4;
  let done = lower >= upper ? last : 0,
    total = 0;
  async function scan(target = Infinity, incremental = false) {
    const began = performance.now();
    const until = incremental ? Math.min(last, done + 128 * span) : last;
    while (total < target && done < last) {
      // A single block typically suffices for the first page. Bound
      // subsequent statements even when every interval needs an exact scan.
      const size =
        !done && Number.isFinite(target) ? 1 : incremental ? blocks : 16;
      const started = performance.now();
      const stop = Math.min(until, done + size * span);
      const rows = await db.all(sql, [
        ...args,
        ...args,
        ...args,
        ...args,
        ...args,
        ...args,
        done,
        stop,
      ]);
      for (const { id, hits } of rows) {
        if (hits) ranges.push({ id, start: total, end: total + hits });
        total += hits;
      }
      done = stop;
      if (incremental && size === blocks) {
        const elapsed = performance.now() - started;
        if (elapsed > 4) blocks = Math.max(1, blocks / 2);
        else if (elapsed < 2) blocks = Math.min(16, blocks * 2);
      }
      if (
        incremental &&
        done < last &&
        total < target &&
        (done === until || performance.now() - began >= 8)
      )
        return { progress: { done, total: last } };
    }
    return { total };
  }

  async function rank(id) {
    const hit = await db.get(
      `SELECT seq FROM atlas_nodes n WHERE n.id=? AND ${where}`,
      [id, ...args],
    );
    if (!hit) return;
    const range = ranges.find((r) => r.id === block(hit.seq));
    if (!range) return;
    return db.get(
      `SELECT ?+count(*) pos FROM atlas_nodes n NOT INDEXED
      WHERE n.seq>=? AND n.seq<? AND ${where}`,
      [range.start, range.id, hit.seq, ...args],
    );
  }
  async function page(offset, limit) {
    const items = [];
    for (const { id, start, end } of ranges) {
      if (start >= offset + limit) break;
      if (end <= offset) continue;
      const skip = Math.max(0, offset - start);
      items.push(
        ...(await db.all(
          `SELECT n.seq,n.id,n.parent,0 trashed FROM atlas_nodes n NOT INDEXED
        WHERE n.seq BETWEEN ? AND ? AND ${where} ORDER BY n.seq LIMIT ? OFFSET ?`,
          [id, id + span - 1, ...args, limit - items.length, skip],
        )),
      );
    }
    return items;
  }
  // The system destinations form a contiguous prefix. Reuse the exact
  // same blocks in Files, translating positions only by matching system rows.
  async function files(builtins, target) {
    const { skip } = await db.get(
      `SELECT count(*) skip FROM atlas_nodes n WHERE n.seq<=? AND ${where}`,
      [builtins, ...args],
    );
    // Unanchored desktop pages read one extra match. Keep rank lookups
    // and clients that require an exact total on the complete scan.
    const { progress } = await scan(
      target === undefined ? Infinity : skip + target,
      target !== undefined,
    );
    if (progress) return { progress };
    return {
      total: total - skip,
      counting: done < last,
      dates: {
        page: (start, size) => page(start + skip, size),
        async rank(id) {
          const match = await rank(id);
          if (match && match.pos >= skip) return { pos: match.pos - skip };
        },
      },
    };
  }
  return { scan, rank, page, files };
}
module.exports = { indexFixedDates, extendCalendar, removeDates, datePages };
