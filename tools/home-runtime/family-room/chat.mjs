// Paired trial only. Use the reviewed invitation gateway, never an
// additional transport. Keep no messages, drafts or offline queue here.
import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';

export function callChat(room, sessions, now = () => performance.now()) {
  const readers = new Map();
  let audience;

  function reset() {
    for (const [seat, key] of readers) seat.send({ type: 'chatClosed', key });
    readers.clear();
    audience = null;
  }

  function announce() {
    audience = randomUUID();
    const ids = [...readers.keys()].map((seat) => seat.id);
    for (const [seat, key] of readers)
      seat.send({ type: 'chatReaders', key, audience, ids });
  }

  function active(seat) {
    return (
      sessions.get(seat.id) === seat &&
      room.members.has(seat.id) &&
      room.current?.ids.includes(seat.id) &&
      seat.ws?.readyState === WebSocket.OPEN
    );
  }

  function receive(seat, { type, epoch, key, audience: seen, body }) {
    if (typeof key !== 'string' || !/^[0-9a-f-]{36}$/.test(key)) return;
    if (type === 'chatClose') {
      if (readers.get(seat) === key) {
        readers.delete(seat);
        announce();
      }
      return;
    }
    if (
      !active(seat) ||
      room.pending ||
      epoch !== room.current.epoch ||
      room.current.ids.length !== room.members.size
    ) {
      seat.send({ type: 'chatClosed', key });
      if (readers.delete(seat)) announce();
      return;
    }
    if (type === 'chatOpen') {
      if (readers.get(seat) === key) return;
      readers.set(seat, key);
      announce();
      return;
    }
    if (type !== 'chatSend' || readers.get(seat) !== key) return;
    // Bind Send to exactly the set of screens that were visible while
    // composing. A participant closing and reopening also changes the set.
    const time = now();
    if (
      seen !== audience ||
      readers.size < 2 ||
      typeof body !== 'string' ||
      body.length > 512 ||
      !body.trim() ||
      /[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u.test(body) ||
      time < seat.nextLine ||
      [...readers.keys()].some(
        (person) => !active(person) || person.ws.bufferedAmount > 65536,
      )
    ) {
      seat.send({ type: 'chatRejected', key });
      return;
    }
    seat.nextLine = time + 250;
    for (const [person, token] of readers)
      person.send({
        type: 'chatLine',
        key: token,
        from: seat.id,
        body: body.trim(),
      });
  }
  return { receive, reset };
}
