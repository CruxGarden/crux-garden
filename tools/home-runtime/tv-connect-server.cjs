// One household-operated broker behind trusted HTTPS. Expose only the two
// POST paths. Never forward caller-supplied headers or log request bodies.
// The persistent key authenticates opaque TV tickets. All rendezvous state
// is volatile, independent of Home accounts, contacts, files and devices.
'use strict';
const http = require('node:http');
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
function limit(count, duration = minute) {
  const entries = [];
  return (now) => {
    while (entries.length && entries[0] <= now - duration) entries.shift();
    check(entries.length < count, 429);
    entries.push(now);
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
    issue() {
      // Both tickets refer to a fresh random pair, never a device key.
      const id = randomBytes(32);
      return [0, 1].map((side) =>
        Buffer.concat([id, tag(id, side)]).toString('base64url'),
      );
    },
    read(value) {
      check(
        typeof value === 'string' && /^[a-zA-Z0-9_-]{86}$/.test(value),
        403,
      );
      const bytes = Buffer.from(value, 'base64url');
      check(bytes.toString('base64url') === value, 403);
      const id = bytes.subarray(0, 32);
      const mac = bytes.subarray(32);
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
  const issue = limit(16, hour);
  let live = 0;
  return (now, until) => {
    check(live < 4, 429); // Four concurrent calls, two Pion grants each.
    issue(now);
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
      const passes = [0, 1].map(() => {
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
      live++;
      return {
        passes,
        close() {
          live--;
          revoke();
        },
      };
    } catch (error) {
      revoke();
      throw error;
    }
  };
}

function tvConnectServer({ key, relay, now = Date.now }) {
  const tickets = ticketCodec(key);
  const grants = relay && relayWriter(relay);
  const codes = new Map();
  const secrets = new Map();
  const calls = new Map();
  const channels = new Map();
  const seen = new Map();
  const request = limit(2400);
  const create = limit(12);
  const join = limit(24);
  const ring = limit(24);

  function forget(pair) {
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
    if (action === 'create') {
      exact('key');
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
        confirmed: [false, false],
        until: time + 5 * minute,
      };
      codes.set(code, pair);
      secrets.set(secret, pair);
      return { code, secret };
    }
    if (action === 'join') {
      exact('code', 'key');
      join(time);
      check(
        validKey(key) &&
          typeof body.code === 'string' &&
          /^\d{8}$/.test(body.code),
      );
      const pair = codes.get(body.code);
      check(pair && pair.keys.length === 1, 410);
      check(pair.keys[0] !== key, 409);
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
      const pair = secrets.get(secret);
      check(pair, 410);
      if (action === 'cancel') {
        forget(pair);
        return {};
      }
      const side = pair.secrets.indexOf(secret);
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
        if (call && call.caller !== side && !call.token)
          return { state: 'ringing', id: call.id, index, ...call.invitation };
      }
      return { state: 'waiting' };
    }
    if (action === 'ring') {
      exact('ticket', 'relay', 'proof', 'stamp', 'nonce');
      ring(time);
      const { pair, side } = tickets.read(ticket);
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
        invitation: { relay, proof, nonce, stamp },
        until: time + minute,
      });
      return { state: 'ringing', id };
    }
    check(['end', 'status', 'answer'].includes(action) && validId(id));
    if (action === 'answer') {
      exact('ticket', 'id', 'relay');
      check(typeof relay === 'boolean');
    } else exact('ticket', 'id');
    const { pair, side } = tickets.read(ticket);
    const call = calls.get(pair);
    if (action === 'end') {
      if (call?.id === id) end(pair, call);
      return {};
    }
    if (call?.id !== id) return { state: 'ended', id };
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
            grant = grants(time, until);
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

  const server = http.createServer(
    {
      requestTimeout: 10000,
      headersTimeout: 5000,
      connectionsCheckingInterval: 1000,
    },
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const time = now();
        request(time);
        sweep(time);
        check(
          req.socket.remoteAddress === '127.0.0.1' &&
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

function configureTvConnect(args) {
  const [action, file, port = '8776', address, grants] = args;
  check(typeof file === 'string' && path.resolve(file) === file);
  privateDir(path.dirname(file));
  if (action === '--create' && args.length === 2) {
    fs.writeFileSync(file, randomBytes(32), {
      flag: 'wx',
      mode: 0o600,
      flush: true,
    });
    return;
  }
  check(action === '--serve' && [2, 3, 5].includes(args.length));
  check(/^[1-9]\d{0,4}$/.test(port) && Number(port) <= 65535);
  const fd = fs.openSync(
    file,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
  );
  try {
    const stat = fs.fstatSync(fd);
    privateFile(stat);
    const key = Buffer.alloc(32);
    check(stat.size === key.length && fs.readSync(fd, key) === key.length);
    const relay = args.length === 5 ? { address, grants } : undefined;
    return tvConnectServer({ key, relay }).listen(Number(port), '127.0.0.1');
  } finally {
    fs.closeSync(fd);
  }
}
module.exports = { tvConnectServer, configureTvConnect };
if (require.main === module) {
  function failed() {
    console.error(
      'TV broker unavailable. Use --create /private/tv.key or --serve /private/tv.key [port [turns:relay.example:5349 /private/grants]] with existing private folders.',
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
