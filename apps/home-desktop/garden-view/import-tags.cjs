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
  const source =
    report.origin?.provider === 'onedrive' ? report.origin.source : undefined;
  // Keep the model-eligible prefix in the same order through preview,
  // Apply and Skip. Never dispatch a filtered list against an unfiltered
  // decision queue. An unverifiable member holds the entire page.
  let hold = report.receipt.conflicts === 0 ? undefined : 'conflict';
  const manual = [];
  let verified = 0;
  const pending = [],
    applied = [];
  for (const { id, fingerprint } of report.candidates) {
    if (!(await atlas.visibleOriginal(id))) continue;
    const { row, stamp: version } = await snapshot(db, scope, root, id);
    const meta = JSON.parse(row.meta);
    const { files, tags = [], importTags } = meta;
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
    if (source) {
      const incoming = files.incoming;
      if (
        incoming?.source !== source ||
        incoming.local !== id ||
        incoming.parent !== row.parent ||
        incoming.title !== row.title ||
        incoming.representation !== 'original'
      )
        continue;
      // Even an empty tags field records an explicit manual edit.
      if (!Object.hasOwn(meta, 'importTags')) {
        const edited =
          Object.hasOwn(incoming, 'previous') || Object.hasOwn(meta, 'tags');
        (edited ? manual : pending).push(item);
      } else if (
        !importTags ||
        (importTags.done !== true && importTags.batch !== stamp)
      ) {
        continue;
      }
    } else if (!importTags) pending.push(item);
    verified++;
    if (
      importTags &&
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
  if (verified !== report.candidates.length) hold = 'unavailable';
  pending.push(...manual);
  applied.sort((a, b) => a.order - b.order);
  return {
    pending,
    applied,
    page,
    pages: report.pages,
    job: report.job,
    source,
    hold,
    manualCount: manual.length,
  };
}

// Store the decision and tag list in the SAME Crux metadata write. A lost
// acknowledgement or restart cannot trigger another pass over this item.
async function commit(db, batch, stamp, action, draft, allowed, tagGraph) {
  if (action === 'undoPage') {
    // One local API transaction. Never call a queued runtime method while
    // inside execute. A failure on any member rolls the whole page back.
    const items = batch.applied;
    const changes = new Map();
    for (const item of items) {
      const tags = item.tags.filter((tag) => !item.added.includes(tag));
      changes.set(item.id, { tags, apply: await tagGraph.plan(item.id, tags) });
    }
    await db.execute(async ({ crux, fileContent, dimension }) => {
      for (const item of items) {
        check(allowed());
        await fileContent.assertWorkspaceWritable(item.id);
        const { meta } = await crux.findById(item.id);
        check(
          meta.importTags?.batch === stamp &&
            meta.importTags.order === item.order &&
            digest(meta.tags, meta.importTags.added) ===
              digest(item.tags, item.added),
        );
        const { tags, apply } = changes.get(item.id);
        await crux.update(item.id, {
          meta: {
            ...meta,
            tags,
            importTags: { done: true },
          },
        });
        await apply(dimension);
      }
      check(allowed());
    });
    batch.applied = [];
    return items.map(({ id }) => id);
  }
  if (action === 'undo') {
    const item = batch.applied.pop();
    check(item);
    await tagGraph.update(
      item.id,
      {
        tags: item.tags.filter((label) => !item.added.includes(label)),
        importTags: { done: true },
      },
      allowed,
    );
    return [item.id];
  }
  const item = batch.pending.shift();
  check(item);
  if (action === 'skip') {
    await db.mergeCruxMeta(item.id, { importTags: { done: true } });
  } else {
    check(action === 'apply' && draft.labels.length);
    const tags = [...item.tags, ...draft.labels];
    const order = (batch.applied.at(-1)?.order ?? 0) + 1;
    await tagGraph.update(
      item.id,
      {
        tags,
        importTags: {
          batch: stamp,
          order,
          added: draft.labels,
          after: digest(tags),
        },
      },
      allowed,
    );
    batch.applied.push({ ...item, tags, added: draft.labels, order });
  }
  return [item.id];
}

// The native user sees the exact next filename before allowing inference.
// A later decision may never silently shift to another file in the batch.
function status(
  { pending, applied, revision, page, pages },
  stamp,
  manualReason,
) {
  const next = pending[0],
    last = applied.at(-1);
  // Page consent must never be interchangeable with a single-file choice.
  const batchToken = pending.length > 1 && randomUUID();
  const nextToken = next && randomUUID(),
    undoToken = last && randomUUID(),
    undoPageToken = applied.length > 1 && randomUUID();
  return {
    draft: {
      page,
      stamp,
      revision,
      batchToken,
      scope: pending.map(({ id, version }) => ({ id, version })),
      nextToken,
      nextId: next?.id,
      nextVersion: next?.version,
      undoToken,
      undoId: last?.id,
      undoPageToken,
      undoScope: undoPageToken && digest(applied),
    },
    organization: {
      ...(manualReason ? { manualReason } : {}),
      page,
      pages,
      remaining: pending.length,
      applied: applied.length,
      canUndo: !!last,
      ...(batchToken
        ? { batchToken, filenames: pending.map((item) => item.title) }
        : {}),
      ...(last ? { undoToken, undoTitle: last.title } : {}),
      ...(undoPageToken
        ? {
            undoPageToken,
            undoItems: applied.map(({ title, added }) => ({
              title,
              labels: added,
            })),
          }
        : {}),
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
  if (action === 'undoPage') {
    check(
      token === prior.undoPageToken &&
        batch.applied.length > 1 &&
        digest(batch.applied) === prior.undoScope,
    );
    return;
  }
  if (action === 'undo') {
    check(
      token === prior.undoToken && prior.undoId === batch.applied.at(-1)?.id,
    );
    return;
  }
  const next = batch.pending[0];
  check(next && next.id === prior.nextId && next.version === prior.nextVersion);
  if (action === 'previewPage') {
    check(
      token === prior.batchToken &&
        batch.pending.length === prior.scope.length &&
        batch.pending.every(
          ({ id, version }, i) =>
            id === prior.scope[i].id && version === prior.scope[i].version,
        ),
    );
  } else if (action === 'preview') check(token === prior.nextToken);
  else if (action === 'skip')
    check(token === prior.nextToken || token === prior.token);
  else if (action === 'saveRule') check(token === prior.choice?.token);
  else check(action === 'apply' && token === prior.token);
  if (prior.rest?.length)
    check(
      prior.rest.every(
        ({ id, version }, i) =>
          batch.pending[i + 1]?.id === id &&
          batch.pending[i + 1].version === version,
      ),
    );
}

// Only the next decision leaves the owner. A remaining suggestion can be
// shown only as the same queue advances through a confirmed Apply or Skip.
function offer(batch, stamp, queue, grant) {
  const [current, ...rest] = queue;
  const item = batch.pending[0];
  check(item && current.id === item.id && current.version === item.version);
  const token = randomUUID();
  return {
    draft: {
      page: batch.page,
      stamp,
      token,
      nextId: item.id,
      nextVersion: item.version,
      revision: batch.revision,
      labels: current.labels,
      grant,
      ruleScope: grant && digest(batch.pending, batch.manualCount),
      rest,
    },
    organization: {
      page: batch.page,
      pages: batch.pages,
      remaining: batch.pending.length,
      applied: batch.applied.length,
      canUndo: false,
      title: item.title,
      ...(grant ? { byRule: true, manualCount: batch.manualCount } : {}),
      labels: current.labels,
      token,
    },
  };
}

// All owner reads/writes are serialized. Release the queue during inference
// and repeat the checks before showing anything or accepting a decision.
async function organize(
  packet,
  { serial, owner, prior, propose, beginWrite, localModel },
) {
  const model = digest(localModel.provider, localModel.model);
  const rule = owner.rule;
  const { action, stamp } = packet;
  check(packet.confirm === true && typeof stamp === 'string');
  if (action === 'status')
    return serial(async () => status(await owner.inspect(packet), stamp));
  if (
    action === 'preview' ||
    action === 'previewPage' ||
    action === 'openPage'
  ) {
    let approved = prior,
      manualReason,
      grant;
    const inspectApproved = (initial = false) =>
      serial(async () => {
        const batch = await owner.inspect(packet);
        if (action === 'openPage') {
          if (initial) {
            ({ grant, manualReason } = await rule.claim(batch, model));
            if (!grant) return batch;
            approved = {
              revision: batch.revision,
              scope: digest(batch.pending, batch.manualCount),
            };
          }
          check(
            rule.valid(batch, model, grant) &&
              batch.revision === approved.revision &&
              !batch.hold &&
              digest(batch.pending, batch.manualCount) === approved.scope,
          );
        } else authorize(batch, approved, packet);
        return batch;
      });
    let batch = await inspectApproved(true);
    if (action === 'openPage' && !grant)
      return status(batch, stamp, manualReason);
    const count =
      action === 'preview'
        ? 1
        : batch.pending.length - (grant ? batch.manualCount : 0);
    const queue = [];
    for (let index = 0; index < count; index++) {
      const { id, version, title, tags } = batch.pending[index];
      const labels = (await propose(title, grant?.pin.signal)).filter(
        (tag) => !tags.includes(tag),
      );
      queue.push({ id, version, labels });
      // Re-check before sending the next name, even on the same page.
      batch = await inspectApproved();
    }
    const result = offer(batch, stamp, queue, grant);
    const choice = !grant && rule.sample(batch, model);
    if (choice) {
      result.draft.choice = choice;
      Object.assign(result.organization, {
        ruleAccount: choice.pin.account,
        ruleModel: localModel.model,
        ruleProvider: localModel.provider,
        ruleToken: choice.token,
      });
    }
    return result;
  }
  return serial(async () => {
    const batch = await owner.inspect(packet);
    authorize(batch, prior, packet);
    if (prior.grant)
      check(
        !batch.hold &&
          rule.valid(batch, model, prior.grant) &&
          prior.ruleScope === digest(batch.pending, batch.manualCount),
      );
    beginWrite();
    if (action === 'saveRule') {
      const savedRule = await rule.save(batch, model, prior.choice);
      const result = offer(batch, stamp, [
        { id: prior.nextId, version: prior.nextVersion, labels: prior.labels },
        ...prior.rest,
      ]);
      result.organization.savedRule = savedRule;
      return result;
    }
    const revision = await owner.commit(batch, stamp, action, prior);
    batch.revision = revision;
    // Apply changed the saved tags and version. Bind a new page undo to
    // the committed originals rather than the pre-write preview.
    const refresh =
      action === 'apply' && !prior.rest?.length && batch.applied.length > 1;
    const current = refresh ? await owner.inspect(packet) : batch;
    // A session can expire during an already approved write. Acknowledge
    // it, but never surface another proposal using the expired grant.
    const expired = prior.grant && !rule.valid(current, model, prior.grant);
    const result =
      prior.rest?.length && !expired
        ? offer(current, stamp, prior.rest, prior.grant)
        : status(
            current,
            stamp,
            expired
              ? 'reconnect'
              : prior.grant && current.manualCount
                ? 'edited'
                : undefined,
          );
    return { ...result, revision };
  });
}
module.exports = { inspect, commit, organize };
