const { randomUUID } = require('node:crypto');
const { accessSync, constants, statSync } = require('node:fs');
const { isAbsolute } = require('node:path');
const { aborted } = require('node:util');

function executable(binary) {
  if (typeof binary !== 'string' || !isAbsolute(binary)) return false;
  try {
    accessSync(binary, constants.X_OK);
    return statSync(binary).isFile();
  } catch {
    return false;
  }
}

// LiveKit's RoomServiceClient uses fetch, which is unavailable under
// --jitless. Keep its SDK for grants and room decoding and send just these
// Twirp methods over Home's native, non-redirecting transport.
class RoomRequests {
  constructor(host, signal) {
    this.host = host;
    this.signal = signal;
  }
  async request(method, data) {
    const { AccessToken } = require('livekit-server-sdk');
    const {
      post,
    } = require('../../apps/home-desktop/garden-view/visit-transport.cjs');
    const { apiKey, secret, url } = this.host;
    const auth = new AccessToken(apiKey, secret, { ttl: 30 });
    auth.addGrant(
      method === 'ListParticipants'
        ? { roomAdmin: true, room: data.room }
        : method === 'ListRooms'
          ? { roomList: true }
          : { roomCreate: true },
    );
    const token = await auth.toJwt();
    this.signal.throwIfAborted();
    const response = await post(
      url.replace(/^ws/, 'http') + '/twirp/livekit.RoomService/' + method,
      {
        signal: AbortSignal.any([this.signal, AbortSignal.timeout(2000)]),
        token,
        body: JSON.stringify(data),
      },
    );
    let size = 0;
    const chunks = [];
    for await (const part of response) {
      if ((size += part.length) > 65536) throw Error();
      chunks.push(part);
    }
    if (response.statusCode !== 200) throw Error();
    const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!result || typeof result !== 'object' || Array.isArray(result))
      throw Error();
    return result;
  }
  async createRoom(options) {
    const { Room } = require('livekit-server-sdk');
    return Room.fromJson(await this.request('CreateRoom', options), {
      ignoreUnknownFields: true,
    });
  }
  async listRooms(names) {
    const { Room } = require('livekit-server-sdk');
    const { rooms = [] } = await this.request('ListRooms', { names });
    return rooms.map((room) =>
      Room.fromJson(room, { ignoreUnknownFields: true }),
    );
  }
  deleteRoom(room) {
    return this.request('DeleteRoom', { room });
  }
}

class LocalRooms extends RoomRequests {
  constructor(host, signal) {
    if (!/^ws:\/\/127\.0\.0\.1:[0-9]+$/.test(host.url)) throw Error();
    super(host, signal);
  }
}

// This check never joins a participant or issues a join token. A fresh,
// loopback-only process owns the room, even on partial RPC failure.
async function preflight(binary, signal) {
  const { startHost } = await import('./family-room/host.mjs');
  signal.throwIfAborted();
  const host = await startHost({ binary, signal });
  try {
    signal.throwIfAborted();
    const service = new LocalRooms(host, signal);
    // Stop the server even if a pending operation has not returned yet.
    return (
      (await Promise.race([
        verifyRoom(service, signal),
        aborted(signal, host),
      ])) === true
    );
  } finally {
    await host.stop();
  }
}

async function verifyRoom(service, signal) {
  const name = randomUUID();
  const room = await service.createRoom({ name, emptyTimeout: 30 });
  signal.throwIfAborted();
  if (room.name !== name || !room.sid || room.numParticipants !== 0)
    return false;
  const rooms = await service.listRooms();
  signal.throwIfAborted();
  if (
    rooms.length !== 1 ||
    rooms[0].name !== name ||
    rooms[0].sid !== room.sid ||
    rooms[0].numParticipants !== 0
  )
    return false;
  await service.deleteRoom(name);
  signal.throwIfAborted();
  return (await service.listRooms()).length === 0;
}

function createForwarder(binary) {
  // Never fall through to the trial launcher's environment default.
  const configured = executable(binary);
  const lifetime = new AbortController();
  let active;
  return {
    configured,
    async check(signal) {
      if (
        !configured ||
        active ||
        lifetime.signal.aborted ||
        !(signal instanceof AbortSignal) ||
        signal.aborted
      )
        return false;
      const limit = AbortSignal.any([
        lifetime.signal,
        signal,
        AbortSignal.timeout(12000),
      ]);
      // Neither spawn paths nor credentials nor SDK errors leave this boundary.
      active = preflight(binary, limit).catch(() => false);
      try {
        return (await active) && !limit.aborted;
      } finally {
        active = undefined;
      }
    },
    async close() {
      lifetime.abort();
      await active;
    },
  };
}

module.exports = { createForwarder, LocalRooms, RoomRequests };
