// A paired Home may ask once to come back to a continuing group call.
// A pass is permission to ask, never to listen. Only one question can be
// on screen at once. Any roster change or lost control path voids the votes.
import { randomBytes } from 'node:crypto';
import { WebSocket } from 'ws';
import { verified } from './contacts.mjs';

export function returnControl(room, sessions, now = () => performance.now()) {
  const passes = new Map();
  let question;

  function clear(approved = false) {
    if (!question) return;
    const old = question;
    question = null;
    clearTimeout(old.timer);
    if (old.snapshot) room.broadcast({ type: 'returnClosed', key: old.key });
    old.finish(approved ? { ...old.snapshot, deadline: now() + 30000 } : null);
  }

  function valid(snapshot) {
    return (
      snapshot.route === room.current &&
      !room.pending &&
      now() < snapshot.deadline &&
      snapshot.people.length === room.members.size &&
      snapshot.people.every(
        (person, index) =>
          person?.ws?.readyState === WebSocket.OPEN &&
          person.ws === snapshot.sockets[index] &&
          sessions.get(person.id) === person &&
          room.members.has(person.id),
      )
    );
  }

  function ask(url, nonce, msg, finish, progress) {
    const pass = passes.get(msg.id);
    if (
      !pass ||
      pass.token !== msg.returning ||
      now() >= pass.deadline ||
      sessions.has(msg.id) ||
      question ||
      room.members.size < 2 ||
      !verified(pass.pin, url, nonce, msg.id, msg)
    )
      return false;
    passes.delete(msg.id);
    question = {
      key: randomBytes(16).toString('hex'),
      id: msg.id,
      finish,
      progress,
      votes: new Set(),
      deadline: now() + 30000,
      timer: setTimeout(clear, 30000),
    };
    // Leaving rebuilds the route for the remaining callers. Wait until it
    // commits so a fast remote press is not lost during that transition.
    if (room.current && !room.pending) settled();
    else progress?.(true);
    return true;
  }

  function settled() {
    if (!question) return;
    if (question.snapshot) return clear();
    const people = room.current.ids.map((id) => sessions.get(id));
    question.snapshot = {
      route: room.current,
      people,
      sockets: people.map((person) => person?.ws),
      deadline: question.deadline,
    };
    if (!valid(question.snapshot)) return clear();
    question.progress?.(false);
    room.broadcast({
      type: 'returnRequest',
      id: question.id,
      key: question.key,
    });
  }

  function vote(seat, { key, allow }) {
    if (
      !question?.snapshot ||
      key !== question.key ||
      !question.snapshot.people.includes(seat) ||
      question.votes.has(seat)
    )
      return;
    if (!valid(question.snapshot) || allow !== true) return clear();
    question.votes.add(seat);
    if (question.votes.size === question.snapshot.people.length) clear(true);
  }

  return {
    ask,
    settled,
    vote,
    valid,
    cancel(finish) {
      if (question?.finish === finish) clear();
    },
    changing() {
      // Existing votes name the previous route. A fresh request that
      // has not reached the voters yet can wait for a stable route.
      if (question?.snapshot) clear();
    },
    changed() {
      clear();
      if (room.members.size < 2) passes.clear();
    },
    revoke(id) {
      passes.delete(id);
      if (question?.id === id) clear();
    },
    departed(seat) {
      if (seat.returnPass && room.members.size >= 2) {
        passes.set(seat.id, {
          pin: seat.pin,
          token: seat.returnPass,
          deadline: now() + 60000,
        });
      }
    },
  };
}
