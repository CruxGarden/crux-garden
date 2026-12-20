// Resolve only the native composer's direct request. No path or identifier
// supplied by a client becomes a Files command. Never return the command to Qt.
const { editContext } = require('./edit-context.cjs');
const retry = {
  error: 'Files changed. Check the item in Files and try again.',
};
async function exact(atlas, term, deleted = false) {
  const hits = await atlas.gyroExact(term, deleted);
  if (!hits)
    return { error: 'Atlas is still indexing titles. Try again shortly.' };
  if (hits.length > 1)
    return {
      error: 'Several items match that title. Choose one directly in Files.',
    };
  const row = hits[0];
  if (!row || !(await atlas.visibleOriginal(deleted ? row.parent : row.id)))
    return { error: 'No exact match. Check the full title in Files.' };
  return row;
}

async function plan({ db, scope, root, shell, atlas, prefs }, intent) {
  const { action, name, value } = intent;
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
  const row = await exact(atlas, name, restore);
  if (row.error) return row;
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
    folder: row.folder,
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
    return { review, command, head: head.revision };
  } else if (action === 'star' || action === 'unstar') {
    if (!!prefs[row.id]?.star === (action === 'star'))
      return { error: 'This favorite is already set that way.' };
    command.op = 'star';
  } else if (action === 'move' || action === 'duplicate') {
    const dest = await exact(atlas, value);
    if (dest.error) return dest;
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
    review.destinationParent = dest.folder;
    command.op = action;
    command.value = dest.id;
    command.expectedParent = row.parent;
  } else if (action === 'trash' || restore) {
    command.op = 'trash';
  } else return retry;
  return { review, command };
}
module.exports = { exact, plan };
