// Per-profile address book in the installation graph. Identity is the opaque
// relationship ID, never the label or peer card. Credentials stay in the
// private Visit directory and must still resolve before any use.
'use strict';
const contact = 'visit-contact';
const group = 'visit-group';
function uuid(id) {
  if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id))
    throw Error('Invalid Visit identity.');
  return id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}
const key = (id) => id.replaceAll('-', '');

function visitContacts(graph, transaction, active, person, db) {
  function check() {
    if (!active() || !graph.read(graph.root, 'profile', person))
      throw Error('Locked');
  }
  function label(id) {
    check();
    return graph.read(person, contact, uuid(id))?.name;
  }
  function save(id, name, writeCredential) {
    transaction(() => {
      check();
      if (typeof name !== 'string' || graph.read(person, contact, uuid(id)))
        throw Error('Invalid Visit contact.');
      graph.write(person, contact, uuid(id), { name });
      writeCredential?.();
    });
  }
  function groups() {
    check();
    return graph.list(person, group).map(({ id, value }) => ({
      id: key(id),
      name: value.name,
      members: value.members.map(key),
    }));
  }
  function saveGroup(id, name, ids) {
    transaction(() => {
      check();
      const node = uuid(id);
      if (typeof name !== 'string' || graph.read(person, group, node))
        throw Error('Invalid Visit group.');
      // Keep the exact review order. Links alone do not encode order.
      const members = ids.map(uuid);
      graph.write(person, group, node, { name, members });
      for (const member of members) {
        if (!graph.read(person, contact, member))
          throw Error('Unknown Visit contact.');
        graph.link(node, member, 'graft', 'visit-member');
      }
    });
  }
  function erase(kind, node) {
    graph.write(person, kind, node, {});
    graph.remove(person, kind, node);
  }
  function dropGroup(id) {
    const node = uuid(id);
    const item = graph.read(person, group, node);
    if (!item) return;
    for (const member of item.members)
      graph.unlink(node, member, 'graft', 'visit-member');
    erase(group, node);
  }
  function removeGroup(id) {
    transaction(() => {
      check();
      dropGroup(id);
    });
  }
  function forget(id, removeCredential) {
    transaction(() => {
      if (!label(id)) throw Error('Unknown Visit contact.');
      for (const item of groups()) {
        if (item.members.includes(id)) dropGroup(item.id);
      }
      db.prepare(
        'DELETE FROM approved_contact WHERE person=? AND contact=?',
      ).run(person, id);
      erase(contact, uuid(id));
      removeCredential();
    });
  }
  return { active, label, save, groups, saveGroup, removeGroup, forget };
}

module.exports = { visitContacts };
