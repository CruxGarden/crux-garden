// One private, foreground-only rule per Home member. Resolving the source is
// the job of an explicitly approved OneDrive transfer. This module cannot
// connect to a provider, start a download, write a tag or choose a model.
const { randomUUID } = require('node:crypto');
const { digest } = require('./cloud-page.cjs');

function check(ok) {
  if (!ok) throw Error('Review the OneDrive source and model again.');
}

function importRule({ db, settings, scope, connection, allowed }) {
  const owner = digest(scope.homeId, scope.authorId);
  const key = 'files:onedrive-suggestions:1:' + owner;
  let rule, pin;
  const hash = (v) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
  const positive = (n) => Number.isSafeInteger(n) && n > 0;
  try {
    const data = JSON.parse(settings[key] || 'null');
    if (
      data &&
      hash(data.source) &&
      hash(data.model) &&
      typeof data.account === 'string' &&
      /^[A-F0-9]{8}$/.test(data.account) &&
      typeof data.revision === 'string' &&
      /^[a-f0-9-]{36}$/.test(data.revision) &&
      positive(data.after) &&
      Array.isArray(data.claims) &&
      data.claims.length <= 100 &&
      data.claims.every(
        (pair, i) =>
          Array.isArray(pair) &&
          pair.length === 2 &&
          positive(pair[0]) &&
          pair[0] > data.after &&
          (i === 0 || pair[0] < data.claims[i - 1][0]) &&
          positive(pair[1]) &&
          pair[1] < 2 ** 25,
      )
    )
      rule = data;
  } catch {
    // An unreadable preference grants no authority. Imports remain usable.
  }
  function reset() {
    pin?.control.abort();
    pin = undefined;
  }
  function verified(client, source) {
    reset();
    if (
      !client ||
      client !== connection?.client ||
      !hash(source) ||
      !(client.sessionSignal instanceof AbortSignal)
    )
      return;
    const control = new AbortController();
    pin = {
      client,
      source,
      control,
      signal: AbortSignal.any([control.signal, client.sessionSignal]),
      account: digest(owner, client.identity).slice(0, 8).toUpperCase(),
    };
  }
  function summary() {
    return rule && { account: rule.account, revision: rule.revision };
  }
  function matches(batch) {
    return (
      allowed() &&
      pin &&
      connection?.client === pin.client &&
      !pin.signal.aborted &&
      pin.source === batch.source
    );
  }
  function sample(batch, model) {
    if (rule || !matches(batch)) return;
    return { pin, model, token: randomUUID() };
  }
  async function save(batch, model, choice) {
    check(
      !rule && matches(batch) && pin === choice.pin && model === choice.model,
    );
    const { after } = await db.get(
      'SELECT max(sequence) AS after FROM files_transfer_receipts WHERE owner=?',
      [owner],
    );
    check(positive(after) && matches(batch));
    const next = {
      source: pin.source,
      account: pin.account,
      model,
      revision: randomUUID(),
      after,
      claims: [],
    };
    await db.putSetting(key, JSON.stringify(next));
    rule = next;
    return summary();
  }
  async function forget(revision) {
    check(rule && revision === rule.revision);
    reset();
    await db.putSetting(key, 'null');
    rule = undefined;
  }
  function valid(batch, model, grant) {
    return (
      rule &&
      matches(batch) &&
      rule.source === pin.source &&
      rule.account === pin.account &&
      rule.model === model &&
      grant.pin === pin &&
      grant.revision === rule.revision
    );
  }
  // Reserve before dispatch, even on cancellation or model failure. A
  // subsequent visit can always use explicit manual preview. 200 direct
  // children per OneDrive scan fit in 25 pages of eight. Retention follows
  // the owner's latest 100 receipts, including out-of-order reviews.
  async function claim(batch, model) {
    if (!rule || !batch.source || batch.page >= 25) return {};
    if (rule.source !== batch.source) return { manualReason: 'source' };
    if (!matches(batch) || rule.account !== pin.account)
      return { manualReason: 'reconnect' };
    if (rule.model !== model) return { manualReason: 'model' };
    const grant = { pin, revision: rule.revision };
    const { sequence } = await db.get(
      'SELECT sequence FROM files_transfer_receipts WHERE owner=? AND job=?',
      [owner, batch.job],
    );
    if (!positive(sequence) || sequence <= rule.after)
      return { manualReason: 'earlier' };
    const claims = new Map(rule.claims);
    const mask = claims.get(sequence) ?? 0;
    const bit = 1 << batch.page;
    if (mask & bit) return { manualReason: 'visited' };
    claims.set(sequence, mask | bit);
    const next = {
      ...rule,
      claims: [...claims].sort(([a], [b]) => b - a).slice(0, 100),
    };
    check(valid(batch, model, grant));
    await db.putSetting(key, JSON.stringify(next));
    rule = next;
    check(valid(batch, model, grant));
    // An unavailable original must not silently re-enable a page after
    // restore. Reserve held pages too, without dispatching any filename.
    if (batch.hold) return { manualReason: batch.hold };
    if (batch.pending.length === batch.manualCount)
      return batch.manualCount ? { manualReason: 'edited' } : {};
    return { grant };
  }
  return { reset, verified, summary, sample, save, forget, valid, claim };
}
module.exports = { importRule };
