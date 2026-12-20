// Private, connection-local expectations for each side of a Files edit.
// A title is never an identity. Undo for a copy must target just the new IDs,
// even when the destination already contains an identically named copy.
const { createHash } = require('node:crypto');
const digest = (text) => createHash('sha256').update(text).digest('hex');

function receipt({ review, command, parent }, inverse) {
  const batch = review.action === 'batch';
  const action = batch ? review.operation : review.action;
  const copy = action === 'duplicate';
  const create = command.op === 'create';
  const names = batch ? review.names : [review.name];
  const ids =
    copy || create
      ? inverse.map((item) => item.id)
      : batch
        ? command.value.ids
        : [command.id];
  const from = batch || create ? command.id : parent;
  const to =
    copy || action === 'move'
      ? batch
        ? command.value.to
        : command.value
      : from;
  const after = {
    ids,
    names: copy
      ? names.map((name) => name.slice(0, 114) + ' copy')
      : action === 'rename'
        ? [review.value]
        : names,
    parent: to,
    garden: action === 'newFolder' || !!review.garden,
    trashed: action === 'trash',
  };
  const reversed = {
    ...after,
    parent: copy ? to : from,
    names: copy ? after.names : names,
    trashed: create || copy || action === 'restore',
  };
  if (command.op === 'syncTags') {
    after.labels = command.value.labels;
    reversed.labels = inverse[0].value.labels;
  } else if (command.op === 'star') {
    after.star = action === 'star';
    reversed.star = !after.star;
  } else if (action === 'editNote') {
    after.note = digest(command.value);
    reversed.note = digest(inverse[0].value);
  } else if (action === 'newNote')
    after.note = digest(command.value.description);
  return { after, reversed };
}
module.exports = { receipt };
