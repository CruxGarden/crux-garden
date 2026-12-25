const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { isIP } = require('node:net');
const { isAbsolute } = require('node:path');
const { RoomRequests } = require('./visit-forwarder.cjs');

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const unavailable = [503, {}];
const conflict = [409, {}];
const invalid = [400, {}];

// Parse the literal authority before letting URL normalize it. In particular,
// aliases like 127.1 or an encoded hostname must never enable plain WS.
function origin(text) {
  if (typeof text !== 'string' || text.length > 280) return;
  const match =
    /^(wss?):\/\/(\[[a-fA-F\d:]+\]|[a-zA-Z\d.-]+)(?::([1-9]\d{0,4}))?\/?$/.exec(
      text,
    );
  if (!match) return;
  const [, scheme, literal, port] = match;
  const url = new URL(text);
  const host = literal.toLowerCase();
  if (host !== url.hostname || host.length > 253) return;
  if (scheme === 'ws')
    return host === '127.0.0.1' && port ? url.origin : undefined;
  if (
    !isIP(host.replace(/^\[|\]$/g, '')) &&
    !host
      .split('.')
      .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  )
    return;
  if (/(^|\.)livekit\.(cloud|io|run)$/.test(host)) return;
  return url.origin;
}

function settings(file) {
  let fd;
  try {
    if (typeof file !== 'string' || !isAbsolute(file) || !process.getuid)
      return;
    const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
    fd = fs.openSync(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    const stat = fs.fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.uid !== process.getuid() ||
      stat.nlink !== 1 ||
      stat.mode & 0o077 ||
      stat.size > 8192
    )
      return;
    const raw = Buffer.alloc(8193);
    if (fs.readSync(fd, raw) !== stat.size) return;
    const config = JSON.parse(raw.toString('utf8', 0, stat.size));
    return validate(config);
  } catch {
    // Missing or invalid private settings leave this feature unconfigured.
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function validate(config) {
  const url = origin(config.url);
  if (
    !url ||
    Object.keys(config).some(
      (key) => !['url', 'apiKey', 'secret'].includes(key),
    )
  )
    return;
  const { apiKey, secret } = config;
  if (apiKey === undefined && secret === undefined) return { url };
  if (
    typeof apiKey === 'string' &&
    /^[\w-]{1,128}$/.test(apiKey) &&
    typeof secret === 'string' &&
    /^[!-~]{32,512}$/.test(secret)
  )
    return { url, apiKey, secret };
}

async function start(config, session) {
  const { AccessToken } = require('livekit-server-sdk');
  const {
    name,
    size,
    controller: { signal },
  } = session;
  const service = new RoomRequests(config, signal);
  const room = await service.createRoom({
    name,
    maxParticipants: size,
    emptyTimeout: 30,
    departureTimeout: 1,
  });
  if (
    room.name !== name ||
    !room.sid ||
    room.maxParticipants !== size ||
    room.numParticipants !== 0
  )
    throw Error();
  session.sid = room.sid;
  const tickets = await Promise.all(
    Array.from({ length: size }, async () => {
      signal.throwIfAborted();
      const identity = randomUUID();
      const ttl = Math.floor((session.expires - Date.now()) / 1000);
      if (ttl < 1 || ttl > 30) throw Error();
      const grant = new AccessToken(config.apiKey, config.secret, {
        identity,
        ttl,
      });
      grant.addGrant({
        room: name,
        roomJoin: true,
        canPublish: false,
        canPublishData: false,
        canSubscribe: false,
        canUpdateOwnMetadata: false,
      });
      return { identity, token: await grant.toJwt() };
    }),
  );
  session.identities = tickets.map((ticket) => ticket.identity);
  return { room: name, sid: room.sid, tickets };
}

async function verify(config, session) {
  const {
    ParticipantInfo,
    ParticipantInfo_State,
  } = require('livekit-server-sdk');
  const { name, sid, size, identities } = session;
  const service = new RoomRequests(config, session.controller.signal);
  const { participants = [] } = await service.request('ListParticipants', {
    room: name,
  });
  if (!Array.isArray(participants) || participants.length !== size)
    return { passed: false };
  // ListRooms may still show zero participants after ListParticipants
  // reports every attendee ACTIVE. Only this roster can establish arrival.
  const missing = new Set(identities);
  const roster = new Map();
  for (const row of participants) {
    const p = ParticipantInfo.fromJson(row, { ignoreUnknownFields: true });
    const rights = p.permission;
    if (
      !p.sid ||
      (session.roster && session.roster.get(p.identity) !== p.sid) ||
      !missing.delete(p.identity) ||
      p.state !== ParticipantInfo_State.ACTIVE ||
      p.tracks.length ||
      p.dataTracks?.length ||
      !rights ||
      rights.hidden ||
      rights.agent ||
      rights.recorder ||
      rights.canPublish ||
      rights.canSubscribe ||
      rights.canPublishData ||
      rights.canPublishSources.length ||
      rights.canUpdateMetadata ||
      rights.canSubscribeMetrics ||
      rights.canManageAgentSession
    )
      return { passed: false };
    roster.set(p.identity, p.sid);
  }
  if (new Set(roster.values()).size !== size) return { passed: false };
  const rooms = await service.listRooms([name]);
  const room = rooms[0];
  const passed =
    rooms.length === 1 &&
    room.name === name &&
    room.sid === sid &&
    room.maxParticipants === size &&
    room.numPublishers === 0;
  if (passed) session.roster = roster;
  return { passed };
}

// Cleanup has a separate deadline. Revoking the caller's permission must not
// cancel deletion, or authorize deleting a replacement room with the same name.
async function remove(config, session) {
  const { name, sid } = session;
  const service = new RoomRequests(config, AbortSignal.timeout(4500));
  const rooms = await service.listRooms([name]);
  if (!rooms.length) return true;
  if (
    rooms.length !== 1 ||
    rooms[0].name !== name ||
    (sid && rooms[0].sid !== sid)
  )
    return false;
  await service.deleteRoom(name);
  return (await service.listRooms([name])).length === 0;
}

function createService(file) {
  const managed = file !== undefined;
  let config = settings(file);
  let revision;
  function status() {
    return config
      ? {
          url: config.url,
          canHost: !!config.secret,
          ...(revision && { revision }),
        }
      : {};
  }
  const recent = new Map();
  let active;
  let closed = false;
  function stop(session) {
    if (!session.stopping) {
      clearTimeout(session.timer);
      session.signal?.removeEventListener('abort', session.cancel);
      session.controller.abort();
      session.stopping = (async () => {
        await session.pending?.catch(() => {});
        const stopped = await remove(config, session).catch(() => false);
        recent.set(session.id, { stopped, expires: Date.now() + 300000 });
        active = undefined;
        return stopped;
      })();
    }
    return session.stopping;
  }
  async function handle(input, signal) {
    if (closed || signal?.aborted) return unavailable;
    if (!input || typeof input !== 'object' || Array.isArray(input))
      return invalid;
    const { op, id, size, approved } = input;
    const exact = (...keys) =>
      Object.keys(input).length === keys.length &&
      keys.every((key) => Object.hasOwn(input, key));
    if (op === 'status' || op === 'setup') {
      if (!exact('op')) return invalid;
      return [200, op === 'setup' ? { ...status(), managed } : status()];
    }
    if (op === 'configure' || op === 'forget') {
      if (approved !== true) return invalid;
      // An explicit startup policy always wins. Never replace a running
      // volunteer's credentials while a room may still need deletion.
      if (managed || active) return conflict;
      if (op === 'forget') {
        if (!exact('op', 'approved', 'revision')) return invalid;
        if (!revision || revision !== input.revision) return conflict;
        config = revision = undefined;
        return [200, {}];
      }
      if (config) return conflict;
      const { op: _, approved: __, ...settings } = input;
      try {
        const next = validate(settings);
        if (!next?.url.startsWith('wss://')) return invalid;
        config = next;
        revision = randomUUID();
        return [200, {}];
      } catch {
        return invalid;
      }
    }
    if (
      !['start', 'verify', 'stop'].includes(op) ||
      typeof id !== 'string' ||
      !uuid.test(id)
    )
      return invalid;
    // A delayed approval must never run with a replacement configuration,
    // even when the owner used exactly the same address.
    if (revision !== input.revision) return conflict;
    const fields =
      op === 'start' ? ['op', 'id', 'size', 'approved'] : ['op', 'id'];
    if (revision) fields.push('revision');
    if (!exact(...fields)) return invalid;
    if (!config?.secret) return unavailable;
    for (const [key, entry] of recent)
      if (entry.expires <= Date.now()) recent.delete(key);
    if (op === 'start') {
      if (approved !== true || !Number.isInteger(size) || size < 3 || size > 8)
        return invalid;
      if (active || recent.has(id) || recent.size >= 128) return conflict;
      const session = {
        id,
        size,
        signal,
        name: randomUUID(),
        controller: new AbortController(),
        expires: Date.now() + 30000,
      };
      active = session;
      session.cancel = () => void stop(session);
      session.timer = setTimeout(session.cancel, 30000);
      session.timer.unref();
      signal?.addEventListener('abort', session.cancel, { once: true });
    } else if (active?.id !== id) {
      if (op === 'stop' && recent.has(id))
        return [200, { stopped: recent.get(id).stopped }];
      return conflict;
    }
    const session = active;
    if (op === 'stop') return [200, { stopped: await stop(session) }];
    if (session.pending || session.stopping) return conflict;
    if (op === 'verify')
      signal?.addEventListener('abort', session.cancel, { once: true });
    try {
      if (Date.now() >= session.expires) throw Error();
      session.pending = (op === 'start' ? start : verify)(config, session);
      const result = await session.pending;
      if (session.stopping || Date.now() >= session.expires) throw Error();
      return [200, result];
    } catch {
      await stop(session);
      return unavailable;
    } finally {
      session.pending = undefined;
      if (op === 'verify' && signal !== session.signal)
        signal?.removeEventListener('abort', session.cancel);
    }
  }
  return {
    get url() {
      return config?.url;
    },
    get canHost() {
      return !!config?.secret;
    },
    handle,
    async close() {
      closed = true;
      if (active) await stop(active);
      config = revision = undefined;
    },
  };
}
module.exports = { createService };
