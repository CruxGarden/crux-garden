const assert = require('node:assert/strict');
const { setImmediate } = require('node:timers/promises');
const { createHash } = require('node:crypto');

// An intact object pack can hide a missing or misdirected content head.
// Follow the same manifest as the reader for each generated original.
async function verifyOriginal(db, store, row, source) {
  // As in the importer's replay loop, return to Node between files. A
  // promise-only loop can retain native allocations across the entire run.
  await setImmediate();
  const hash = createHash('sha256').update(source).digest('hex');
  assert.equal(JSON.parse(row.meta).files.sha256, hash);
  const expected = await db.fileContentHead(row.id);
  assert.ok(expected, 'Missing original head for ' + row.title);
  const original = await db.readFileContent(
    { cruxId: row.id, expected, path: 'original' },
    store,
  );
  assert.equal(
    original?.entry?.fingerprint,
    hash,
    'Wrong original for ' + row.title,
  );
  assert.equal(original.entry.size, source.length);
  assert.ok(source.equals(original.bytes));
}

module.exports = { verifyOriginal };
