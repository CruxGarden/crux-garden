// A verified transfer is the allowlist. Only the owner reads its private
// bindings. The model never receives a path, receipt, ID, label or bytes.
const { digest } = require('./cloud-page.cjs');
const { history } = require('./migrate.cjs');
const { snapshot } = require('./incoming.cjs');
const { randomUUID } = require('node:crypto');

function check(ok) {
  if (!ok) throw Error('Reopen transfer history and check access.');
}

// Recompute one page from live membership and content heads.
// Never search by name or scan the library to reconstruct a lost receipt.
async function inspect(
  { db, scope, root, store, atlas },
  { index, stamp, page = 0 },
) {
  const report = await history(db, scope, index, true, page);
  check(report.stamp === stamp && report.candidates.length);
  const pending = [],
    applied = [];
  for (const { id, fingerprint } of report.candidates) {
    if (!(await atlas.visibleOriginal(id))) continue;
    const { row, stamp: version } = await snapshot(db, scope, root, id);
    const { files, tags = [], importTags } = JSON.parse(row.meta);
    if (
      files?.job !== report.job ||
      files.file !== 'original' ||
      digest(row.title, row.parent, files.sha256) !== fingerprint ||
      !Array.isArray(tags)
    )
      continue;
    // Check the current original reference without reading its contents.
    const { entry } = await db.lookupFileContent(
      {
        cruxId: id,
        path: 'original',
        expected: { root: row.root, revision: row.revision },
      },
      store,
    );
    if (entry?.fingerprint !== files.sha256) continue;
    const item = { id, version, title: row.title, tags };
    if (!importTags) pending.push(item);
    else if (
      importTags.batch === stamp &&
      importTags.after === digest(tags) &&
      Array.isArray(importTags.added) &&
      importTags.added.length &&
      importTags.added.every((tag) => tags.includes(tag))
    ) {
      applied.push({
        ...item,
        added: importTags.added,
        order: importTags.order,
      });
    }
  }
  applied.sort((a, b) => a.order - b.order);
  return { pending, applied, page, pages: report.pages };
}

// Store the decision and tag list in the SAME Crux metadata write. A lost
// acknowledgement or restart cannot trigger another pass over this item.
async function commit(db, batch, stamp, action, draft) {
  if (action === 'undo') {
    const item = batch.applied.pop();
    check(item);
    await db.mergeCruxMeta(item.id, {
      tags: item.tags.filter((label) => !item.added.includes(label)),
      importTags: { done: true },
    });
    return item.id;
  }
  const item = batch.pending.shift();
  check(item);
  if (action === 'skip') {
    await db.mergeCruxMeta(item.id, { importTags: { done: true } });
  } else {
    check(action === 'apply' && draft.labels.length);
    const tags = [...item.tags, ...draft.labels];
    const order = (batch.applied.at(-1)?.order ?? 0) + 1;
    await db.mergeCruxMeta(item.id, {
      tags,
      importTags: {
        batch: stamp,
        order,
        added: draft.labels,
        after: digest(tags),
      },
    });
    batch.applied.push({ ...item, order });
  }
  return item.id;
}

// The native user sees the exact next filename before allowing inference.
// A later decision may never silently shift to another file in the batch.
function status({ pending, applied, revision, page, pages }, stamp) {
  const next = pending[0],
    last = applied.at(-1);
  const nextToken = next && randomUUID(),
    undoToken = last && randomUUID();
  return {
    draft: {
      page,
      stamp,
      revision,
      nextToken,
      nextId: next?.id,
      nextVersion: next?.version,
      undoToken,
      undoId: last?.id,
    },
    organization: {
      page,
      pages,
      remaining: pending.length,
      applied: applied.length,
      canUndo: !!last,
      ...(last ? { undoToken, undoTitle: last.title } : {}),
      ...(next ? { nextToken, nextTitle: next.title } : {}),
    },
  };
}

function authorize(batch, prior, { stamp, token, action }) {
  check(
    prior &&
      stamp === prior.stamp &&
      batch.page === prior.page &&
      batch.revision === prior.revision &&
      typeof token === 'string',
  );
  if (action === 'undo') {
    check(
      token === prior.undoToken && prior.undoId === batch.applied.at(-1)?.id,
    );
    return;
  }
  const next = batch.pending[0];
  check(next && next.id === prior.nextId && next.version === prior.nextVersion);
  if (action === 'preview') check(token === prior.nextToken);
  else if (action === 'skip')
    check(token === prior.nextToken || token === prior.token);
  else check(action === 'apply' && token === prior.token);
  return next;
}

// All owner reads/writes are serialized. Release the queue during inference
// and repeat the checks before showing anything or accepting a decision.
async function organize(packet, { serial, owner, prior, propose, beginWrite }) {
  const { action, stamp } = packet;
  check(packet.confirm === true && typeof stamp === 'string');
  if (action === 'status')
    return serial(async () => status(await owner.inspect(packet), stamp));
  if (action === 'preview') {
    const item = await serial(async () =>
      authorize(await owner.inspect(packet), prior, packet),
    );
    const labels = (await propose(item.title)).filter(
      (tag) => !item.tags.includes(tag),
    );
    return serial(async () => {
      const batch = await owner.inspect(packet);
      authorize(batch, prior, packet);
      const token = randomUUID();
      return {
        draft: {
          page: batch.page,
          stamp,
          token,
          nextId: item.id,
          nextVersion: item.version,
          revision: batch.revision,
          labels,
        },
        organization: {
          page: batch.page,
          pages: batch.pages,
          remaining: batch.pending.length,
          applied: batch.applied.length,
          canUndo: false,
          title: item.title,
          labels,
          token,
        },
      };
    });
  }
  return serial(async () => {
    const batch = await owner.inspect(packet);
    authorize(batch, prior, packet);
    beginWrite();
    const revision = await owner.commit(batch, stamp, action, prior);
    return { ...status({ ...batch, revision }, stamp), revision };
  });
}
module.exports = { inspect, commit, organize };
