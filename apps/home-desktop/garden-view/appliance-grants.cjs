// Only the local browser can create these leases. They are never serialized
// with a Files pairing or restored after reconnecting to Home Assistant.
const { randomUUID } = require('node:crypto');
const lifetime = 60 * 60 * 1000;
function applianceGrants({ now = Date.now } = {}) {
  const grants = new Map();
  function revoke(id) {
    const grant = grants.get(id);
    if (!grant) return;
    grants.delete(id);
    clearTimeout(grant.timer);
    grant.controller.abort();
  }
  function clear() {
    for (const id of grants.keys()) revoke(id);
  }
  function lookup(id) {
    const grant = grants.get(id);
    if (grant && now() >= grant.until) revoke(id);
    return grants.get(id);
  }
  function share(id, ids, session) {
    if (
      !Array.isArray(ids) ||
      ids.length > 16 ||
      new Set(ids).size !== ids.length ||
      !ids.every(
        (key) =>
          ['on', 'off'].includes(session?.lights.get(key)?.state) ||
          session?.thermostats.get(key)?.adjustable === true,
      )
    )
      throw Error();
    revoke(id);
    if (!ids.length) return;
    const selected = new Set(ids);
    const until = now() + lifetime;
    const grant = {
      selected,
      until,
      failed: new Set(),
      controller: new AbortController(),
      timer: setTimeout(() => revoke(id), lifetime).unref(),
      allowed: () => lookup(id) === grant,
      permits(packet) {
        if (!grant.allowed()) return false;
        switch (packet.op) {
          case 'reviewAppliance':
          case 'reviewTemperature':
          case 'status':
          case 'refresh':
          case 'retry':
            return true;
          case 'setLight':
          case 'temperature':
            return selected.has(packet.id);
          case 'evening':
            return (
              Array.isArray(packet.ids) &&
              packet.ids.every((key) => selected.has(key))
            );
          default:
            return false;
        }
      },
      // Never let a proposal from an earlier grant match a new connection.
      revision(value) {
        if (grant.version !== value) {
          grant.version = value;
          grant.review = randomUUID();
        }
        return grant.review;
      },
    };
    grants.set(id, grant);
  }
  function summary(id) {
    const grant = lookup(id);
    return grant
      ? { appliances: { ids: [...grant.selected], until: grant.until } }
      : {};
  }
  function forgetFailures(ids) {
    for (const grant of grants.values())
      for (const id of ids) grant.failed.delete(id);
  }
  return { share, lookup, revoke, clear, summary, forgetFailures };
}
module.exports = { applianceGrants };
