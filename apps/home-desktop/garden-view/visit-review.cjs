// Owners compare a private roster, then may choose a separate group text
// exchange. No saved permission or automatic signaling. Codes are signed
// and anyone with an invitation can read the aliases.
'use strict';
const { createHash, randomBytes } = require('node:crypto');

const lifetime = 300000;
const digest = (value) =>
  typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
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
    map.get(key)?.stop.abort();
    clearTimeout(map.get(key)?.timer);
    map.delete(key);
  }
  function remember(map, key, expires, data) {
    const remaining = expires - Date.now();
    const timer = setTimeout(() => discard(map, key), remaining).unref();
    map.set(key, {
      ...data,
      stop: new AbortController(),
      expires,
      until: performance.now() + remaining,
      timer,
    });
  }
  // Discard immediately even if a blocked read straddled the deadline.
  // A backward clock correction must not revive an expired admission.
  function expire(map, key, entry, now = Date.now(), mono = performance.now()) {
    if (
      now < entry.expires &&
      mono < entry.until &&
      entry.expires - now <= lifetime
    )
      return false;
    discard(map, key);
    return true;
  }
  function prune() {
    const now = Date.now(),
      mono = performance.now();
    for (const map of [outgoing, incoming])
      for (const [key, entry] of map) expire(map, key, entry, now, mono);
  }

  function begin(input, groups) {
    const names = aliases(input.names);
    const once = input.op === 'beginOneTimeReview';
    if (!names || Object.keys(input).length !== 3 || (!once && !idOk(input.id)))
      return [400];
    const [status, members] = once
      ? groups.oneTime(input.members)
      : [404, groups.roster(input.id)];
    if (!members) return [status];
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
      group: once ? null : input.id,
      members: members.map(({ id, own, peer }) => ({ id, local: own.x, peer })),
      invitations: invitations.slice(),
      approved: 0,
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
    // A guest who restarts and approves this same invitation again must
    // not be able to use a room offer issued for their earlier approval.
    const nonceForReply = token();
    const signed = signProof(
      item,
      message('answer', item.own.x, item.peer, [code, accept, nonceForReply]),
    );
    if (expire(incoming, code, prior)) return [410];
    prior.answered = true;
    if (accept) {
      prior.approval = nonceForReply;
      prior.seat = seat;
      prior.local = item.own.x;
      prior.peer = item.peer;
    }
    return [200, { reply: encode([seat, accept, signed, nonceForReply]) }];
  }

  // Recheck the entire ordered group at every organizer decision. Losing a
  // different member invalidates even previously approved seats.
  function currentRoster(groups, review, entry) {
    const members =
      entry.group === null
        ? groups.oneTime(entry.members.map((m) => m.id))[1]
        : groups.roster(entry.group);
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
      return;
    }
    return members;
  }

  function collect(input, groups) {
    const { review, reply } = input;
    const linked = input.op === 'collectLinkedReview';
    if (
      !idOk(review) ||
      (linked && !idOk(input.id)) ||
      Object.keys(input).length !== (linked ? 4 : 3)
    )
      return [400];
    const entry = outgoing.get(review);
    if (!entry || entry.approved === entry.members.length) return [410];
    const parts = decode(reply);
    if (!parts || parts.length > 4) return [400];
    const [seat, accept, proof, approval] = parts;
    if (
      !Number.isInteger(seat) ||
      seat < 1 ||
      seat > entry.members.length ||
      typeof accept !== 'boolean' ||
      !validProof(proof)
    )
      return [400];
    // A reply on a private link must match that link before recording
    // any vote. Manual pastes still resolve their recipient by signature.
    if (!idOk(approval) || (linked && entry.members[seat - 1].id !== input.id))
      return [403];
    const members = currentRoster(groups, review, entry);
    if (!members) return [410];
    const item = members[seat - 1];
    if (
      !checkProof(
        item,
        message('answer', item.peer, item.own.x, [
          entry.invitations[seat - 1],
          accept,
          approval,
        ]),
        proof,
      )
    )
      return [403];
    if (expire(outgoing, review, entry)) return [410];
    const member = entry.members[seat - 1];
    if (member.approval) return [409];
    if (accept) {
      member.approval = approval;
      entry.approved++;
    }
    const approved = entry.approved;
    const state = !accept
      ? 'declined'
      : approved === members.length
        ? 'ready'
        : 'waiting';
    if (!accept) discard(outgoing, review);
    return [200, { seat, approved, state }];
  }

  // The browser selects and checks the route, then sends the SHA-256
  // digest of the exact payload, including the route and SDP. The owner
  // service never needs the addresses, relay credentials or media.
  function hostRoom(input, groups) {
    const { review, seat, offer, answer, proof } = input;
    const admitting = input.op === 'admitRoom';
    if (
      !idOk(review) ||
      !Number.isInteger(seat) ||
      seat < 1 ||
      Object.keys(input).length !== (admitting ? 5 : 4) ||
      (admitting ? !digest(answer) || !validProof(proof) : !digest(offer))
    )
      return [400];
    const entry = outgoing.get(review);
    if (!entry) return [410];
    const member = entry.members[seat - 1];
    if (!member) return [400];
    if (entry.approved !== entry.members.length || member.admitted)
      return [409];
    const members = currentRoster(groups, review, entry);
    if (!members) return [410];
    const item = members[seat - 1];
    const context = [entry.invitations[seat - 1], seat, member.approval];
    if (!admitting) {
      if (member.offer || entry.members.some((m) => m.offer === offer))
        return [409];
      const signed = signProof(
        item,
        message('group text offer', item.own.x, item.peer, [...context, offer]),
      );
      if (expire(outgoing, review, entry)) return [410];
      member.offer = offer;
      member.signature = signed;
      return [200, { proof: signed }];
    }
    if (!member.offer) return [409];
    if (
      !checkProof(
        item,
        message('group text answer', item.peer, item.own.x, [
          ...context,
          member.offer,
          answer,
        ]),
        proof,
      )
    )
      return [403];
    if (expire(outgoing, review, entry)) return [410];
    member.admitted = true;
    return [200, { ok: true }];
  }

  function guestRoom(input, read) {
    const { id, code, offer, proof, answer } = input;
    const answering = input.op === 'answerRoom';
    if (
      !idOk(id) ||
      typeof code !== 'string' ||
      !code.length ||
      code.length > 1024 ||
      !digest(offer) ||
      !validProof(proof) ||
      Object.keys(input).length !== (answering ? 6 : 5) ||
      (answering && (!digest(answer) || answer === offer))
    )
      return [400];
    const entry = incoming.get(code);
    if (!entry || entry.id !== id) return [410];
    if (!entry.approval) return [403];
    if (entry.used || (answering ? !entry.checked : entry.checked))
      return [409];
    const item = read(id);
    if (!item || item.own.x !== entry.local || item.peer !== entry.peer) {
      discard(incoming, code);
      return [410];
    }
    const context = [code, entry.seat, entry.approval, offer];
    if (
      !checkProof(
        item,
        message('group text offer', item.peer, item.own.x, context),
        proof,
      )
    )
      return [403];
    if (!answering) {
      if (expire(incoming, code, entry)) return [410];
      entry.checked = { offer, proof };
      return [200, { ok: true }];
    }
    if (entry.checked.offer !== offer || entry.checked.proof !== proof)
      return [403];
    const signed = signProof(
      item,
      message('group text answer', item.own.x, item.peer, [...context, answer]),
    );
    if (expire(incoming, code, entry)) return [410];
    entry.used = true;
    entry.answer = answer;
    entry.signature = signed;
    return [200, { proof: signed }];
  }

  // The organizer requests this once all links are open. Nothing can
  // start against a roster that changed while waiting for the final link.
  function startRoom(input, groups) {
    const { review } = input;
    if (!idOk(review) || Object.keys(input).length !== 2) return [400];
    const entry = outgoing.get(review);
    if (!entry) return [410];
    if (!entry.members.every((member) => member.admitted)) return [409];
    if (
      !currentRoster(groups, review, entry) ||
      expire(outgoing, review, entry)
    )
      return [410];
    discard(outgoing, review);
    return [200, { ok: true }];
  }

  // Both owners explicitly request a handoff for one approved seat. The
  // server sees the signed network descriptions, never the review itself.
  async function exchange(input, groups, item, server, disconnected) {
    const { id, review, seat, code, phase, data, origin } = input;
    const host = review !== undefined;
    const allowed = [
      'id',
      'op',
      'phase',
      'data',
      'origin',
      'setup',
      ...(host ? ['review', 'seat'] : ['code']),
    ];
    if (
      Object.keys(input).some((k) => !allowed.includes(k)) ||
      (host
        ? !idOk(review) || !Number.isInteger(seat) || seat < 1
        : typeof code !== 'string') ||
      !['offer', 'answer'].includes(phase) ||
      typeof data !== 'string'
    )
      return [400];
    if (origin !== server.origin) return [409];
    const map = host ? outgoing : incoming;
    const key = host ? review : code;
    const entry = map.get(key);
    if (!entry || expire(map, key, entry)) return [410];
    const member = host ? entry.members[seat - 1] : entry;
    if (
      !member?.approval ||
      member.id !== id ||
      member.local !== item.own.x ||
      member.peer !== item.peer
    )
      return [403];
    if (host) {
      if (
        !member.offer ||
        member.admitted ||
        entry.approved !== entry.members.length
      )
        return [409];
      if (!currentRoster(groups, review, entry)) return [410];
    } else if (phase === 'offer' ? entry.checked : !entry.used) return [409];
    if (expire(map, key, entry)) return [410];
    if (phase === 'offer' ? member.exchanging : member.exchanging !== 'offered')
      return [409];
    if ((phase === 'offer') === host) {
      const [, payload, proof] = data.split('.');
      if (
        !payload ||
        proof !== member.signature ||
        createHash('sha256').update(payload).digest('hex') !== member[phase]
      )
        return [403];
    } else if (data !== '') return [400];
    const invitation = host ? entry.invitations[seat - 1] : code;
    const attempt = createHash('sha256')
      .update(
        JSON.stringify([
          'Crux Garden group chat setup v1',
          invitation,
          member.approval,
        ]),
      )
      .digest('hex');
    member.exchanging = phase;
    const result = await server.exchange(
      item,
      { op: 'exchangeRoom', id, phase, attempt, data },
      AbortSignal.any([disconnected, entry.stop.signal]),
      host ? 0 : 1,
    );
    if (entry.stop.signal.aborted || expire(map, key, entry)) return [410];
    if (result[0] === 200 && phase === 'offer') member.exchanging = 'offered';
    return result;
  }

  function command(input, groups, read) {
    prune();
    switch (input.op) {
      case 'deliverReview': {
        // A guest may have been forgotten while the private link was opening.
        // Release only the invitation for this exact saved relationship.
        const { review, id } = input;
        if (!idOk(review) || !idOk(id) || Object.keys(input).length !== 3)
          return [400];
        const entry = outgoing.get(review);
        if (
          !entry ||
          !currentRoster(groups, review, entry) ||
          expire(outgoing, review, entry)
        )
          return [410];
        const index = entry.members.findIndex((m) => m.id === id);
        if (index < 0 || entry.members[index].approval) return [403];
        return [200, { code: entry.invitations[index] }];
      }
      case 'beginOneTimeReview':
      case 'beginReview':
        return begin(input, groups);
      case 'inspectReview':
      case 'answerReview':
        return receive(input, read);
      case 'collectLinkedReview':
      case 'collectReview':
        return collect(input, groups);
      case 'offerRoom':
      case 'admitRoom':
        return hostRoom(input, groups);
      case 'checkRoom':
      case 'answerRoom':
        return guestRoom(input, read);
      case 'startRoom':
        return startRoom(input, groups);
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
  return { command, revoke, exchange };
}

module.exports = { visitReviews };
