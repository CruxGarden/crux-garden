// Experimental read projection for a single, serialized desktop owner.
// Supply the authenticated transport identity separately from untrusted input.
// The host supplies both roots from current permissions, never from a message.
function allowed(rows, grant) {
  if (!grant?.device || !grant.member) return new Set();
  const indices = new Set();
  rows.forEach((row, i) => {
    let member = false,
      device = false;
    for (let j = i, steps = 0; j !== -1; j = rows[j].parent) {
      if (!rows[j] || rows[j].trashed || ++steps > rows.length) return;
      member ||= rows[j].id === grant.member;
      device ||= rows[j].id === grant.device;
    }
    if (member && device) indices.add(i);
  });
  return indices;
}
function reader(owner, grantFor) {
  return async function browse(peer, request) {
    if (!peer || !['list', 'read'].includes(request?.op)) return null;
    const { rows, revision } = await owner.request({ op: 'read' });
    const visible = allowed(rows, grantFor(peer));
    if (!visible.size) return null;
    if (request.op === 'list') {
      return Array.from(visible, (i) => {
        const row = rows[i];
        return {
          id: row.id,
          title: row.title,
          parent: visible.has(row.parent) ? rows[row.parent].id : null,
          links: row.uses.filter((n) => visible.has(n)).map((n) => rows[n].id),
        };
      });
    }
    const i = rows.findIndex((r) => r.id === request.id);
    if (!visible.has(i) || !rows[i].file) return null;
    const id = rows[i].id;
    const result = await owner.request({ op: 'preview', id, revision });
    if (result.error || result.focus !== id || typeof result.text !== 'string')
      return null;
    const current = await owner.request({ op: 'read' });
    if (
      current.revision !== revision ||
      current.rows[i]?.id !== id ||
      !allowed(current.rows, grantFor(peer)).has(i)
    )
      return null;
    return result.text;
  };
}
module.exports = { reader };
