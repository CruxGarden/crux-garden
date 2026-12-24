// Optional family-run signaling only. Put a trusted HTTPS endpoint in front
// of loopback. Never serve the Home API or store offers here.
'use strict';
const http = require('node:http');
const { timingSafeEqual } = require('node:crypto');

function meetingServer(token, timeout = 45000) {
  if (typeof token !== 'string' || !/^[a-zA-Z0-9_-]{43,128}$/.test(token))
    throw Error('A private meeting token is required');
  const expected = Buffer.from('Bearer ' + token);
  const waiting = new Map();
  const server = http.createServer(
    { requestTimeout: 10000, headersTimeout: 5000 },
    async (req, res) => {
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
        if (waiting.size >= 32) return reject(429);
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
        waiting.set(room, { side, data, clear, send, res });
      } catch {
        if (!res.destroyed && !res.headersSent) reject(400);
      }
    },
  );
  server.maxConnections = 80;
  return server;
}

// The operator can provision both Homes without putting a credential on a
// command line. File mode requires a private directory on the trusted host.
function configureMeeting(args) {
  if (!args.length) return meetingServer(process.env.CRUX_MEETING_TOKEN);
  const {
    createMeeting,
    readMeetingFile,
  } = require('../../apps/home-desktop/garden-view/visit-meeting.cjs');
  const {
    folder,
  } = require('../../apps/home-desktop/garden-view/home-backup-profile.cjs');
  const fs = require('node:fs');
  const path = require('node:path');
  const [command, file, origin] = args;
  if (!file || !path.isAbsolute(file)) throw Error();
  const dir = folder(path.dirname(file));
  const info = fs.statSync(dir);
  if (
    process.platform !== 'win32' &&
    (info.uid !== process.getuid() || info.mode & 0o077)
  )
    throw Error();
  if (command === '--create' && args.length === 3) {
    const token = require('node:crypto').randomBytes(32).toString('hex');
    if (!createMeeting(origin, token) || !origin.startsWith('https://'))
      throw Error();
    fs.writeFileSync(file, JSON.stringify({ origin, token }), {
      mode: 0o600,
      flag: 'wx',
      flush: true,
    });
    return;
  }
  if (command === '--serve' && args.length === 2) {
    const config = readMeetingFile(file);
    if (
      config &&
      createMeeting(config.origin, config.token) &&
      config.origin.startsWith('https://')
    )
      return meetingServer(config.token);
  }
  throw Error();
}

module.exports = { meetingServer, configureMeeting };
if (require.main === module) {
  try {
    const server = configureMeeting(process.argv.slice(2));
    if (server) server.listen(8774, '127.0.0.1');
    else
      console.log(
        'Created the private family server file. Share it only with trusted owners.',
      );
  } catch {
    console.error(
      'Use --create /private/path/family.json https://your-server or --serve /private/path/family.json. Use a private directory and a new filename when creating.',
    );
    process.exitCode = 1;
  }
}
