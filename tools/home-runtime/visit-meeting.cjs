// Optional family-run signaling only. Put a trusted HTTPS endpoint in front
// of loopback. Never serve the Home API or store offers here.
'use strict';
const http = require('node:http');
const {
  generateKeyPairSync,
  randomBytes,
  timingSafeEqual,
} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function meetingServer(token, timeout) {
  const channel = meetingChannel(token, timeout);
  const server = http.createServer(
    { requestTimeout: 10000, headersTimeout: 5000 },
    channel.handle,
  );
  server.maxConnections = 80;
  return server;
}

// A standalone family server owns a single channel. A TV broker creates
// one per accepted call, including a private set of pending offer rooms.
function meetingChannel(token, timeout = 45000, capacity = 32) {
  if (typeof token !== 'string' || !/^[a-zA-Z0-9_-]{43,128}$/.test(token))
    throw Error('A private meeting token is required');
  const expected = Buffer.from('Bearer ' + token);
  const waiting = new Map();
  let closed = false;
  return {
    close() {
      closed = true;
      for (const entry of waiting.values()) {
        entry.clear();
        entry.reject(410);
      }
    },
    async handle(req, res) {
      const reject = (code) =>
        res.writeHead(code, { Connection: 'close' }).end();
      const auth = Buffer.from(req.headers.authorization || '');
      if (
        req.url !== '/v1/meet' ||
        req.method !== 'POST' ||
        req.headers.origin ||
        req.headers['content-type'] !== 'application/json' ||
        auth.length !== expected.length ||
        !timingSafeEqual(auth, expected)
      )
        return reject(403);
      const size = Number(req.headers['content-length']);
      if (!(size > 0 && size <= 66000)) return reject(413);
      try {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const { room, side, data } = JSON.parse(Buffer.concat(chunks));
        if (
          typeof room !== 'string' ||
          !/^[a-f0-9]{64}$/.test(room) ||
          (side !== 0 && side !== 1) ||
          typeof data !== 'string' ||
          data.length > 65536 ||
          /[^a-zA-Z0-9_+./=-]/.test(data)
        )
          return reject(400);
        if (res.destroyed) return;
        if (closed) return reject(410);
        const send = (other) => {
          res.writeHead(200, {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
          });
          res.end(JSON.stringify({ data: other }));
        };
        const prior = waiting.get(room);
        if (prior) {
          if (prior.side === side) return reject(409);
          prior.clear();
          if (prior.res.destroyed) return reject(410);
          prior.send(data);
          return send(prior.data);
        }
        if (waiting.size >= capacity) return reject(429);
        const clear = () => {
          clearTimeout(timer);
          res.off('close', clear);
          waiting.delete(room);
        };
        const timer = setTimeout(() => {
          clear();
          reject(408);
        }, timeout).unref();
        res.once('close', clear);
        waiting.set(room, { side, data, clear, send, res, reject });
      } catch {
        if (!res.destroyed && !res.headersSent) reject(400);
      }
    },
  };
}

// Only the offline operator commands read files. The server learns the
// shared meeting token, never either TV's private or verification key.
function privateParent(file) {
  const {
    folder,
  } = require('../../apps/home-desktop/garden-view/home-backup-profile.cjs');
  if (
    !file ||
    !path.isAbsolute(file) ||
    ['.', '..', ''].includes(path.basename(file))
  )
    throw Error();
  const dir = folder(path.dirname(file));
  const info = fs.statSync(dir);
  if (
    process.platform !== 'win32' &&
    (info.uid !== process.getuid() || info.mode & 0o077)
  )
    throw Error();
}

function tvHostname(origin) {
  const { hostname, port } = new URL(origin);
  if (
    hostname.length > 253 ||
    port === '0' ||
    hostname
      .split('.')
      .some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  )
    throw Error();
  return hostname;
}

// The owner's explicit lookup option can only name the same server. The
// profile advertises this address, it never selects a route for a visit.
function checkDiscovery(origin, address) {
  const hostname = tvHostname(origin);
  const port = Number(String(address).split(':').at(-1));
  if (
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    address !== 'stun:' + hostname + ':' + port
  )
    throw Error();
}

function serverFile(file) {
  const {
    withInput,
    readAt,
  } = require('../../apps/home-desktop/garden-view/home-backup-profile.cjs');
  const {
    createMeeting,
  } = require('../../apps/home-desktop/garden-view/visit-meeting.cjs');
  return withInput(
    file,
    (fd, size) => {
      const info = fs.fstatSync(fd);
      if (
        process.platform !== 'win32' &&
        (info.uid !== process.getuid() || info.mode & 0o077)
      )
        throw Error();
      const source = readAt(fd, size).toString('utf8');
      let config;
      try {
        config = JSON.parse(source);
      } catch {
        throw Error(); // JSON parse exceptions can quote private input.
      }
      // A flat file of plain strings. Reject duplicate or escaped keys and
      // extra fields instead of silently stripping a TV's identity on --serve.
      if (
        !config ||
        JSON.stringify(config) !== source.replace(/[ \r\n\t]/g, '') ||
        Object.keys(config).some(
          (k) => !['origin', 'token', 'discovery'].includes(k),
        ) ||
        !createMeeting(config.origin, config.token) ||
        !config.origin.startsWith('https://')
      )
        throw Error();
      if (Object.hasOwn(config, 'discovery'))
        checkDiscovery(config.origin, config.discovery);
      return config;
    },
    4096,
  );
}

function identity() {
  const { privateKey } = generateKeyPairSync('ed25519');
  const { d, x } = privateKey.export({ format: 'jwk' });
  return {
    seed: Buffer.from(d, 'base64url').toString('hex'),
    publicKey: Buffer.from(x, 'base64url').toString('hex'),
  };
}

function provisionTVs(config, output, group) {
  // POSIX modes are required to keep these files private. The target must
  // be new, even if a previous pair used the same name or creation failed.
  if (process.platform === 'win32') throw Error();
  privateParent(output);
  tvHostname(config.origin);
  if (config.origin.includes(config.token.toLowerCase())) throw Error();
  const names = group ? ['first', 'second', 'third'] : ['first', 'second'];
  const identities = names.map(identity);
  // Array order fixes TV numbers. Every private file has the same roster,
  // with exactly one local signing seed. A private pair has no roster.
  const groupKeys = identities.map(({ publicKey }) => publicKey);
  if (new Set(groupKeys).size !== names.length) throw Error();
  fs.mkdirSync(output, { mode: 0o700 });
  for (const [index, local] of identities.entries()) {
    const dir = path.join(output, names[index]);
    fs.mkdirSync(dir, { mode: 0o700 });
    fs.writeFileSync(
      path.join(dir, 'family.json'),
      JSON.stringify({
        ...config,
        signingKey: local.seed,
        ...(group
          ? { groupKeys }
          : { peerKey: identities[1 - index].publicKey }),
      }) + '\n',
      { mode: 0o600, flag: 'wx', flush: true },
    );
  }
}

function configureMeeting(args, { listen = false } = {}) {
  // A private pair and a three-TV group can use separate local processes
  // behind HTTPS. The operator selects a port, never an interface or path.
  function serve(token, port = '8774') {
    if (
      typeof port !== 'string' ||
      !/^[1-9][0-9]{0,4}$/.test(port) ||
      Number(port) > 65535
    )
      throw Error();
    const server = meetingServer(token);
    if (listen) server.listen(Number(port), '127.0.0.1');
    return server;
  }
  if (!args.length) return serve(process.env.CRUX_MEETING_TOKEN);
  const {
    createMeeting,
  } = require('../../apps/home-desktop/garden-view/visit-meeting.cjs');
  const [command, file, value] = args;
  privateParent(file);
  if (command === '--create' && (args.length === 3 || args.length === 4)) {
    const token = randomBytes(32).toString('hex');
    if (!createMeeting(value, token) || !value.startsWith('https://'))
      throw Error();
    const config = { origin: value, token };
    if (args.length === 4) {
      checkDiscovery(value, args[3]);
      config.discovery = args[3];
    }
    fs.writeFileSync(file, JSON.stringify(config), {
      mode: 0o600,
      flag: 'wx',
      flush: true,
    });
    return;
  }
  if (command === '--serve' && (args.length === 2 || args.length === 3))
    return serve(serverFile(file).token, value);
  if (['--pair-tvs', '--group-tvs'].includes(command) && args.length === 3)
    return provisionTVs(serverFile(file), value, command === '--group-tvs');
  throw Error();
}

module.exports = { meetingServer, meetingChannel, configureMeeting };
if (require.main === module) {
  try {
    const server = configureMeeting(process.argv.slice(2), { listen: true });
    if (server) {
      server.on('error', () => {
        console.error(
          'Could not start the local meeting server. Check the loopback port.',
        );
        process.exitCode = 1;
      });
    } else if (process.argv[2] === '--group-tvs')
      console.log(
        'Created first/family.json, second/family.json and third/family.json for TVs 1, 2 and 3. Use one per TV. Keep them private and off the server.',
      );
    else if (process.argv[2] === '--pair-tvs')
      console.log(
        'Created first/family.json and second/family.json. Give each TV its own file. Keep both private and off the server.',
      );
    else
      console.log(
        'Created the private family server file. Share it only with trusted owners.',
      );
  } catch {
    console.error(
      process.argv[2] === '--group-tvs'
        ? 'Use --group-tvs /private/path/family.json /private/path/group with a private server file and a new directory under a private folder.'
        : 'Use --create /private/path/family.json https://your-server [stun:your-server:3478], --serve /private/path/family.json [port] or --pair-tvs /private/path/family.json /private/path/pair. Use private directories and new output names.',
    );
    process.exitCode = 1;
  }
}
