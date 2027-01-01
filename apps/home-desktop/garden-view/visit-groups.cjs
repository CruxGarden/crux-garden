// A group is a private list of relationship IDs, never a grant. Resolve the
// complete list again each time so an interrupted forget cannot retarget it.
'use strict';
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const { join } = require('node:path');
const { firstMarker } = require('./first-start.cjs');
const { syncDirectory } = require('./object-store.cjs');
const { check, stat } = require('./home-backup-profile.cjs');

function visitGroups({ root, profile, read, idOk, nameOk, book }) {
  const suffix = '.group';
  function validName(name) {
    return (
      nameOk(name) &&
      name.isWellFormed() &&
      /[^\s\p{Default_Ignorable_Code_Point}]/u.test(name) &&
      !/[\u061c\u200e\u200f\u2028\u2029]/.test(name)
    );
  }
  function validMembers(ids) {
    return (
      Array.isArray(ids) &&
      ids.length >= 2 &&
      ids.length <= 7 &&
      ids.every(idOk) &&
      new Set(ids).size === ids.length
    );
  }
  function validated(item) {
    check(
      idOk(item.id) &&
        validName(item.name) &&
        item.name === item.name.trim().normalize('NFC') &&
        validMembers(item.members),
    );
    return item;
  }
  function savedFile(id) {
    const item = read(id, suffix);
    if (!item) return;
    check(Object.keys(item).length === 4);
    return validated(item);
  }
  function removeFile(id) {
    fs.unlinkSync(join(root, id + suffix));
    syncDirectory(root);
  }
  // Promote a pre-graph group only after every credential resolves in
  // this profile. If interrupted after commit, keep the graph authoritative.
  function promote(item, prior) {
    if (!book || !item) return item;
    if (!prior) {
      if (!resolve(item.members)[1]) return;
      book.saveGroup(item.id, item.name, item.members);
    }
    removeFile(item.id);
    return prior ?? item;
  }
  function lookup(id) {
    const prior = book?.groups().find((g) => g.id === id);
    if (prior) validated(prior);
    const file = savedFile(id);
    return file ? promote(file, prior) : prior;
  }
  function records({ filesOnly = false } = {}) {
    if (!stat(root)) return [];
    const groups = new Map();
    if (book && !filesOnly)
      for (const item of book.groups()) groups.set(item.id, validated(item));
    for (const filename of fs.readdirSync(root)) {
      if (!filename.endsWith(suffix)) continue;
      const id = filename.slice(0, -suffix.length);
      if (!idOk(id)) continue;
      try {
        const file = savedFile(id);
        const item = filesOnly ? file : promote(file, groups.get(id));
        if (item) groups.set(id, item);
      } catch (error) {
        // Unreadable or linked records fail closed. During revocation they
        // must not prevent erasing other, valid groups for this contact.
        if (!filesOnly) throw error;
      }
    }
    return groups.values();
  }
  function resolve(ids, project = ({ id, name }) => ({ id, name })) {
    const members = [];
    const peers = new Set();
    for (const id of ids) {
      const item = read(id);
      if (!item) return [404];
      // The same contact card under two labels still represents one peer.
      if (typeof item.peer !== 'string' || peers.has(item.peer)) return [400];
      peers.add(item.peer);
      members.push(project(item));
    }
    return [200, members];
  }
  function list() {
    const items = [];
    for (const { id, name, members: ids } of records()) {
      const [, members] = resolve(ids);
      if (members) items.push({ id, name, members });
    }
    return items.sort((a, b) => a.name.localeCompare(b.name));
  }
  function command(input) {
    const { op, id, members: ids } = input;
    const fields = Object.keys(input).length;
    if (op === 'listGroups')
      return fields === 1 ? [200, { items: list() }] : [400];
    if (op === 'removeGroup') {
      if (fields !== 2 || !idOk(id)) return [400];
      if (!lookup(id)) return [404];
      if (book) book.removeGroup(id);
      else removeFile(id);
      return [200, { ok: true }];
    }
    if (
      op !== 'createGroup' ||
      fields !== 3 ||
      !nameOk(input.name) ||
      !validMembers(ids)
    )
      return [400];
    const name = input.name.trim().normalize('NFC');
    if (!validName(name)) return [400];
    const [status, members] = resolve(ids);
    if (!members) return [status];
    if (list().some((g) => g.name.toLowerCase() === name.toLowerCase()))
      return [409];
    const key = randomBytes(16).toString('hex');
    if (book) book.saveGroup(key, name, ids);
    else
      firstMarker(
        join(root, key + suffix),
        JSON.stringify({ id: key, profile, name, members: ids }),
      );
    return [200, { id: key, name, members }];
  }
  function forget(contact) {
    for (const group of records({ filesOnly: true }))
      if (group.members.includes(contact)) removeFile(group.id);
  }
  // Service-internal only. Resolve the exact saved order before signing
  // a review and again before counting any reply.
  function roster(id) {
    const group = lookup(id);
    if (!group) return;
    const [, contacts] = resolve(group.members, (item) => item);
    return contacts;
  }
  // Resolve an explicit one-time list without creating a saved group.
  function oneTime(ids) {
    if (!validMembers(ids)) return [400];
    return resolve(ids, (item) => item);
  }
  return { command, forget, roster, oneTime };
}

module.exports = { visitGroups };
