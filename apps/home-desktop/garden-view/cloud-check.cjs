// A session can opt into metadata hints at its last approved cursor. Keep
// the timer out of Home's writer queue. It never opens or advances a review.
function cloudCheck(current, probe) {
  let record, active;
  function interrupt() {
    const old = active;
    active = undefined;
    old?.abort();
  }
  function forget() {
    interrupt();
    record = undefined;
  }
  function valid() {
    if (
      record &&
      (record.client !== current() ||
        record.client.closed ||
        record.identity !== record.client.identity)
    )
      forget();
    return !!record;
  }
  function reviewed(checkpoint, client) {
    const enabled = valid() && record.state !== 'off';
    forget();
    if (
      !client ||
      client !== current() ||
      client.closed ||
      (checkpoint.more && !enabled)
    )
      return;
    record = {
      client,
      identity: client.identity,
      cursor: checkpoint.cursor,
      more: checkpoint.more,
      state: enabled ? (checkpoint.more ? 'changed' : 'current') : 'off',
      checked: Date.now(),
    };
  }
  function set(enabled) {
    if (
      !valid() ||
      typeof enabled !== 'boolean' ||
      enabled !== (record.state === 'off')
    )
      return false;
    interrupt();
    if (record.more) forget();
    else record.state = enabled ? 'current' : 'off';
    return true;
  }
  async function poll() {
    if (
      active ||
      !valid() ||
      record.state === 'off' ||
      record.state === 'changed'
    )
      return false;
    const control = (active = new AbortController());
    const { client, cursor } = record;
    let next;
    try {
      next = (await probe(client, cursor, control.signal))
        ? 'changed'
        : 'current';
    } catch {
      next = 'unavailable';
    }
    if (control !== active) return false;
    active = undefined;
    if (!valid()) return true;
    const changed = next !== record.state;
    record.state = next;
    if (next !== 'unavailable') record.checked = Date.now();
    return changed;
  }
  return {
    interrupt,
    forget,
    reviewed,
    set,
    poll,
    summary: () =>
      valid() ? { state: record.state, checked: record.checked } : undefined,
  };
}
module.exports = { cloudCheck };
