// A private comparison between owners. No signaling, call ticket, saved
// permission or roster publication. The codes are signed, not encrypted.
'use strict';
const { createHash, randomBytes } = require('node:crypto');

const lifetime = 300000;
const token = () => randomBytes(16).toString('hex');
const encode = (value) =>
  Buffer.from(JSON.stringify(value)).toString('base64url');
function decode(code) {
  if (typeof code !== 'string' || !code.length || code.length > 1024) return;
  try {
    const value = JSON.parse(Buffer.from(code, 'base64url').toString('utf8'));
    if (Array.isArray(value) && encode(value) === code) return value;
  } catch {
    return;
  }
}

function aliases(names) {
  if (!Array.isArray(names) || names.length < 3 || names.length > 8) return;
  const result = [];
  const seen = new Set();
  for (const value of names) {
    if (typeof value !== 'string') return;
    const name = value.trim();
    if (!/^[a-zA-Z0-9][a-zA-Z0-9 _-]{0,23}$/.test(name)) return;
    const label = name.toLowerCase().replace(/ +/g, ' ');
    if (seen.has(label)) return;
    seen.add(label);
    result.push(name);
  }
  return result;
}

// Bind both directions to the saved relationship without including either
// public key in the code. The answer covers the exact signed invitation.
function message(role, sender, recipient, body) {
  return Buffer.from(
    JSON.stringify([
      'Crux Garden Visit group review v1',
      role,
      sender,
      recipient,
      body,
    ]),
  );
}
function digits(roster) {
  const digest = createHash('sha256')
    .update(
      JSON.stringify(['Crux Garden Visit group comparison v1', ...roster]),
    )
    .digest();
  return String(digest.readUIntBE(0, 6) % 1000000000).padStart(9, '0');
}

function visitReviews({ idOk, validProof, signProof, checkProof }) {
  const outgoing = new Map();
  const incoming = new Map();

  function discard(map, key) {
    clearTimeout(map.get(key)?.timer);
    map.delete(key);
  }
  function remember(map, key, expires, data) {
    const remaining = expires - Date.now();
    const timer = setTimeout(() => discard(map, key), remaining).unref();
    map.set(key, {
      ...data,
      expires,
      until: performance.now() + remaining,
      timer,
    });
  }
  function expired(entry, now = Date.now(), mono = performance.now()) {
    return (
      now >= entry.expires ||
      mono >= entry.until ||
      entry.expires - now > lifetime
    );
  }
  function prune() {
    const now = Date.now(),
      mono = performance.now();
    for (const map of [outgoing, incoming])
      for (const [key, entry] of map)
        if (expired(entry, now, mono)) discard(map, key);
  }

  function begin(input, groups) {
    const names = aliases(input.names);
    if (!names || !idOk(input.id) || Object.keys(input).length !== 3)
      return [400];
    const members = groups.roster(input.id);
    if (!members) return [404];
    if (names.length !== members.length + 1) return [400];
    if (outgoing.size >= 16) return [429];
    const review = token(),
      expires = Date.now() + lifetime;
    const roster = [token(), expires, names];
    const invitations = members.map((item, index) => {
      const body = [...roster, index + 1];
      return encode([
        ...body,
        signProof(item, message('invite', item.own.x, item.peer, body)),
      ]);
    });
    remember(outgoing, review, expires, {
      group: input.id,
      members: members.map(({ id, own, peer }) => ({ id, local: own.x, peer })),
      invitations: invitations.slice(),
      approved: new Set(),
    });
    return [200, { review, expires, digits: digits(roster), invitations }];
  }

  function receive(input, read) {
    const { id, code, accept } = input;
    const answering = input.op === 'answerReview';
    if (
      !idOk(id) ||
      Object.keys(input).length !== (answering ? 4 : 3) ||
      (answering && typeof accept !== 'boolean')
    )
      return [400];
    const parts = decode(code);
    if (parts?.length !== 5) return [400];
    const [nonce, expires, names, seat, proof] = parts;
    if (
      !idOk(nonce) ||
      !Number.isSafeInteger(expires) ||
      !aliases(names) ||
      names.some((n) => n !== n.trim()) ||
      !Number.isInteger(seat) ||
      seat < 1 ||
      seat >= names.length ||
      !validProof(proof)
    )
      return [400];
    const item = read(id);
    if (!item) return [404];
    const body = parts.slice(0, -1);
    if (
      !checkProof(item, message('invite', item.peer, item.own.x, body), proof)
    )
      return [403];
    const remaining = expires - Date.now();
    if (remaining <= 0 || remaining > lifetime) return [410];
    const prior = incoming.get(code);
    if (prior?.answered) return [409];
    if (!answering) {
      if (!prior) {
        if (incoming.size >= 64) return [429];
        remember(incoming, code, expires, { id });
      }
      return [
        200,
        { names, seat, expires, digits: digits([nonce, expires, names]) },
      ];
    }
    if (prior?.id !== id) return [410];
    const signed = signProof(
      item,
      message('answer', item.own.x, item.peer, [code, accept]),
    );
    if (expired(prior)) {
      discard(incoming, code);
      return [410];
    }
    prior.answered = true;
    return [200, { reply: encode([seat, accept, signed]) }];
  }

  function collect(input, groups) {
    const { review, reply } = input;
    if (!idOk(review) || Object.keys(input).length !== 3) return [400];
    const entry = outgoing.get(review);
    if (!entry) return [410];
    const parts = decode(reply);
    if (parts?.length !== 3) return [400];
    const [seat, accept, proof] = parts;
    if (
      !Number.isInteger(seat) ||
      seat < 1 ||
      seat > entry.members.length ||
      typeof accept !== 'boolean' ||
      !validProof(proof)
    )
      return [400];
    // Even earlier approvals are worthless if anyone in the roster changed.
    const members = groups.roster(entry.group);
    if (
      members?.length !== entry.members.length ||
      members.some(
        (m, i) =>
          m.id !== entry.members[i].id ||
          m.own.x !== entry.members[i].local ||
          m.peer !== entry.members[i].peer,
      )
    ) {
      discard(outgoing, review);
      return [410];
    }
    const item = members[seat - 1];
    if (
      !checkProof(
        item,
        message('answer', item.peer, item.own.x, [
          entry.invitations[seat - 1],
          accept,
        ]),
        proof,
      )
    )
      return [403];
    // The synchronous roster reads can straddle the deadline.
    if (expired(entry)) {
      discard(outgoing, review);
      return [410];
    }
    if (entry.approved.has(seat)) return [409];
    if (accept) entry.approved.add(seat);
    const approved = entry.approved.size;
    const state = !accept
      ? 'declined'
      : approved === members.length
        ? 'ready'
        : 'waiting';
    if (state !== 'waiting') discard(outgoing, review);
    return [200, { seat, approved, state }];
  }

  function command(input, groups, read) {
    prune();
    switch (input.op) {
      case 'beginReview':
        return begin(input, groups);
      case 'inspectReview':
      case 'answerReview':
        return receive(input, read);
      case 'collectReview':
        return collect(input, groups);
      case 'cancelReview':
        if (!idOk(input.review) || Object.keys(input).length !== 2)
          return [400];
        if (!outgoing.has(input.review)) return [410];
        discard(outgoing, input.review);
        return [200, { ok: true }];
    }
  }
  function revoke(id) {
    for (const [key, entry] of outgoing)
      if (entry.group === id || entry.members.some((m) => m.id === id))
        discard(outgoing, key);
    for (const [key, entry] of incoming)
      if (entry.id === id) discard(incoming, key);
  }
  return { command, revoke };
}

module.exports = { visitReviews };
