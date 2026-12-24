// One outbound TV connection to a private computer on the same LAN.
// The TV sends no identity or credentials. The owner enters the digits
// from this exact TLS session before either side can send any commands.
'use strict';
const tls = require('node:tls');
const { isIPv4 } = require('node:net');
const { randomBytes, timingSafeEqual } = require('node:crypto');
const { addresses, identity } = require('./devices.cjs');
const { callDisplay } = require('./visit-call-display.cjs');
const protocol = 'crux-visit-control-1';
const options = { minVersion: 'TLSv1.3', ALPNProtocols: [protocol] };
const modes = [
  'prepared',
  'waiting',
  'chooseCall',
  'incomingAudio',
  'incomingVideo',
  'incomingBoth',
  'live',
  'liveVideo',
  'muted',
  'mutedVideo',
];
const replies = [
  ...modes,
  'asking',
  'request',
  'review',
  'muting',
  'mutingVideo',
  'switching',
  'ending',
  'reviewAudio',
  'reviewVideo',
  'decliningCall',
];
const actions = [
  'ring',
  'ask',
  'decline',
  'poll',
  'requestAudio',
  'requestVideo',
  'declineCall',
  'mute',
  'audio',
  'end',
  'leave',
];
const validId = (id) => typeof id === 'string' && /^[0-9a-f]{32}$/.test(id);
const local = (ip, test) =>
  test
    ? ip === '127.0.0.1'
    : isIPv4(ip) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
function code(socket) {
  if (socket.alpnProtocol !== protocol) throw Error();
  const bytes = socket.exportKeyingMaterial(
    4,
    'EXPORTER-Crux-Visit-Control-v1',
  );
  return String(bytes.readUInt32BE() % 100000000).padStart(8, '0');
}
function deadline(ms) {
  const wall = Date.now(),
    time = performance.now();
  return () => Date.now() - wall >= ms || performance.now() - time >= ms;
}
// Only one fixed vocabulary word in flight. Never deserialize network JSON
// as an owner, file or display command.
function listen(socket, receive, stop) {
  let buffer = '';
  socket.on('data', (data) => {
    buffer += data.toString('latin1');
    if (buffer.length > 32 || !/^[a-zA-Z]*\n?$/.test(buffer)) return stop();
    if (!buffer.endsWith('\n')) return;
    const word = buffer.slice(0, -1);
    buffer = '';
    receive(word);
  });
  socket.on('error', stop).on('end', stop).on('close', stop);
}

function privateScreen(test = false, otherBusy = () => false) {
  const hosts = () => (test ? ['127.0.0.1'] : addresses());
  let current;
  function close(entry = current) {
    if (!entry || entry !== current) return;
    current = undefined;
    clearInterval(entry.timer);
    entry.server?.close();
    entry.raw?.destroy();
    entry.socket?.destroy();
    if (entry.key) entry.call.control(entry.key, 'leave');
  }
  function live(entry) {
    if (!entry || entry !== current) return false;
    if (entry.key ? !entry.call.active() : entry.until() || entry.absent()) {
      close(entry);
      return false;
    }
    return true;
  }
  async function open(id, host) {
    if (live(current) || otherBusy()) return [409];
    if (!hosts().includes(host) || !local(host, test)) return [400];
    const entry = (current = {
      id,
      until: deadline(120000),
      absent: deadline(8000),
    });
    const stop = () => close(entry);
    entry.timer = setInterval(() => live(entry), 500).unref();
    try {
      const { key, cert } = await identity(host);
      if (!live(entry)) return [410];
      const server = (entry.server = tls.createServer(
        {
          ...options,
          key,
          cert,
          handshakeTimeout: 5000,
        },
        (socket) => {
          if (
            !live(entry) ||
            entry.socket ||
            !local(socket.remoteAddress, test)
          )
            return socket.destroy();
          entry.socket = socket;
          listen(
            socket,
            (word) => {
              if (!live(entry) || !entry.key || !actions.includes(word))
                return stop();
              const reply = entry.call.control(entry.key, word);
              if (!reply || reply.stage === 'closed') return stop();
              socket.write(reply.stage + '\n');
            },
            stop,
          );
          try {
            entry.code = code(socket);
          } catch {
            stop();
          }
        },
      ));
      server.on('connection', (raw) => {
        if (entry !== current || entry.raw || !local(raw.remoteAddress, test))
          return raw.destroy();
        entry.raw = raw;
        server.close();
        raw.on('close', stop);
      });
      server.on('tlsClientError', stop);
      await new Promise((resolve, reject) => {
        server.on('error', (err) => {
          stop();
          reject(err);
        });
        server.listen({ host, port: 0, backlog: 1 }, resolve);
      });
      if (!live(entry)) return [410];
      return [200, { address: host + ':' + server.address().port }];
    } catch {
      stop();
      return [409];
    }
  }
  function owner(input) {
    const { id, action, op } = input;
    const size = Object.keys(input).length;
    if (op === 'tvLink' && action === 'hosts' && size === 2)
      return [200, { hosts: hosts().filter((ip) => local(ip, test)) }];
    if (!validId(id)) return [400];
    if (op === 'tvLink' && action === 'start' && size === 4)
      return open(id, input.host);
    const e = current;
    if (!live(e) || id !== e.id) return [410];
    if (op === 'tvLink') {
      if (action === 'stop' && size === 3) {
        close(e);
        return [200, { state: 'closed' }];
      }
      if (e.approved) return [409];
      if (action === 'sync' && size === 3) {
        e.absent = deadline(8000);
        return [200, { state: e.code ? 'compare' : 'waiting' }];
      }
      if (
        action !== 'approve' ||
        size !== 4 ||
        !e.code ||
        typeof input.code !== 'string' ||
        !/^\d{8}$/.test(input.code) ||
        !timingSafeEqual(Buffer.from(e.code), Buffer.from(input.code))
      ) {
        close(e);
        return [403];
      }
      e.approved = true;
      e.until = deadline(5000);
      e.call = callDisplay(
        (packet) => {
          if (!packet.offer) return close(e);
          e.key = packet.key;
          e.socket.write(packet.stage + '\n');
        },
        otherBusy,
        8000,
      );
      return [200, { state: 'approved' }];
    }
    if (!e.approved || !['tvRequest', 'tvControl'].includes(op)) return [403];
    if (
      !e.call.owner ||
      (e.key && (action === 'start' || modes.includes(action)))
    )
      return [409];
    return e.call.owner({
      ...input,
      op: op === 'tvRequest' ? 'callRequest' : 'callDisplay',
    });
  }
  // Bind a verified screen to one pending signed visit. A controller
  // attached here cannot subsequently be used as a call controller.
  function attach(id, stage, active, action) {
    const e = current;
    if (!live(e) || e.id !== id || !e.approved || e.key || otherBusy())
      return false;
    e.key = randomBytes(16).toString('hex');
    let absent = deadline(8000);
    e.call = {
      active: () => !absent() && active(),
      control: (_, word) => {
        if (!['poll', 'ring', 'ask', 'decline', 'leave'].includes(word)) return;
        absent = deadline(8000);
        return action(word);
      },
    };
    e.socket.write(stage + '\n');
    return true;
  }
  function release(id) {
    if (current?.id === id) close();
  }
  return { owner, close, attach, release, busy: () => !!current };
}

// The shared OS process is only a client. The key below is local to its
// private Qt pipe. It is unrelated to the personal Home's call credentials.
function television(notify, display, test = false) {
  let session;
  function close(e = session, failed = false) {
    if (!e || session !== e) return;
    session = undefined;
    clearTimeout(e.timer);
    e.socket?.destroy();
    if (e.key) display({ key: e.key, stage: 'closed' });
    notify({ id: e.id, state: failed && !e.key ? 'failed' : 'idle' });
  }
  function link({ id, address, action }) {
    if (!validId(id)) return;
    if (action === 'cancel' && id === session?.id) return close();
    if (action !== 'start') return;
    close();
    const e = (session = { id, until: deadline(120000) });
    const stop = () => close(e, true);
    if (
      typeof address !== 'string' ||
      address.length > 21 ||
      !/^[0-9.]+:[1-9]\d{3,4}$/.test(address)
    )
      return stop();
    const [host, port] = address.split(':');
    if (!local(host, test) || +port < 1024 || +port > 65535) return stop();
    e.timer = setTimeout(stop, 6000).unref();
    // No authority is sent to this self-signed endpoint. The human check
    // of the TLS exporter on the private screen authorizes one socket.
    const socket = (e.socket = tls.connect(
      { ...options, host, port: +port, rejectUnauthorized: false, family: 4 },
      () => {
        if (session !== e || e.until()) return stop();
        try {
          clearTimeout(e.timer);
          e.timer = setTimeout(stop, 120000).unref();
          notify({ id, state: 'compare', code: code(socket) });
        } catch {
          stop();
        }
      },
    ));
    listen(
      socket,
      (stage) => {
        if (session !== e || e.until() || socket.alpnProtocol !== protocol)
          return stop();
        if (!e.key) {
          if (!modes.includes(stage)) return stop();
          clearTimeout(e.timer);
          e.key = randomBytes(16).toString('hex');
          e.until = deadline(8000);
          socket.setTimeout(8000, stop);
          display({ key: e.key, stage, offer: true });
          if (session === e) notify({ id, state: 'ready' });
        } else {
          if (!e.pending || !replies.includes(stage)) return stop();
          e.pending = false;
          e.until = deadline(8000);
          display({ key: e.key, stage });
        }
      },
      stop,
    );
  }
  function control({ key, action }) {
    const e = session;
    if (!e?.key || e.key !== key) return;
    if (
      action === 'leave' ||
      e.pending ||
      e.until() ||
      !actions.includes(action)
    )
      return close(e);
    e.pending = true;
    e.socket.write(action + '\n');
  }
  return { link, control, close };
}
module.exports = { privateScreen, television };
