// One household-operated broker with native TLS or a trusted HTTPS proxy. Expose only the two
// POST paths. Never forward caller-supplied headers or log request bodies.
// The persistent key authenticates opaque TV tickets. All rendezvous state
// is volatile, independent of Home accounts, contacts, files and devices.
'use strict';
const http = require('node:http');
const https = require('node:https');
const { isIP, SocketAddress } = require('node:net');
const {
  randomBytes,
  randomInt,
  createHmac,
  timingSafeEqual,
} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { meetingChannel } = require('./visit-meeting.cjs');

const minute = 60_000;
const hour = 60 * minute;
const random = () => randomBytes(32).toString('base64url');
const validId = (v) => typeof v === 'string' && /^[a-zA-Z0-9_-]{43}$/.test(v);
const validKey = (v) =>
  typeof v === 'string' && /^[0-9a-f]{64}$/.test(v) && !/^0+$/.test(v);

class Refusal extends Error {}
function check(value, status = 400) {
  if (!value) throw new Refusal(status);
}

// Apply limits globally, even if an untrusted client forges proxy headers.
// Counts include bad attempts. A single counter cannot grow past its limit.
function limit(count, duration = minute, perPair) {
  const entries = [];
  return (now, pair) => {
    while (entries.length && entries[0].time <= now - duration) entries.shift();
    check(entries.length < count, 429);
    // Only the bounded relay issuance window retains pair identifiers.
    if (perPair)
      check(
        entries.filter((entry) => entry.pair === pair).length < perPair,
        429,
      );
    entries.push({ time: now, pair });
  };
}

function ticketCodec(key) {
  check(Buffer.isBuffer(key) && key.length === 32);
  const serviceKey = Buffer.from(key);
  function tag(id, side) {
    return createHmac('sha256', serviceKey)
      .update('crux-tv-1/' + side + '/')
      .update(id)
      .digest();
  }
  return {
    issue(group = false) {
      // Group tickets are separate from private pairs, even for the same TVs.
      const id = randomBytes(32);
      return (group ? [0, 1, 2] : [0, 1]).map(
        (side) =>
          (group ? 'G' : '') +
          Buffer.concat([id, tag(id, group ? 'group/' + side : side)]).toString(
            'base64url',
          ),
      );
    },
    read(value) {
      const group =
        typeof value === 'string' &&
        value.length === 87 &&
        value.startsWith('G');
      if (group) value = value.slice(1);
      check(
        typeof value === 'string' && /^[a-zA-Z0-9_-]{86}$/.test(value),
        403,
      );
      const bytes = Buffer.from(value, 'base64url');
      check(bytes.toString('base64url') === value, 403);
      const id = bytes.subarray(0, 32);
      const mac = bytes.subarray(32);
      if (group) {
        const sides = [0, 1, 2].filter((side) =>
          timingSafeEqual(tag(id, 'group/' + side), mac),
        );
        check(sides.length === 1, 403);
        return {
          pair: 'group/' + id.toString('hex'),
          side: sides[0],
          group: true,
        };
      }
      const first = timingSafeEqual(tag(id, 0), mac);
      const second = timingSafeEqual(tag(id, 1), mac);
      check(first !== second, 403);
      return { pair: id.toString('hex'), side: first ? 0 : 1 };
    },
  };
}

function privateDir(dir) {
  check(typeof dir === 'string' && path.resolve(dir) === dir);
  // Standard macOS temporary directories use system aliases.
  if (process.platform === 'darwin' && /^\/(?:tmp|var)(?:\/|$)/.test(dir))
    dir = '/private' + dir;
  const stat = fs.lstatSync(dir);
  check(
    stat.isDirectory() &&
      stat.uid === process.geteuid() &&
      (stat.mode & 0o7777) === 0o700 &&
      fs.realpathSync.native(dir) === dir,
  );
  return stat;
}

function privateFile(info) {
  check(
    info.isFile() &&
      info.uid === process.geteuid() &&
      info.nlink === 1 &&
      (info.mode & 0o7777) === 0o600,
  );
}

function pilotAddress(value) {
  if (typeof value !== 'string' || value.includes('%')) return;
  const family = isIP(value);
  if (family === 4 && value !== '0.0.0.0') return value;
  if (family === 6) {
    const { address } = new SocketAddress({ address: value, family: 'ipv6' });
    if (address !== '::' && !address.startsWith('::ffff:')) return address;
  }
}

// Both headers must be overwritten by the HTTPS terminator. Never trust a
// forwarded chain. An ordinary loopback caller cannot assert a household IP.
function pilotAdmission(config, key) {
  check(config && Object.keys(config).length === 2);
  const { proxyKey, addresses } = config;
  check(
    validId(proxyKey) &&
      Buffer.from(proxyKey, 'base64url').toString('base64url') === proxyKey &&
      key.toString('base64url') !== proxyKey,
  );
  check(Array.isArray(addresses) && addresses.length && addresses.length <= 32);
  const approved = new Set(addresses.map(pilotAddress));
  check(!approved.has(undefined) && approved.size === addresses.length);
  const expected = Buffer.from(proxyKey);
  function proxy(headers) {
    const supplied = headers['x-crux-tv-proxy'];
    check(
      validId(supplied) &&
        timingSafeEqual(Buffer.from(supplied), expected) &&
        approved.has(pilotAddress(headers['x-crux-tv-ip'])),
      403,
    );
  }
  return { proxy, allows: (address) => approved.has(pilotAddress(address)) };
}

function relayWriter({ grants, address }) {
  const root = privateDir(grants);
  const match =
    typeof address === 'string' &&
    /^turns:((?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}):([1-9]\d{0,4})$/.exec(
      address,
    );
  check(match && match[1].length <= 253 && Number(match[2]) <= 65535);
  const sameFolder = () => {
    const current = privateDir(grants);
    check(current.dev === root.dev && current.ino === root.ino);
  };
  const issue = limit(16, hour, 4);
  let live = 0;
  return (now, until, pair, seats = 2) => {
    // A mesh needs one outbound allocation per peer, per seat.
    const cost = seats * (seats - 1);
    check(live + cost <= 8, 429);
    issue(now, pair);
    const files = [];
    const revoke = () => {
      for (const { file, info } of files) {
        try {
          sameFolder();
          const current = fs.lstatSync(file);
          if (current.dev === info.dev && current.ino === info.ino)
            fs.unlinkSync(file);
        } catch {
          // The relay independently enforces expiry even after a crash.
        }
      }
    };
    try {
      const passes = Array.from({ length: seats }, () => {
        sameFolder();
        const grant = {
          user: randomBytes(16).toString('hex'),
          credential: randomBytes(32).toString('hex'),
          expires: Math.floor(until / 1000),
        };
        const file = path.join(grants, grant.user + '.json');
        const fd = fs.openSync(file, 'wx', 0o600);
        try {
          const info = fs.fstatSync(fd);
          files.push({ file, info });
          privateFile(info);
          fs.writeFileSync(fd, JSON.stringify(grant));
        } finally {
          fs.closeSync(fd);
        }
        return { format: 'crux-family-relay-1', address, ...grant };
      });
      live += cost;
      return {
        passes,
        close() {
          live -= cost;
          revoke();
        },
      };
    } catch (error) {
      revoke();
      throw error;
    }
  };
}

function tvConnectServer({ key, relay, pilot, now = Date.now }) {
  return broker({ key, relay, pilot, now });
}

function broker({ key, relay, pilot, now = Date.now }, credentials) {
  const tickets = ticketCodec(key);
  // Isolated, programmatic loopback fixtures may omit the proxy. The CLI
  // requires a private, non-empty pilot file before opening its listener.
  const admit = pilot === undefined ? null : pilotAdmission(pilot, key);
  const grants = relay && relayWriter(relay);
  const codes = new Map();
  const secrets = new Map();
  const calls = new Map();
  const channels = new Map();
  // After pickup, retain only revocation handles beyond the meeting window.
  // The fixed three-TV visit ends for everyone when any one TV leaves.
  const leases = new Map();
  function lease(handles, close, until) {
    const item = {
      until,
      leave() {
        for (const secret of handles) leases.delete(secret);
        close();
      },
    };
    for (const secret of handles) leases.set(secret, item);
  }
  const seen = new Map();
  const request = limit(2400);
  const create = limit(12);
  const join = limit(24);
  const ring = limit(24);

  function forget(pair) {
    if (pair.token) {
      channels.get(pair.token)?.close();
      channels.delete(pair.token);
    }
    pair.grant?.close();
    codes.delete(pair.code);
    for (const secret of pair.secrets) secrets.delete(secret);
  }
  function end(pair, call) {
    calls.delete(pair);
    if (call.token) {
      channels.delete(call.token);
      call.channel.close();
      call.grant?.close();
    }
  }
  function sweep(time) {
    for (const pair of codes.values()) if (time >= pair.until) forget(pair);
    for (const item of leases.values()) if (time >= item.until) item.leave();
    for (const [id, call] of calls) if (time >= call.until) end(id, call);
    for (const [nonce, until] of seen) if (time > until) seen.delete(nonce);
  }

  function dispatch(body, time) {
    check(body && typeof body === 'object' && !Array.isArray(body));
    const { action, key, secret, ticket, id, relay, proof, nonce, stamp } =
      body;
    function exact(...fields) {
      check(
        Object.keys(body).length === fields.length + 1 &&
          fields.every((k) => Object.hasOwn(body, k)),
      );
    }
    if (action === 'check') {
      exact();
      return { time, relay: !!grants };
    }
    if (
      action === 'create' ||
      action === 'create-trio' ||
      action === 'create-saved-trio' ||
      action === 'create-relay-trio'
    ) {
      exact('key');
      const relayTrio = action === 'create-relay-trio';
      if (relayTrio) check(grants, 503);
      create(time);
      check(validKey(key));
      check(codes.size < 64, 429);
      let code;
      do {
        code = String(randomInt(100_000_000)).padStart(8, '0');
      } while (codes.has(code));
      const secret = random();
      const pair = {
        code,
        keys: [key],
        secrets: [secret],
        relayTrio,
        saveTrio: action === 'create-saved-trio',
        confirmed: Array(action === 'create' ? 2 : 3).fill(false),
        until: time + 5 * minute,
      };
      codes.set(code, pair);
      secrets.set(secret, pair);
      return { code, secret };
    }
    if (action === 'join' || action === 'join-trio') {
      exact('code', 'key');
      join(time);
      check(
        validKey(key) &&
          typeof body.code === 'string' &&
          /^\d{8}$/.test(body.code),
      );
      const pair = codes.get(body.code);
      const seats = action === 'join-trio' ? 3 : 2;
      check(pair?.confirmed.length === seats && pair.keys.length < seats, 410);
      check(!pair.keys.includes(key), 409);
      const secret = random();
      pair.keys.push(key);
      pair.secrets.push(secret);
      secrets.set(secret, pair);
      return { secret };
    }
    if (['pair', 'cancel', 'confirm'].includes(action)) {
      if (action === 'confirm') exact('secret', 'peerKey');
      else exact('secret');
      check(validId(secret));
      if (action === 'cancel' && leases.has(secret)) {
        leases.get(secret).leave();
        const group = secrets.get(secret);
        if (group) forget(group);
        return {};
      }
      const pair = secrets.get(secret);
      check(pair, 410);
      if (action === 'cancel') {
        forget(pair);
        return {};
      }
      const side = pair.secrets.indexOf(secret);
      check(pair.confirmed.length === 2, 409);
      const peerKey = pair.keys[1 - side];
      if (action === 'confirm') {
        check(peerKey && peerKey === body.peerKey, 409);
        pair.confirmed[side] = true;
        if (!pair.tickets && pair.confirmed.every(Boolean))
          pair.tickets = tickets.issue();
        return {};
      }
      if (!peerKey) return { state: 'waiting' };
      if (!pair.tickets) return { state: 'verify', peerKey };
      return { state: 'paired', peerKey, ticket: pair.tickets[side] };
    }
    // Each seat approves the same roster and purpose. Saving never opens media.
    if (
      action === 'trio' ||
      action === 'approve-trio' ||
      action === 'save-trio' ||
      action === 'approve-relay-trio'
    ) {
      if (action === 'trio') exact('secret');
      else exact('secret', 'roster');
      check(validId(secret));
      const group = secrets.get(secret);
      check(group?.confirmed.length === 3, 410);
      const side = group.secrets.indexOf(secret);
      if (action !== 'trio') {
        check(group.saveTrio === (action === 'save-trio'), 409);
        check(group.relayTrio === (action === 'approve-relay-trio'), 409);
        check(
          group.keys.length === 3 &&
            JSON.stringify(body.roster) === JSON.stringify(group.keys),
          409,
        );
        group.confirmed[side] = true;
        if (group.saveTrio) {
          if (!group.tickets && group.confirmed.every(Boolean))
            group.tickets = tickets.issue(true);
          return {};
        }
        if (!group.token && group.confirmed.every(Boolean)) {
          if (group.relayTrio) {
            group.relayUntil = time + 4 * hour;
            try {
              group.grant = grants(
                time,
                group.relayUntil,
                'temporary-trios',
                3,
              );
              group.passes = group.grant.passes;
              group.collected = new Set();
            } catch (error) {
              forget(group);
              throw error;
            }
          }
          group.token = random();
          channels.set(group.token, meetingChannel(group.token, 45000, 6));
          group.until = time + 5 * minute;
        }
        return {};
      }
      if (group.keys.length < 3) return { state: 'waiting' };
      if (group.saveTrio) {
        const review = { roster: group.keys, save: true };
        return group.tickets
          ? { ...review, state: 'saved', ticket: group.tickets[side] }
          : { ...review, state: 'verify' };
      }
      const shared = {
        roster: group.keys,
        ...(group.relayTrio ? { relay: true } : {}),
      };
      if (!group.token) return { state: 'verify', ...shared };
      if (group.grant) {
        group.collected.add(side);
        if (group.collected.size === 3) {
          lease(group.secrets, group.grant.close, group.relayUntil);
          group.grant = undefined;
        }
      }
      return {
        state: 'ready',
        ...shared,
        token: group.token,
        ...(group.relayTrio ? { pass: group.passes[side] } : {}),
      };
    }
    if (action === 'poll') {
      exact('tickets');
      check(
        Array.isArray(body.tickets) &&
          body.tickets.length > 0 &&
          body.tickets.length <= 32,
      );
      const contacts = body.tickets.map(tickets.read);
      for (const [index, { pair, side }] of contacts.entries()) {
        const call = calls.get(pair);
        if (
          call &&
          call.caller !== side &&
          !call.answers?.has(side) &&
          !call.token
        )
          return { state: 'ringing', id: call.id, index, ...call.invitation };
      }
      return { state: 'waiting' };
    }
    if (action === 'find-ring') {
      // A missing HTTP reply must never cause a second ring. Locate only
      // this side's live invitation, without answering, picking up a pass
      // or extending the room, even if the other side already answered.
      exact('ticket', 'nonce');
      check(validId(nonce));
      const { pair, side } = tickets.read(ticket);
      const call = calls.get(pair);
      if (call?.caller !== side || call.invitation.nonce !== nonce)
        return { state: 'ended' };
      return { state: 'ringing', id: call.id };
    }
    if (action === 'ring' || action === 'ring-group') {
      exact('ticket', 'relay', 'proof', 'stamp', 'nonce');
      ring(time);
      const { pair, side, group } = tickets.read(ticket);
      check(!!group === (action === 'ring-group'), 403);
      // Do not ring the other households for an unavailable relay-only route.
      if (group && relay === true) check(grants, 503);
      check(
        typeof relay === 'boolean' &&
          validId(nonce) &&
          typeof proof === 'string' &&
          /^[A-Za-z0-9_-]{86}$/.test(proof),
      );
      // Proof is opaque to this broker. Only the receiving TV can verify it
      // against its saved contact. Remember nonces throughout the time window.
      check(
        Number.isSafeInteger(stamp) && Math.abs(stamp - time) <= 2 * minute,
        410,
      );
      check(!seen.has(nonce) && !calls.has(pair), 409);
      check(calls.size < 32 && seen.size < 128, 429);
      const id = random();
      seen.set(nonce, stamp + 2 * minute);
      calls.set(pair, {
        id,
        caller: side,
        ...(group ? { answers: new Set([side]), collected: new Set() } : {}),
        invitation: {
          relay,
          proof,
          nonce,
          stamp,
          ...(group ? { caller: side } : {}),
        },
        until: time + minute,
      });
      return { state: 'ringing', id };
    }
    check(['end', 'status', 'answer'].includes(action) && validId(id));
    if (action === 'answer') {
      exact('ticket', 'id', 'relay');
      check(typeof relay === 'boolean');
    } else exact('ticket', 'id');
    const { pair, side, group } = tickets.read(ticket);
    const call = calls.get(pair);
    if (action === 'end') {
      if (call?.id === id) end(pair, call);
      return {};
    }
    if (call?.id !== id) return { state: 'ended', id };
    if (group) {
      if (action === 'answer') {
        check(side !== call.caller && relay === call.invitation.relay, 403);
        call.answers.add(side);
        if (!call.token && call.answers.size === 3) {
          const expires = time + 4 * hour;
          if (relay) {
            try {
              check(grants, 503);
              call.grant = grants(time, expires, pair, 3);
            } catch (error) {
              end(pair, call);
              throw error;
            }
          }
          call.token = random();
          call.channel = meetingChannel(call.token, 45000, 6);
          channels.set(call.token, call.channel);
          call.until = time + 90000;
          call.expires = expires;
        }
      }
      if (!call.token) return { state: 'ringing', id };
      call.collected.add(side);
      if (call.collected.size === 3) call.until = call.expires;
      return {
        state: 'connected',
        id,
        token: call.token,
        ...(call.grant ? { pass: call.grant.passes[side] } : {}),
      };
    }
    if (action === 'answer') {
      check(side !== call.caller, 403);
      if (call.token) check(call.answerRelay === relay, 409);
      else {
        const token = random();
        const channel = meetingChannel(token, 45000, 4);
        const until = time + 4 * hour;
        // Both viewers already approved direct. Relay permission is an
        // optional allowance, never a reason to stop a direct call.
        let grant = null;
        if (relay && call.invitation.relay && grants) {
          try {
            grant = grants(time, until, pair);
          } catch {
            /* Pin direct-only on failure, including answer retries. */
          }
        }
        Object.assign(call, {
          token,
          channel,
          // A caller that has already left cannot keep the other TV
          // occupied for the full visit. Only caller pickup extends it.
          until: time + 90000,
          expires: until,
          grant,
          answerRelay: relay,
        });
        channels.set(token, channel);
      }
    }
    if (!call.token) return { state: 'ringing', id };
    if (side === call.caller) call.until = call.expires;
    const result = { state: 'connected', id, token: call.token };
    if (call.grant) result.pass = call.grant.passes[side];
    return result;
  }

  const server = (credentials ? https : http).createServer(
    {
      ...credentials,
      requestTimeout: 10000,
      headersTimeout: 5000,
      connectionsCheckingInterval: 1000,
    },
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        if (credentials) {
          // No forwarded address or shared proxy secret is accepted here.
          check(
            req.socket.encrypted && admit.allows(req.socket.remoteAddress),
            403,
          );
        } else {
          check(req.socket.remoteAddress === '127.0.0.1', 403);
          admit?.proxy(req.headers);
        }
        const time = now();
        request(time);
        sweep(time);
        check(
          req.method === 'POST' &&
            !Object.hasOwn(req.headers, 'origin') &&
            req.headers['content-type'] === 'application/json',
          403,
        );
        if (req.url === '/v1/meet') {
          const channel = channels.get(req.headers.authorization?.slice(7));
          check(channel, 403);
          return channel.handle(req, res);
        }
        check(req.url === '/v1/tv' && !req.headers.authorization, 403);
        const size = Number(req.headers['content-length']);
        check(size > 0 && size <= 4096, 413);
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        if (res.destroyed) return;
        let body;
        try {
          const raw = Buffer.concat(chunks).toString('utf8');
          body = JSON.parse(raw);
          // These requests only contain plain ASCII identifiers, integer
          // timestamps and booleans. Do not accept ambiguous duplicate fields.
          check(JSON.stringify(body) === raw.replace(/[ \r\n\t]/g, ''));
        } catch {
          throw new Refusal(400);
        }
        const at = now();
        sweep(at);
        const reply = dispatch(body, at);
        res
          .writeHead(200, { 'Content-Type': 'application/json' })
          .end(JSON.stringify(reply));
      } catch (error) {
        if (!res.destroyed && !res.headersSent)
          res
            .writeHead(error instanceof Refusal ? Number(error.message) : 503, {
              Connection: 'close',
            })
            .end();
      }
    },
  );
  server.maxConnections = 80;
  const timer = setInterval(() => sweep(now()), 10000).unref();
  server.once('close', () => {
    clearInterval(timer);
    sweep(Infinity);
  });
  return server;
}

function readPrivate(file, max) {
  check(typeof file === 'string' && path.resolve(file) === file);
  privateDir(path.dirname(file));
  const fd = fs.openSync(
    file,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
  );
  try {
    const stat = fs.fstatSync(fd);
    privateFile(stat);
    check(stat.size > 0 && stat.size <= max);
    const data = Buffer.alloc(stat.size);
    check(fs.readSync(fd, data) === stat.size);
    return data;
  } finally {
    fs.closeSync(fd);
  }
}

// Keep the household addresses out of command arguments. Verify the whole
// list before creating anything. A new directory protects existing pairings
// even when two operators attempt the same setup at once.
function preparePilot(dir) {
  check(typeof dir === 'string' && path.resolve(dir) === dir);
  privateDir(path.dirname(dir));
  const input = Buffer.alloc(4097);
  let size = 0;
  for (;;) {
    const read = fs.readSync(0, input, size, input.length - size);
    if (!read) break;
    size += read;
    check(size <= 4096);
  }
  const addresses = input
    .subarray(0, size)
    .toString('utf8')
    .trim()
    .split(/\r?\n/);
  const pilot = { proxyKey: random(), addresses };
  const key = randomBytes(32);
  pilotAdmission(pilot, key);
  fs.mkdirSync(dir, { mode: 0o700 });
  privateDir(dir);
  fs.mkdirSync(path.join(dir, 'grants'), { mode: 0o700 });
  const options = { flag: 'wx', mode: 0o600, flush: true };
  fs.writeFileSync(path.join(dir, 'tv.key'), key, options);
  fs.writeFileSync(
    path.join(dir, 'pilot.json'),
    JSON.stringify(pilot, null, 2) + '\n',
    options,
  );
}

function configureTvConnect(args) {
  const [action, file, flag, config, port = '8776', address, grants] = args;
  if (action === '--prepare-pilot' && args.length === 2)
    return preparePilot(file);
  if (action === '--check-pilot' || action === '--serve-pilot') {
    check(args.length === 2 || (args.length === 3 && flag === '--relay'));
    privateDir(file);
    const relay =
      flag === '--relay'
        ? {
            address: 'turns:connect.crux.garden:5349',
            grants: path.join(file, 'grants'),
          }
        : undefined;
    const settings = readPilot(
      path.join(file, 'tv.key'),
      path.join(file, 'pilot.json'),
    );
    if (action === '--check-pilot') {
      ticketCodec(settings.key);
      pilotAdmission(settings.pilot, settings.key);
      if (relay) relayWriter(relay);
      return;
    }
    return tvConnectServer({ ...settings, relay }).listen(8776, '127.0.0.1');
  }
  if (['--create', '--create-pilot'].includes(action) && args.length === 2) {
    check(typeof file === 'string' && path.resolve(file) === file);
    privateDir(path.dirname(file));
    const data =
      action === '--create'
        ? randomBytes(32)
        : JSON.stringify({ proxyKey: random(), addresses: [] }, null, 2) + '\n';
    fs.writeFileSync(file, data, { flag: 'wx', mode: 0o600, flush: true });
    return;
  }
  check(
    action === '--serve' &&
      flag === '--pilot' &&
      [4, 5, 7].includes(args.length),
  );
  check(/^[1-9]\d{0,4}$/.test(port) && Number(port) <= 65535);
  const relay = args.length === 7 ? { address, grants } : undefined;
  return tvConnectServer({ ...readPilot(file, config), relay }).listen(
    Number(port),
    '127.0.0.1',
  );
}

function readPilot(file, config) {
  const key = readPrivate(file, 32);
  const raw = readPrivate(config, 4096).toString('utf8');
  let pilot;
  try {
    pilot = JSON.parse(raw);
  } catch {
    throw new Refusal(400);
  }
  // No duplicate policy keys or escaped credentials with ambiguous spelling.
  check(JSON.stringify(pilot) === raw.replace(/[ \r\n\t]/g, ''));
  return { key, pilot };
}
// Operator-only. Validate the same private policy before creating any
// listener, even if no TLS proxy is available at the trial site.
function securePilot(dir, relay) {
  check(typeof relay === 'boolean');
  privateDir(dir);
  const settings = readPilot(
    path.join(dir, 'tv.key'),
    path.join(dir, 'pilot.json'),
  );
  const { allows } = pilotAdmission(settings.pilot, settings.key);
  const credentials = {
    cert: readPrivate(path.join(dir, 'fullchain.pem'), 65536),
    key: readPrivate(path.join(dir, 'private.key'), 16384),
    minVersion: 'TLSv1.2',
    handshakeTimeout: 5000,
  };
  const cert = new (require('node:crypto').X509Certificate)(credentials.cert);
  check(
    cert.checkHost('connect.crux.garden', { subject: 'never' }) &&
      Date.parse(cert.validFrom) <= Date.now() &&
      Date.now() < Date.parse(cert.validTo),
  );
  if (relay)
    settings.relay = {
      address: 'turns:connect.crux.garden:5349',
      grants: path.join(dir, 'grants'),
    };
  const server = broker(settings, credentials);
  return {
    server,
    credentials,
    allows,
    addresses: settings.pilot.addresses.map(pilotAddress),
  };
}
module.exports = { tvConnectServer, configureTvConnect, securePilot };
if (require.main === module) {
  function failed() {
    console.error(
      'TV broker unavailable. Use --prepare-pilot NEW_DIRECTORY with one approved address per line on stdin, then --check-pilot DIRECTORY or --serve-pilot DIRECTORY with optional --relay. See the TV introductions guide.',
    );
    process.exitCode = 1;
  }
  try {
    const server = configureTvConnect(process.argv.slice(2));
    if (server) {
      server.on('error', failed);
      // End volatile calls and revoke any active passes on service stop.
      const stop = () => {
        server.close();
        server.closeAllConnections();
      };
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    }
  } catch {
    failed();
  }
}
