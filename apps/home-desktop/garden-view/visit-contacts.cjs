// Personal Home only. One Ed25519 identity per relationship. Never send the
// contact list, private keys, labels or a stable Home ID to the other browser.
'use strict';
const {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  verify,
} = require('node:crypto');
const fs = require('node:fs');
const { join } = require('node:path');
const { firstMarker, finishLink } = require('./first-start.cjs');
const { createMeeting } = require('./visit-meeting.cjs');
const { visitGroups } = require('./visit-groups.cjs');
const { visitReviews } = require('./visit-review.cjs');
const { syncDirectory } = require('./object-store.cjs');
const {
  check,
  folder,
  hex,
  readAt,
  stat,
  withInput,
} = require('./home-backup-profile.cjs');

const idOk = (value) =>
  typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
const nameOk = (value) =>
  typeof value === 'string' &&
  value.length <= 64 &&
  !!value.trim() &&
  !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(value);
const fingerprint = (s) =>
  typeof s === 'string' && /^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(s);
function validRelay(pass) {
  if (
    !pass ||
    typeof pass !== 'object' ||
    Object.keys(pass).length !== 5 ||
    pass.format !== 'crux-family-relay-1' ||
    !idOk(pass.user) ||
    typeof pass.credential !== 'string' ||
    !/^[a-f0-9]{64}$/.test(pass.credential) ||
    typeof pass.address !== 'string' ||
    pass.address.length > 265 ||
    !Number.isSafeInteger(pass.expires) ||
    pass.expires * 1000 <= Date.now() ||
    pass.expires * 1000 > Date.now() + 90 * 86400000 + 60000
  )
    return false;
  const address = pass.address;
  const local = /^turn:127\.0\.0\.1:([1-9]\d{0,4})\?transport=tcp$/.exec(
    address,
  );
  if (local) return Number(local[1]) <= 65535;
  const tls = /^turns:([a-zA-Z0-9.-]{1,253}):([1-9]\d{0,4})$/.exec(address);
  if (!tls || Number(tls[2]) > 65535) return false;
  const labels = tls[1].split('.');
  return (
    labels.length > 1 &&
    /^[a-zA-Z]/.test(labels.at(-1)) &&
    labels.every((label) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label))
  );
}
function privatePath(path) {
  const info = stat(path);
  check(
    process.platform === 'win32' ||
      (info.uid === BigInt(process.getuid()) && !(info.mode & 0o077n)),
  );
}
function publicKey(x) {
  check(
    typeof x === 'string' &&
      /^[A-Za-z0-9_-]{43}$/.test(x) &&
      Buffer.from(x, 'base64url').toString('base64url') === x,
  );
  return createPublicKey({
    format: 'jwk',
    key: { kty: 'OKP', crv: 'Ed25519', x },
  });
}

function validProof(proof) {
  return (
    typeof proof === 'string' &&
    /^[A-Za-z0-9_-]{86}$/.test(proof) &&
    Buffer.from(proof, 'base64url').toString('base64url') === proof
  );
}
function signProof(item, message) {
  const key = createPrivateKey({ format: 'jwk', key: item.own });
  check(key.asymmetricKeyType === 'ed25519');
  return sign(null, message, key).toString('base64url');
}
function checkProof(item, message, proof) {
  return verify(
    null,
    message,
    publicKey(item.peer),
    Buffer.from(proof, 'base64url'),
  );
}

// One owner request, one decision. Reuse the signed single-person protocol
// independently for each contact. The meeting service never gets the list.
async function waitForContacts(people, disconnected) {
  if (disconnected.aborted) return [410];
  const stop = new AbortController();
  const signal = AbortSignal.any([disconnected, stop.signal]);
  const attempts = people.map(async ({ server, item }) => {
    const [status, result] = await server.ring(
      item,
      { op: 'ring', id: item.id, action: 'wait' },
      signal,
    );
    return { server, item, status, result };
  });
  // A cancellation or rejected wait ends the entire authorization. Never
  // silently keep listening for only a subset of the people on screen.
  let first;
  try {
    first = await Promise.race(attempts);
  } catch {
    return [502];
  } finally {
    stop.abort();
    // Two arrivals may finish before cancellation lands. Dismiss the exact
    // unclaimed review locally, without sending an answer to another Home.
    const settled = await Promise.allSettled(attempts);
    for (const outcome of settled) {
      if (outcome.status !== 'fulfilled') continue;
      const entry = outcome.value;
      if (entry.result?.review && (entry !== first || disconnected.aborted))
        await entry.server.ring(
          entry.item,
          {
            op: 'ring',
            id: entry.item.id,
            action: 'dismiss',
            review: entry.result.review,
          },
          disconnected,
        );
    }
  }
  if (disconnected.aborted) return [410];
  if (first.status !== 200) return [first.status];
  return [200, { ...first.result, id: first.item.id }];
}

function visitContacts(
  directory,
  profile,
  meeting,
  displays,
  supervised = false,
  book,
) {
  const reviews = visitReviews({ idOk, validProof, signProof, checkProof });
  // Unanswered offers expire in memory. Restart discards them too.
  const pending = new Map();
  // Keep one cancellation handle per saved relationship for this session.
  const configured = new Map();
  function discard(id) {
    clearTimeout(pending.get(id)?.timer);
    pending.delete(id);
  }
  return function command(input, disconnected) {
    if (book && !book.active()) return [403];
    const { op, id } = input;
    if (
      [
        'tvLink',
        'tvGroupVisit',
        'tvRequest',
        'tvGroupRequest',
        'tvControl',
        'tvGroup',
        'tvPlayback',
        'tvGroupPlayback',
      ].includes(op)
    )
      return displays?.screen ? displays.screen(input) : [403];
    if ((op === 'display' || op === 'tvVisit') && displays)
      return displays.owner(input);
    if ((op === 'callDisplay' || op === 'callRequest') && displays)
      return displays.call(input);
    const fields = Object.keys(input).length;
    check(hex(profile));
    const base = folder(directory);
    const root = join(base, 'visit-contacts');
    const exists = stat(root);
    if (exists || op === 'offer') {
      if (!exists) {
        fs.mkdirSync(root, { mode: 0o700 });
        syncDirectory(base);
      }
      folder(root);
      privatePath(root);
    }
    function read(key, suffix = '') {
      const file = join(root, key + suffix);
      if (!stat(file)) return;
      finishLink(file);
      privatePath(file);
      return withInput(
        file,
        (fd, size) => {
          const entry = JSON.parse(readAt(fd, size).toString('utf8'));
          if (entry.profile !== profile) return;
          check(entry.id === key);
          if (book && !suffix) {
            const name = book.label(key);
            if (name !== undefined) entry.name = name;
            // An older saved credential carried its local label. Adopt only
            // that string. A fresh key without a committed label is inert.
            else if (nameOk(entry.name)) book.save(key, entry.name);
            else return;
          }
          check(
            suffix === '.meeting' || suffix === '.relay'
              ? idOk(entry.setup)
              : nameOk(entry.name),
          );
          return entry;
        },
        4096,
      );
    }
    const groups = visitGroups({ root, profile, read, idOk, nameOk, book });
    if (op === 'listGroups' || op === 'createGroup' || op === 'removeGroup') {
      const result = groups.command(input);
      if (op === 'listGroups' && displays?.native && result[0] === 200)
        return [200, { ...result[1], nativeDisplay: true }];
      if (op === 'removeGroup' && result[0] === 200) reviews.revoke(id);
      return result;
    }
    const review = reviews.command(input, groups, read);
    if (review) return review;
    if (!exists && op !== 'offer')
      return op === 'list'
        ? [200, { items: [], ...(displays?.native && { nativeDisplay: true }) }]
        : [404];
    function connection(key) {
      if (meeting) return; // A launcher-managed Home uses its fixed server.
      if (configured.has(key)) return configured.get(key);
      const entry = read(key, '.meeting');
      if (!entry) return;
      const server = createMeeting(entry.origin, entry.token);
      check(server);
      const result = { server, setup: entry.setup };
      configured.set(key, result);
      return result;
    }
    function removeConnection(key) {
      const file = join(root, key + '.meeting');
      configured.get(key)?.server.cancel(key);
      configured.delete(key);
      if (stat(file)) {
        finishLink(file);
        fs.unlinkSync(file);
        syncDirectory(root);
      }
    }
    function list() {
      const items = [];
      for (const key of fs.readdirSync(root)) {
        if (!idOk(key)) continue;
        const item = read(key);
        if (!item) continue;
        const local = connection(key);
        const relay = read(key, '.relay');
        items.push({
          id: key,
          name: item.name,
          // The local label is chosen by the child. Let the approving adult
          // compare the actual remote public card over a trusted channel.
          ...(supervised && {
            peerCard: publicKey(item.peer).export({ format: 'jwk' }).x,
          }),
          ...(relay && {
            relay: {
              setup: relay.setup,
              address: relay.pass.address,
              expires: relay.pass.expires,
            },
          }),
          ...(local && { meeting: local.server.origin, setup: local.setup }),
        });
      }
      return items;
    }
    for (const [key, offer] of pending)
      if (performance.now() >= offer.expires) discard(key);
    if (op === 'list' && fields === 1)
      return [
        200,
        {
          items: list(),
          ...(meeting && { meeting: meeting.origin }),
          ...(displays?.native && { nativeDisplay: true }),
        },
      ];
    if (op === 'waitForContacts' && disconnected) {
      const { contacts } = input;
      if (
        fields !== 2 ||
        !Array.isArray(contacts) ||
        contacts.length < 2 ||
        contacts.length > 4
      )
        return [400];
      // Validate the entire selection before contacting even one server.
      const people = [];
      for (const entry of contacts) {
        if (
          !entry ||
          !idOk(entry.id) ||
          typeof entry.meeting !== 'string' ||
          Object.keys(entry).length !== (meeting ? 2 : 3) ||
          people.some(({ item }) => item.id === entry.id)
        )
          return [400];
        const item = read(entry.id);
        if (!item) return [404];
        const local = connection(entry.id);
        const server = meeting ?? local?.server;
        if (
          !server ||
          local?.setup !== entry.setup ||
          server.origin !== entry.meeting
        )
          return [409];
        people.push({ item, server });
      }
      return waitForContacts(people, disconnected);
    }
    if (op === 'offer' && fields === 2 && nameOk(input.name)) {
      if (pending.size >= 16) return [429];
      const name = input.name.trim().normalize('NFC');
      if (!nameOk(name)) return [400];
      if (list().some((item) => item.name.toLowerCase() === name.toLowerCase()))
        return [409];
      const key = randomBytes(16).toString('hex');
      const pair = generateKeyPairSync('ed25519');
      pending.set(key, {
        name,
        privateKey: pair.privateKey,
        expires: performance.now() + 300000,
        timer: setTimeout(() => discard(key), 300000).unref(),
      });
      return [
        200,
        { id: key, card: pair.publicKey.export({ format: 'jwk' }).x },
      ];
    }
    if (!idOk(id)) return [400];
    if (op === 'save' && fields === 3) {
      const offer = pending.get(id);
      if (!offer) return [410];
      discard(id);
      const { name, privateKey } = offer;
      const peer = publicKey(input.card).export({ format: 'jwk' }).x;
      const own = privateKey.export({ format: 'jwk' });
      if (
        own.x === peer ||
        list().some((item) => item.name.toLowerCase() === name.toLowerCase())
      )
        return [409];
      const writeCredential = () =>
        firstMarker(
          join(root, id),
          JSON.stringify({ id, profile, own, peer, ...(!book && { name }) }),
        );
      if (book) book.save(id, name, writeCredential);
      else writeCredential();
      return [200, { ok: true }];
    }
    if (op === 'cancel' && fields === 2) {
      discard(id);
      return [200, { ok: true }];
    }
    const item = read(id);
    if (!item) return [404];
    // Individual relay credentials never enter contact cards, visit codes,
    // group reviews, list replies or meeting-server requests. Only this
    // personal Home can load a previously approved grant at connection time.
    if (op === 'attachRelay' && fields === 3) {
      const { pass } = input;
      if (!validRelay(pass)) return [400];
      if (read(id, '.relay')) return [409];
      const setup = randomBytes(16).toString('hex');
      firstMarker(
        join(root, id + '.relay'),
        JSON.stringify({ profile, id, setup, pass }),
      );
      return [200, { setup, address: pass.address, expires: pass.expires }];
    }
    function removeRelay() {
      const file = join(root, id + '.relay');
      if (stat(file)) {
        finishLink(file);
        fs.unlinkSync(file);
        syncDirectory(root);
      }
    }
    if ((op === 'useRelay' || op === 'removeRelay') && fields === 3) {
      const stored = read(id, '.relay');
      if (!stored || !idOk(input.setup) || stored.setup !== input.setup)
        return [409];
      if (op === 'removeRelay') {
        removeRelay();
        return [200, { ok: true }];
      }
      if (!validRelay(stored.pass)) return [410];
      return [200, stored.pass];
    }
    if (op === 'attachMeeting' && fields === 4) {
      if (meeting || connection(id)) return [409];
      const { origin, token } = input;
      if (!createMeeting(origin, token)) return [400];
      const setup = randomBytes(16).toString('hex');
      firstMarker(
        join(root, id + '.meeting'),
        JSON.stringify({ profile, id, setup, origin, token }),
      );
      return [200, { setup, meeting: origin }];
    }
    if (op === 'removeMeeting' && fields === 3) {
      if (!idOk(input.setup) || connection(id)?.setup !== input.setup)
        return [409];
      removeConnection(id);
      return [200, { ok: true }];
    }
    if (
      (op === 'exchange' ||
        op === 'reviewExchange' ||
        op === 'exchangeRoom' ||
        op === 'ring') &&
      disconnected
    ) {
      // A stale tab may never redirect codes to a newly chosen server.
      const local = connection(id);
      const { setup, ...request } = input;
      if (local?.setup !== setup) return [409];
      const target = meeting ?? local?.server;
      if (!target) return [400];
      if (op === 'reviewExchange') {
        const { origin, ...packet } = request;
        if (origin !== target.origin) return [409];
        return target.exchange(item, packet, disconnected);
      }
      if (op === 'exchangeRoom')
        return reviews.exchange(input, groups, item, target, disconnected);
      if (op === 'ring')
        return target.ring(item, request, disconnected, displays);
      return target.exchange(item, request, disconnected);
    }
    if (op === 'forget' && fields === 2) {
      meeting?.cancel(id);
      removeConnection(id);
      removeRelay();
      const removeCredential = () => {
        fs.unlinkSync(join(root, id));
        syncDirectory(root);
      };
      if (book) book.forget(id, removeCredential);
      else removeCredential();
      reviews.revoke(id);
      groups.forget(id);
      return [200, { ok: true }];
    }
    const { local, remote, proof } = input;
    function issue(message) {
      return [200, { proof: signProof(item, message) }];
    }
    function confirm(message) {
      if (!validProof(proof)) return [400];
      return checkProof(item, message, proof) ? [200, { ok: true }] : [403];
    }
    // Authenticate the entire remote description before WebRTC learns its
    // addresses. Bind a reply to the signed offer. Never store either code.
    if (op === 'seal' || op === 'open') {
      const { code, invitation } = input;
      if (
        typeof code !== 'string' ||
        code.length > 65536 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(code) ||
        (invitation !== null && !validProof(invitation))
      )
        return [400];
      const message = Buffer.from(
        JSON.stringify(['Crux Garden Visit invitation v1', invitation, code]),
      );
      if (op === 'seal' && fields === 4) return issue(message);
      if (op === 'open' && fields === 5) return confirm(message);
      return [400];
    }
    if (!fingerprint(local) || !fingerprint(remote) || local === remote)
      return [400];
    // Sign the exact fresh DTLS certificate pair, in sender-first order.
    const message = (a, b) =>
      Buffer.from(JSON.stringify(['Crux Garden Visit contact v1', a, b]));
    if (op === 'prove' && fields === 4) return issue(message(local, remote));
    if (op === 'check' && fields === 5) return confirm(message(remote, local));
    return [400];
  };
}
module.exports = { visitContacts };
