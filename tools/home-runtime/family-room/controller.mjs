// Isolated routing process. No listeners, invitation tokens or persistent state.
import { FamilyRoom } from './coordinator.mjs';

let room, revision;
process.once('disconnect', () => process.exit(0));
process.on('message', (m) => {
  if (m.type === 'restore') {
    room?.abort();
    revision = m.revision;
    room = new FamilyRoom(m.hosts);
    room.serial = m.serial;
    // A commit crosses IPC as a unit. The gateway never checkpoints a
    // partially delivered list of per-person commit messages.
    const send = (message, id) =>
      process.send({ revision: m.revision, message, id });
    room.broadcast = (message) => send(message);
    for (const member of m.members) {
      member.send = (message) => send(message, member.id);
      room.members.set(member.id, member);
    }
    if (m.current)
      room.current = { ...m.current, ready: new Set(m.current.ids) };
    if (room.current?.ready.size !== room.members.size) room.prepare();
    process.send({ revision, restored: true });
  } else if (revision === m.revision) {
    if (m.type === 'probe') process.send({ revision, pong: true });
    else room.receive(m.id, m.message);
  }
});
