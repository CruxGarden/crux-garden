// Resolve only the native composer's direct request. No path or identifier
// supplied by a client becomes a Files command. Never return the command to Qt.
const { editContext } = require('./edit-context.cjs');
const retry = {
  error: 'Files changed. Check the item in Library and try again.',
};
const ambiguous = {
  error: 'Several items match that title. Choose one directly in Library.',
};
const missing = { error: 'No exact match. Check the full title in Library.' };

function readable(label) {
  return (
    typeof label === 'string' &&
    label.length > 0 &&
    label.length <= 120 &&
    label.trim() === label &&
    !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u.test(label)
  );
}

const displayKey = (text) =>
  text.normalize('NFKC').replace(/\s+/gu, ' ').toUpperCase();

// Only expose an extra folder where title and immediate parent collide.
// Preserve the actual parent name for the owner's edit-context checks.
async function distinguish(atlas, hits, deleted = false) {
  const pairs = new Map();
  for (const hit of hits) {
    if (!readable(hit.title) || !readable(hit.folder)) return false;
    const key = JSON.stringify([displayKey(hit.title), displayKey(hit.folder)]);
    if (!pairs.has(key)) pairs.set(key, []);
    pairs.get(key).push(hit);
  }
  const labels = new Set();
  for (const group of pairs.values()) {
    if (group.length < 2) continue;
    for (const row of group) {
      const ancestor = await atlas.gyroAncestor(row, deleted);
      if (
        !readable(ancestor) ||
        [ancestor, row.folder].some((part) => displayKey(part).includes('›'))
      )
        return false;
      row.location = ancestor + ' › ' + row.folder;
    }
  }
  // A third, literal folder name could mimic the combined label.
  for (const row of hits) {
    const label = JSON.stringify([
      displayKey(row.title),
      displayKey(row.location ?? row.folder),
    ]);
    if (labels.has(label)) return false;
    labels.add(label);
  }
  return true;
}

async function exact(atlas, term, deleted = false, chosen) {
  const hits = await atlas.gyroExact(term, deleted);
  if (!hits)
    return { error: 'Atlas is still indexing titles. Try again shortly.' };
  if (!hits.length) return missing;
  if (hits.length > 6) return ambiguous;
  // Never offer a partial list, or use a previous choice to bypass visibility.
  // A trashed item's original parent must still be a live Files destination.
  for (const row of hits) {
    if (!(await atlas.visibleOriginal(deleted ? row.parent : row.id)))
      return hits.length === 1 ? missing : ambiguous;
  }
  if (hits.length > 1) {
    if (!(await distinguish(atlas, hits, deleted))) return ambiguous;
    const labels = new Set();
    const ids = new Set();
    for (const { id, folder, location } of hits) {
      // Keep the exact display text. Do not rely on casing, equivalent Unicode
      // forms or runs of whitespace to distinguish two parent labels on TV.
      const label = displayKey(location ?? folder);
      if (labels.has(label) || ids.has(id)) return ambiguous;
      labels.add(label);
      ids.add(id);
    }
    if (chosen === undefined)
      return {
        ...ambiguous,
        matches: hits.map(({ id, title, folder, location, garden }) => ({
          id,
          title,
          folder: location ?? folder,
          garden: !!garden,
        })),
      };
  }
  if (chosen !== undefined)
    return (
      hits.find(
        (hit) =>
          hits.length > 1 &&
          hit.id === chosen.id &&
          hit.title === chosen.title &&
          !!hit.garden === chosen.garden &&
          (hit.location ?? hit.folder) === chosen.folder,
      ) ?? retry
    );
  return hits[0];
}

async function batchPlan(
  { db, scope, root, shell, atlas },
  { operation, names, value },
) {
  const trash = operation === 'trash';
  if (
    !['move', 'duplicate', 'trash'].includes(operation) ||
    !Array.isArray(names) ||
    names.length < 2 ||
    names.length > 6 ||
    (trash ? value !== undefined : !readable(value))
  )
    return retry;

  // Resolve every title afresh. No saved disambiguation, partial list or
  // guessed destination can become part of a grouped command.
  const files = [];
  const ids = new Set();
  for (const name of names) {
    if (!readable(name)) return retry;
    // Files takes 114 UTF-16 units before adding " copy". Never propose a
    // truncated title or split a surrogate pair in a grouped copy.
    if (operation === 'duplicate' && name.length > 114)
      return {
        error:
          'To copy files together, use titles up to 114 characters so “ copy” fits.',
      };
    const row = await exact(atlas, name);
    if (row.error) return { error: row.error };
    if (row.garden || (files.length && row.parent !== files[0].parent))
      return { error: 'Choose files from the same folder.' };
    if (!shell.capabilities(row.id, false).modifiable)
      return { error: 'Home manages this item.' };
    if (!row.id || ids.has(row.id)) return retry;
    ids.add(row.id);
    files.push(row);
  }
  const { parent, folder } = files[0];
  let dest;
  if (!trash) {
    dest = await exact(atlas, value);
    if (dest.error) return { error: dest.error };
    if (
      !dest.id ||
      !dest.garden ||
      ids.has(dest.id) ||
      !shell.capabilities(dest.id, true).canCreate ||
      (operation === 'move' && dest.id === parent)
    )
      return { error: 'Choose a different writable folder.' };
  }

  // One bounded read of the selected identities and their ancestor chains.
  // Check live kinds and labels as well as IDs before projecting a review.
  const selected = dest ? [...files, dest] : files;
  const { raw } = await editContext(
    db,
    scope,
    root,
    selected.map(({ id }) => ({ id })),
  );
  if (raw.some((r) => ids.has(r.parent))) return retry;
  for (const row of selected) {
    const [current, ...extra] = raw.filter((r) => r.id === row.id);
    if (
      !current ||
      extra.length ||
      current.deleted ||
      current.kind !== (row.garden ? 'garden' : 'page') ||
      current.title !== row.title ||
      current.parent !== row.parent ||
      !raw.some(
        (r) =>
          r.id === row.parent &&
          r.kind === 'garden' &&
          !r.deleted &&
          r.title === row.folder,
      )
    )
      return retry;
  }
  return {
    review: {
      action: 'batch',
      operation,
      names: files.map((row) => row.title),
      folder,
      ...(dest && { value: dest.title, destinationParent: dest.folder }),
    },
    command: {
      op: 'batch',
      id: parent,
      value: { op: operation, ids: [...ids], ...(dest && { to: dest.id }) },
    },
  };
}

async function plan(
  { db, scope, root, shell, atlas, prefs },
  intent,
  picks = {},
) {
  const { action, name, value } = intent;
  if (action === 'batch')
    return batchPlan({ db, scope, root, shell, atlas }, intent);
  if (action === 'newNote' || action === 'newFolder') {
    const garden = action === 'newFolder';
    if (!shell.capabilities(root, true).canCreate) return retry;
    return {
      review: { ...intent, folder: 'Library' },
      command: {
        op: 'create',
        id: root,
        value: { title: name, garden, description: garden ? '' : value || '' },
      },
    };
  }
  const restore = action === 'restore';
  const row = await exact(atlas, name, restore, picks.source);
  if (row.error) return row.matches ? { ...row, role: 'source' } : row;
  if (!shell.capabilities(row.id, !!row.garden).modifiable)
    return { error: 'Home manages this item.' };
  const { raw } = await editContext(db, scope, root, [{ id: row.id }]);
  const [source, ...extra] = raw.filter((r) => r.id === row.id);
  if (
    !source ||
    extra.length ||
    source.title !== row.title ||
    source.parent !== row.parent ||
    !!source.deleted !== restore ||
    !raw.some(
      (r) => r.id === row.parent && !r.deleted && r.title === row.folder,
    )
  )
    return retry;
  const review = {
    action,
    name: row.title,
    folder: row.location ?? row.folder,
    garden: !!row.garden,
  };
  const command = { id: row.id };
  if (action === 'rename') {
    review.value = value;
    command.op = 'rename';
    command.value = { title: value };
  } else if (action === 'tag' || action === 'untag') {
    const tags = JSON.parse(source.meta || '{}').tags ?? [];
    // syncTags normalizes and deduplicates its input. Refuse an unexpected
    // stored shape rather than changing any other label during this edit.
    if (
      !Array.isArray(tags) ||
      tags.some(
        (label) =>
          typeof label !== 'string' || !/^[a-z0-9-]{1,50}$/.test(label),
      ) ||
      new Set(tags).size !== tags.length
    )
      return retry;
    const removing = action === 'untag';
    if (tags.includes(value) !== removing)
      return {
        error: removing
          ? 'This tag is not on the item.'
          : 'This tag is already on the item.',
      };
    review.value = value;
    command.op = 'syncTags';
    command.value = {
      labels: removing
        ? tags.filter((label) => label !== value)
        : [...tags, value],
    };
  } else if (action === 'editNote') {
    if (JSON.parse(source.meta || '{}').files?.file !== 'note.txt')
      return { error: 'Only Notes can be edited this way.' };
    review.value = value;
    command.op = 'edit';
    command.value = value;
    const head = await db.fileContentHead(row.id);
    return { review, command, parent: row.parent, head: head.revision };
  } else if (action === 'star' || action === 'unstar') {
    if (!!prefs[row.id]?.star === (action === 'star'))
      return { error: 'This favorite is already set that way.' };
    command.op = 'star';
  } else if (action === 'move' || action === 'duplicate') {
    const dest = await exact(atlas, value, false, picks.destination);
    if (dest.error)
      return dest.matches ? { ...dest, role: 'destination' } : dest;
    if (
      !dest.garden ||
      !shell.capabilities(dest.id, true).canCreate ||
      (action === 'move' && dest.id === row.parent) ||
      dest.id === row.id
    )
      return { error: 'Choose a different writable folder.' };
    const path = await editContext(db, scope, root, [{ id: dest.id }]);
    if (path.raw.some((x) => x.id === row.id))
      return { error: 'A folder cannot be moved into itself.' };
    review.value = dest.title;
    review.destinationParent = dest.location ?? dest.folder;
    command.op = action;
    command.value = dest.id;
    command.expectedParent = row.parent;
  } else if (action === 'trash' || restore) {
    command.op = 'trash';
  } else return retry;
  return { review, command, parent: row.parent };
}
module.exports = { exact, plan, distinguish };
