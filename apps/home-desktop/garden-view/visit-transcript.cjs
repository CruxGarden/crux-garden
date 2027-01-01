// A sender is local to an explicit save. Never correlate an alias with a
// contact, account, device, or another conversation.
'use strict';
const { portable, privateId, garden } = require('./portable-content.cjs');
const { readPortableContent } = require('./content-graph.cjs');
const { check } = require('./home-backup-profile.cjs');
const { isDeepStrictEqual } = require('node:util');
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const sameKeys = (object, keys) =>
  object && typeof object === 'object' && !Array.isArray(object) &&
  Object.keys(object).length === keys.length && keys.every(key => Object.hasOwn(object,key));
function transcript(parent, lines) {
  const participants = new Map(), messages = [], senders = [];
  const child = (kind, index, value) =>
    portable(parent, kind, privateId(kind + ':' + parent + ':' + index), value);
  for (const { mine, alias, body, at } of lines) {
    const sender = { mine, ...(alias !== undefined && { alias }) };
    const key = JSON.stringify(sender);
    if (!participants.has(key))
      participants.set(key, child('visit-participant', participants.size, sender));
    const message = child('visit-message', messages.length, {
      text: body, ...(at !== undefined && { at }),
    });
    messages.push(message);
    const targetId = participants.get(key).crux.id;
    senders.push({
      id: privateId('sender:' + message.crux.id + ':' + targetId),
      sourceId: message.crux.id, targetId,
      type: 'gate', kind: 'sender',
    });
  }
  return { participants: [...participants.values()], messages, senders };
}

function readTranscript(parent, snapshot) {
  check(sameKeys(snapshot, ['participants','messages','senders']));
  const { participants, messages, senders } = snapshot;
  check([participants,messages,senders].every(Array.isArray) &&
    messages.length > 0 && messages.length <= 200 && participants.length <= messages.length &&
    senders.length === messages.length);
  const ids = new Set([parent]);
  function reserve(id) {
    check(typeof id === 'string' && uuid.test(id) && !ids.has(id));
    ids.add(id);
  }
  function read(item, kind) {
    const { id, value } = readPortableContent(garden(parent), item, kind);
    reserve(id);
    reserve(item.dimension.id);
    return [id, value];
  }
  const people = new Map(participants.map(person => {
    const [id, value] = read(person, 'visit-participant');
    check(sameKeys(value, Object.hasOwn(value,'alias') ? ['mine','alias'] : ['mine']) &&
      typeof value.mine === 'boolean' &&
      (!Object.hasOwn(value,'alias') || (typeof value.alias === 'string' &&
        /^[a-zA-Z0-9][a-zA-Z0-9 _-]{0,23}$/.test(value.alias) && value.alias === value.alias.trim())));
    return [id, value];
  }));
  const links = new Map(), used = new Set();
  for (const edge of senders) {
    check(sameKeys(edge,['id','sourceId','targetId','type','kind']) &&
      edge.type === 'gate' && edge.kind === 'sender' &&
      people.has(edge.targetId) && !links.has(edge.sourceId));
    reserve(edge.id);
    links.set(edge.sourceId, people.get(edge.targetId));
    used.add(edge.targetId);
  }
  check(used.size === people.size);
  return messages.map(message => {
    const [id, value] = read(message, 'visit-message');
    const timed = Object.hasOwn(value,'at');
    check(links.has(id) && sameKeys(value,timed ? ['text','at'] : ['text']) &&
      typeof value.text === 'string' && value.text.length > 0 && value.text.length <= 2000 &&
      (!timed || (Number.isSafeInteger(value.at) && value.at >= 0 && value.at <= 8640000000000000)));
    return { ...links.get(id), body: value.text, ...(timed && { at:value.at }) };
  });
}

// This owner's identities are deterministic. Reject substitution even if
// another valid message or sender from this visit is supplied in its place.
function localLines(parent, snapshot) {
  const lines = readTranscript(parent, snapshot);
  check(isDeepStrictEqual(snapshot, transcript(parent, lines)));
  return lines;
}
module.exports = { transcript, readTranscript, localLines };
