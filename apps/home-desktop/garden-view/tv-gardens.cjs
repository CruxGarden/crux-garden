// OS Home private owner pipe only. No web route, profile export or device grant.
// Each relationship gets its own signing key. The broker only sees the public
// key, invitation, ticket and call metadata. Names and portraits stay here.
'use strict';
const fs = require('node:fs');
const { isDeepStrictEqual } = require('node:util');
const { privateId, garden, portable } = require('./portable-content.cjs');
const { readPortableContent } = require('./content-graph.cjs');
const { join } = require('node:path');
const { request } = require('node:https');
const {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  verify,
} = require('node:crypto');
const { syncDirectory } = require('./object-store.cjs');
const { check, hex } = require('./home-backup-profile.cjs');

const pollInterval = 4000;
const requestTimeout = 8000;
const connectionErrors = new Set([
  'ENETDOWN',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'ECONNRESET',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENOTFOUND',
  'ABORT_ERR',
]);
const origin = 'https://connect.crux.garden';
const relayAddress = 'turns:connect.crux.garden:5349';
const chars = (value, n) =>
  typeof value === 'string' &&
  value.length === n &&
  /^[a-zA-Z0-9_-]+$/.test(value);
const codeOk = (value) => typeof value === 'string' && /^\d{8}$/.test(value);
const labelOk = (value) =>
  typeof value === 'string' &&
  value.length <= 32 &&
  !!value.trim() &&
  !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(value);
// Match the remote's local name check. Never rely on a portrait to tell
// callers apart. Leave the verified invitation open for a corrected choice.
const labelKey = (name) => name.trim().replace(/\s+/g, ' ').toLowerCase();
function labelTaken(contacts, name, editing) {
  const key = labelKey(name);
  return contacts.some((c) => c !== editing && labelKey(c.name) === key);
}
const portraitOk = (n) => Number.isInteger(n) && n >= 0 && n < 8;
const nonce = () => randomBytes(32).toString('base64url');
const jwk = (obj) => ({
  format: 'jwk',
  key: { kty: 'OKP', crv: 'Ed25519', ...obj },
});
const publicHex = (key) =>
  Buffer.from(key.export({ format: 'jwk' }).x, 'base64url').toString('hex');
const b64 = (value) => Buffer.from(value, 'hex').toString('base64url');
const privateKey = (item) =>
  createPrivateKey(jwk({ x: b64(item.key), d: b64(item.signingKey) }));
const fingerprint = (a, b) =>
  String(
    createHash('sha256')
      .update('Crux TV pair v1\n' + [a, b].sort().join('\n'))
      .digest()
      .readUIntBE(0, 6) % 100000000,
  ).padStart(8, '0');
const ringText = (key, peer, { stamp, nonce, relay }) =>
  Buffer.from(
    JSON.stringify(['Crux TV ring v1', key, peer, stamp, nonce, relay]),
  );
const groupProof = (keys, caller, { stamp, nonce, relay }) =>
  Buffer.from(
    JSON.stringify([
      'Crux TV saved group v1',
      keys,
      caller,
      stamp,
      nonce,
      relay,
    ]),
  );
function validRing(item, ring, now) {
  const group = item.groupKeys;
  if (
    group &&
    (![0, 1, 2].includes(ring.caller) || group[ring.caller] === item.key)
  )
    return false;
  return (
    chars(ring.id, 43) &&
    chars(ring.nonce, 43) &&
    chars(ring.proof, 86) &&
    typeof ring.relay === 'boolean' &&
    Number.isSafeInteger(ring.stamp) &&
    Math.abs(now - ring.stamp) <= 120000 &&
    ring.stamp > (group ? item.lastBySeat[ring.caller] : item.last) &&
    verify(
      null,
      group
        ? groupProof(group, ring.caller, ring)
        : ringText(item.peerKey, item.key, ring),
      createPublicKey(
        jwk({ x: b64(group ? group[ring.caller] : item.peerKey) }),
      ),
      Buffer.from(ring.proof, 'base64url'),
    )
  );
}

// Keep the graph and its transport bindings in one owner-only atomic
// replacement. Nothing in content can authorize or dial a call. Local IDs
// survive renaming and moving a contact in the list, independently of keys.
const localFields = [
  'id',
  'name',
  'avatar',
  'silenced',
  'signingKey',
  'key',
  'ticket',
  'last',
  'room',
];
const directFields = new Set([...localFields, 'peerKey']);
const groupFields = new Set([...localFields, 'groupKeys', 'lastBySeat']);
const maxSavedBytes = 192 * 1024; // 32 named groups with three seats each.
function snapshot({ profile, enabled, available, relay, contacts }) {
  const parent = privateId('tv-garden:' + profile);
  const content = {
    garden: garden(parent),
    entries: [],
    seats: [],
    memberships: [],
  };
  const transport = { enabled, available, relay, contacts: [] };
  for (const { name, avatar, ...binding } of contacts) {
    const id = privateId('tv-entry:' + parent + ':' + binding.id);
    const group = !!binding.groupKeys;
    content.entries.push(
      portable(parent, group ? 'tv-group' : 'tv-contact', id, { name, avatar }),
    );
    transport.contacts.push(binding);
    // A trio pairs independently. Its numbered seats are not known contacts.
    // Never match them to a different call by name, portrait or public key.
    if (!group) continue;
    for (const [index, key] of binding.groupKeys.entries()) {
      const seat = index + 1;
      const targetId = privateId('tv-seat:' + id + ':' + seat);
      content.seats.push(
        portable(parent, 'tv-seat', targetId, {
          seat,
          mine: key === binding.key,
        }),
      );
      content.memberships.push({
        id: privateId('tv-member:' + id + ':' + targetId),
        sourceId: id,
        targetId,
        type: 'graft',
        kind: 'tv-member',
      });
    }
  }
  return { version: 2, profile, content, transport };
}

function savedContacts({ content, transport }) {
  const { entries, seats, memberships } = content;
  check(
    Array.isArray(transport.contacts) &&
      transport.contacts.length <= 32 &&
      Array.isArray(entries) &&
      entries.length === transport.contacts.length &&
      Array.isArray(seats) &&
      seats.length <= 96 &&
      Array.isArray(memberships) &&
      memberships.length === seats.length,
  );
  return transport.contacts.map((binding, i) => {
    const kind = binding.groupKeys ? 'tv-group' : 'tv-contact';
    const { value } = readPortableContent(content.garden, entries[i], kind);
    return { ...binding, name: value.name, avatar: value.avatar };
  });
}

function settings(home, profile) {
  const path = join(home, '.crux-tv-gardens');
  const defaults = {
    profile,
    enabled: false,
    available: true,
    relay: false,
    contacts: [],
  };
  function read() {
    let fd;
    try {
      fd = fs.openSync(
        path,
        fs.constants.O_RDONLY |
          fs.constants.O_NOFOLLOW |
          fs.constants.O_NONBLOCK,
      );
    } catch (e) {
      if (e.code === 'ENOENT') return defaults;
      throw e;
    }
    try {
      const info = fs.fstatSync(fd);
      check(
        info.isFile() &&
          info.uid === process.getuid() &&
          info.nlink === 1 &&
          !(info.mode & 0o077) &&
          info.size <= maxSavedBytes,
      );
      const stored = JSON.parse(fs.readFileSync(fd, 'utf8'));
      check(stored.profile === profile);
      const adopt = !Object.hasOwn(stored, 'version');
      check(adopt ? info.size <= 65536 : stored.version === 2);
      const data = adopt
        ? stored
        : {
            profile,
            ...stored.transport,
            contacts: savedContacts(stored),
          };
      check(
        data.profile === profile &&
          ['enabled', 'available', 'relay'].every(
            (k) => typeof data[k] === 'boolean',
          ),
      );
      check(Array.isArray(data.contacts) && data.contacts.length <= 32);
      const ids = new Set();
      for (const c of data.contacts) {
        const allowed = c.groupKeys === undefined ? directFields : groupFields;
        check(
          Object.keys(c).every((k) => allowed.has(k)) &&
            chars(c.id, 43) &&
            !ids.has(c.id) &&
            labelOk(c.name) &&
            portraitOk(c.avatar) &&
            (c.silenced === undefined || typeof c.silenced === 'boolean') &&
            hex(c.signingKey) &&
            hex(c.key) &&
            (c.groupKeys === undefined
              ? hex(c.peerKey) && c.key !== c.peerKey && chars(c.ticket, 86)
              : c.peerKey === undefined &&
                Array.isArray(c.groupKeys) &&
                c.groupKeys.length === 3 &&
                new Set(c.groupKeys).size === 3 &&
                c.groupKeys.includes(c.key) &&
                c.groupKeys.every((k) => hex(k) && k !== '0'.repeat(64)) &&
                Array.isArray(c.lastBySeat) &&
                c.lastBySeat.length === 3 &&
                c.lastBySeat.every((n) => Number.isSafeInteger(n) && n >= 0) &&
                chars(c.ticket, 87) &&
                c.ticket.startsWith('G')) &&
            (c.room === undefined || chars(c.room, 43)) &&
            Number.isSafeInteger(c.last) &&
            c.last >= 0 &&
            publicHex(createPublicKey(privateKey(c))) === c.key,
        );
        ids.add(c.id);
      }
      // Rebuild the complete graph from the validated bindings. Reject
      // swapped contacts, substituted placements, forged seats, extra fields
      // or a membership that points at another relationship.
      if (adopt) {
        check(Object.keys(data).length === 5);
        write(data, info);
      } else check(isDeepStrictEqual(snapshot(data), stored));
      return data;
    } finally {
      fs.closeSync(fd);
    }
  }
  function write(data, source) {
    const json = JSON.stringify(snapshot(data));
    check(Buffer.byteLength(json) <= maxSavedBytes);
    const tmp = path + '.' + nonce();
    const fd = fs.openSync(tmp, 'wx', 0o600);
    try {
      try {
        fs.writeFileSync(fd, json);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      if (source) {
        const current = fs.lstatSync(path);
        check(
          current.dev === source.dev &&
            current.ino === source.ino &&
            current.ctimeMs === source.ctimeMs &&
            current.size === source.size,
        );
      }
      fs.renameSync(tmp, path);
      syncDirectory(home);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }
  return { read, write };
}

// Fixed HTTPS destination, no redirects or proxy credentials. Bound even a
// chunked response and give the whole request a deadline, including DNS.
function post(body) {
  const data = Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const req = request(
      origin + '/v1/tv',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': data.length,
        },
        signal: AbortSignal.timeout(requestTimeout),
      },
      async (response) => {
        try {
          const chunks = [];
          let size = 0;
          for await (const chunk of response) {
            check((size += chunk.length) <= 4096);
            chunks.push(chunk);
          }
          if (response.statusCode !== 200)
            throw Object.assign(new Error('TV request failed'), {
              status: response.statusCode,
            });
          resolve(JSON.parse(Buffer.concat(chunks)));
        } catch (e) {
          reject(e);
        }
      },
    );
    req.once('error', reject);
    req.end(data);
  });
}

function tvGardens(
  home,
  profile,
  send,
  transport = post,
  now = Date.now,
  schedule = setTimeout,
) {
  check(hex(profile));
  const file = settings(home, profile);
  let data,
    pending,
    call,
    timer,
    closed = false,
    online = true,
    serviceCheck = '',
    backoff = pollInterval;
  let state = 'idle',
    message = '',
    revision = 0;
  function publish(next = state, text = '', missed = false) {
    if (closed) return;
    state = next;
    message = text;
    send({
      view: {
        state,
        message,
        ...(missed ? { missed: true } : {}),
        online,
        serviceCheck,
        enabled: !!data?.enabled,
        available: !!data?.available,
        relay: !!data?.relay,
        contacts: data?.enabled
          ? data.contacts.map(
              ({ id, name, avatar, key, groupKeys, silenced = false }) => ({
                ...(groupKeys
                  ? { group: true, seat: groupKeys.indexOf(key) + 1 }
                  : {}),
                id,
                name,
                avatar,
                silenced,
              }),
            )
          : [],
        ...(state === 'invite' || state === 'trioInvite'
          ? {
              code: pending.code,
              codeUntil: pending.until,
              codeKind: pending.codeKind,
            }
          : { code: '' }),
        safety: [
          'verify',
          'confirming',
          'trioVerify',
          'relayVerify',
          'saveTrioVerify',
          'trioWaiting',
        ].includes(state)
          ? pending.safety
          : '',
        contactId: pending?.handle || call?.item.id || '',
        ...(call?.item.groupKeys
          ? {
              groupRelay: call.relay,
              ...(state === 'incoming' ? { callerSeat: call.callerSeat } : {}),
            }
          : {}),
        ...(state === 'incoming' && !call.item.groupKeys
          ? { relayOffered: call.relayOffered }
          : {}),
        inviteId: state === 'incoming' ? call.handle : '',
      },
    });
  }
  function save(changes) {
    const next = { ...data, ...changes };
    file.write(next);
    data = next;
  }
  function advance() {
    serviceCheck = '';
    clearTimeout(timer);
    timer = undefined;
    return ++revision;
  }
  // A picked-up room can stay busy for four hours if both TVs lose power.
  // Keep just its opaque id beside the existing private ticket until the
  // broker acknowledges end. Never persist media permission or a room token.
  const ending = new Map();
  function endRoom(item, id) {
    const previous = ending.get(item.id);
    if (previous?.id === id) return previous.done;
    const done = transport({ action: 'end', ticket: item.ticket, id })
      .then(() => {
        if (closed) return;
        const current = data.contacts.find((c) => c.id === item.id);
        if (current?.room !== id) return;
        save({
          contacts: data.contacts.map((c) =>
            c === current ? { ...c, room: undefined } : c,
          ),
        });
      })
      .finally(() => {
        if (ending.get(item.id)?.id === id) ending.delete(item.id);
      });
    ending.set(item.id, { id, done });
    return done;
  }
  function release() {
    if (pending?.secret)
      void transport({ action: 'cancel', secret: pending.secret }).catch(
        () => {},
      );
    if (call?.id) void endRoom(call.item, call.id).catch(() => {});
    pending = call = undefined;
  }
  function finish(reason = '', missed = false) {
    advance();
    release();
    publish(reason ? 'error' : 'idle', reason, missed);
    // Error feedback must not block future rings if the panel was closed
    // or a call ended while Home was in the background.
    listen();
  }
  function wait(ms, callback) {
    const at = revision;
    timer = schedule(() => {
      if (at !== revision || closed) return;
      timer = undefined;
      return run(callback, at);
    }, ms);
    timer?.unref?.();
  }
  function run(callback, at, failure) {
    return (async () => callback(at))().catch((e) => {
      if (at !== revision || closed) return;
      if (state === 'incoming') {
        // Stop showing a stale offer as soon as we lose the caller. The
        // recorded stamp also prevents it ringing again after reconnect.
        online = false;
        return finish();
      }
      if (failure) return finish(failure);
      if (call?.item.groupKeys && call.relay && [429, 503].includes(e.status))
        return finish('The group relay is unavailable. Try again later.');
      if (e.status === 503 && state === 'creating')
        return finish(
          'This service is unavailable. Check your connection or try a direct code.',
        );
      finish(
        {
          410: 'That code expired. Get a new one.',
          409: 'That TV is busy. Try again shortly.',
          429: 'Please wait a minute and try again.',
          403: 'TV connections are unavailable on this network.',
        }[e.status] ||
          'Could not connect. Check your connection and try again.',
      );
    });
  }
  // This one-shot check must never suspend incoming rings, send a ticket,
  // grant a relay pass or choose a connection. Ignore results after navigation
  // into a call, a change of settings or shutdown.
  async function checkService(at) {
    if (serviceCheck === 'checking') return;
    serviceCheck = 'checking';
    publish();
    let result;
    try {
      const response = await transport({ action: 'check' });
      check(
        Number.isSafeInteger(response.time) &&
          typeof response.relay === 'boolean',
      );
      result =
        Math.abs(now() - response.time) > 120000
          ? 'clock'
          : response.relay
            ? 'relay'
            : 'direct';
    } catch (error) {
      result =
        error.status === 403
          ? 'restricted'
          : error.status === 429
            ? 'busy'
            : 'offline';
    }
    if (closed || revision !== at || state !== 'idle') return;
    if (['clock', 'direct', 'relay'].includes(result)) {
      // A full minute of backoff can miss a whole call. Shorten only a
      // pending wait. An in-flight poll may already have an invitation.
      const delayed = timer !== undefined && backoff > pollInterval;
      online = true;
      backoff = pollInterval;
      if (delayed) {
        advance();
        listen();
      }
    }
    serviceCheck = result;
    publish();
  }
  function listen() {
    if (
      data?.enabled &&
      data.available &&
      data.contacts.some((c) => !c.silenced) &&
      (state === 'idle' || state === 'error')
    )
      wait(backoff, poll);
  }
  let pollAfter, cleanupAfter;
  async function poll(at) {
    // The broker returns an index into this exact request. Never send the
    // ticket of a silenced contact or resolve that index in the full list.
    const eligible = data.contacts.filter((c) => !c.silenced);
    // Retry one interrupted hang-up alongside a normal poll, without
    // contacting silenced households or delaying another incoming call.
    // Rotate independently of incoming rings. One unreachable room must
    // not keep every other household's relay grants alive until expiry.
    const rooms = eligible.filter((c) => c.room);
    if (rooms.length) {
      const next = rooms.findIndex((c) => c.id === cleanupAfter) + 1;
      const stale = rooms[next % rooms.length];
      cleanupAfter = stale.id;
      void endRoom(stale, stale.room).catch(() => {});
    }
    // The broker reports only the first pending caller. After an invalid or
    // already seen ring, start with the next TV on the next scheduled poll.
    const offset = eligible.findIndex((c) => c.id === pollAfter) + 1;
    const listening = eligible.slice(offset).concat(eligible.slice(0, offset));
    const started = now();
    let response;
    try {
      response = await transport({
        action: 'poll',
        tickets: listening.map((c) => c.ticket),
      });
      check(response.state === 'waiting' || response.state === 'ringing');
    } catch (error) {
      if (at !== revision) return;
      // Keep room for another check during a one-minute ring when Wi-Fi
      // recovers. A busy service or an unexpected reply keeps the long wait.
      const disconnected = !error?.status && connectionErrors.has(error?.code);
      backoff = Math.min(backoff * 2, disconnected ? 16000 : 60000);
      if (online) {
        online = false;
        publish(state, message);
      }
      return listen();
    }
    if (at !== revision) return;
    backoff = pollInterval;
    if (!online) {
      online = true;
      publish(state, message);
    }
    const item = Number.isInteger(response.index) && listening[response.index];
    pollAfter = undefined;
    if (response.state !== 'ringing' || !item) return listen();
    if (!receiveRing(item, response, started)) {
      pollAfter = item.id;
      listen();
    }
  }
  function receiveRing(item, response, started) {
    // A reply may have been queued across suspend. Leave the invitation
    // unconsumed so the next poll can still ring if it is actually live.
    const received = now();
    if (received < started || received - started >= requestTimeout) return false;
    if (!validRing(item, response, received)) return false;
    // Record before surfacing, including across restarts. Never ring twice.
    save({
      contacts: data.contacts.map((c) =>
        c.id === item.id
          ? {
              ...c,
              ...(item.groupKeys
                ? {
                    lastBySeat: item.lastBySeat.map((n, i) =>
                      i === response.caller ? response.stamp : n,
                    ),
                  }
                : { last: response.stamp }),
              room: response.id,
            }
          : c,
      ),
    });
    call = {
      item,
      handle: nonce(),
      id: response.id,
      host: false,
      ...(item.groupKeys ? { callerSeat: response.caller + 1 } : {}),
      // Keep the signed offer separate from this household's permission.
      relayOffered: response.relay,
      relay: item.groupKeys ? response.relay : data.relay && response.relay,
      until: now() + 60000,
    };
    serviceCheck = '';
    online = true;
    backoff = pollInterval;
    pollAfter = undefined;
    publish('incoming');
    wait(1500, status);
    return true;
  }
  // The broker may commit the operation just before Wi-Fi drops. Replay
  // only an idempotent read or an already approved, identical decision.
  // Creating an invitation, joining and ringing must never be retried here.
  async function recoverReply(at, body, until) {
    check(
      [
        'pair',
        'confirm',
        'trio',
        'approve-trio',
        'approve-relay-trio',
        'save-trio',
        'status',
        'answer',
      ].includes(body.action),
    );
    return retryOnce(at, until, () => transport(body));
  }
  async function retryOnce(at, until, send) {
    try {
      return await send();
    } catch (e) {
      if (at !== revision || closed) return;
      if (e.status && ![408, 502, 503, 504].includes(e.status)) throw e;
      if (now() + 500 >= until) throw e;
      await new Promise((resolve) => setTimeout(resolve, 500));
      if (at !== revision || closed) return;
      if (now() >= until) throw e;
      return send();
    }
  }
  function pairingExpired() {
    if (now() < pending.until) return false;
    finish('That code expired. Get a new one.');
    return true;
  }
  async function pair(at) {
    if (pairingExpired()) return;
    const result = await recoverReply(
      at,
      { action: 'pair', secret: pending.secret },
      pending.until,
    );
    if (at !== revision) return;
    if (pairingExpired()) return;
    if (result.state === 'waiting') check(!pending.peerKey);
    else {
      const { peerKey } = result;
      check(
        hex(peerKey) &&
          peerKey !== '0'.repeat(64) &&
          peerKey !== pending.key &&
          (!pending.peerKey || pending.peerKey === peerKey),
      );
      if (result.state === 'paired') {
        check(
          state === 'confirming' &&
            pending.peerKey === peerKey &&
            chars(result.ticket, 86),
        );
        const { name, avatar, key, signingKey } = pending;
        save({
          contacts: [
            ...data.contacts,
            {
              id: nonce(),
              name,
              avatar,
              key,
              signingKey,
              peerKey,
              ticket: result.ticket,
              last: 0,
            },
          ],
        });
        pending = undefined;
        return finish();
      }
      check(result.state === 'verify');
      if (!pending.peerKey) {
        pending.peerKey = peerKey;
        pending.safety = fingerprint(pending.key, peerKey);
        publish('verify');
      }
    }
    wait(1800, pair);
  }
  async function trio(at) {
    const p = pending;
    if (pairingExpired()) return;
    const result = await recoverReply(
      at,
      { action: 'trio', secret: p.secret },
      p.until,
    );
    if (at !== revision || closed) return;
    if (pairingExpired()) return;
    if (result.state === 'waiting') check(!p.roster);
    else {
      const keys = result.roster;
      check(
        Array.isArray(keys) &&
          keys.length === 3 &&
          new Set(keys).size === 3 &&
          keys.includes(p.key) &&
          keys.every((k) => hex(k) && k !== '0'.repeat(64)),
      );
      check(result.relay === undefined || result.relay === true);
      const relay = result.relay === true;
      check(result.save === undefined || result.save === true);
      const persist = result.save === true;
      check(!persist || !relay);
      if (p.requestedSave !== undefined) check(p.requestedSave === persist);
      if (p.roster) check(p.persist === persist);
      if (persist && data.contacts.length >= 32)
        return finish('Remove a saved TV before pairing another.');
      check(!persist || result.state === 'saved' || result.state === 'verify');
      if (p.requestedRelay !== undefined) check(p.requestedRelay === relay);
      if (p.roster)
        check(p.trioRelay === relay && p.roster.every((k, i) => k === keys[i]));
      check(result.pass === undefined || (result.state === 'ready' && relay));
      if (result.state === 'saved') {
        check(
          persist &&
            p.roster &&
            state === 'trioWaiting' &&
            chars(result.ticket, 87) &&
            result.ticket.startsWith('G') &&
            result.token === undefined,
        );
        let name = 'Family group';
        for (let i = 2; labelTaken(data.contacts, name); i++)
          name = 'Family group ' + i;
        save({
          contacts: [
            ...data.contacts,
            {
              id: nonce(),
              name,
              avatar: 3,
              groupKeys: p.roster,
              key: p.key,
              signingKey: p.signingKey,
              last: 0,
              lastBySeat: [0, 0, 0],
              ticket: result.ticket,
            },
          ],
        });
        // Other screens have a separate pickup. Never cancel their saved setup.
        pending = undefined;
        return finish();
      }
      if (result.state === 'ready') {
        check(state === 'trioWaiting' && p.roster && chars(result.token, 43));
        if (relay) check(result.pass?.address === relayAddress);
        advance();
        publish('active');
        send({
          launch: {
            attempt: p.attempt,
            until: p.until,
            trio: true,
            profile: {
              origin,
              discovery: 'stun:connect.crux.garden:3478',
              token: result.token,
              signingKey: p.signingKey,
              groupKeys: p.roster,
              ...(relay ? { pass: result.pass } : {}),
            },
          },
        });
        return;
      }
      check(result.state === 'verify');
      if (!p.roster) {
        p.roster = keys.slice();
        p.trioRelay = relay;
        p.persist = persist;
        p.safety = String(
          createHash('sha256')
            .update(
              (persist
                ? 'Crux TV saved trio v1\n'
                : relay
                  ? 'Crux TV relay trio v1\n'
                  : 'Crux TV trio v1\n') + keys.join('\n'),
            )
            .digest()
            .readUIntBE(0, 6) % 100000000,
        ).padStart(8, '0');
        publish(
          persist ? 'saveTrioVerify' : relay ? 'relayVerify' : 'trioVerify',
        );
      }
    }
    wait(1500, trio);
  }
  async function startPair(at, action, code) {
    const group = action.endsWith('-trio');
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const key = publicHex(publicKey);
    const signingKey = Buffer.from(
      privateKey.export({ format: 'jwk' }).d,
      'base64url',
    ).toString('hex');
    // The service starts the clock when it receives the request. A
    // suspended TV cannot give a delayed reply another five minutes.
    const until = now() + 300000;
    publish(code ? 'joining' : 'creating');
    const result = await transport(
      code ? { action, code, key } : { action, key },
    );
    check(chars(result.secret, 43));
    if (at !== revision)
      return transport({ action: 'cancel', secret: result.secret });
    if (!code) check(codeOk(result.code));
    pending = {
      key,
      signingKey,
      code: code ? '' : result.code,
      codeKind: !group
        ? 'pair'
        : action === 'create-saved-trio'
          ? 'save'
          : action === 'create-relay-trio'
            ? 'relay'
            : 'direct',
      secret: result.secret,
      ...(group
        ? {
            handle: nonce(),
            requestedRelay: code ? undefined : action === 'create-relay-trio',
            requestedSave: code ? undefined : action === 'create-saved-trio',
          }
        : {}),
      until,
    };
    if (pairingExpired()) return;
    online = true;
    backoff = pollInterval;
    publish(
      group
        ? code
          ? 'trioJoining'
          : 'trioInvite'
        : code
          ? 'joining'
          : 'invite',
    );
    wait(500, group ? trio : pair);
  }
  async function ring(at, item, relay, attempt) {
    call = { item, host: true, relay, attempt, until: now() + 60000 };
    publish('calling');
    // An interrupted call may still own the room on restart. Repeat only
    // the old room's idempotent hang-up if its response was lost. Waking
    // during cleanup must not give a queued dial a fresh minute to ring.
    if (item.room) {
      await retryOnce(at, call.until, () => endRoom(item, item.room));
      if (at !== revision || callExpired()) return;
    }
    const body = {
      action: item.groupKeys ? 'ring-group' : 'ring',
      ticket: item.ticket,
      relay,
      stamp: now(),
      nonce: nonce(),
    };
    body.proof = sign(
      null,
      item.groupKeys
        ? groupProof(item.groupKeys, item.groupKeys.indexOf(item.key), body)
        : ringText(item.key, item.peerKey, body),
      privateKey(item),
    ).toString('base64url');
    let result;
    try {
      result = await transport(body);
    } catch (error) {
      // When both households call at once, the first invitation wins.
      // Check only this TV or group. A conflict alone proves nothing, and
      // the outgoing route choice never counts as answering the other call.
      if (
        error.status === 409 &&
        !closed &&
        at === revision &&
        data.available &&
        !item.silenced
      ) {
        if (callExpired()) return;
        const started = now();
        const offer = await transport({
          action: 'poll',
          tickets: [item.ticket],
        }).catch(() => undefined);
        if (closed || at !== revision || callExpired()) return;
        if (
          offer?.state === 'ringing' &&
          offer.index === 0 &&
          receiveRing(item, offer, started)
        )
          return;
        throw error;
      }
      // The broker may have started ringing before the response was lost.
      // Look up this exact receipt once. Never repeat a ring, switch routes
      // or retry a denial. Back may precede the error itself. Look up
      // the receipt even then so late cleanup can stop the other TV.
      if (closed) return;
      if (error.status && ![408, 502, 503, 504].includes(error.status))
        throw error;
      result = await transport({
        action: 'find-ring',
        ticket: item.ticket,
        nonce: body.nonce,
      });
    }
    check(chars(result.id, 43) && result.state === 'ringing');
    if (at !== revision)
      return transport({ action: 'end', ticket: item.ticket, id: result.id });
    call.id = result.id;
    if (callExpired()) return;
    save({
      contacts: data.contacts.map((c) =>
        c.id === item.id ? { ...c, room: result.id } : c,
      ),
    });
    online = true;
    backoff = pollInterval;
    wait(1200, status);
  }
  function callExpired() {
    if (now() < call.until) return false;
    finish(
      call.host
        ? 'No answer. Try calling again.'
        : call.accepted
          ? 'This call expired. Try again.'
          : '',
      state === 'incoming',
    );
    return true;
  }
  async function status(at, answer = false) {
    if (callExpired()) return;
    const body = {
      action: answer ? 'answer' : 'status',
      ticket: call.item.ticket,
      id: call.id,
      ...(answer ? { relay: call.relay } : {}),
    };
    // A passive receiver must dismiss a stale ring if the caller disappears.
    const result =
      call.host || answer || call.accepted
        ? await recoverReply(at, body, call.until)
        : await transport(body);
    // A connected reply can be queued while the TV sleeps. Do not
    // launch a helper or use a relay pass once the local offer has expired.
    if (at !== revision || callExpired()) return;
    check(result.id === call.id);
    if (result.state === 'ended')
      return finish(
        call.item.groupKeys && (call.host || call.accepted)
          ? 'The group call ended before everyone joined.'
          : call.host
            ? 'The other TV didn’t answer.'
            : '',
        state === 'incoming',
      );
    if (result.state === 'ringing' && (!answer || call.item.groupKeys))
      return wait(1500, status);
    check(
      result.state === 'connected' &&
        (call.host || answer || call.accepted) &&
        chars(result.token, 43),
    );
    if (result.pass) check(call.relay && result.pass.address === relayAddress);
    if (call.item.groupKeys) {
      check(call.relay === !!result.pass);
      publish('active');
      send({
        launch: {
          attempt: call.attempt,
          until: call.until,
          trio: true,
          profile: {
            origin,
            discovery: 'stun:connect.crux.garden:3478',
            token: result.token,
            signingKey: call.item.signingKey,
            groupKeys: call.item.groupKeys,
            ...(call.relay ? { pass: result.pass } : {}),
          },
        },
      });
      return;
    }
    const { signingKey, peerKey } = call.item;
    publish('active');
    send({
      launch: {
        attempt: call.attempt,
        until: call.until,
        host: call.host,
        profile: {
          origin,
          discovery: 'stun:connect.crux.garden:3478',
          signingKey,
          peerKey,
          token: result.token,
          ...(result.pass ? { pass: result.pass } : {}),
        },
      },
    });
  }
  function action(req) {
    if (closed || !req || typeof req.action !== 'string') return;
    const op = req.action;
    if (op === 'init' && !data) {
      try {
        data = file.read();
      } catch {
        return publish(
          'error',
          'Could not open saved TVs. Check the owner profile.',
        );
      }
      publish();
      listen();
      return;
    }
    if (!data) return;
    if (state === 'active') {
      // The OS helper can finish after a retry to the same household.
      // Match the local decision, never just the contact or group.
      if (!chars(req.attempt, 32) || req.attempt !== (call || pending)?.attempt)
        return;
      if (op === 'cancel') return finish();
      if (op === 'finished')
        finish(req.ok ? '' : 'Could not start the call. Please try again.');
      return;
    }
    if (op === 'cancel') return finish();
    if (op === 'disable') {
      advance();
      release();
      return run(() => {
        save({ enabled: false });
        publish('idle');
      }, revision);
    }
    if (state === 'idle') {
      if (op === 'enable' && !data.enabled)
        return run(() => {
          save({ enabled: true });
          publish();
          listen();
        }, advance());
      if (!data.enabled) return;
      if (op === 'check') return checkService(revision);
      const item = data.contacts.find((c) => c.id === req.id);
      if (
        (op === 'availability' || op === 'relay') &&
        typeof req.value === 'boolean'
      )
        return run(() => {
          save({ [op === 'relay' ? 'relay' : 'available']: req.value });
          publish();
          listen();
        }, advance());
      if (
        op === 'rename' &&
        item &&
        labelOk(req.name) &&
        labelTaken(data.contacts, req.name, item)
      )
        return publish();
      if (
        item &&
        ((op === 'rename' && labelOk(req.name) && portraitOk(req.avatar)) ||
          (op === 'silence' && typeof req.value === 'boolean'))
      )
        return run(
          () => {
            // Edit local contact settings only. Never replace the pinned peer or
            // reset the signed invitation replay guard from a display request.
            const updated =
              op === 'silence'
                ? { ...item, silenced: req.value }
                : {
                    ...item,
                    name: req.name.trim(),
                    avatar: req.avatar,
                  };
            save({
              contacts: data.contacts.map((c) => (c === item ? updated : c)),
            });
            publish();
            listen();
          },
          advance(),
          'Could not save TV changes. Check storage and try again.',
        );
      if (op === 'forget' && item)
        return run(() => {
          save({ contacts: data.contacts.filter((c) => c !== item) });
          // This may be the only TV back after a power loss. Release the
          // interrupted room once, without keeping a ticket for later or
          // making local removal depend on the network.
          if (item.room) void endRoom(item, item.room).catch(() => {});
          publish();
          listen();
        }, advance());
      if (
        [
          'create',
          'create-trio',
          'create-relay-trio',
          'create-saved-trio',
        ].includes(op) ||
        (['join', 'join-trio'].includes(op) && codeOk(req.code))
      ) {
        if (
          ['create', 'join', 'create-saved-trio'].includes(op) &&
          data.contacts.length >= 32
        )
          return finish('Remove a saved TV before pairing another.');
        return run(
          (at) =>
            startPair(
              at,
              op,
              op === 'join' || op === 'join-trio' ? req.code : '',
            ),
          advance(),
        );
      }
      if (!chars(req.attempt, 32)) return;
      if ((op === 'call-group' || op === 'call-group-relay') && item?.groupKeys)
        return run(
          (at) => ring(at, item, op === 'call-group-relay', req.attempt),
          advance(),
        );
      if (
        ['call', 'call-direct', 'call-fallback'].includes(op) &&
        item &&
        !item.groupKeys
      )
        return run(
          (at) =>
            ring(
              at,
              item,
              op === 'call' ? data.relay : op === 'call-fallback',
              req.attempt,
            ),
          advance(),
        );
    }
    if (
      ((op === 'save-trio' && state === 'saveTrioVerify') ||
        (op === 'approve-trio' && state === 'trioVerify') ||
        (op === 'approve-relay-trio' && state === 'relayVerify')) &&
      req.id === pending.handle &&
      req.safety === pending.safety
    ) {
      if (pairingExpired()) return;
      if (op !== 'save-trio') {
        if (!chars(req.attempt, 32)) return;
        pending.attempt = req.attempt;
      }
      publish('trioWaiting');
      return run(async (at) => {
        await recoverReply(
          at,
          {
            action: op,
            secret: pending.secret,
            roster: pending.roster,
          },
          pending.until,
        );
        if (at === revision && !closed) wait(400, trio);
      }, advance());
    }
    if (
      op === 'confirm' &&
      state === 'verify' &&
      req.safety === pending.safety &&
      labelOk(req.name) &&
      portraitOk(req.avatar)
    ) {
      if (labelTaken(data.contacts, req.name)) return publish();
      if (pairingExpired()) return;
      pending.name = req.name.trim();
      pending.avatar = req.avatar;
      publish('confirming');
      return run(async (at) => {
        await recoverReply(
          at,
          {
            action: 'confirm',
            secret: pending.secret,
            peerKey: pending.peerKey,
          },
          pending.until,
        );
        if (at === revision) wait(400, pair);
      }, advance());
    }
    if (
      state === 'incoming' &&
      req.id === call.item.id &&
      req.inviteId === call.handle
    ) {
      if (op === 'decline') return finish();
      if (!chars(req.attempt, 32)) return;
      if (call.item.groupKeys) {
        if (op !== (call.relay ? 'answer-group-relay' : 'answer-group')) return;
      } else if (op === 'answer-fallback' && call.relayOffered) {
        call.relay = true;
      } else if (op === 'answer-direct') {
        call.relay = false;
      } else if (op !== 'answer') return;
      call.attempt = req.attempt;
      call.accepted = true;
      publish('starting');
      return run((at) => status(at, true), advance());
    }
  }
  return {
    action,
    close() {
      closed = true;
      advance();
      release();
    },
  };
}
module.exports = { tvGardens };
