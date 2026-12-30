// Both desktop search boxes use the same, literal query grammar. Dates are
// local calendar days. Only the part after text: searches file contents.
const { mediaSuffixes } = require('./home-graph.cjs');
const advanced = (text) =>
  typeof text === 'string' &&
  /(?:^|\s)(?:type:|media:|year:|captured:|before:|after:|text:|#[a-z0-9-]+(?=\s))|\s#[a-z0-9-]+$/i.test(
    text.trim(),
  );

// Compare original timestamps directly. Read the current update time only
// for rows without an original timestamp, including notes edited since open.
// Resolve each midnight separately so a local day can have 23 or 25 hours.
const modified =
  "coalesce(n.modified,(SELECT unixepoch(updated, 'subsec')*1000 FROM cruxes WHERE id=n.id))";
const midnight = (day) => Date.parse(day + 'T00:00:00');

// The suffix includes the dot and one extra character beyond the
// 24-character grammar limit. A longer extension cannot match a prefix.
// Only original files in the authorized projection enter this index.
const fileSuffix = (column) =>
  `lower(substr(${column},length(rtrim(${column},'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-')),26))`;
const suffix = fileSuffix('title');
const quotePhrase = (s) => '"' + s.replaceAll('"', '""') + '"';
const originals = 'version=0 AND original=1';

function fileKind(value) {
  const kind = value.replace(/^\./, '');
  return /^[a-z0-9_-]{1,24}$/.test(kind) ? kind : undefined;
}

function filters(query, { countOnly = false } = {}) {
  const conditions = ['n.version=0'],
    args = [];
  // Every predicate must hold for every hit. Explain the whole page once,
  // using only field names, without returning scan text or matched values.
  const fields = new Set();
  let originals = false,
    titleFiles = false;
  let lower = -Infinity,
    upper = Infinity;
  let body;
  const split = query.match(/(?:^|\s)text:/);
  if (split) {
    body = query.slice(split.index + split[0].length).trim();
    fields.add('contents');
    query = query.slice(0, split.index);
    if (!body) return { hint: 'Enter words after text:' };
  }
  const title = [];
  let extension, missProbe;
  for (const part of query.split(/\s+/)) {
    if (!part) continue;
    if (part.startsWith('#')) {
      conditions.push('n.seq IN (SELECT seq FROM atlas_tags WHERE label=?)');
      args.push(part.slice(1));
      fields.add('tag');
    } else if (part.startsWith('media:')) {
      const suffixes = mediaSuffixes(part.slice(6));
      if (!suffixes) return { hint: 'Try media:photos, media:music, media:films or media:books' };
      fields.add('type');
      originals = true;
      conditions.push("n.original=1", fileSuffix('n.title') + ' IN (' + suffixes.map(() => '?').join(',') + ')');
      args.push(...suffixes);
    } else if (part.startsWith('type:')) {
      const kind = fileKind(part.slice(5));
      fields.add('type');
      const original = 'n.original=1';
      if (kind && kind !== 'folder' && kind !== 'note') originals = true;
      if (kind === 'folder') conditions.push('n.garden=1');
      else if (kind === 'note') conditions.push('n.note=1');
      else if (kind === 'file') conditions.push(original);
      else if (kind) {
        if (countOnly) {
          // Match the exact expression in atlas_suffix. The title hit
          // already gives us the sequence. Avoid fetching each full node.
          conditions.push(fileSuffix('n.title') + '=?', original);
          args.push('.' + kind);
        } else {
          conditions.push("n.title LIKE ? ESCAPE '!'", original);
          args.push('%.' + kind.replaceAll('_', '!_'));
        }
        extension = kind;
      } else return { hint: 'Try type:note, type:folder or type:pdf' };
    } else if (/^(year|captured):/.test(part)) {
      const key = part.slice(0, part.indexOf(':'));
      const year = part.slice(key.length + 1);
      if (!/^\d{4}$/.test(year))
        return { hint: `Use ${key}:YYYY, for example ${key}:1986` };
      const begin = midnight(year + '-01-01');
      const end = new Date(begin);
      end.setFullYear(Number(year) + 1, 0, 1);
      end.setHours(0, 0, 0, 0);
      if (key === 'captured') {
        // Only a recorded date qualifies. Never substitute the file date or
        // feed these bounds into the modification calendar.
        conditions.push('n.original=1 AND n.captured>=? AND n.captured<?');
        args.push(begin, end.getTime());
        fields.add('captured');
        continue;
      }
      // Historical years can reject newer items at the first comparison.
      // Keep the upper bound exclusive for fractional timestamps.
      conditions.push(`${modified}<? AND ${modified}>=?`);
      args.push(end.getTime(), begin);
      lower = Math.max(lower, begin);
      upper = Math.min(upper, end.getTime());
      fields.add('modified');
    } else if (/^(before|after):/.test(part)) {
      const date = part.slice(part.indexOf(':') + 1);
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0, 10) !== date
      )
        return { hint: 'Use a date like 2026-12-18' };
      const op = part.startsWith('before:') ? '<' : '>=';
      conditions.push(`${modified} ${op} ?`);
      const bound = midnight(date);
      args.push(bound);
      if (op === '<') upper = Math.min(upper, bound);
      else lower = Math.max(lower, bound);
      fields.add('modified');
    } else title.push(part);
  }
  if (title.length) {
    const phrase = title.join(' ');
    fields.add('title');
    const characters = Array.from(phrase);
    if (characters.length >= 3) {
      // Stream literal phrase matches in FTS row order. Only a filter that
      // requires original files can share the resulting positions with Files
      // without removing system nodes or Growth versions.
      titleFiles = originals && fields.size === 2;
      conditions.push(
        titleFiles
          ? 'atlas_names MATCH ?'
          : 'n.seq IN (SELECT rowid FROM atlas_names WHERE atlas_names MATCH ?)',
      );
      // Short extensions lack the three characters needed for FTS.
      const ending =
        titleFiles && extension?.length >= 2 ? '.' + extension : '';
      args.push(
        quotePhrase(phrase) + (ending ? ' AND ' + quotePhrase(ending) : ''),
      );
      if (
        ending &&
        !countOnly &&
        (characters.length > 3 || ending.length > 3)
      ) {
        // Both trigrams are necessary, never sufficient. Quoting each one
        // separately keeps punctuation and FTS operators literal.
        const tail = characters.slice(-3).join('');
        missProbe = quotePhrase(tail) + ' AND ' + quotePhrase(ending.slice(-3));
      }
    } else {
      conditions.push('instr(lower(n.title),?)>0');
      args.push(phrase);
    }
  }
  if (body)
    conditions.push(
      "(n.note=1 OR (n.original=1 AND json_extract(c.meta,'$.files.size')<=131072))",
    );
  if (conditions.length > 32) return { hint: 'Use fewer filters' };
  const matchFields = ['title', 'modified', 'captured', 'tag', 'type', 'contents'].filter(
    (field) => fields.has(field),
  );
  return {
    calendar:
      fields.size === 1 && fields.has('modified')
        ? { lower, upper }
        : undefined,
    where: conditions.join(' AND '),
    args,
    body,
    matchFields,
    missProbe,
    source: titleFiles
      ? 'atlas_names CROSS JOIN atlas_nodes n' +
        (countOnly
          ? ' INDEXED BY ' + (extension ? 'atlas_suffix' : 'atlas_original_seq')
          : '') +
        ' ON n.seq=atlas_names.rowid'
      : fields.has('captured')
        ? 'atlas_nodes n INDEXED BY atlas_capture'
        : 'atlas_nodes n',
    seq: titleFiles ? 'atlas_names.rowid' : 'n.seq',
    titleFiles,
    extension,
  };
}

// A rare extension can turn even an extremely common title into a handful
// of point lookups. Bound the index probe and keep matches in SQLite. The
// title, role, literal suffix and any scope still apply to every candidate.
async function indexedFilters(db, query, options) {
  const plan = filters(query, options);
  if (!plan.titleFiles || !plan.extension) return plan;
  const probe = `SELECT seq FROM atlas_nodes INDEXED BY atlas_suffix
    WHERE ${originals} AND ${suffix}=?`;
  const ext = '.' + plan.extension;
  const { n, lo, hi } = await db.get(
    `SELECT count(*) n,min(seq) lo,max(seq) hi FROM (${probe} LIMIT 65)`,
    [ext],
  );
  if (n > 64) return plan;
  plan.rare = true;
  if (!n) {
    plan.where += ' AND 0';
  } else if (hi - lo < 16384) {
    // One FTS seek for a group of files imported together. Repeating
    // a trigram lookup for each adjacent row can cost more than a scan.
    plan.where +=
      ' AND atlas_names.rowid BETWEEN CAST(? AS INTEGER) AND CAST(? AS INTEGER)';
    plan.args.push(lo, hi);
  } else {
    plan.source = `(${probe}) few CROSS JOIN atlas_names ON atlas_names.rowid=few.seq
      CROSS JOIN atlas_nodes n ON n.seq=few.seq`;
    plan.args.unshift(ext);
    plan.seq = 'few.seq';
  }
  return plan;
}

// Only select from fixed internal names. A second pane shares verified
// text and the memory budget, but must never restart the other pane's scan.
function searchTables(secondPane) {
  return secondPane === true
    ? { results: 'atlas_hits_second', candidates: 'library_candidates_second' }
    : { results: 'atlas_hits', candidates: 'library_candidates' };
}

function contentSearch(db, manifest) {
  // Derived text lives only for this owner session. Join through the
  // authorized projection and current immutable head on every new search.
  let cacheBytes = 0;
  const cacheLimit = 32 * 1024 * 1024;
  async function begin(query, scoped = false, secondPane = false) {
    const { results, candidates } = searchTables(secondPane);
    const { where, args, body, hint, matchFields, source, seq } =
      await indexedFilters(db, query);
    if (hint) return { hint, total: 0 };
    // Restrict candidates before inspecting any content or reporting progress.
    const scope = scoped ? ' AND n.parent IN temp.atlas_folders' : '';
    const content = body ? ' JOIN cruxes c ON c.id=n.id' : '';
    const from = `FROM ${source}${content} WHERE ${where}${scope}`;
    if (!body) {
      const result = await db.run(
        `INSERT INTO temp.${results}(seq) SELECT n.seq ` +
          from +
          ` ORDER BY ${seq}`,
        args,
      );
      return { total: result.changes, matchFields };
    }
    await db.run(
      'CREATE TEMP TABLE IF NOT EXISTS library_text(id TEXT PRIMARY KEY,root TEXT,body TEXT)',
    );
    await db.run(`DROP TABLE IF EXISTS temp.${candidates}`);
    await db.run(`CREATE TEMP TABLE ${candidates}(seq INTEGER PRIMARY KEY)`);
    const { changes } = await db.run(
      `INSERT INTO temp.${candidates} SELECT n.seq ` + from,
      args,
    );
    // Cache reads are matched in SQLite. Do not send file bodies to the UI.
    await db.run(
      `INSERT INTO temp.${results}(seq)
      SELECT a.seq FROM temp.${candidates} a JOIN atlas_nodes n ON n.seq=a.seq
      JOIN file_content_heads f ON f.crux_id=n.id JOIN temp.library_text t ON t.id=n.id AND t.root=f.root
      WHERE instr(t.body,?)>0`,
      [body],
    );
    await db.run(`DELETE FROM temp.${candidates} WHERE seq IN (
      SELECT n.seq FROM temp.library_text t JOIN file_content_heads f ON f.crux_id=t.id AND f.root=t.root
      JOIN atlas_nodes n ON n.id=t.id)`);
    const { remaining } = await db.get(
      `SELECT count(*) remaining FROM temp.${candidates}`,
    );
    return {
      body,
      matchFields,
      amount: changes,
      done: changes - remaining,
      last: 0,
      skipped: 0,
    };
  }
  async function step(scan, secondPane = false) {
    const { results, candidates } = searchTables(secondPane);
    if (!scan.body) return scan;
    const until = performance.now() + 65;
    const cached = [],
      hits = [];
    while (scan.done < scan.amount && performance.now() < until) {
      const batch = await db.all(
        `SELECT n.id,n.seq,n.note,f.root
        FROM temp.${candidates} a CROSS JOIN atlas_nodes n ON n.seq=a.seq LEFT JOIN file_content_heads f ON f.crux_id=n.id
        WHERE a.seq>? ORDER BY a.seq LIMIT 256`,
        [scan.last],
      );
      if (!batch.length) throw Error('Search index changed.');
      for (const r of batch) {
        scan.last = r.seq;
        scan.done++;
        try {
          // Batch the current roots with their authorized IDs, then use the
          // runtime's verified manifest reader without a transaction per file.
          const content =
            r.root &&
            (await manifest.readFile(r.root, r.note ? 'note.txt' : 'original'));
          if (!content || content.bytes.length > 131072) {
            scan.skipped++;
            continue;
          }
          const bytes = Buffer.from(content.bytes);
          const text = bytes.includes(0)
            ? ''
            : new TextDecoder('utf-8', { fatal: true })
                .decode(bytes)
                .toLowerCase();
          if (text.includes(scan.body)) hits.push(r.seq);
          const size = Buffer.byteLength(text) + 128;
          if (cacheBytes + size <= cacheLimit) {
            cacheBytes += size;
            cached.push([r.id, r.root, text]);
          }
        } catch {
          scan.skipped++;
        }
        if (performance.now() >= until) break;
      }
    }
    if (cached.length)
      await db.run(
        'INSERT OR REPLACE INTO temp.library_text SELECT value->>0,value->>1,value->>2 FROM json_each(?)',
        [cached],
      );
    if (hits.length)
      await db.run(
        `INSERT INTO temp.${results}(seq) SELECT value FROM json_each(?)`,
        [hits],
      );
    if (scan.done < scan.amount)
      return { total: 0, progress: { done: scan.done, total: scan.amount } };
    // Keep a stable order across warm and cold searches.
    await db.run(`DELETE FROM temp.${candidates}`);
    await db.run(
      `INSERT INTO temp.${candidates} SELECT seq FROM temp.${results}`,
    );
    await db.run(`DELETE FROM temp.${results}`);
    const { changes } = await db.run(
      `INSERT INTO temp.${results}(seq) SELECT seq FROM temp.${candidates} ORDER BY seq`,
    );
    await db.run(`DROP TABLE temp.${candidates}`);
    return {
      total: changes,
      skipped: scan.skipped,
      matchFields: scan.matchFields,
    };
  }
  async function forget() {
    for (const pane of [false, true]) {
      const { results, candidates } = searchTables(pane);
      await db.run('DROP TABLE IF EXISTS temp.' + results);
      await db.run('DROP TABLE IF EXISTS temp.' + candidates);
    }
    await db.run('DROP TABLE IF EXISTS temp.library_text');
    cacheBytes = 0;
  }
  return { begin, step, forget };
}
module.exports = {
  indexedFilters,
  originals,
  suffix,
  advanced,
  fileKind,
  contentSearch,
  filters,
  searchTables,
};
