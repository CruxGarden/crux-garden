// Foreground source reviews are independent of transfers and timer hints.
// Never store provider errors, names, paths or credentials here.
const { digest } = require('./cloud-page.cjs');
const limit = 16;
const timestamp = (n) =>
  Number.isSafeInteger(n) && n > 0 && n <= 8640000000000000;

function sourceReviews(db, scope, settings) {
  const key = 'files:source-reviews:1:' + digest(scope.homeId, scope.authorId);
  const id = (provider, identity) => digest(key, provider, identity);
  let history = [];
  // No operation survives a restart. A marker without a final outcome
  // means the review could not be confirmed, even if a draft was written.
  try {
    const saved = JSON.parse(settings[key] || '[]');
    history = saved
      .slice(0, limit)
      .filter(
        (row) =>
          /^[a-f0-9]{64}$/.test(row?.key) &&
          timestamp(row.attempted) &&
          (!row.success || timestamp(row.success)) &&
          ['started', 'failed', 'complete'].includes(row.outcome),
      )
      .map((row) => ({
        key: row.key,
        attempted: row.attempted,
        success: row.success || null,
        outcome: row.outcome,
      }));
  } catch {
    /* A malformed diagnostic must not prevent opening Files. */
  }
  let running;
  async function begin(provider, identity) {
    if (!identity) return;
    const selected = id(provider, identity);
    const before = history.find((row) => row.key === selected);
    const row = {
      key: selected,
      attempted: Date.now(),
      success: before?.success ?? null,
      outcome: 'started',
    };
    history = [row, ...history.filter((r) => r.key !== selected)].slice(
      0,
      limit,
    );
    running = row;
    // The status is advisory. Never strand a valid review or hide a
    // provider failure just because the status itself could not be saved.
    await db.putSetting(key, JSON.stringify(history)).catch(() => {});
    return async (complete) => {
      running = undefined;
      row.outcome = complete ? 'complete' : 'failed';
      if (complete) row.success = Date.now();
      await db.putSetting(key, JSON.stringify(history)).catch(() => {
        row.unsaved = true;
      });
    };
  }
  function summary(identities) {
    const result = [];
    for (const [provider, identity] of Object.entries(identities)) {
      if (!identity) continue;
      const selected = id(provider, identity);
      const row = history.find((r) => r.key === selected);
      if (!row) continue;
      result.push({
        provider,
        attempted: row.attempted,
        success: row.success,
        outcome:
          row === running
            ? 'checking'
            : row.outcome === 'started'
              ? 'interrupted'
              : row.outcome,
        unsaved: !!row.unsaved,
      });
    }
    return result;
  }
  return { begin, summary };
}
module.exports = { sourceReviews };
